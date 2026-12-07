import * as THREE from 'three';

/*
 * The arrival on Titan, a pure function of the world's scroll progress p
 * (so it can be scrubbed back and forth like the rest of the journey):
 *
 *   ORBIT      weightless high above the moon, Jupiter behind him; the
 *              moon's gravity takes hold and turns him toward the surface
 *   ENTRY      down through the atmosphere, the sky turning from black to blue
 *   FREEFALL   belly-down over the valley, arms and legs spread
 *   SLOW MO    seen from straight above: time slows, he rolls onto his
 *              back, weightless again for a moment, and settles in the grass
 *   WAKE       he lies still, comes round, sits up, gets to his feet
 *   WALK       ...and the scroll walks him on through the valley
 */

const ss = THREE.MathUtils.smoothstep;
const lerp = THREE.MathUtils.lerp;

export const FALL = {
  start: -0.1, //  in orbit (the transition into this world)
  pull: 0.05, //   gravity takes hold
  entry: 0.1, //   into the atmosphere
  free: 0.15, //   freefall over the valley
  slow: 0.21, //   time slows, a few metres up
  touch: 0.31, //  lying in the grass
  wake: 0.34, //   comes round
  sit: 0.38, //    sitting up
  stand: 0.46, //  standing, ready to walk
};
// altitude keys (m): log-interpolated, so the descent reads as steady
const ALT = [
  [FALL.start, 150000],
  [FALL.entry, 9000],
  [FALL.free, 600],
  [FALL.slow, 7],
];
// heading of the walk at its start; he lands facing it after sitting up
export const WALK_HEADING = 0.47;
const Y0 = WALK_HEADING - Math.PI; // yaw while falling: head first, so he sits up facing the walk
export const HEAD_DIR = new THREE.Vector3(Math.cos(Y0), 0, -Math.sin(Y0)); // where his head points while horizontal
export const SIDE_DIR = new THREE.Vector3(HEAD_DIR.z, 0, -HEAD_DIR.x);

// Joint convention (model space +X forward, Z lateral):
//   rz + swings a hanging limb forward, rx abducts (left +), ry twists.
export const SKYDIVE = {
  hips: [0, 0, 0.08],
  spine: [0, 0, 0.16],
  chest: [0, 0, 0.1],
  head: [0, 0, 0.45],
  shoulderL: [1.35, -1.5, 0.15],
  shoulderR: [-1.35, 1.5, 0.15],
  elbowL: [0, 0, 1.25],
  elbowR: [0, 0, 1.25],
  handL: [0, 0, 0.2],
  handR: [0, 0, 0.2],
  thighL: [0.32, 0, -0.22],
  thighR: [-0.32, 0, -0.22],
  kneeL: [0, 0, -1.25],
  kneeR: [0, 0, -1.25],
  footL: [0, 0, 0.35],
  footR: [0, 0, 0.35],
};
// on his back in the grass, out cold: arms flung out, head fallen to one side
export const LIE = {
  head: [0, 0.55, 0.05],
  shoulderL: [1.15, 0, 0.25],
  shoulderR: [-1.05, 0, 0.1],
  elbowL: [0, 0, 0.35],
  elbowR: [0, 0, 0.2],
  handL: [0, 0, 0.2],
  handR: [0, 0, 0.3],
  thighL: [0.16, 0, 0.06],
  thighR: [-0.12, 0, 0.18],
  kneeL: [0, 0, -0.12],
  kneeR: [0, 0, -0.35],
  footL: [0, 0, -0.5],
  footR: [0, 0, -0.45],
};
// sitting up, legs out in front, propped on his hands
export const SIT = {
  spine: [0, 0, -0.12],
  chest: [0, 0, -0.06],
  head: [0, 0.12, 0.05],
  thighL: [0.12, 0, 1.45],
  thighR: [-0.1, 0, 1.4],
  kneeL: [0, 0, -0.35],
  kneeR: [0, 0, -0.6],
  footL: [0, 0, -0.3],
  footR: [0, 0, -0.15],
  shoulderL: [0.3, 0, -0.45],
  shoulderR: [-0.3, 0, -0.45],
  elbowL: [0, 0, 0.1],
  elbowR: [0, 0, 0.1],
  handL: [0, 0, -0.6],
  handR: [0, 0, -0.6],
};
// gathering his feet under him to stand
export const SQUAT = {
  spine: [0, 0, -0.38],
  chest: [0, 0, -0.12],
  head: [0, 0, 0.35],
  thighL: [0.18, 0, 1.75],
  thighR: [-0.14, 0, 1.55],
  kneeL: [0, 0, -2.05],
  kneeR: [0, 0, -1.8],
  footL: [0, 0, 0.3],
  footR: [0, 0, 0.25],
  shoulderL: [0.25, 0, 0.55],
  shoulderR: [-0.25, 0, 0.75],
  elbowL: [0, 0, 0.5],
  elbowR: [0, 0, 0.4],
};

