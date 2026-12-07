import * as THREE from 'three';

/*
 * Delicate plasma filaments for the moment of contact - not a cartoon bolt.
 *   - bridges: thin, softly bowed filaments connecting the two fingertips
 *   - arcs:    fine branching tendrils crawling outward in many directions
 * Paths are regenerated every few frames (flicker) and drawn as camera-facing
 * ribbons with a hot white core fading to violet edges (bloom does the rest).
 */
const MAX_PATHS = 40;
const MAX_PTS = 22;

export class LightningArcs {
  constructor(scene) {
    const vCount = MAX_PATHS * MAX_PTS * 2;
    this.pos = new Float32Array(vCount * 3);
    this.side = new Float32Array(vCount);
    this.fade = new Float32Array(vCount);
    const index = [];
    for (let p = 0; p < MAX_PATHS; p++) {
      for (let i = 0; i < MAX_PTS - 1; i++) {
        const a = (p * MAX_PTS + i) * 2;
        index.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('aSide', new THREE.BufferAttribute(this.side, 1).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('aFade', new THREE.BufferAttribute(this.fade, 1).setUsage(THREE.DynamicDrawUsage));
    g.setIndex(index);

    this.uniforms = { uIntensity: { value: 0 } };
    this.mesh = new THREE.Mesh(
      g,
      new THREE.ShaderMaterial({
        uniforms: this.uniforms,
        vertexShader: /* glsl */ `
          attribute float aSide;
          attribute float aFade;
          varying float vSide;
          varying float vFade;
          void main(){
            vSide = aSide; vFade = aFade;
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          }`,
        fragmentShader: /* glsl */ `
          uniform float uIntensity;
          varying float vSide;
          varying float vFade;
          void main(){
            float core = exp(-vSide * vSide * 7.0);
            float glow = exp(-vSide * vSide * 1.6) * 0.45;
            vec3 col = mix(vec3(0.62, 0.45, 1.0), vec3(1.0, 0.98, 1.0), core);
            col += vec3(0.66, 0.56, 1.0) * glow * 0.4; // subtle violet fringe
            float a = (core + glow) * vFade * uIntensity;
            gl_FragColor = vec4(col * a * 2.4, a);
          }`,
        transparent: true,
        depthWrite: false,
        depthTest: false,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
      })
    );
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 12;
    scene.add(this.mesh);

    this.timer = 0;
    this._paths = [];
  }

  /** Regenerate all filament paths. */
  regenerate(tipA, tipB, center) {
    const paths = [];
    const view = new THREE.Vector3(0, 0, 1);
    const axis = new THREE.Vector3().subVectors(tipB, tipA);
    const axisN = axis.clone().normalize();
    const perp = new THREE.Vector3().crossVectors(axisN, view).normalize();

    // 1) bridges between the fingertips: softly bowed, slightly jagged
    const bridges = 3;
    for (let b = 0; b < bridges; b++) {
      const bow = (Math.random() * 2 - 1) * 0.009;
      const pts = [];
      const n = 16;
      for (let i = 0; i < n; i++) {
        const t = i / (n - 1);
        const p = new THREE.Vector3().lerpVectors(tipA, tipB, t);
        const env = Math.sin(Math.PI * t);
        p.addScaledVector(perp, bow * env + (Math.random() - 0.5) * 0.0016 * env);
        p.z += (Math.random() - 0.5) * 0.002 * env;
        pts.push(p);
      }
      paths.push({ pts, width: 0.0013, bridge: true });
    }

    // 2) fine tendrils crawling outward, with occasional branches
    const arcs = 11;
    for (let k = 0; k < arcs; k++) {
      let ang = (k / arcs) * Math.PI * 2 + Math.random() * 0.5;
      const start = center.clone().add(new THREE.Vector3((Math.random() - 0.5) * 0.004, (Math.random() - 0.5) * 0.004, 0));
      const len = 0.022 + Math.pow(Math.random(), 1.4) * 0.09;
      const n = 12 + Math.floor(Math.random() * 8);
      const step = len / n;
      const pts = [start.clone()];
      const p = start.clone();
      for (let i = 1; i < n; i++) {
        ang += (Math.random() - 0.5) * 0.9;
        p.x += Math.cos(ang) * step;
        p.y += Math.sin(ang) * step;
        p.z += (Math.random() - 0.5) * step * 0.6;
        pts.push(p.clone());
      }
      paths.push({ pts, width: 0.0011 });
      if (Math.random() < 0.6 && paths.length < MAX_PATHS) {
        const from = pts[Math.floor(pts.length * (0.3 + Math.random() * 0.4))].clone();
        let a2 = ang + (Math.random() < 0.5 ? 0.8 : -0.8);
        const bp = [from.clone()];
        const m = 6 + Math.floor(Math.random() * 6);
        for (let i = 1; i < m; i++) {
          a2 += (Math.random() - 0.5) * 1.0;
          from.x += Math.cos(a2) * step * 0.8;
          from.y += Math.sin(a2) * step * 0.8;
          bp.push(from.clone());
        }
        paths.push({ pts: bp, width: 0.0007 });
      }
    }
    this._paths = paths.slice(0, MAX_PATHS);
    this._write();
  }

  _write() {
    const tmpT = new THREE.Vector3(), tmpP = new THREE.Vector3(), view = new THREE.Vector3(0, 0, 1);
    this.pos.fill(0);
    this.fade.fill(0);
    this._paths.forEach((path, pi) => {
      const pts = path.pts;
      const n = Math.min(pts.length, MAX_PTS);
      for (let i = 0; i < MAX_PTS; i++) {
        const j = Math.min(i, n - 1);
        const p = pts[j];
        const a = pts[Math.max(j - 1, 0)], b = pts[Math.min(j + 1, n - 1)];
        tmpT.subVectors(b, a).normalize();
        tmpP.crossVectors(tmpT, view).normalize();
        const t = j / Math.max(n - 1, 1);
        const taper = path.width * (path.bridge ? 0.6 + 0.4 * Math.sin(Math.PI * t) : 1 - t * 0.85);
        const v = (pi * MAX_PTS + i) * 2;
        this.pos.set([p.x + tmpP.x * taper, p.y + tmpP.y * taper, p.z + tmpP.z * taper], v * 3);
        this.pos.set([p.x - tmpP.x * taper, p.y - tmpP.y * taper, p.z - tmpP.z * taper], (v + 1) * 3);
        this.side[v] = -1;
        this.side[v + 1] = 1;
        const f = i < n ? (path.bridge ? 1 : Math.pow(1 - t, 1.3)) : 0;
        this.fade[v] = this.fade[v + 1] = f;
      }
    });
    const g = this.mesh.geometry;
    g.attributes.position.needsUpdate = true;
    g.attributes.aSide.needsUpdate = true;
    g.attributes.aFade.needsUpdate = true;
  }

  update(dt, intensity, tipA, tipB, center) {
    this.mesh.visible = intensity > 0.001;
    if (!this.mesh.visible) return;
    this.timer -= dt;
    if (this.timer <= 0) {
      this.timer = 0.045 + Math.random() * 0.05;
      this.regenerate(tipA, tipB, center);
      this.flicker = 0.55 + Math.random() * 0.45;
    }
    this.uniforms.uIntensity.value = intensity * this.flicker;
  }
}
