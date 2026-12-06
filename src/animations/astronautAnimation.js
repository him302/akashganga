import * as THREE from 'three';

/*
 * Procedural, environment-dependent motion for the user's astronaut.
 *
 * The astronaut is auto-rigged (components/AstronautRig.js), so motion works
 * on two levels:
 *   body   - whole-body transform: float bob / precession, tumble, walk bob
 *   limbs  - joint rotations through Astronaut.setPose()
 *
 * Modes blend through weights so a world can cross-fade between them:
 *   float   zero gravity: the relaxed "neutral body posture" astronauts drift
 *           into in microgravity (knees and arms float up), limbs slowly
 *           drifting, never in sync
 *   run     a sprint: long strides with a flight phase, driven arms, lean
 *   swim    moving through space: slow reach-and-pull arm strokes, a gentle
 *           flutter kick and a spine wave (on top of float)
 *   tumble  controlled slow rotation about a tilted axis (with float)
 *   walk    a heavy, careful suit gait. The stride is driven by the distance
 *           actually travelled (setBase each frame), so the feet never slide
 *           and the legs settle into a stance when the scroll stops.
 *   (rest)  standing idle with tiny balance corrections
 *
 * Joint convention (model space: +X forward, Z lateral):
 *   rz +  swings a hanging limb forward   (knee flex = rz -, elbow flex = rz +)
 *   rx    abduction: left side outward = +, right side outward = -
 *   ry    twist
 */
const STRIDE_CYCLE = 1.5; // metres per full gait cycle (two steps)
const TAU = Math.PI * 2;

export class AstronautMotion {
  constructor(astronaut) {
    this.astro = astronaut;
    this.root = astronaut.root;
    this.weights = { float: 0, tumble: 0, walk: 0, swim: 0, run: 0 };
    // full-body key poses blended over the procedural result, in order:
    // [{ pose: { bone: [rx, ry, rz] }, weight }]
    this.overlays = [];
    // heel strikes: onStep(side, footBone) fires on each footfall of walk/run
    this.onStep = null;
    // suit physics: the chest/backpack and helmet lag behind vertical motion
    this.spring = { x: 0, v: 0, lastY: null };
    this.basePos = new THREE.Vector3();
    this.baseQuat = new THREE.Quaternion();
    this.tumbleAxis = new THREE.Vector3(0.35, 1, 0.2).normalize();
    this.tumbleRate = 0.12; // rad/s
    this.tumbleAngle = 0;
    this.walkSpeed = 0; // kept for compatibility; the gait follows real travel
    this.phase = 0;
    this.gait = 0; // 0 standing .. 1 full stride (follows actual speed)
    this._last = null;
    // rotation pivot in model space (feet = origin). Floating bodies turn
    // about their centre of mass, walking bodies about the ground contact.
    this.pivot = new THREE.Vector3(0, 0.95, 0);
    this._pv = new THREE.Vector3();
    this._q = new THREE.Quaternion();
    this._e = new THREE.Euler();
    this.pose = {};
  }

  /** Base transform the motion layers are added on top of. */
  setBase(pos, yaw = 0, pitch = 0, roll = 0) {
    this.basePos.copy(pos);
    this.baseQuat.setFromEuler(this._e.set(pitch, yaw, roll, 'YXZ'));
  }