function altitude(p) {
  if (p <= ALT[0][0]) return ALT[0][1];
  for (let i = 0; i < ALT.length - 1; i++) {
    const [p0, h0] = ALT[i], [p1, h1] = ALT[i + 1];
    if (p <= p1) {
      const t = (p - p0) / (p1 - p0);
      return Math.exp(lerp(Math.log(h0), Math.log(h1), t));
    }
  }
  // slow motion: the last metres take a long time, easing into the grass
  const t = THREE.MathUtils.clamp((p - FALL.slow) / (FALL.touch - FALL.slow), 0, 1);
  return ALT[ALT.length - 1][1] * Math.pow(1 - t, 1.4);
}

/**
 * State at progress p. offset: from the landing spot to his base point
 * (hips), plus orientation as YXZ Euler (yaw, pitch, roll), pose weights,
 * how far the hips sink, how slow time runs, and the grass shockwave.
 */
export function fallState(p, out = { offset: new THREE.Vector3() }) {
  const F = FALL;
  const h = altitude(p);
  out.height = h;
  // he comes in head first along HEAD_DIR; the drift only shows in the last few hundred metres
  const drift = Math.min(h, 600) / 600;
  out.offset.copy(HEAD_DIR).multiplyScalar(-26 * drift).setY(h);

  // weightless in orbit, then again for a moment as time slows near the ground
  out.float = (1 - ss(p, F.pull, F.entry + 0.03)) + ss(p, F.slow + 0.01, F.slow + 0.05) * (1 - ss(p, F.touch - 0.05, F.touch - 0.01)) * 0.85;
  out.sky = ss(p, F.pull + 0.02, F.entry + 0.04) * (1 - ss(p, F.slow, F.slow + 0.05));
  out.lie = ss(p, F.touch - 0.05, F.touch) * (1 - ss(p, F.wake + 0.01, F.sit));
  out.sit = ss(p, F.wake + 0.01, F.sit) * (1 - ss(p, F.sit + 0.01, F.sit + 0.04));
  out.squat = ss(p, F.sit + 0.01, F.sit + 0.04) * (1 - ss(p, F.stand - 0.045, F.stand));
  out.wakeHead = ss(p, F.wake - 0.01, F.wake + 0.015); // head rolls back to centre as he comes round

  // orientation: pulled from the drifting float into belly-down, then (slow mo)
  // a roll about his long axis onto his back; after that the same pose is
  // re-expressed as (yaw+pi, roll +90deg) so he can sit up about his hips
  const turnDown = ss(p, F.pull, F.entry + 0.02);
  const rollOver = ss(p, F.slow + 0.01, F.touch - 0.03);
  if (rollOver < 1) {
    out.yaw = Y0;
    out.pitch = Math.PI * rollOver;
    out.roll = -Math.PI / 2 * turnDown;
  } else {
    const up = ss(p, F.wake + 0.01, F.sit);
    out.yaw = Y0 + Math.PI;
    out.pitch = 0;
    out.roll = (Math.PI / 2) * (1 - up);
  }
  // how far the hips sink below standing height (pivot at the hips)
  const horiz = Math.abs(Math.sin(out.roll)) * (rollOver < 1 ? 1 : 1);
  let drop = 0.53 * horiz;
  if (p > F.wake) {
    drop = lerp(0.53, 0.78, ss(p, F.wake + 0.01, F.sit));
    drop = lerp(drop, 0.42, ss(p, F.sit + 0.01, F.sit + 0.04));
    drop = lerp(drop, 0, ss(p, F.stand - 0.045, F.stand));
  }
  out.drop = drop;

  out.slow = ss(p, F.slow - 0.02, F.slow + 0.03) * (1 - ss(p, F.touch + 0.01, F.wake + 0.02));
  out.impact = p >= F.touch - 0.005 ? Math.min(1, (p - F.touch + 0.005) / 0.06) : -1;
  out.phase =
    p < F.pull ? 'ORBIT' : p < F.entry ? 'GRAVITY CAPTURE' : p < F.free ? 'ATMOSPHERIC ENTRY' : p < F.slow ? 'FREEFALL' : p < F.touch ? 'TOUCHDOWN' : p < F.stand ? 'SURFACE · RECOVERY' : 'SURFACE';
  return out;
}
