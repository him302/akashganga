import * as THREE from 'three';
import { glslNoiseDyn } from '../utils/noise.js';
import { createGlowSprite } from '../utils/textures.js';
import { MergerSim, KIND } from './mergerSim.js';

/*
 * COSMIC COLLISION - the opening scene: two spiral galaxies meet, pass
 * through each other and merge (one persistent Three.js scene).
 *
 *   background  black sky with faint nebulae and a soft band of light,
 *               three star shells at different depths and far-off galaxies
 *               (parallax as the camera travels), dust motes near the lens
 *   galaxies    the particles of MergerSim (GPU points; the CPU only moves
 *               them): stars and bulges (additive light), gas clouds that
 *               glow pink and blue where they compress and form stars, and
 *               dust that absorbs the light behind it (dark lanes)
 *   cores       soft glows riding on both galactic centres
 *
 * 1 simulation unit = S world units. Everything here is driven by the
 * intro timeline's state (see introTimeline.js); nothing advances by itself.
 */
export const S = 14;
const KPC_PER_UNIT = 15; //  model scale: disk radius ~15 kpc
const MYR_PER_UNIT = 87; //  so the time unit is sqrt(R^3 / GM) for 10^11 suns

export const model = { kpc: (u) => u * KPC_PER_UNIT, myr: (t) => t * MYR_PER_UNIT };

const STAR_VS = /* glsl */ `
  attribute float aGal, aKind, aR0, aRand, aSF;
  uniform float uScale, uTime, uFade, uSize, uDensity;
  varying vec3 vCol; varying float vA;
  void main(){
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    float bulge = step(0.5, aKind) * (1.0 - step(1.5, aKind));
    // galaxy A: golden-white core, amber and pale gold arms; B: blue-white, violet, silver
    vec3 coreA = vec3(1.0, 0.86, 0.62), armA = mix(vec3(1.0, 0.76, 0.45), vec3(1.0, 0.95, 0.85), fract(aRand * 7.3));
    vec3 coreB = vec3(0.8, 0.88, 1.0), armB = mix(vec3(0.58, 0.66, 1.0), vec3(0.8, 0.7, 1.0), fract(aRand * 5.1));
    armB = mix(armB, vec3(0.92, 0.94, 1.0), step(0.7, fract(aRand * 3.7)));     // silver-white
    float inner = 1.0 - smoothstep(0.08, 0.55, aR0);
    vec3 c = aGal < 0.5 ? mix(armA, coreA, inner) : mix(armB, coreB, inner);
    // brightness: a few bright stars among many faint ones
    float lum = (0.55 + 2.2 * pow(fract(aRand * 13.7), 8.0)) * (1.0 + bulge * 0.25 + inner * 0.25);
    lum *= 0.85 + 0.15 * sin(uTime * (0.6 + aRand * 2.0) + aRand * 40.0);
    float sizeW = uSize * (0.7 + 0.6 * fract(aRand * 3.1)) * (1.0 + bulge * 0.4);
    float px = sizeW * uScale / -mv.z;
    // below ~1.3 px keep the size and dim instead: no shimmering sub-pixel points
    float cover = clamp(px / 1.3, 0.0, 1.0);
    gl_PointSize = clamp(px, 1.3, 9.0);
    vCol = c * lum;
    vA = cover * uFade * uDensity;
    gl_Position = projectionMatrix * mv;
  }`;
const STAR_FS = /* glsl */ `
  varying vec3 vCol; varying float vA;
  void main(){
    float d = length(gl_PointCoord - 0.5) * 2.0;
    float a = exp(-d * d * 4.0) * (1.0 - smoothstep(0.8, 1.0, d)) * vA;
    if (a < 0.003) discard;
    gl_FragColor = vec4(vCol * a, 1.0);
  }`;

