import * as THREE from 'three';
import { neutral } from './floatPose.js';

/*
 * Full-body performance for the opening film (run -> jump -> weightlessness
 * -> the pull of a black hole), on the astronaut's procedural skeleton.
 *
 * Everything here is a function of
 *   - the film clock `ft` (driven by the scroll, so it runs backwards too),
 *   - the distance travelled on the road (drives the gait: no foot sliding),
 *   - the stage weights from the master timeline (run, intensity, prep,
 *     takeoff, air, float, pull ...).
 * No hidden time-based state accumulates, so scrolling up replays the
 * motion in reverse and never jumps.
 *
 * Joints (model space: +X forward, +Y up, Z lateral, L = -Z):
 *   rz +  swings a limb forward; knee flex = rz -, elbow flex = rz +;
 *         spine rz - leans the torso forward, head rz + lifts the gaze
 *   rx    abduction: left outward = +, right outward = -
 *   ry    twist (+ turns the front toward -Z, i.e. to his left)
 * The rig has a single wrist bone per hand: the fingers are fused into the
 * glove mesh, so hands are animated at the wrist only.
 */
const TAU = Math.PI * 2;
const LEG = 0.9; // hip-to-sole length (m): stride amplitude that keeps the stance foot planted

const sm = (a, b, x) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
const hash = (n) => {
  const s = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return s - Math.floor(s);
};

export class AstronautPerformance {
  constructor(astro) {
    this.astro = astro;
    this.root = astro.root;
    this.phase = 0; // gait phase (left leg at phase, right at phase + PI)
    this.onStep = null; // (side, footBone) on each forward heel strike
    this.spring = { x: 0, v: 0, lastY: null, lastVy: 0 };
    this._q = new THREE.Quaternion();
    this._q2 = new THREE.Quaternion();
    this._e = new THREE.Euler();
    this._v = new THREE.Vector3();
    this._w = new THREE.Vector3();
    this._m = new THREE.Matrix4();
    this.pivot = new THREE.Vector3(0, 1.0, 0); // centre of mass (hips) in metres
    this.contact = 0; // ground-contact correction (m), exposed for the camera bob

    // sole height under the ankle joint in the rest pose
    astro.setPose({});
    this.root.position.set(0, 0, 0);
    this.root.quaternion.identity();
    this.root.updateMatrixWorld(true);
    this.ankleRest = Math.min(this._ankleY('L'), this._ankleY('R'));
  }

  _ankleY(s) {
    return this.astro.bones[`foot${s}`].getWorldPosition(this._w).y;
  }

