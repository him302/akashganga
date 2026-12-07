/*
 * A galaxy merger, simulated (no Three.js in here: it also runs in Node).
 *
 * Method: the "restricted three-body" approach of Toomre & Toomre (1972),
 * the classic model of tidal tails. Each galaxy is a gravitating core (a
 * softened Plummer potential standing in for its bulge and dark-matter
 * halo); its stars, gas clouds and dust are test particles that feel both
 * cores but not each other. That is what makes tails, bridges and the
 * Antennae shapes appear by themselves, from gravity alone.
 *
 * The two cores follow a near-parabolic orbit. Dynamical friction (the
 * halos dragging on each other when they overlap) bleeds orbital energy, so
 * they pass, swing out, fall back and merge - the sequence seen in N-body
 * simulations of real mergers. Their orbit is integrated once, finely, and
 * tabulated; the particles are integrated with a time-reversible leapfrog,
 * so the whole event can be played backwards (scrubbed) as well.
 *
 * Gas: each frame the clouds are binned on a coarse grid; where the local
 * gas density rises well above its starting value (compression), a cloud
 * "forms stars" (sf -> 1). This is a visual proxy, not hydrodynamics.
 *
 * Units: G = 1, galaxy disk radius ~ 1. Simulated time runs 0..T_END.
 */

export const T_END = 36;
const CORE_DT = 0.002;
const STEP = 0.02; // particle step (sim units): ~28 steps per orbit even in the bulge

const smooth = (a, b, x) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

// ---------- small deterministic RNG ----------
function rng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const gauss = (r) => {
  const u = Math.max(1e-9, r()), v = r();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
};

// ---------- the galaxies ----------
export const GAL = [
  { m: 1.0, a: 0.2 }, //  A: warm, golden
  { m: 0.85, a: 0.19 }, // B: cool, blue
];
const PERI = 1.6; //    closest approach of the first passage (~1.3 disk radii)
const T_PERI = 9.0; //  when it happens
const SOFT_CORE = 0.45; // core-core softening (overlapping halos)
const FRICTION = 0.13;

function coreAcc(dx, dy, dz, m, eps) {
  const r2 = dx * dx + dy * dy + dz * dz + eps * eps;
  const f = m / (r2 * Math.sqrt(r2));
  return [-dx * f, -dy * f, -dz * f];
}

/** Tabulate the cores' orbit: positions (and velocities) of both, 0..T_END. */
function buildCoreOrbit() {
  const M = GAL[0].m + GAL[1].m;
  // relative orbit: start at pericentre of a parabola, run back to t = 0 without friction
  let rx = PERI, ry = 0, rz = 0;
  let vx = 0, vy = Math.sqrt((2 * M) / PERI) * 0.97, vz = 0; // slightly bound
  const relAcc = (x, y, z, vxx, vyy, vzz, friction) => {
    const [ax, ay, az] = coreAcc(x, y, z, M, SOFT_CORE);
    if (!friction) return [ax, ay, az];
    const r = Math.sqrt(x * x + y * y + z * z);
    // only while the halos overlap; much stronger once the cores sink together
    const k = FRICTION * (Math.exp(-(r * r) / 3) + 4 * Math.exp(-(r * r) / 0.8));
    return [ax - k * vxx, ay - k * vyy, az - k * vzz];
  };
  const dt = CORE_DT;
  // backwards to t = 0
  for (let t = T_PERI; t > 0; t -= dt) {
    let a = relAcc(rx, ry, rz, vx, vy, vz, false);
    vx -= a[0] * dt * 0.5; vy -= a[1] * dt * 0.5; vz -= a[2] * dt * 0.5;
    rx -= vx * dt; ry -= vy * dt; rz -= vz * dt;
    a = relAcc(rx, ry, rz, vx, vy, vz, false);
    vx -= a[0] * dt * 0.5; vy -= a[1] * dt * 0.5; vz -= a[2] * dt * 0.5;
  }
  // forwards, with friction, tabulated
  const n = Math.ceil(T_END / dt) + 2;
  const rel = new Float64Array(n * 3);
  const relV = new Float64Array(n * 3);
  for (let i = 0; i < n; i++) {
    rel[i * 3] = rx; rel[i * 3 + 1] = ry; rel[i * 3 + 2] = rz;
    relV[i * 3] = vx; relV[i * 3 + 1] = vy; relV[i * 3 + 2] = vz;
    let a = relAcc(rx, ry, rz, vx, vy, vz, true);
    vx += a[0] * dt * 0.5; vy += a[1] * dt * 0.5; vz += a[2] * dt * 0.5;
    rx += vx * dt; ry += vy * dt; rz += vz * dt;
    a = relAcc(rx, ry, rz, vx, vy, vz, true);
    vx += a[0] * dt * 0.5; vy += a[1] * dt * 0.5; vz += a[2] * dt * 0.5;
  }
  return { rel, relV, n, M };
}