  _limbs(time, dt) {
    const w = this.weights;
    const P = {};
    const add = (n, x, y, z, k) => {
      if (k <= 0) return;
      const r = P[n] || (P[n] = [0, 0, 0]);
      r[0] += x * k; r[1] += y * k; r[2] += z * k;
    };
    const fl = Math.min(1, w.float);
    const sw = Math.min(1, w.swim) * fl;
    const flPose = fl * (1 - sw);
    const wk = Math.min(1, w.walk) * (1 - fl) * this.gait;
    const rn = Math.min(1, w.run) * (1 - fl) * this.gait;
    const idle = Math.max(0, 1 - fl - wk - rn);

    // ---------- standing idle ----------
    if (idle > 0) {
      const b = Math.sin(time * 0.42);
      add('hips', 0, 0, b * 0.012, idle);
      add('chest', 0, Math.sin(time * 0.21) * 0.03, -b * 0.01, idle);
      add('head', 0, Math.sin(time * 0.17 + 1) * 0.08, Math.sin(time * 0.3) * 0.03, idle);
      add('shoulderL', 0.07, 0, 0.03 + Math.sin(time * 0.5) * 0.02, idle);
      add('shoulderR', -0.07, 0, 0.03 + Math.sin(time * 0.5 + 0.7) * 0.02, idle);
      add('elbowL', 0, 0, 0.16, idle);
      add('elbowR', 0, 0, 0.16, idle);
    }

    // ---------- walk ----------
    if (wk > 0) {
      const leg = (s, ph) => {
        const swing = Math.max(0, Math.cos(ph));
        const hip = 0.36 * Math.sin(ph);
        const knee = -(0.08 + 0.8 * Math.pow(swing, 1.5)) ;
        const push = Math.max(0, -Math.sin(ph)) * Math.max(0, Math.cos(ph + 0.6));
        add(`thigh${s}`, 0, 0, hip, wk);
        add(`knee${s}`, 0, 0, knee, wk);
        add(`foot${s}`, 0, 0, -(hip + knee) * 0.75 - push * 0.45, wk);
      };
      const ph = this.phase;
      leg('L', ph);
      leg('R', ph + Math.PI);
      // arms counter-swing (left arm with the right leg), elbows slightly bent
      add('shoulderL', 0.09, 0, -0.24 * Math.sin(ph), wk);
      add('shoulderR', -0.09, 0, 0.24 * Math.sin(ph), wk);
      add('elbowL', 0, 0, 0.28 + 0.12 * Math.max(0, Math.sin(ph + Math.PI)), wk);
      add('elbowR', 0, 0, 0.28 + 0.12 * Math.max(0, Math.sin(ph)), wk);
      // pelvis twists with the legs, the chest counter-rotates, slight lean
      add('hips', 0.035 * Math.cos(ph * 2), 0.07 * Math.sin(ph), 0, wk);
      add('spine', 0, -0.04 * Math.sin(ph), -0.05, wk);
      add('chest', 0, -0.06 * Math.sin(ph), -0.02, wk);
      add('head', 0, 0.05 * Math.sin(ph), 0.04, wk);
    }

    // ---------- run ----------
    if (rn > 0) {
      const ph = this.phase;
      const leg = (s, a) => {
        const swing = Math.max(0, Math.cos(a));
        const hip = 0.08 + 0.55 * Math.sin(a);
        const knee = -(0.25 + 1.2 * Math.pow(swing, 1.2));
        const push = Math.max(0, -Math.sin(a)) * Math.max(0, Math.cos(a + 0.5));
        add(`thigh${s}`, 0, 0, hip, rn);
        add(`knee${s}`, 0, 0, knee, rn);
        add(`foot${s}`, 0, 0, -(hip + knee) * 0.6 - push * 0.6, rn);
      };
      leg('L', ph);
      leg('R', ph + Math.PI);
      // driven arms, elbows bent ~90 degrees, kept a little away from the suit
      add('shoulderL', 0.12, 0, -0.34 * Math.sin(ph), rn);
      add('shoulderR', -0.12, 0, 0.34 * Math.sin(ph), rn);
      add('elbowL', 0, 0, 1.0 + 0.2 * Math.max(0, -Math.sin(ph)), rn);
      add('elbowR', 0, 0, 1.0 + 0.2 * Math.max(0, Math.sin(ph)), rn);
      add('hips', 0, 0.11 * Math.sin(ph), 0, rn);
      add('spine', 0, -0.05 * Math.sin(ph), -0.12, rn);
      add('chest', 0, -0.08 * Math.sin(ph), -0.04, rn);
      add('head', 0, 0.06 * Math.sin(ph), 0.12, rn);
    }

    // ---------- swimming through space ----------
    if (sw > 0) {
      const t = time * 1.45; // one stroke every ~4.3 s
      const arm = (s, sgn, lag) => {
        const a = t - lag;
        // reach forward & up, then sweep down and back along the body
        add(`shoulder${s}`, sgn * (0.1 + 0.06 * Math.cos(a)), 0, 0.3 + 0.28 * Math.sin(a), sw);
        add(`elbow${s}`, 0, 0, 0.4 - 0.2 * Math.sin(a), sw);
        add(`hand${s}`, 0, 0, 0.2 * Math.cos(a), sw);
      };
      arm('L', 1, 0);
      arm('R', -1, 0.35);
      const kick = (s, o) => {
        const k = t * 1.6 + o;
        add(`thigh${s}`, 0, 0, 0.22 + 0.2 * Math.sin(k), sw);
        add(`knee${s}`, 0, 0, -0.45 - 0.35 * Math.max(0, Math.cos(k)), sw);
        add(`foot${s}`, 0, 0, -0.35 + 0.15 * Math.sin(k - 0.6), sw);
      };
      kick('L', 0);
      kick('R', Math.PI);
      add('spine', 0, 0.04 * Math.sin(t), -0.06 + 0.07 * Math.sin(t - 0.9), sw);
      add('chest', 0, -0.04 * Math.sin(t), 0.05 * Math.sin(t - 0.5), sw);
      add('head', 0, 0.06 * Math.sin(t * 0.5), 0.12 + 0.05 * Math.sin(t - 1.2), sw);
    }

    // ---------- weightless neutral posture ----------
    if (flPose > 0) {
      const d = (a, f, o) => Math.sin(time * f + o) * a; // slow independent drift
      add('spine', d(0.03, 0.21, 1), d(0.04, 0.13, 2), -0.08 + d(0.04, 0.17, 0), flPose);
      add('chest', 0, d(0.05, 0.11, 4), -0.04, flPose);
      add('head', d(0.05, 0.19, 3), d(0.15, 0.09, 1), -0.12 + d(0.06, 0.23, 2), flPose);
      add('thighL', 0.06 + d(0.05, 0.16, 0), 0, 0.5 + d(0.12, 0.19, 0.5), flPose);
      add('thighR', -0.05 + d(0.05, 0.14, 2), 0, 0.42 + d(0.12, 0.17, 2.4), flPose);
      add('kneeL', 0, 0, -0.85 + d(0.15, 0.23, 1.1), flPose);
      add('kneeR', 0, 0, -0.7 + d(0.15, 0.21, 3.3), flPose);
      add('footL', 0, 0, -0.2 + d(0.08, 0.3, 0.2), flPose);
      add('footR', 0, 0, -0.25 + d(0.08, 0.27, 1.9), flPose);
      add('shoulderL', 0.3 + d(0.08, 0.18, 0.3), d(0.1, 0.12, 1), 0.38 + d(0.14, 0.15, 0.9), flPose);
      add('shoulderR', -0.26 + d(0.08, 0.16, 2.2), d(0.1, 0.14, 3), 0.3 + d(0.14, 0.13, 2.8), flPose);
      add('elbowL', 0, 0, 0.7 + d(0.18, 0.22, 1.7), flPose);
      add('elbowR', 0, 0, 0.62 + d(0.18, 0.2, 0.4), flPose);
      add('handL', d(0.15, 0.31, 0), 0, 0.15 + d(0.12, 0.27, 1), flPose);
      add('handR', d(0.15, 0.29, 2), 0, 0.12 + d(0.12, 0.25, 3), flPose);
    }
    // ---------- key-pose overlays (crouch, launch, ...) ----------
    for (const { pose, weight } of this.overlays) {
      if (!(weight > 0)) continue;
      const k = Math.min(1, weight);
      for (const n of new Set([...Object.keys(P), ...Object.keys(pose)])) {
        const a = P[n] || [0, 0, 0], b = pose[n] || [0, 0, 0];
        P[n] = [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k];
      }
    }
    // secondary motion: backpack/chest and helmet settle after each bounce
    const sx = this.spring.x;
    if (sx) {
      (P.chest || (P.chest = [0, 0, 0]))[2] += sx * 0.6;
      (P.head || (P.head = [0, 0, 0]))[2] += sx * 1.2;
      (P.shoulderL || (P.shoulderL = [0, 0, 0]))[0] += Math.abs(sx) * 0.5;
      (P.shoulderR || (P.shoulderR = [0, 0, 0]))[0] -= Math.abs(sx) * 0.5;
    }
    this.pose = P;
    this.astro.setPose(P);
  }

