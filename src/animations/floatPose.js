/*
 * The weightless sprawl (after the reference photo): body tipped back, one
 * leg drawn up high with the knee bent, the other bent back beneath, one arm
 * reaching up over the helmet, the other loose and forward, head back.
 * Joint convention: rz + swings a hanging limb forward, rx abducts (left +).
 *
 * sprawl(t, drift) returns the pose with slow, independent drift on top
 * (limbs never move in sync), drift = amount of that drift.
 */
export function sprawl(t, drift = 1) {
  const d = (a, f, o) => Math.sin(t * f + o) * a * drift;
  return {
    hips: [d(0.03, 0.17, 1), 0.08 + d(0.05, 0.11, 2), d(0.04, 0.13, 0)],
    spine: [d(0.03, 0.15, 3), 0.05 + d(0.05, 0.1, 1), 0.16 + d(0.05, 0.12, 2)],
    chest: [0, 0.08 + d(0.05, 0.09, 4), 0.1 + d(0.03, 0.16, 1)],
    head: [0.08 + d(0.05, 0.12, 3), 0.18 + d(0.12, 0.07, 1), 0.32 + d(0.06, 0.1, 2)],
    // leg drawn up high, knee bent
    thighL: [0.18 + d(0.05, 0.12, 0), 0, 1.5 + d(0.1, 0.15, 0.5)],
    kneeL: [0, 0, -1.25 + d(0.12, 0.17, 1.1)],
    footL: [0, 0, 0.25 + d(0.08, 0.21, 0.2)],
    // the other bent back underneath
    thighR: [-0.12 + d(0.05, 0.11, 2), 0, 0.7 + d(0.1, 0.13, 2.4)],
    kneeR: [0, 0, -1.65 + d(0.12, 0.15, 3.3)],
    footR: [0, 0, -0.25 + d(0.08, 0.19, 1.9)],
    // one arm up over the helmet, the other loose and forward
    shoulderL: [0.38 + d(0.06, 0.14, 0.3), d(0.1, 0.1, 1), 2.55 + d(0.12, 0.12, 0.9)],
    elbowL: [0, 0, 0.35 + d(0.12, 0.19, 1.7)],
    handL: [d(0.12, 0.27, 0), d(0.1, 0.21, 2), 0.15 + d(0.1, 0.23, 1)],
    shoulderR: [-0.5 + d(0.06, 0.13, 2.2), d(0.1, 0.11, 3), 0.55 + d(0.12, 0.1, 2.8)],
    elbowR: [0, 0, 0.3 + d(0.14, 0.17, 0.4)],
    handR: [d(0.12, 0.25, 2), d(0.1, 0.19, 1), 0.3 + d(0.1, 0.22, 3)],
  };
}

/** How far the whole body tips back while floating (radians about the lateral axis). */
export const SPRAWL_LEAN = 0.5;

/*
 * The neutral body posture astronauts settle into when fully relaxed in
 * microgravity (as measured on orbit): arms float up and forward to chest
 * height with the elbows half bent, hips and knees flexed about 50 degrees,
 * toes pointed, head tipped slightly forward. Nothing holds it: every joint
 * drifts on its own slow rhythm, and the limbs lag the body's turning.
 */
export function neutral(t, drift = 1) {
  const d = (a, f, o) => Math.sin(t * f + o) * a * drift;
  return {
    hips: [d(0.03, 0.13, 0.4), d(0.05, 0.09, 1.2), d(0.04, 0.11, 2.1)],
    spine: [d(0.03, 0.12, 2.6), d(0.05, 0.08, 0.3), -0.1 + d(0.05, 0.1, 1.4)],
    chest: [d(0.02, 0.15, 1.9), d(0.04, 0.07, 2.2), -0.05 + d(0.03, 0.13, 0.8)],
    head: [d(0.05, 0.09, 1.1), d(0.14, 0.06, 0.5), -0.28 + d(0.07, 0.08, 2.9)],
    shoulderL: [0.42 + d(0.08, 0.11, 0.2), d(0.12, 0.08, 1.6), 0.68 + d(0.14, 0.1, 2.4)],
    elbowL: [0, 0, 1.25 + d(0.16, 0.14, 0.9)],
    handL: [d(0.14, 0.21, 1.3), d(0.12, 0.17, 0.2), 0.25 + d(0.12, 0.19, 2.2)],
    shoulderR: [-0.38 + d(0.08, 0.1, 3.0), d(0.12, 0.09, 2.5), 0.6 + d(0.14, 0.12, 0.6)],
    elbowR: [0, 0, 1.15 + d(0.16, 0.13, 2.7)],
    handR: [d(0.14, 0.2, 0.4), d(0.12, 0.16, 2.9), 0.3 + d(0.12, 0.18, 1.0)],
    thighL: [0.14 + d(0.05, 0.1, 1.7), d(0.06, 0.07, 0.8), 0.82 + d(0.12, 0.09, 0.1)],
    kneeL: [0, 0, -0.95 + d(0.14, 0.12, 2.0)],
    footL: [0, 0, -0.35 + d(0.1, 0.17, 0.7)],
    thighR: [-0.12 + d(0.05, 0.11, 2.8), d(0.06, 0.08, 1.9), 0.74 + d(0.12, 0.1, 1.5)],
    kneeR: [0, 0, -1.05 + d(0.14, 0.11, 0.3)],
    footR: [0, 0, -0.3 + d(0.1, 0.15, 2.5)],
  };
}
