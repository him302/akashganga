import * as THREE from 'three';

/*
 * Drives one CosmicHand from normalised parameters (animated by GSAP in
 * animations/handAnimation.js):
 *
 *   approach  0 → 1   hand glides in from its corner along a gentle curve
 *   grip      0 → 1   middle/ring/pinky/thumb settle into a relaxed curve
 *   point     0 → 1   index finger straightens
 *   alive     0 → 1   organic micro-motion (breathing drift, finger flutter)
 *
 * Composition (from the reference): one hand enters from the bottom-left
 * reaching up, the other from the top-right reaching down, along the
 * screen diagonal. The final pose is solved up-front so that at
 * approach = grip = point = 1 the index fingertip lands exactly on target.
 */

const RELAXED = {
  index: [0.3, 0.42, 0.25],
  middle: [0.38, 0.5, 0.3],
  ring: [0.45, 0.58, 0.34],
  pinky: [0.52, 0.62, 0.38],
  thumb: [0.35, 0.3, 0.2],
};
// "naturally curved and relaxed" - like the reference, not a fist
const FINAL = {
  index: [0.02, 0.04, 0.02],
  middle: [0.32, 0.55, 0.34],
  ring: [0.55, 0.72, 0.42],
  pinky: [0.72, 0.8, 0.48],
  thumb: [0.7, 0.5, 0.35],
};
const GRIP_DELAY = { pinky: 0.0, ring: 0.08, middle: 0.16, thumb: 0.1 };

const lerp = THREE.MathUtils.lerp;
const smooth = (t) => t * t * (3 - 2 * t);
const clamp01 = (t) => Math.min(1, Math.max(0, t));

function basisQuat(fingerDir, palmNormal) {
  const y = fingerDir.clone().normalize();
  const n = palmNormal.clone().addScaledVector(y, -palmNormal.dot(y)).normalize();
  const z = n.negate(); // +Z is the back of the hand
  const x = new THREE.Vector3().crossVectors(y, z).normalize();
  return new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, y, z));
}

export class HandController {
  /**
   * @param {import('./CosmicHand.js').CosmicHand} hand
   * @param {object} o
   * @param {THREE.Vector3} o.tipTarget   world point the index tip must reach
   * @param {THREE.Vector3} o.reachDir    final direction the index points (world)
   * @param {THREE.Vector3} o.palmNormal  where the palm faces at the end (world)
   */
  constructor(hand, { tipTarget, reachDir, palmNormal }) {
    this.hand = hand;
    this.tipTarget = tipTarget.clone();
    this.state = { approach: 0, grip: 0, point: 0, alive: 1, press: 0 }; // press: fingertip pushed into contact
    this.seed = Math.random() * 100;

    const dir = reachDir.clone().normalize();
    this.dir = dir;
    this.quatFinal = basisQuat(dir, palmNormal);
    // on entry the hand is rotated a little more "wrist-first" and rolled,
    // so the reach reads as an arm motion rather than a slide
    const side = new THREE.Vector3(0, 0, 1).cross(dir).normalize();
    const startDir = dir.clone().addScaledVector(side, -0.35).normalize();
    const startPalm = palmNormal.clone().addScaledVector(side, 0.5).normalize();
    this.quatStart = basisQuat(startDir, startPalm);

    // ----- solve the end position from the fingertip target -----
    this._applyPose(1, 1, 1);
    this.hand.root.position.set(0, 0, 0);
    this.hand.root.updateMatrixWorld(true);
    const tipOffset = this.hand.getIndexTipWorld(new THREE.Vector3());
    this.posFinal = this.tipTarget.clone().sub(tipOffset);

    // start back along the arm, off-screen in the corner, slightly closer to camera
    this.posStart = this.posFinal.clone().addScaledVector(dir, -0.36).addScaledVector(side, 0.05);
    this.posStart.z += 0.06;
    this.posCtrl = this.posFinal.clone().addScaledVector(dir, -0.12).addScaledVector(side, 0.045);

    this._tmpE = new THREE.Euler();
    this._tmpQ = new THREE.Quaternion();
    this.update(0);
  }

  _applyPose(approach, grip, point) {
    const h = this.hand;
    h.root.quaternion.slerpQuaternions(this.quatStart, this.quatFinal, smooth(approach));
    for (const name of ['middle', 'ring', 'pinky', 'thumb']) {
      const d = GRIP_DELAY[name];
      const t = smooth(clamp01((grip - d) / (1 - d)));
      h.curlFinger(name, RELAXED[name].map((a, i) => lerp(a, FINAL[name][i], t)));
    }
    const pt = smooth(point);
    // proximal joint leads, distal joints follow (natural extension wave)
    h.curlFinger('index', RELAXED.index.map((a, i) => lerp(a, FINAL.index[i], smooth(clamp01(pt * 1.25 - i * 0.12)))));
  }

  _path(t, out) {
    const a = this.posStart, c = this.posCtrl, b = this.posFinal, u = 1 - t;
    return out.set(
      u * u * a.x + 2 * u * t * c.x + t * t * b.x,
      u * u * a.y + 2 * u * t * c.y + t * t * b.y,
      u * u * a.z + 2 * u * t * c.z + t * t * b.z
    );
  }

  update(time) {
    const s = this.state;
    this._applyPose(s.approach, s.grip, s.point);
    this._path(s.approach, this.hand.root.position);
    if (s.press) {
      // contact: the hand leans a fraction of a millimetre on, the fingertip
      // pad gives and the last joint buckles very slightly
      this.hand.root.position.addScaledVector(this.dir, s.press * 0.0011);
      const idx = this.hand.fingers.index;
      idx[idx.length - 1].rotateX(-s.press * 0.16);
      idx[idx.length - 2]?.rotateX(s.press * 0.05);
    }

    const amp = s.alive;
    if (amp > 0) {
      const t = time + this.seed;
      const r = this.hand.root;
      r.position.x += amp * (Math.sin(t * 0.8) * 0.003 + Math.sin(t * 2.1) * 0.0007);
      r.position.y += amp * (Math.sin(t * 1.0 + 1.3) * 0.0035 + Math.sin(t * 2.7) * 0.0007);
      r.position.z += amp * Math.sin(t * 0.6 + 0.4) * 0.0025;
      this._tmpE.set(amp * Math.sin(t * 0.7) * 0.012, amp * Math.sin(t * 0.55 + 2.0) * 0.014, amp * Math.sin(t * 0.9 + 0.7) * 0.01);
      r.quaternion.multiply(this._tmpQ.setFromEuler(this._tmpE));
      for (const name of ['middle', 'ring', 'pinky']) {
        this.hand.fingers[name][0].rotateX(-Math.sin(t * 1.5 + name.length) * amp * 0.035);
      }
    }
    this.hand.update(time);
  }
}