// gas clouds: faint violet haze; when compressed, pink nebulae (HII regions)
// and blue-white clusters of newborn stars
const GAS_VS = /* glsl */ `
  attribute float aGal, aKind, aR0, aRand, aSF;
  uniform float uScale, uTime, uFade, uSize, uBurst;
  varying vec3 vCol; varying float vA; varying float vHot;
  void main(){
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    float sf = aSF * uBurst;
    vec3 haze = aGal < 0.5 ? vec3(0.55, 0.38, 0.32) : vec3(0.32, 0.34, 0.75);
    vec3 hii = vec3(1.0, 0.32, 0.62);                    // ionised hydrogen glow
    vec3 young = vec3(0.62, 0.78, 1.0);                  // hot blue stars
    vec3 c = mix(hii, young, step(0.62, aRand));
    vCol = mix(haze * 0.07, c * (1.1 + 1.2 * aRand), smoothstep(0.0, 0.6, sf));
    vHot = sf;
    float sizeW = uSize * (0.6 + 0.8 * aRand) * (1.0 - 0.45 * sf);
    float px = sizeW * uScale / -mv.z;
    gl_PointSize = clamp(px, 1.5, 70.0);
    vA = uFade * clamp(px / 1.5, 0.0, 1.0) * (0.55 + 0.45 * sin(uTime * 0.7 + aRand * 30.0) * sf);
    gl_Position = projectionMatrix * mv;
  }`;
const GAS_FS = /* glsl */ `
  varying vec3 vCol; varying float vA; varying float vHot;
  void main(){
    float d = length(gl_PointCoord - 0.5) * 2.0;
    float soft = exp(-d * d * 3.0) * (1.0 - smoothstep(0.7, 1.0, d));
    float knot = exp(-d * d * 22.0) * vHot * 1.8;         // a bright cluster at the heart
    float a = (soft * (1.0 - vHot * 0.5) + knot) * vA;
    if (a < 0.002) discard;
    gl_FragColor = vec4(vCol * a, 1.0);
  }`;

// dust absorbs: drawn after the light, darkening (and reddening) what is behind
const DUST_VS = /* glsl */ `
  attribute float aRand;
  uniform float uScale, uFade, uSize;
  uniform vec3 uC0, uC1; // the cores (simulation units)
  varying float vA;
  void main(){
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    // lanes along the arms and tails; the bright bulges themselves stay clear
    float core = min(distance(position, uC0), distance(position, uC1));
    float px = uSize * (0.6 + 0.8 * aRand) * uScale / -mv.z;
    gl_PointSize = clamp(px, 1.5, 80.0);
    vA = uFade * clamp(px / 4.0, 0.0, 1.0) * smoothstep(0.22, 0.5, core);
    gl_Position = projectionMatrix * mv;
  }`;
const DUST_FS = /* glsl */ `
  varying float vA;
  void main(){
    float d = length(gl_PointCoord - 0.5) * 2.0;
    float a = exp(-d * d * 2.5) * (1.0 - smoothstep(0.7, 1.0, d)) * vA * 0.3;
    if (a < 0.003) discard;
    // fraction of light removed per channel: more blue than red (brown lanes)
    gl_FragColor = vec4(a * 0.55, a * 0.68, a * 0.8, 1.0);
  }`;

// the unresolved light of countless faint stars: a sparse subset of the
// stars drawn again as wide, faint sprites, so the disks, arms and tails glow
const GLOW_VS = /* glsl */ `
  attribute float aGal, aKind, aR0, aRand;
  uniform float uScale, uFade, uSize, uDensity;
  varying vec3 vCol; varying float vA;
  void main(){
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    float inner = 1.0 - smoothstep(0.05, 0.6, aR0);
    vec3 a = mix(vec3(1.0, 0.72, 0.42), vec3(1.0, 0.88, 0.66), inner);
    vec3 b = mix(vec3(0.5, 0.58, 1.0), vec3(0.78, 0.84, 1.0), inner);
    vCol = (aGal < 0.5 ? a : b) * (0.55 + inner * 0.35);
    float px = uSize * (0.8 + 0.4 * aRand) * uScale / -mv.z;
    gl_PointSize = clamp(px, 2.0, 56.0);
    // far away the sprites shrink to a few pixels: dim them with it, so the
    // total light stays about the same
    vA = uFade * 0.024 * uDensity * min(px / 8.0, 1.0);
    gl_Position = projectionMatrix * mv;
  }`;
