import * as THREE from 'three';

/*
 * Cinematic camera track. A world describes its shot list as keyframes on
 * its local scroll progress p (0..1):
 *
 *   { p, pos: [x,y,z], look: [x,y,z], fov?, roll?, shift? }
 *
 * shift is a horizontal lens shift (fraction of frame width, + moves the
 * subject right) so a subject can sit on a third while the typography owns
 * the other side. It only applies to landscape frames; portrait stays centred.
 *
 * Positions and look-at targets are interpolated along centripetal
 * Catmull-Rom splines (smooth, no overshoot), fov/roll piecewise-smoothly.
 * On top of the track sits an optional organic layer: "handheld" for grounded
 * shots, "weightless" for zero-gravity drift.
 */
const ease = (t) => t * t * (3 - 2 * t);

export class CameraController {
  constructor(camera, keys) {
    this.camera = camera;
    this.keys = keys.slice().sort((a, b) => a.p - b.p);
    const P = (k) => new THREE.Vector3(...k);
    this.posCurve = new THREE.CatmullRomCurve3(this.keys.map((k) => P(k.pos)), false, 'centripetal');
    this.lookCurve = new THREE.CatmullRomCurve3(this.keys.map((k) => P(k.look)), false, 'centripetal');
    this._pos = new THREE.Vector3();
    this._look = new THREE.Vector3();
    this.float = 0; //   amplitude of weightless drift
    this.handheld = 0; // amplitude of handheld shake
  }

  _u(p) {
    const k = this.keys;
    if (p <= k[0].p) return { u: 0, i: 0, t: 0 };
    const n = k.length;
    if (p >= k[n - 1].p) return { u: 1, i: n - 2, t: 1 };
    let i = 0;
    while (i < n - 2 && p > k[i + 1].p) i++;
    const t = (p - k[i].p) / (k[i + 1].p - k[i].p);
    return { u: (i + t) / (n - 1), i, t };
  }

  apply(p, time = 0) {
    const { u, i, t } = this._u(p);
    this.posCurve.getPoint(u, this._pos);
    this.lookCurve.getPoint(u, this._look);
    const a = this.keys[i], b = this.keys[Math.min(i + 1, this.keys.length - 1)];
    const e = ease(t);
    const fov = THREE.MathUtils.lerp(a.fov ?? 45, b.fov ?? a.fov ?? 45, e);
    const roll = THREE.MathUtils.lerp(a.roll ?? 0, b.roll ?? 0, e);
    const shift = THREE.MathUtils.lerp(a.shift ?? 0, b.shift ?? 0, e);

    const cam = this.camera;
    cam.position.copy(this._pos);
    if (this.float > 0) {
      const f = this.float;
      cam.position.x += Math.sin(time * 0.21) * 0.35 * f + Math.sin(time * 0.53) * 0.08 * f;
      cam.position.y += Math.sin(time * 0.17 + 1.3) * 0.3 * f;
      cam.position.z += Math.sin(time * 0.13 + 2.1) * 0.25 * f;
    }
    if (this.handheld > 0) {
      const h = this.handheld;
      cam.position.x += (Math.sin(time * 1.7) * 0.6 + Math.sin(time * 3.9) * 0.25) * 0.02 * h;
      cam.position.y += (Math.sin(time * 1.3 + 0.7) * 0.6 + Math.sin(time * 4.3) * 0.2) * 0.02 * h;
    }
    cam.lookAt(this._look);
    const r = roll + (this.float > 0 ? Math.sin(time * 0.19) * 0.035 * this.float : 0);
    if (r) cam.rotateZ(r);
    const sx = cam.aspect > 1 ? shift : 0;
    if (Math.abs(cam.fov - fov) > 1e-3 || Math.abs(sx - (this._shift ?? 0)) > 1e-4 || cam.aspect !== this._aspect) {
      cam.fov = fov;
      this._shift = sx;
      this._aspect = cam.aspect;
      if (sx) {
        const w = 1000 * cam.aspect, h = 1000;
        cam.setViewOffset(w, h, -sx * w, 0, w, h);
      } else cam.clearViewOffset();
      cam.updateProjectionMatrix();
    }
  }
}