  update(time, dt) {
    const w = this.weights;
    const r = this.root;

    // ---- gait follows the distance actually travelled ----
    if (this._last) {
      const dx = this.basePos.x - this._last.x, dz = this.basePos.z - this._last.z;
      const dist = Math.hypot(dx, dz);
      const running = w.run > 0;
      const cycle = running ? 2.6 : STRIDE_CYCLE;
      const maxCadence = running ? 2.9 : 1.2; // cycles/s: fast scrolling never turns into a blur of legs
      const before = this.phase;
      const adv = Math.min(dist / cycle, maxCadence * dt) * TAU;
      this.phase = (this.phase + adv) % TAU;
      // footfalls: just after each hip reaches its forward extreme
      if (this.onStep && adv > 0 && this.gait > 0.3) {
        for (const [side, at] of [['L', Math.PI / 2 + 0.3], ['R', Math.PI * 1.5 + 0.3]]) {
          const a = (at - before + TAU) % TAU;
          if (a > 0 && a <= adv) this.onStep(side, this.astro.bones[`foot${side}`]);
        }
      }
      const speed = dt > 0 ? dist / dt : 0;
      const target = w.walk > 0 || running ? THREE.MathUtils.clamp(speed / (running ? 1.2 : 0.35), 0, 1) : 0;
      this.gait += (target - this.gait) * (1 - Math.exp(-dt * (target > this.gait ? 8 : 3)));
    } else this._last = new THREE.Vector3();
    this._last.copy(this.basePos);

    r.position.copy(this.basePos);
    r.quaternion.copy(this.baseQuat);

    if (w.float > 0) {
      const f = w.float;
      r.position.y += Math.sin(time * 0.55) * 0.07 * f;
      r.position.x += Math.sin(time * 0.31 + 1.0) * 0.05 * f;
      this._e.set(Math.sin(time * 0.23) * 0.16 * f, Math.sin(time * 0.17 + 0.5) * 0.12 * f, Math.sin(time * 0.29 + 2.0) * 0.14 * f);
      r.quaternion.multiply(this._q.setFromEuler(this._e));
    }
    if (w.tumble > 0) {
      this.tumbleAngle += dt * this.tumbleRate * w.tumble;
      r.quaternion.multiply(this._q.setFromAxisAngle(this.tumbleAxis, this.tumbleAngle));
    }
    if (w.swim > 0 && w.float > 0) {
      const t = time * 1.45;
      // each arm pull gives a small surge along the body's forward (+X) axis
      this._pv.set(1, 0, 0).applyQuaternion(r.quaternion);
      r.position.addScaledVector(this._pv, Math.sin(t - 1.2) * 0.04 * w.swim);
    }
    const kr = Math.min(1, w.run) * this.gait;
    if (kr > 0) {
      // running bob: highest in the flight phase (legs apart), lowest mid-stance
      r.position.y += (Math.pow(Math.sin(this.phase), 2) * 0.07 - 0.03) * kr;
    }
    const k = Math.min(1, w.walk) * this.gait;
    if (k > 0) {
      // body is highest when the legs pass each other, lowest at heel strike
      r.position.y += (Math.cos(this.phase * 2) * 0.022 - 0.012) * k;
    }
    // rotate about the pivot instead of the feet
    this._pv.copy(this.pivot).applyQuaternion(r.quaternion);
    r.position.add(this.pivot).sub(this._pv);

    // ---- suit physics: damped spring driven by vertical acceleration ----
    const sp = this.spring;
    if (sp.lastY !== null && dt > 0) {
      const vy = (r.position.y - sp.lastY) / dt;
      sp.target = THREE.MathUtils.clamp(-(vy - (sp.lastVy ?? vy)) * 0.012, -0.12, 0.12);
      sp.lastVy = vy;
      const k = 140, c = 9;
      sp.v += ((sp.target - sp.x) * k - sp.v * c) * dt;
      sp.x += sp.v * dt;
    }
    sp.lastY = r.position.y;

    this._limbs(time, dt);
    this.astro.update(time, dt);
  }
}