const GLOW_FS = /* glsl */ `
  varying vec3 vCol; varying float vA;
  void main(){
    float d = length(gl_PointCoord - 0.5) * 2.0;
    float a = exp(-d * d * 3.5) * (1.0 - smoothstep(0.7, 1.0, d)) * vA; // round, no square edges
    gl_FragColor = vec4(vCol * a, 1.0);
  }`;

export class GalaxyIntro {
  constructor(renderer, { quality = 1 } = {}) {
    this.renderer = renderer;
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x000000);
    this.camera = new THREE.PerspectiveCamera(50, window.innerWidth / window.innerHeight, 0.5, 12000);
    this.camera.position.set(0, 300, 900);
    this.camera.lookAt(0, 0, 0);
    this.look = new THREE.Vector3();

    const q = quality;
    this.sim = new MergerSim({
      stars: Math.round(17000 * q),
      bulge: Math.round(3200 * q),
      gas: Math.round(3400 * q),
      dust: Math.round(3200 * q),
    });
    this.time = { value: 0 };
    this.uScale = { value: 1 };
    // more particles = more light: keep the total brightness the same at any quality
    this.uDensity = { value: Math.min(1.6, 0.5 / q) };
    this._buildBackground(q);
    this._buildGalaxies();
    this._buildCores();
    this.resize(window.innerWidth, window.innerHeight);
  }

  /* ---------------- background ---------------- */
  _buildBackground(q) {
    const sky = new THREE.Mesh(
      new THREE.SphereGeometry(9000, 48, 24),
      new THREE.ShaderMaterial({
        side: THREE.BackSide,
        depthWrite: false,
        uniforms: { uBg: { value: 0 }, uOct: { value: 5 }, uZero: { value: 0 } },
        vertexShader: /* glsl */ `varying vec3 vD; void main(){ vD = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
        fragmentShader: /* glsl */ `
          uniform float uBg; varying vec3 vD;
          ${glslNoiseDyn}
          void main(){
            vec3 d = normalize(vD);
            // faint nebulae: violet, deep blue, a trace of magenta
            float n = fbm(d * 2.1 + 3.0) * 0.5 + 0.5;
            float m = fbm(d * 4.3 - 7.0) * 0.5 + 0.5;
            float clouds = smoothstep(0.6, 0.92, n) * (0.4 + 0.6 * m);
            vec3 col = mix(vec3(0.03, 0.02, 0.07), vec3(0.012, 0.028, 0.07), m) * clouds;
            col += vec3(0.07, 0.02, 0.06) * smoothstep(0.62, 0.9, m) * clouds;
            // a very soft band of diffuse light across the sky (volumetric feel)
            float band = exp(-pow(dot(d, normalize(vec3(0.3, 1.0, -0.2))) / 0.32, 2.0));
            col += vec3(0.018, 0.02, 0.035) * band * (0.6 + 0.4 * n);
            gl_FragColor = vec4(col * uBg, 1.0);
          }`,
      })
    );
    sky.renderOrder = -10;
    this.sky = sky;
    this.scene.add(sky);

    // three shells of stars at different depths: parallax as the camera travels
    this.bgStars = [];
    const shells = [
      [Math.round(5000 * q), 1700, 2.2],
      [Math.round(4500 * q), 3200, 1.8],
      [Math.round(5000 * q), 6000, 1.6],
    ];
    for (const [n, r, size] of shells) {
      const pos = new Float32Array(n * 3), rnd = new Float32Array(n);
      for (let i = 0; i < n; i++) {
        const v = new THREE.Vector3().randomDirection().multiplyScalar(r * (0.8 + Math.random() * 0.4));
        pos.set([v.x, v.y, v.z], i * 3);
        rnd[i] = Math.random();
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      g.setAttribute('aRand', new THREE.BufferAttribute(rnd, 1));
      const m = new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        uniforms: { uBg: { value: 0 }, uTime: this.time, uSize: { value: size }, uPR: { value: this.renderer.getPixelRatio() } },
        vertexShader: /* glsl */ `
          attribute float aRand; uniform float uBg, uTime, uSize, uPR; varying vec3 vC; varying float vA;
          void main(){
            vec4 mv = modelViewMatrix * vec4(position, 1.0);
            float b = pow(fract(aRand * 17.3), 6.0);             // a few bright, many faint
            gl_PointSize = (0.9 + b * uSize * 1.6) * uPR;
            float t = fract(aRand * 9.1);
            vC = t < 0.15 ? vec3(1.0, 0.8, 0.6) : t < 0.35 ? vec3(0.75, 0.85, 1.0) : vec3(0.95, 0.95, 1.0);
            vA = uBg * (0.25 + 1.4 * b) * (0.8 + 0.2 * sin(uTime * (0.4 + aRand) + aRand * 50.0));
            gl_Position = projectionMatrix * mv;
          }`,
        fragmentShader: /* glsl */ `varying vec3 vC; varying float vA; void main(){ float d = length(gl_PointCoord - 0.5) * 2.0; float a = exp(-d * d * 5.0) * vA; gl_FragColor = vec4(vC * a, 1.0); }`,
      });
      const pts = new THREE.Points(g, m);
      pts.frustumCulled = false;
      pts.renderOrder = -9;
      this.bgStars.push(pts);
      this.scene.add(pts);
    }

    // far-off galaxies: small tilted smudges, some spiral-ish, some elliptical
    {
      const n = Math.round(90 * Math.max(q, 0.6));
      const pos = new Float32Array(n * 3), rnd = new Float32Array(n * 3);
      for (let i = 0; i < n; i++) {
        const v = new THREE.Vector3().randomDirection().multiplyScalar(5000 + Math.random() * 1500);
        pos.set([v.x, v.y, v.z], i * 3);
        rnd.set([Math.random(), Math.random(), Math.random()], i * 3);
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      g.setAttribute('aR', new THREE.BufferAttribute(rnd, 3));
      const m = new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        uniforms: { uBg: { value: 0 }, uPR: { value: this.renderer.getPixelRatio() } },
        vertexShader: /* glsl */ `
          attribute vec3 aR; uniform float uBg, uPR; varying vec3 vR; varying float vA;
          void main(){ vR = aR; vA = uBg; gl_PointSize = (5.0 + aR.x * 12.0) * uPR; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
        fragmentShader: /* glsl */ `
          varying vec3 vR; varying float vA;
          void main(){
            vec2 p = gl_PointCoord - 0.5;
            float a = vR.y * 6.283; p = mat2(cos(a), -sin(a), sin(a), cos(a)) * p;
            p.y /= 0.25 + 0.6 * vR.z;                          // inclination
            float r = length(p) * 2.0;
            float g = exp(-r * r * 9.0) + 0.35 * exp(-r * 3.5) * step(0.5, vR.x);
            vec3 c = mix(vec3(1.0, 0.88, 0.72), vec3(0.75, 0.82, 1.0), vR.z);
            gl_FragColor = vec4(c * g * 0.22 * vA, 1.0);
          }`,
      });
      const pts = new THREE.Points(g, m);
      pts.frustumCulled = false;
      pts.renderOrder = -9;
      this.bgGalaxies = pts;
      this.scene.add(pts);
    }

    // dust motes close to the lens, wrapped around the camera (strong parallax)
    {
      const n = Math.round(1400 * q);
      const pos = new Float32Array(n * 3), rnd = new Float32Array(n);
      for (let i = 0; i < n; i++) {
        pos.set([Math.random() * 160, Math.random() * 160, Math.random() * 160], i * 3);
        rnd[i] = Math.random();
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      g.setAttribute('aRand', new THREE.BufferAttribute(rnd, 1));
      const m = new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        uniforms: { uBg: { value: 0 }, uPR: { value: this.renderer.getPixelRatio() } },
        vertexShader: /* glsl */ `
          attribute float aRand; uniform float uBg, uPR; varying float vA;
          void main(){
            const float B = 160.0;
            vec3 p = mod(position - cameraPosition, B) - B * 0.5 + cameraPosition;
            vec4 mv = viewMatrix * vec4(p, 1.0);
            float d = -mv.z;
            gl_PointSize = clamp(60.0 * uPR / d, 1.0, 5.0);
            float edge = 1.0 - smoothstep(B * 0.3, B * 0.5, length(p - cameraPosition));
            vA = uBg * edge * smoothstep(2.0, 12.0, d) * (0.1 + 0.25 * aRand);
            gl_Position = projectionMatrix * mv;
          }`,
        fragmentShader: /* glsl */ `varying float vA; void main(){ float d = length(gl_PointCoord - 0.5) * 2.0; gl_FragColor = vec4(vec3(0.7, 0.72, 0.85) * exp(-d * d * 4.0) * vA, 1.0); }`,
      });
      const pts = new THREE.Points(g, m);
      pts.frustumCulled = false;
      this.motes = pts;
      this.scene.add(pts);
    }
  }

  /* ---------------- galaxies ---------------- */
  _buildGalaxies() {
    const sim = this.sim;
    const posAttr = new THREE.BufferAttribute(sim.pos, 3).setUsage(THREE.DynamicDrawUsage);
    const sfAttr = new THREE.BufferAttribute(sim.sf, 1).setUsage(THREE.DynamicDrawUsage);
    const f32 = (arr) => new THREE.BufferAttribute(Float32Array.from(arr), 1);
    const shared = { gal: f32(sim.gal), kind: f32(sim.kind), r0: new THREE.BufferAttribute(sim.r0, 1), rand: new THREE.BufferAttribute(sim.rand, 1) };
    this.posAttr = posAttr;
    this.sfAttr = sfAttr;

    const make = (start, count, vs, fs, uniforms, blending, order) => {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', posAttr);
      g.setAttribute('aSF', sfAttr);
      g.setAttribute('aGal', shared.gal);
      g.setAttribute('aKind', shared.kind);
      g.setAttribute('aR0', shared.r0);
      g.setAttribute('aRand', shared.rand);
      g.setDrawRange(start, count);
      const m = new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        depthTest: false,
        uniforms: { uScale: this.uScale, uTime: this.time, uFade: { value: 0 }, uDensity: this.uDensity, ...uniforms },
        vertexShader: vs,
        fragmentShader: fs,
      });
      if (blending === 'absorb') {
        m.blending = THREE.CustomBlending;
        m.blendEquation = THREE.AddEquation;
        m.blendSrc = THREE.ZeroFactor;
        m.blendDst = THREE.OneMinusSrcColorFactor;
      } else m.blending = THREE.AdditiveBlending;
      const pts = new THREE.Points(g, m);
      pts.scale.setScalar(S);
      pts.frustumCulled = false;
      pts.renderOrder = order;
      this.scene.add(pts);
      return pts;
    };
    const R = sim.ranges;
    // light first, then the gas glow, then the dust that dims both
    this.stars = make(R.bulge.start, R.bulge.count + R.star.count, STAR_VS, STAR_FS, { uSize: { value: 0.022 * S } }, 'add', 1);
    this.gas = make(R.gas.start, R.gas.count, GAS_VS, GAS_FS, { uSize: { value: 0.14 * S }, uBurst: { value: 1 } }, 'add', 2);
    this.dust = make(R.dust.start, R.dust.count, DUST_VS, DUST_FS, { uSize: { value: 0.16 * S }, uC0: { value: new THREE.Vector3() }, uC1: { value: new THREE.Vector3() } }, 'absorb', 3);
    // diffuse glow: every 3rd bulge/disk star, drawn wide and faint (indexed subset)
    this.glow = make(0, 0, GLOW_VS, GLOW_FS, { uSize: { value: 0.2 * S } }, 'add', 0);
    const idx = [];
    for (let i = R.bulge.start; i < R.star.start + R.star.count; i += 3) idx.push(i);
    this.glow.geometry.setIndex(idx);
    this.glow.geometry.setDrawRange(0, Infinity);
  }

  _buildCores() {
    const warm = createGlowSprite('rgba(255,226,170,1)', 'rgba(255,170,90,0)', 128);
    const cool = createGlowSprite('rgba(205,222,255,1)', 'rgba(130,140,255,0)', 128);
    const white = createGlowSprite('rgba(255,248,236,1)', 'rgba(200,170,255,0)', 128);
    const sprite = (tex) => {
      const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false, depthTest: false, blending: THREE.AdditiveBlending, opacity: 0 }));
      s.renderOrder = 4;
      this.scene.add(s);
      return s;
    };
    this.coreGlow = [sprite(warm), sprite(cool)];
    this.centreGlow = sprite(white); // the merged nucleus, and the light that becomes the glare
  }

  /* ---------------- queries (world space) ---------------- */
  coreWorld(i, out) {
    const c = this.sim.cores[i];
    return out.set(c[0] * S, c[1] * S, c[2] * S);
  }
  particleWorld(i, out) {
    const p = this.sim.pos;
    return out.set(p[i * 3] * S, p[i * 3 + 1] * S, p[i * 3 + 2] * S);
  }

  /**
   * Apply a state from the timeline.
   * st: { simT, gal, bg, glow, centre, burst, cam: {pos, look, fov, film} }
   */
  update(time, st) {
    this.time.value = time;
    this.sim.seek(st.simT, 45);
    this.posAttr.needsUpdate = true;
    this.sfAttr.needsUpdate = true;

    const bg = st.bg;
    this.sky.material.uniforms.uBg.value = bg;
    for (const p of this.bgStars) p.material.uniforms.uBg.value = bg;
    this.bgGalaxies.material.uniforms.uBg.value = bg;
    this.motes.material.uniforms.uBg.value = bg;
    this.stars.material.uniforms.uFade.value = st.gal;
    this.gas.material.uniforms.uFade.value = st.gal;
    this.gas.material.uniforms.uBurst.value = st.burst;
    this.dust.material.uniforms.uFade.value = st.gal;
    this.glow.material.uniforms.uFade.value = st.gal;
    const du = this.dust.material.uniforms;
    du.uC0.value.fromArray(this.sim.cores[0]);
    du.uC1.value.fromArray(this.sim.cores[1]);

    // camera
    const cam = this.camera;
    cam.position.copy(st.cam.pos);
    this.look.copy(st.cam.look);
    cam.lookAt(this.look);
    if (cam.fov !== st.cam.fov || cam.filmOffset !== st.cam.film) {
      cam.fov = st.cam.fov;
      cam.filmOffset = st.cam.film;
      cam.updateProjectionMatrix();
      this._updateScale();
    }

    // glows on the cores: size in world units, so they grow as we approach
    const sep = this.sim.separation();
    const merged = 1 - THREE.MathUtils.smoothstep(sep, 0.15, 0.9);
    for (let i = 0; i < 2; i++) {
      const s = this.coreGlow[i];
      this.coreWorld(i, s.position);
      s.scale.setScalar(S * (0.32 + 0.04 * Math.sin(time * 0.5 + i)));
      s.material.opacity = st.glow * st.gal * (1 - merged * 0.6) * (i === 0 ? 0.32 : 0.3);
    }
    const c = this.centreGlow;
    c.position.copy(this.coreGlow[0].position).lerp(this.coreGlow[1].position, 0.46);
    c.scale.setScalar(S * (0.35 + merged * 0.25 + st.centre * 1.2));
    c.material.opacity = Math.min(1, (merged * 0.3 + st.centre * 0.8) * st.gal);
  }

  _updateScale() {
    const h = this.renderer.getDrawingBufferSize(new THREE.Vector2()).y;
    this.uScale.value = h / (2 * Math.tan(THREE.MathUtils.degToRad(this.camera.fov) / 2));
  }

  resize(w, h) {
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this._updateScale();
  }

  dispose() {
    this.scene.traverse((o) => {
      if (o.geometry) o.geometry.dispose();
      if (o.material) {
        if (o.material.map) o.material.map.dispose();
        o.material.dispose();
      }
    });
    this.scene.clear();
  }
}
