import * as THREE from 'three';

/*
 * Scroll-driven approach to the Moon.
 *
 * Keyframes are in world space around a Moon of radius 1. The sun is fixed in
 * world space, so as the camera descends it heads for the terminator, the
 * day/night boundary, where low sunlight gives crater rims the longest shadows.
 * Positions and look-targets run along centripetal Catmull-Rom splines; scroll
 * input is critically damped so motion never jerks, whatever the input device.
 */
export class MoonCamera {
  constructor(camera, sunDir) {
    this.camera = camera;
    const L = sunDir.clone().normalize();
    const up = new THREE.Vector3(0, 1, 0);
    // terminator point facing the viewer, nudged into daylight
    const T = new THREE.Vector3().crossVectors(L, up).normalize();
    const S = T.clone().addScaledVector(L, 0.22).normalize();
    const side = new THREE.Vector3().crossVectors(S, up).normalize();
    const ahead = S.clone().addScaledVector(L, 0.085).normalize();

    const k = (pos, look, fov) => ({ pos, look, fov });
    this.keys = [
      k(new THREE.Vector3(0, 0, 4.6), new THREE.Vector3(0, 0, 0), 30),
      k(new THREE.Vector3(-0.55, 0.3, 3.05), new THREE.Vector3(-0.18, 0.05, 0), 30),
      k(S.clone().multiplyScalar(2.05).addScaledVector(up, 0.35), S.clone().multiplyScalar(0.55), 32),
      k(S.clone().multiplyScalar(1.34).addScaledVector(side, -0.08).addScaledVector(up, 0.06), S.clone().multiplyScalar(0.98), 36),
      k(
        S.clone().addScaledVector(L, -0.06).addScaledVector(up, -0.03).normalize().multiplyScalar(1.055),
        ahead.clone().multiplyScalar(1.0),
        42
      ),
    ];
    this.posCurve = new THREE.CatmullRomCurve3(this.keys.map((x) => x.pos), false, 'centripetal');
    this.lookCurve = new THREE.CatmullRomCurve3(this.keys.map((x) => x.look), false, 'centripetal');

    this.target = 0; // raw scroll progress 0..1
    this.progress = 0; // damped
    this.velocity = 0;
    this.mouse = new THREE.Vector2();
    this.mouseSmooth = new THREE.Vector2();

    this._pos = new THREE.Vector3();
    this._look = new THREE.Vector3();
    this._right = new THREE.Vector3();
    this._up = new THREE.Vector3();
    this._radial = new THREE.Vector3();

    window.addEventListener('pointermove', (e) => {
      this.mouse.set((e.clientX / window.innerWidth) * 2 - 1, (e.clientY / window.innerHeight) * 2 - 1);
    });
  }

  setScroll(p) {
    this.target = THREE.MathUtils.clamp(p, 0, 1);
  }

  update(dt) {
    // critically damped spring toward the scroll target (smooth zoom in/out)
    const w = 4.2;
    const x = this.progress - this.target;
    const a = -w * w * x - 2 * w * this.velocity;
    this.velocity += a * dt;
    this.progress += this.velocity * dt;
    this.progress = THREE.MathUtils.clamp(this.progress, 0, 1);

    const t = this.progress;
    this.posCurve.getPoint(t, this._pos);
    this.lookCurve.getPoint(t, this._look);

    // keep the camera above the terrain (max relief ~1.6%)
    const r = this._pos.length();
    if (r < 1.045) this._pos.multiplyScalar(1.045 / r);

    // fov along the keys
    const seg = t * (this.keys.length - 1);
    const i = Math.min(Math.floor(seg), this.keys.length - 2);
    const f = seg - i;
    let fov = THREE.MathUtils.lerp(this.keys[i].fov, this.keys[i + 1].fov, f * f * (3 - 2 * f));
    // portrait screens: keep the *horizontal* field so the Moon always fits
    if (this.camera.aspect < 1) {
      const half = THREE.MathUtils.degToRad(fov / 2);
      fov = THREE.MathUtils.radToDeg(2 * Math.atan(Math.tan(half) / this.camera.aspect));
    }
    this.camera.fov = Math.min(fov, 100);

    // mouse parallax, scaled to altitude so it feels the same near & far
    this.mouseSmooth.lerp(this.mouse, 1 - Math.exp(-dt * 2.2));
    const alt = Math.max(this._pos.length() - 1.0, 0.03);
    const amp = Math.min(0.32, alt * 0.12);
    // near the surface, "up" becomes the local vertical so the horizon is level
    const upBlend = 1 - THREE.MathUtils.smoothstep(alt, 0.12, 0.9);
    this.camera.up.set(0, 1, 0).lerp(this._radial.copy(this._pos).normalize(), upBlend).normalize();
    this.camera.position.copy(this._pos);
    this.camera.lookAt(this._look);
    this._right.setFromMatrixColumn(this.camera.matrix, 0);
    this._up.setFromMatrixColumn(this.camera.matrix, 1);
    this.camera.position
      .addScaledVector(this._right, this.mouseSmooth.x * amp)
      .addScaledVector(this._up, -this.mouseSmooth.y * amp * 0.6);
    const rr = this.camera.position.length();
    if (rr < 1.045) this.camera.position.multiplyScalar(1.045 / rr);
    this.camera.lookAt(this._look);
    this.camera.updateProjectionMatrix();
  }
}