  /**
   * @param o.pos       base position (feet) in world space
   * @param o.heading   travel heading (rad, 0 = -Z)
   * @param o.dTravel   metres travelled this frame along the road (signed)
   * @param o.ft        film time (s)
   * @param o.dft       film time step (signed)
   * @param o.S         stage state from the master timeline
   * @param o.lookAt    optional world point the head is drawn to (planets)
   * @param o.realTime  wall clock, for breathing only
   */
  update({ pos, heading, dTravel, ft, dft, S, lookAt, realTime, realDt }) {
    const I = S.intensity; // 0 jog .. 1 sprint
    const ground = S.ground; // 1 while the feet are meant to touch the road
    const run = S.run * ground;

    // ---------------- gait phase follows real distance ----------------
    const cycle = 2.25 + 0.85 * I; // metres per stride cycle: longer strides as he speeds up
    const before = this.phase;
    const adv = (dTravel / cycle) * TAU * (run > 0.02 ? 1 : 0);
    this.phase = (((this.phase + adv) % TAU) + TAU) % TAU;
    if (this.onStep && adv > 0 && run > 0.4) {
      for (const [side, at] of [['L', Math.PI / 2 + 0.25], ['R', Math.PI * 1.5 + 0.25]]) {
        const a = (at - before + TAU) % TAU;
        if (a > 0 && a <= adv) this.onStep(side, this.astro.bones[`foot${side}`]);
      }
    }

    // ---------------- layered pose ----------------
    const P = {};
    const set = (n, x, y, z, k = 1) => {
      const r = P[n] || (P[n] = [0, 0, 0]);
      r[0] += x * k; r[1] += y * k; r[2] += z * k;
    };
    const blendTo = (pose, k) => {
      if (k <= 0) return;
      for (const n of new Set([...Object.keys(P), ...Object.keys(pose)])) {
        const a = P[n] || [0, 0, 0], b = pose[n] || [0, 0, 0];
        P[n] = [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k];
      }
    };

    // standing: weight settled, arms relaxed, tiny balance shifts
    const stand = 1 - Math.min(1, run);
    if (stand > 0) {
      const b = Math.sin(ft * 0.5);
      set('hips', 0, 0, b * 0.01, stand);
      set('spine', 0, 0, -0.03, stand);
      set('head', 0, Math.sin(ft * 0.23) * 0.06, 0.03, stand);
      set('shoulderL', 0.08, 0, 0.04, stand);
      set('shoulderR', -0.08, 0, 0.04, stand);
      set('elbowL', 0, 0, 0.22, stand);
      set('elbowR', 0, 0, 0.22, stand);
      set('handL', 0.05, 0, 0.16, stand);
      set('handR', -0.05, 0, 0.16, stand);
      set('thighL', 0, 0, 0.03, stand);
      set('kneeL', 0, 0, -0.06, stand);
      set('footL', 0, 0, 0.03, stand);
      set('kneeR', 0, 0, -0.04, stand);
    }

    // running: athletic, alternating, weighted
    if (run > 0) {
      const ph = this.phase;
      const hipA = cycle / (TAU * LEG) * 1.05; // stride amplitude that matches the ground speed
      const leg = (s, a) => {
        const hip = 0.1 + hipA * Math.sin(a);
        const swing = Math.max(0, Math.cos(a)); // leg travelling forward
        const stance = Math.max(0, -Math.cos(a)); // foot on the ground, travelling back
        const knee = -(0.14 + 0.32 * stance + (0.85 + 0.75 * I) * Math.pow(swing, 1.25));
        const push = Math.max(0, -Math.sin(a)) * stance; // toe-off behind the body
        const flat = sm(0.0, 0.5, stance); // sole parallel to the road while loaded
        const foot = -(hip + knee) * (0.45 + 0.55 * flat) + 0.22 * swing - 0.75 * push * (1 - flat * 0.5);
        set(`thigh${s}`, 0, 0, hip, run);
        set(`knee${s}`, 0, 0, knee, run);
        set(`foot${s}`, 0, 0, foot, run);
      };
      leg('L', ph);
      leg('R', ph + Math.PI);
      // arms: opposite to the legs (right leg forward -> left arm forward), lagging a touch
      const pa = ph - 0.18;
      const armA = 0.34 + 0.24 * I;
      set('shoulderL', 0.11 + 0.03 * Math.cos(2 * pa), 0.06 * Math.sin(pa), -armA * Math.sin(pa), run);
      set('shoulderR', -0.11 - 0.03 * Math.cos(2 * pa), 0.06 * Math.sin(pa), armA * Math.sin(pa), run);
      set('elbowL', 0, 0, 1.12 + 0.18 * I + 0.25 * Math.max(0, -Math.sin(pa)), run);
      set('elbowR', 0, 0, 1.12 + 0.18 * I + 0.25 * Math.max(0, Math.sin(pa)), run);
      // relaxed hands: soft wrist flex with follow-through
      set('handL', 0.06, 0, 0.2 + 0.12 * Math.sin(pa - 0.7), run);
      set('handR', -0.06, 0, 0.2 - 0.12 * Math.sin(pa - 0.7), run);
      // pelvis rotates with the legs, chest counter-rotates; pelvis drops on the swing side
      const hy = -0.12 * Math.sin(ph), cy = 0.2 * (0.7 + 0.3 * I) * Math.sin(ph);
      const lean = -(0.07 + 0.2 * I) - 0.1 * S.accel;
      set('hips', 0.045 * Math.cos(2 * ph), hy, 0, run);
      set('spine', 0, 0, lean * 0.6, run);
      set('chest', 0, cy, lean * 0.4 - 0.02 * Math.cos(2 * ph), run);
      // the head stays level and pointed down the road
      set('head', 0, -(hy + cy) * 0.9, -lean * 0.85 + 0.02, run);
    }

    // ---- the jump: preparation -> explosive takeoff -> airborne ----
    blendTo(PREP, S.prep);
    blendTo(TAKEOFF, S.takeoff);
    blendTo(AIR, S.air);

    // ---- powered flight: streamlined, pushed by the backpack, buffeted by the air ----
    const tp = S.thrustPose || 0;
    if (tp > 0) {
      const buf = (f, o) => Math.sin(ft * f + o) * Math.sin(ft * f * 0.37 + o * 2.0);
      const b = (S.thrust || 0) * 0.035;
      blendTo(THRUST, tp);
      set('chest', buf(9, 0) * b * 0.5, buf(7, 1) * b, buf(11, 2) * b, tp);
      set('head', 0, buf(6, 3) * b, buf(8, 4) * b, tp);
      set('shoulderL', buf(13, 5) * b * 2, 0, buf(10, 6) * b * 2.5, tp);
      set('shoulderR', buf(12, 7) * b * 2, 0, buf(9, 8) * b * 2.5, tp);
      set('thighL', 0, 0, buf(8, 9) * b * 2, tp);
      set('thighR', 0, 0, buf(7.5, 10) * b * 2, tp);
    }

    // ---- weightlessness ----
    const fl = S.float;
    if (fl > 0) blendTo(this._floatPose(ft, S), fl);

    // ---- the pull of the black hole: no gravity to fight, so the body lets go ----
    // into the relaxed neutral posture, limbs drifting freely as he is drawn in
    if (S.pull > 0) blendTo(neutral(ft), Math.min(1, S.pull * 1.2));

    // ---------------- root: heading, lean, weightless rotations ----------------
    const r = this.root;
    let lean = S.bodyLean; // whole-body pitch (negative = head forward)
    let spin = 0, side = 0;
    const off = this._v.set(0, 0, 0);
    if (fl > 0) {
      // slow, bounded rotation about the long axis; a gentle sideways drift
      // nothing holds him: a slow, free tumble about every axis (bounded, so he stays in frame)
      spin = (0.42 * Math.sin(ft * 0.11 + 0.4) + 0.18 * Math.sin(ft * 0.047 + 2.0)) * fl * (1 - 0.55 * S.pull);
      side = (0.2 * Math.sin(ft * 0.083 + 1.3) + 0.06 * Math.sin(ft * 0.21)) * fl;
      lean += (0.22 * Math.sin(ft * 0.067 + 0.5) + 0.07 * Math.sin(ft * 0.19 + 2.2)) * fl * (1 - S.pull);
      // occasional small body corrections, as if navigating
      const c = this._correction(ft);
      lean += c.pitch * fl * (1 - S.pull);
      side += c.roll * fl * (1 - S.pull);
      // drawn in, he still turns slowly about every axis: nothing damps it
      side += (0.24 * Math.sin(ft * 0.061 + 0.7) + 0.08 * Math.sin(ft * 0.17)) * S.pull;
      lean += 0.12 * Math.sin(ft * 0.052 + 1.9) * S.pull;
      off.set(0.5 * Math.sin(ft * 0.083), 0.32 * Math.sin(ft * 0.1 + 0.6) + 0.08 * Math.sin(ft * 0.27), 0).multiplyScalar(fl * (1 - 0.6 * S.pull));
    }
    const yaw = Math.PI / 2 + heading;
    r.quaternion.setFromAxisAngle(UP, yaw);
    r.quaternion.multiply(this._q.setFromAxisAngle(Z, lean));
    r.quaternion.multiply(this._q.setFromAxisAngle(Y, spin));
    r.quaternion.multiply(this._q.setFromAxisAngle(X, side));
    // drift is in the travel frame (sideways / up)
    const right = this._w.set(Math.cos(heading), 0, -Math.sin(heading));
    r.position.copy(pos).addScaledVector(right, off.x);
    r.position.y += off.y;
    // weightless bodies turn about their centre of mass, runners about the feet
    const pv = fl > 0 || S.air > 0 || tp > 0 ? 1 : 0;
    if (pv) {
      const k = Math.max(fl, S.air, tp);
      const p0 = this._w.copy(this.pivot).applyQuaternion(r.quaternion);
      r.position.addScaledVector(this.pivot, k).addScaledVector(p0, -k);
    }

    // head drawn toward something worth looking at (a planet), with a slow look-around
    if (fl > 0 && lookAt) {
      r.updateMatrixWorld(true);
      const local = this._v.copy(lookAt).sub(r.position).applyQuaternion(this._q2.copy(r.quaternion).invert());
      const ty = THREE.MathUtils.clamp(Math.atan2(-local.z, local.x), -0.7, 0.7);
      const tp = THREE.MathUtils.clamp(Math.atan2(local.y, Math.hypot(local.x, local.z)), -0.35, 0.45);
      const look = S.look * fl * (1 - S.pull);
      const h = P.head || (P.head = [0, 0, 0]);
      h[1] += ty * look * 0.75;
      h[2] += tp * look * 0.6;
    }

    // ---- suit physics: chest/backpack and helmet lag vertical acceleration ----
    const sp = this.spring;
    const sdt = Math.min(Math.abs(dft), 0.05);
    if (sp.lastY !== null && sdt > 0) {
      const vy = (r.position.y - sp.lastY) / sdt;
      const target = THREE.MathUtils.clamp(-(vy - sp.lastVy) * 0.01, -0.1, 0.1);
      sp.lastVy = vy;
      sp.v += ((target - sp.x) * 150 - sp.v * 10) * sdt;
      sp.x += sp.v * sdt;
    }
    sp.lastY = r.position.y;
    if (sp.x) {
      (P.chest || (P.chest = [0, 0, 0]))[2] += sp.x * 0.5;
      (P.head || (P.head = [0, 0, 0]))[2] += sp.x * 1.0;
    }

    this.astro.setPose(P);

    // ---- feet on the road: the stance boot carries the body ----
    this.contact = 0;
    if (ground > 0) {
      r.updateMatrixWorld(true);
      const low = Math.min(this._ankleY('L'), this._ankleY('R')) - pos.y;
      const flight = run * Math.max(0, Math.sin(2 * this.phase - 0.9)) * (0.025 + 0.03 * I);
      this.contact = (this.ankleRest - low) * ground + flight;
      r.position.y += this.contact;
    }

    this.astro.update(realTime, realDt);
  }