// rotation helpers for disk orientation
function rotate(v, inc, node) {
  // tilt about X by inc, then turn about Z by node
  let [x, y, z] = v;
  const ci = Math.cos(inc), si = Math.sin(inc);
  [y, z] = [y * ci - z * si, y * si + z * ci];
  const cn = Math.cos(node), sn = Math.sin(node);
  [x, y] = [x * cn - y * sn, x * sn + y * cn];
  return [x, y, z];
}

export const KIND = { STAR: 0, BULGE: 1, GAS: 2, DUST: 3 };

export class MergerSim {
  /**
   * @param {object} o counts per galaxy: stars, bulge, gas, dust
   */
  constructor({ stars = 16000, bulge = 3000, gas = 3200, dust = 3000, seed = 7 } = {}) {
    this.orbit = buildCoreOrbit();
    const per = stars + bulge + gas + dust;
    const N = (this.N = per * 2);
    this.pos = new Float32Array(N * 3);
    this.vel = new Float32Array(N * 3);
    this.gal = new Uint8Array(N);
    this.kind = new Uint8Array(N);
    this.r0 = new Float32Array(N); // starting radius in its disk (colour, size)
    this.rand = new Float32Array(N); // per-particle random (twinkle, colour jitter)
    this.sf = new Float32Array(N); // star formation (gas only), 0..1
    this.cores = [new Float64Array(3), new Float64Array(3)];
    this.coreV = [new Float64Array(3), new Float64Array(3)];
    this.t = 0;
    this.gasIdx = [];
    const R = rng(seed);
    this._coresAt(0);

    // disk orientations: A nearly in the orbit plane and prograde (long tail),
    // B steeply inclined (a different, twisted tail) - as in Antennae models
    const ORIENT = [
      { inc: 0.32, node: 0.4, arms: 2, pitch: 0.32, phase: 0.0 },
      { inc: 1.05, node: -0.9, arms: 2, pitch: 0.36, phase: 1.7 },
    ];
    let i = 0;
    {
      // laid out kind by kind (both galaxies), so each kind is one contiguous range
      const place = (g, kind, count) => {
        const G = GAL[g], O = ORIENT[g];
        const c = this.cores[g], cv = this.coreV[g];
        for (let k = 0; k < count; k++, i++) {
          let x, y, z, vx, vy, vz;
          if (kind === KIND.BULGE) {
            // a small, round, dense population on randomly tilted circular orbits
            const r = 0.03 + Math.abs(gauss(R)) * 0.1;
            const th = Math.acos(2 * R() - 1), ph = R() * Math.PI * 2;
            const n = [Math.sin(th) * Math.cos(ph), Math.sin(th) * Math.sin(ph), Math.cos(th)];
            // any perpendicular direction for the velocity
            let t1 = Math.abs(n[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
            const p = [n[1] * t1[2] - n[2] * t1[1], n[2] * t1[0] - n[0] * t1[2], n[0] * t1[1] - n[1] * t1[0]];
            const pl = Math.hypot(...p);
            const v = Math.sqrt(this._encl(G, r) / r) * 0.95;
            x = n[0] * r; y = n[1] * r; z = n[2] * r;
            vx = (p[0] / pl) * v; vy = (p[1] / pl) * v; vz = (p[2] / pl) * v;
            this.r0[i] = r;
          } else {
            // disk: exponential profile, laid along logarithmic spiral arms
            const scale = kind === KIND.GAS ? 0.38 : 0.32;
            let r = 0.12 - Math.log(1 - R() * 0.985) * scale;
            r = Math.min(r, 1.35);
            const arm = Math.floor(R() * O.arms);
            const spread = kind === KIND.STAR ? 0.55 : kind === KIND.GAS ? 0.22 : 0.18;
            let ang = O.phase + (arm * 2 * Math.PI) / O.arms + Math.log(r / 0.12) / O.pitch + gauss(R) * spread;
            if (kind === KIND.STAR && R() < 0.35) ang = R() * Math.PI * 2; // smooth disk between the arms
            if (kind === KIND.DUST) ang -= 0.22; // dust lanes on the inner edge of the arms
            if (kind === KIND.DUST) r = Math.max(r, 0.3 + R() * 0.1); // none in the bulge
            const h = (kind === KIND.STAR ? 0.03 : 0.012) * (1 + r);
            x = Math.cos(ang) * r; y = Math.sin(ang) * r; z = gauss(R) * h;
            const v = Math.sqrt(this._encl(G, r) / r);
            vx = -Math.sin(ang) * v; vy = Math.cos(ang) * v; vz = 0;
            const disp = kind === KIND.STAR ? 0.03 : 0.012;
            vx += gauss(R) * disp * v; vy += gauss(R) * disp * v; vz += gauss(R) * disp * 0.5 * v;
            this.r0[i] = r;
          }
          const p = rotate([x, y, z], O.inc, O.node);
          const q = rotate([vx, vy, vz], O.inc, O.node);
          this.pos[i * 3] = c[0] + p[0]; this.pos[i * 3 + 1] = c[1] + p[1]; this.pos[i * 3 + 2] = c[2] + p[2];
          this.vel[i * 3] = cv[0] + q[0]; this.vel[i * 3 + 1] = cv[1] + q[1]; this.vel[i * 3 + 2] = cv[2] + q[2];
          this.gal[i] = g;
          this.kind[i] = kind;
          this.rand[i] = R();
          if (kind === KIND.GAS) this.gasIdx.push(i);
        }
      };
      this.ranges = {};
      for (const [kind, count, name] of [[KIND.BULGE, bulge, 'bulge'], [KIND.STAR, stars, 'star'], [KIND.GAS, gas, 'gas'], [KIND.DUST, dust, 'dust']]) {
        const start = i;
        place(0, kind, count);
        place(1, kind, count);
        this.ranges[name] = { start, count: i - start };
      }
    }
    this.gasIdx = Int32Array.from(this.gasIdx);
    this.dens0 = null;
    this._acc = new Float32Array(N * 3);
    this._computeAcc();
    this._measureGas(true);
    // checkpoints for large jumps backwards (filled as the event plays forward)
    this.checkpoints = new Map();
    this._saveCheckpoint();
  }

  // enclosed mass of a Plummer sphere (for circular speeds)
  _encl(G, r) {
    return (G.m * r * r * r) / Math.pow(r * r + G.a * G.a, 1.5);
  }

  /** Positions/velocities of both cores at sim time t (interpolated table). */
  _coresAt(t) {
    const o = this.orbit;
    const f = Math.min(Math.max(t / CORE_DT, 0), o.n - 2);
    const i = Math.floor(f), u = f - i;
    const M = o.M, m0 = GAL[0].m / M, m1 = GAL[1].m / M;
    for (let k = 0; k < 3; k++) {
      const r = o.rel[i * 3 + k] * (1 - u) + o.rel[(i + 1) * 3 + k] * u;
      const v = o.relV[i * 3 + k] * (1 - u) + o.relV[(i + 1) * 3 + k] * u;
      // centre of mass stays at the origin
      this.cores[0][k] = -r * m1;
      this.cores[1][k] = r * m0;
      this.coreV[0][k] = -v * m1;
      this.coreV[1][k] = v * m0;
    }
  }

  _computeAcc() {
    const { pos, _acc: acc, N } = this;
    const [c0, c1] = this.cores;
    const m0 = GAL[0].m, m1 = GAL[1].m, e0 = GAL[0].a * GAL[0].a, e1 = GAL[1].a * GAL[1].a;
    for (let i = 0; i < N; i++) {
      const k = i * 3;
      const x = pos[k], y = pos[k + 1], z = pos[k + 2];
      let dx = x - c0[0], dy = y - c0[1], dz = z - c0[2];
      let r2 = dx * dx + dy * dy + dz * dz + e0;
      let f = m0 / (r2 * Math.sqrt(r2));
      let ax = -dx * f, ay = -dy * f, az = -dz * f;
      dx = x - c1[0]; dy = y - c1[1]; dz = z - c1[2];
      r2 = dx * dx + dy * dy + dz * dz + e1;
      f = m1 / (r2 * Math.sqrt(r2));
      acc[k] = ax - dx * f;
      acc[k + 1] = ay - dy * f;
      acc[k + 2] = az - dz * f;
    }
  }

  // one leapfrog step (kick-drift-kick), dt may be negative (time-reversible)
  _step(dt) {
    const { pos, vel, _acc: acc, N } = this;
    const h = dt * 0.5, n3 = N * 3;
    for (let k = 0; k < n3; k++) vel[k] += acc[k] * h;
    for (let k = 0; k < n3; k++) pos[k] += vel[k] * dt;
    this.t += dt;
    this._coresAt(this.t);
    this._computeAcc();
    for (let k = 0; k < n3; k++) vel[k] += acc[k] * h;
  }

  _saveCheckpoint() {
    const key = Math.round(this.t / 2) * 2;
    if (Math.abs(this.t - key) > STEP * 0.5 || this.checkpoints.has(key)) return;
    this.checkpoints.set(key, { t: this.t, pos: this.pos.slice(), vel: this.vel.slice() });
  }

  /**
   * Advance (or rewind) to sim time `target`. Returns false if it gave up
   * early (budget), so it can finish over the next frames.
   */
  seek(target, maxSteps = 60) {
    target = Math.min(Math.max(target, 0), T_END);
    // big jumps backwards: restart from the nearest earlier checkpoint
    if (target < this.t - 3) {
      let best = null;
      for (const cp of this.checkpoints.values()) if (cp.t <= target + 1e-6 && (!best || cp.t > best.t)) best = cp;
      if (best) {
        this.pos.set(best.pos);
        this.vel.set(best.vel);
        this.t = best.t;
        this._coresAt(this.t);
        this._computeAcc();
      }
    }
    let steps = 0;
    while (Math.abs(target - this.t) > 1e-6 && steps < maxSteps) {
      const d = target - this.t;
      const dt = Math.sign(d) * Math.min(Math.abs(d), STEP);
      this._step(dt);
      if (dt > 0) this._saveCheckpoint();
      steps++;
    }
    this._measureGas(false);
    return Math.abs(target - this.t) <= 1e-6;
  }

  /** Gas compression -> star formation (visual proxy), from a coarse density grid. */
  _measureGas(init) {
    const G = 40, L = 9, cell = (2 * L) / G;
    const grid = this._grid || (this._grid = new Uint16Array(G * G * G));
    grid.fill(0);
    const { pos, gasIdx } = this;
    const id = (i) => {
      const k = i * 3;
      const x = Math.floor((pos[k] + L) / cell), y = Math.floor((pos[k + 1] + L) / cell), z = Math.floor((pos[k + 2] + L) / cell);
      if (x < 0 || y < 0 || z < 0 || x >= G || y >= G || z >= G) return -1;
      return (z * G + y) * G + x;
    };
    for (let j = 0; j < gasIdx.length; j++) {
      const c = id(gasIdx[j]);
      if (c >= 0) grid[c]++;
    }
    if (init) {
      this.dens0 = new Float32Array(gasIdx.length);
      for (let j = 0; j < gasIdx.length; j++) {
        const c = id(gasIdx[j]);
        this.dens0[j] = Math.max(2, c >= 0 ? grid[c] : 0);
      }
      return;
    }
    // only while the galaxies interact (closer than ~2.6 disk radii, after the
    // first approach) - the quiet disks' own fluctuations don't count
    const sep = this.separation();
    const on = (1 - smooth(1.6, 3.2, sep)) * smooth(7.5, 9.5, this.t) * (1 - 0.55 * smooth(31, 36, this.t));
    for (let j = 0; j < gasIdx.length; j++) {
      const c = id(gasIdx[j]);
      const d = c >= 0 ? grid[c] : 0;
      const ratio = d / this.dens0[j];
      // compressed well beyond its starting density -> a young star cluster lights up
      this.sf[gasIdx[j]] = Math.min(1, Math.max(0, (ratio - 2.0) / 2.5)) * on;
    }
  }

  /** Separation of the two cores (sim units). */
  separation() {
    const [a, b] = this.cores;
    return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
  }
}
