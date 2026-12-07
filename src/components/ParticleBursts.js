import * as THREE from 'three';

/*
 * GPU particle bursts (footstep dust, impact debris, embers).
 *
 * A fixed ring buffer of particles. Each particle stores its spawn position,
 * velocity, spawn time, lifetime, size and kind; the vertex shader integrates
 * the ballistic path (with drag and gravity) from the time uniform, so the CPU
 * only writes the few particles it spawns and uploads that range.
 *
 *   kind 0  dust   - soft, grey, normally blended, expands and lingers
 *   kind 1  ember  - small glowing sparks, additive, fall back to the road
 *   kind 2  rock   - tiny dark grit, quick and heavy
 */
export class ParticleBursts {
  constructor({ count = 6000, gravity = -9.8, pixelRatio = 1 } = {}) {
    this.count = count;
    this.cursor = 0;
    this.time = { value: 0 };
    const g = new THREE.BufferGeometry();
    this.aPos = new Float32Array(count * 3);
    this.aVel = new Float32Array(count * 3);
    this.aInfo = new Float32Array(count * 4); // birth, life, size, kind
    for (let i = 0; i < count; i++) this.aInfo[i * 4] = -1e6; // dead
    g.setAttribute('position', new THREE.BufferAttribute(this.aPos, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('aVel', new THREE.BufferAttribute(this.aVel, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('aInfo', new THREE.BufferAttribute(this.aInfo, 4).setUsage(THREE.DynamicDrawUsage));
    this.geometry = g;

    const vert = (glowPass) => /* glsl */ `
      attribute vec3 aVel; attribute vec4 aInfo;
      uniform float uTime, uPR, uG;
      varying float vA; varying float vKind; varying float vAge;
      void main(){
        float age = uTime - aInfo.x;
        float life = aInfo.y;
        float kind = aInfo.w;
        bool mine = ${glowPass ? 'kind > 0.5 && kind < 1.5' : 'kind < 0.5 || kind > 1.5'};
        if (age < 0.0 || age > life || !mine) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); gl_PointSize = 0.0; return; }
        float drag = kind < 0.5 ? 2.2 : 0.6;
        float k = (1.0 - exp(-drag * age)) / drag;               // integrated drag
        vec3 p = position + aVel * k + vec3(0.0, uG * (kind < 0.5 ? 0.04 : 1.0), 0.0) * 0.5 * age * age;
        p.y = max(p.y, position.y - 0.02);                       // they settle on the road
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        gl_Position = projectionMatrix * mv;
        float t = age / life;
        float grow = kind < 0.5 ? (1.0 + age * 2.4) : 1.0;
        gl_PointSize = clamp(aInfo.z * grow * 280.0 / -mv.z, 0.0, 90.0) * uPR;
        vA = kind < 0.5 ? smoothstep(0.0, 0.08, t) * (1.0 - t) * (1.0 - t) : (1.0 - t);
        vA *= smoothstep(0.25, 1.1, -mv.z); // never a blown-out smear on the lens
        vKind = kind; vAge = age;
      }`;
    const common = { uTime: this.time, uPR: { value: pixelRatio }, uG: { value: gravity } };
    this.dust = new THREE.Points(g, new THREE.ShaderMaterial({
      uniforms: common,
      vertexShader: vert(false),
      fragmentShader: /* glsl */ `
        varying float vA; varying float vKind;
        void main(){
          float d = length(gl_PointCoord - 0.5) * 2.0;
          if (vKind > 1.5) { // rock: hard little grain
            if (d > 1.0) discard;
            gl_FragColor = vec4(vec3(0.05, 0.05, 0.055), vA);
            return;
          }
          float a = exp(-d * d * 3.0) * vA * 0.26;
          gl_FragColor = vec4(vec3(0.2, 0.21, 0.24), a);
        }`,
      transparent: true,
      depthWrite: false,
    }));
    this.embers = new THREE.Points(g, new THREE.ShaderMaterial({
      uniforms: common,
      vertexShader: vert(true),
      fragmentShader: /* glsl */ `
        varying float vA; varying float vAge;
        void main(){
          float d = length(gl_PointCoord - 0.5) * 2.0;
          float a = exp(-d * d * 5.0) * vA;
          vec3 c = mix(vec3(1.0, 0.95, 0.85), vec3(0.45, 0.75, 1.0), clamp(vAge * 1.5, 0.0, 1.0));
          gl_FragColor = vec4(c * a * 1.8, a);
        }`,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    }));
    this.dust.frustumCulled = this.embers.frustumCulled = false;
    this.group = new THREE.Group();
    this.group.add(this.dust, this.embers);
    this._dirty = [];
  }

  /**
   * Burst at `pos`: { dust, embers, rocks } counts, `power` scales speeds.
   */
  burst(pos, { dust = 20, embers = 0, rocks = 0, power = 1, spread = 1 } = {}) {
    const t = this.time.value;
    const start = this.cursor;
    const emit = (n, kind) => {
      for (let i = 0; i < n; i++) {
        const j = this.cursor;
        this.cursor = (this.cursor + 1) % this.count;
        const a = Math.random() * Math.PI * 2;
        const out = (kind === 0 ? 0.6 + Math.random() * 1.6 : 1.2 + Math.random() * 4.5) * power * spread;
        const up = (kind === 0 ? 0.3 + Math.random() * 0.9 : 1.5 + Math.random() * 4.5) * power;
        this.aPos.set([pos.x + Math.cos(a) * 0.08, pos.y + 0.03, pos.z + Math.sin(a) * 0.08], j * 3);
        this.aVel.set([Math.cos(a) * out, up, Math.sin(a) * out], j * 3);
        const life = kind === 0 ? 1.2 + Math.random() * 1.6 : kind === 1 ? 0.6 + Math.random() * 1.1 : 0.4 + Math.random() * 0.5;
        const size = kind === 0 ? 0.12 + Math.random() * 0.22 : kind === 1 ? 0.018 + Math.random() * 0.03 : 0.012 + Math.random() * 0.02;
        this.aInfo.set([t, life, size, kind], j * 4);
      }
    };
    emit(dust, 0);
    emit(embers, 1);
    emit(rocks, 2);
    const n = dust + embers + rocks;
    this._dirty.push([start, n]);
  }

  /** Scrolled back in time: particles born after `t` never happened. */
  rewind(t) {
    let any = false;
    for (let i = 0; i < this.count; i++) {
      if (this.aInfo[i * 4] > t) {
        this.aInfo[i * 4] = -1e6;
        any = true;
      }
    }
    if (any) this._dirty.push([0, this.count + 1]); // forces a full upload
  }

  update(time) {
    this.time.value = time;
    if (!this._dirty.length) return;
    // upload just what changed (the ring may wrap: upload all then)
    const g = this.geometry;
    let whole = false;
    let lo = Infinity, hi = 0;
    for (const [s, n] of this._dirty) {
      if (s + n >= this.count) whole = true;
      lo = Math.min(lo, s);
      hi = Math.max(hi, s + n);
    }
    this._dirty.length = 0;
    for (const name of ['position', 'aVel', 'aInfo']) {
      const attr = g.attributes[name];
      attr.clearUpdateRanges();
      if (!whole) attr.addUpdateRange(lo * attr.itemSize, (hi - lo) * attr.itemSize);
      attr.needsUpdate = true;
    }
  }
}