  /**
   * Weightless: the relaxed neutral body posture of microgravity (arms float
   * up to chest height, hips and knees half bent), limbs drifting
   * independently, never in sync, and reacting to small corrections.
   */
  _floatPose(t, S) {
    const c = this._correction(t);
    const jolt = c.jolt;
    const P = neutral(t, 1.25);
    // navigation corrections make the limbs react
    P.shoulderL[2] += jolt * 0.18;
    P.shoulderR[2] -= jolt * 0.14;
    P.thighL[2] -= jolt * 0.08;
    P.thighR[2] += jolt * 0.1;
    return P;
  }

  /**
   * Occasional navigation corrections: a small deliberate shift every few
   * seconds, deterministic in film time (so it replays in reverse).
   */
  _correction(t) {
    const period = 5.2;
    const k = Math.floor(t / period);
    let pitch = 0, roll = 0, jolt = 0;
    for (const i of [k - 1, k, k + 1]) {
      const at = i * period + hash(i) * 2.0;
      const x = (t - at) / 0.9;
      const bump = Math.exp(-x * x);
      const dir = hash(i + 7.3) * 2 - 1;
      pitch += bump * 0.07 * dir;
      roll += bump * 0.05 * (hash(i + 3.1) * 2 - 1);
      jolt += -2 * x * bump * 0.5 * Math.sign(dir || 1); // limbs react to the change
    }
    return { pitch, roll, jolt };
  }
}

const UP = new THREE.Vector3(0, 1, 0);
const X = new THREE.Vector3(1, 0, 0);
const Y = new THREE.Vector3(0, 1, 0);
const Z = new THREE.Vector3(0, 0, 1);

// A. preparation: plant the left foot, sink the hips, chest forward, arms back
const PREP = {
  hips: [0, 0.05, 0],
  thighL: [0.02, 0, 0.5], kneeL: [0, 0, -1.0], footL: [0, 0, 0.48],
  thighR: [-0.02, 0, -0.28], kneeR: [0, 0, -0.62], footR: [0, 0, -0.25],
  spine: [0, 0, -0.34], chest: [0, 0, -0.1], head: [0, 0, 0.38],
  shoulderL: [0.15, 0, -0.62], shoulderR: [-0.15, 0, -0.58],
  elbowL: [0, 0, 0.42], elbowR: [0, 0, 0.46], handL: [0.05, 0, 0.12], handR: [-0.05, 0, 0.12],
};
// B. explosive takeoff: legs extend, toes drive, arms swing forward and up, chest rises
const TAKEOFF = {
  thighL: [0.02, 0, 0.12], kneeL: [0, 0, -0.08], footL: [0, 0, -0.6],
  thighR: [-0.02, 0, 0.7], kneeR: [0, 0, -1.05], footR: [0, 0, 0.1],
  spine: [0, 0, -0.06], chest: [0, 0, 0.04], head: [0, 0, 0.2],
  shoulderL: [0.13, 0, 0.58], shoulderR: [-0.13, 0, 0.54],
  elbowL: [0, 0, 0.95], elbowR: [0, 0, 0.9], handL: [0.04, 0, 0.12], handR: [-0.04, 0, 0.12],
};
// D. powered flight: legs trail together, arms swept back along the body, gaze up the flight path
const THRUST = {
  hips: [0, 0, 0.02],
  thighL: [0.03, 0, -0.1], kneeL: [0, 0, -0.34], footL: [0, 0, -0.5],
  thighR: [-0.03, 0, -0.18], kneeR: [0, 0, -0.24], footR: [0, 0, -0.46],
  spine: [0, 0, 0.04], chest: [0, 0, 0.05], head: [0, 0, 0.42],
  shoulderL: [0.24, 0, -0.32], shoulderR: [-0.24, 0, -0.28],
  elbowL: [0, 0, 0.36], elbowR: [0, 0, 0.3], handL: [0.12, 0, 0.06], handR: [-0.12, 0, 0.06],
};
// C. airborne: legs relax with soft knees, arms begin to open
const AIR = {
  thighL: [0.04, 0, 0.32], kneeL: [0, 0, -0.55], footL: [0, 0, -0.32],
  thighR: [-0.04, 0, 0.14], kneeR: [0, 0, -0.72], footR: [0, 0, -0.42],
  spine: [0, 0, -0.04], chest: [0, 0, 0.02], head: [0, 0, 0.1],
  shoulderL: [0.3, 0.05, 0.38], shoulderR: [-0.3, -0.05, 0.34],
  elbowL: [0, 0, 0.45], elbowR: [0, 0, 0.42], handL: [0.08, 0, 0.16], handR: [-0.08, 0, 0.14],
};
