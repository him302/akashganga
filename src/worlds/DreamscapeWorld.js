import * as THREE from 'three';
import { fbm2 } from '../utils/noise.js';
import { glslNoiseDyn } from '../utils/noise.js';
import { gradientEnvironment, QUALITY } from '../utils/environment.js';
import { CameraController } from '../components/CameraController.js';
import { Astronaut } from '../components/Astronaut.js';
import { AstronautMotion } from '../animations/astronautAnimation.js';

/*
 * WORLD 03 — DREAMSCAPE
 *
 * An elevated alien meadow at golden hour. The astronaut walks along a
 * grassy ridge above a deep valley; ranges of mountains recede into
 * warm haze; dramatic clouds catch the low sun; an enormous ringed body
 * hangs in the sky. Strange flowers and lantern-like plants glow softly
 * in the grass, and pollen drifts in the light.
 *
 * Direction: the sun sets toward -Z (slightly left); the giant body rises
 * up and to the right. The ridge runs along X through the origin.
 */

const SUN_DIR = new THREE.Vector3(-0.22, 0.07, -1).normalize();
const BODY_DIR = new THREE.Vector3(0.45, 0.24, -1).normalize();
const FOG_COLOR = new THREE.Color(0xd08a6a);
const FOG_DENSITY = 0.00042;

export function heightAt(x, z) {
  const r = Math.hypot(x, z);
  let h = fbm2(x * 0.0035 + 3.1, z * 0.0035 - 7.3, 5) * 18;
  // the ridge we walk on, falling away into the valley ahead
  h += 40 * Math.exp(-Math.pow(z / 60, 2)) * (0.85 + 0.15 * Math.cos(x * 0.004));
  h -= 26 * THREE.MathUtils.smoothstep(-z, 60, 420) * (1 - THREE.MathUtils.smoothstep(r, 600, 1200));
  h += fbm2(x * 0.035, z * 0.035, 3) * 1.1;
  const ridged = 1 - Math.abs(fbm2(x * 0.0017 + 11.0, z * 0.0017 + 5.0, 5) * 1.6);
  h += THREE.MathUtils.smoothstep(r, 420, 1500) * Math.pow(Math.max(ridged, 0), 2.2) * 520;
  return h;
}

export class DreamscapeWorld {
  constructor({ renderer }) {
    this.renderer = renderer;
    this.scene = new THREE.Scene();
    this.scene.fog = new THREE.FogExp2(FOG_COLOR, FOG_DENSITY);
    this.camera = new THREE.PerspectiveCamera(52, window.innerWidth / window.innerHeight, 0.1, 20000);
    this.exposure = 1.0;
    this.bloom = { strength: 0.42, threshold: 0.86, radius: 0.6 };
    this.H = heightAt(0, 0);
    this.time = { value: 0 };

    this._buildSky();
    this._buildBody();
    this._buildRanges();
    this._buildTerrain();
    this._buildVegetation();
    this._buildPollen();
    this._buildLights();

    const H = this.H;
    this.cam = new CameraController(this.camera, [
      // the sun sets at the left of frame, the giant hangs at the right; the
      // astronaut walks the ridge between them, in the lower-left third
      { p: -0.1, pos: [2, H + 7, 16], look: [-2, H + 2, -10], fov: 54 },
      { p: 0.0, pos: [-0.8, H + 1.35, 6.2], look: [-4.2, H + 1.2, -1.5], fov: 40, shift: -0.12 },
      { p: 0.2, pos: [-5.2, H + 1.25, 5.4], look: [0, H + 1.6, -6], fov: 42, roll: 0.015, shift: -0.1 },
      { p: 0.42, pos: [3.5, H + 1.15, 5.5], look: [-1, H + 3.5, -40], fov: 44 },
      { p: 0.62, pos: [6.5, H + 1.8, 8.0], look: [6, H + 22, -200], fov: 48 },
      { p: 0.82, pos: [8, H + 8, 20], look: [20, H + 70, -700], fov: 52 },
      { p: 1.0, pos: [4, H + 16, 26], look: [40, H + 240, -1600], fov: 56 },
    ]);
    this.cam.handheld = 0.5;
  }

  /* ---------------- sky ---------------- */
  _buildSky() {
    this.skyU = { uSun: { value: SUN_DIR }, uTime: this.time, uOct: { value: 5 }, uZero: { value: 0 } };
    const sky = new THREE.Mesh(
      new THREE.SphereGeometry(15000, 64, 32),
      new THREE.ShaderMaterial({
        uniforms: this.skyU,
        side: THREE.BackSide,
        depthWrite: false,
        fog: false,
        vertexShader: `varying vec3 vD; void main(){ vD = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
        fragmentShader: /* glsl */ `
          uniform vec3 uSun; uniform float uTime;
          varying vec3 vD;
          ${glslNoiseDyn}
          float h12(vec2 p){ vec3 p3 = fract(vec3(p.xyx) * .1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
          void main(){
            vec3 d = normalize(vD);
            float h = d.y;
            float sd = max(dot(d, uSun), 0.0);
            vec3 zen = vec3(0.035, 0.07, 0.16);
            vec3 mid = vec3(0.42, 0.26, 0.4);
            vec3 hor = vec3(1.0, 0.56, 0.24);
            vec3 col = mix(hor, mid, smoothstep(0.0, 0.2, h));
            col = mix(col, zen, smoothstep(0.14, 0.7, h));
            col = mix(col, hor * 1.15, pow(sd, 3.0) * smoothstep(0.5, 0.0, h) * 0.6);
            col += vec3(1.0, 0.6, 0.28) * pow(sd, 8.0) * 0.8;
            col += vec3(1.0, 0.86, 0.62) * pow(sd, 90.0) * 2.5;
            col += vec3(1.0, 0.95, 0.85) * smoothstep(0.99955, 0.9998, sd) * 14.0;
            if (h < 0.0) col = mix(hor * 0.85, vec3(0.32, 0.2, 0.22), smoothstep(0.0, -0.25, h));
            // stars appearing in the deepening zenith
            vec2 g = vec2(atan(d.z, d.x) * 260.0, h * 260.0);
            col += step(0.9965, h12(floor(g))) * smoothstep(0.35, 0.8, h) * 0.6;
            // dramatic clouds on a curved layer, lit from the low sun
            if (h > 0.0) {
              vec2 uv = d.xz / (h + 0.06);
              float n = fbm(vec3(uv * 0.55 + vec2(uTime * 0.006, 0.0), 1.0)) * 0.5 + 0.5;
              float streak = fbm(vec3(uv.x * 0.25, uv.y * 1.6, 7.0)) * 0.5 + 0.5;
              float c = smoothstep(0.52, 0.78, n * 0.75 + streak * 0.35);
              c *= smoothstep(0.0, 0.05, h) * (1.0 - smoothstep(0.3, 0.6, h));
              vec3 lit = mix(vec3(0.36, 0.2, 0.3), vec3(1.0, 0.62, 0.32), pow(sd, 2.5));
              lit += vec3(1.0, 0.82, 0.55) * pow(sd, 16.0) * 1.2;
              vec3 cc = lit * (0.55 + 0.75 * n);
              col = mix(col, cc, c * 0.92);
            }
            gl_FragColor = vec4(col, 1.0);
          }`,
      })
    );
    sky.renderOrder = -100;
    sky.frustumCulled = false;
    this.sky = sky;
    this.scene.add(sky);
  }

  /* ---------------- the enormous celestial body ---------------- */
  _buildBody() {
    const g = new THREE.Group();
    g.position.copy(BODY_DIR).multiplyScalar(11000);
    const u = { uSun: { value: SUN_DIR }, uOct: { value: 5 }, uZero: { value: 0 }, uHaze: { value: new THREE.Color(0xc79a9e) } };
    const planet = new THREE.Mesh(
      new THREE.SphereGeometry(3100, 96, 64),
      new THREE.ShaderMaterial({
        uniforms: u,
        fog: false,
        vertexShader: `varying vec3 vN; varying vec3 vO; varying vec3 vW; void main(){ vO = normalize(position); vN = normalize(mat3(modelMatrix) * normal); vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`,
        fragmentShader: /* glsl */ `
          uniform vec3 uSun; uniform vec3 uHaze;
          varying vec3 vN; varying vec3 vO; varying vec3 vW;
          ${glslNoiseDyn}
          void main(){
            // banded gas giant, tilted bands
            float y = vO.y * 0.9 + vO.x * 0.25;
            y += fbm(vO * 2.5) * 0.08;
            float bands = 0.5 + 0.5 * sin(y * 18.0);
            vec3 alb = mix(vec3(0.86, 0.66, 0.56), vec3(0.3, 0.38, 0.6), bands);
            alb *= 0.85 + 0.3 * (fbm(vec3(vO.x * 3.0, y * 30.0, vO.z * 3.0)) * 0.5 + 0.5);
            vec3 N = normalize(vN);
            vec3 V = normalize(cameraPosition - vW);
            float ndl = dot(N, uSun);
            float nv = max(dot(N, V), 0.0);
            // the sun sets behind it: a lit crescent on the sun-facing limb...
            vec3 col = alb * smoothstep(-0.2, 0.5, ndl) * 1.6;
            // ...the night face glows faintly with light scattered by its own atmosphere and the sky
            col += alb * vec3(0.32, 0.26, 0.42) * 0.35;
            // forward-scattering atmosphere ring, strongest toward the sun
            float limb = pow(1.0 - nv, 5.0);
            float fwd = pow(max(dot(-V, uSun), 0.0), 2.0);
            col += vec3(1.0, 0.62, 0.4) * limb * (0.5 + fwd * 2.5);
            // kilometres of warm air in between
            col = mix(col, uHaze, 0.16);
            gl_FragColor = vec4(col, 1.0);
          }`,
      })
    );
    const ring = new THREE.Mesh(
      new THREE.RingGeometry(4000, 6500, 256, 1),
      new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        fog: false,
        side: THREE.DoubleSide,
        uniforms: { uHaze: u.uHaze },
        vertexShader: `varying vec2 vP; void main(){ vP = position.xy; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
        fragmentShader: /* glsl */ `
          uniform vec3 uHaze; varying vec2 vP;
          float h(float x){ return fract(sin(x * 61.7) * 43758.5); }
          void main(){
            float r = (length(vP) - 4000.0) / 2500.0;
            float f = floor(r * 120.0);
            float a = (0.25 + 0.75 * h(f)) * smoothstep(0.0, 0.08, r) * (1.0 - smoothstep(0.88, 1.0, r));
            gl_FragColor = vec4(mix(vec3(0.95, 0.85, 0.8), uHaze, 0.4), a * 0.45);
          }`,
      })
    );
    ring.rotation.set(-1.15, 0.25, 0.42);
    g.add(planet, ring);
    g.lookAt(0, 0, 0);
    this.body = g;
    this.scene.add(g);
  }

  /* ---------------- distant ranges (atmospheric depth) ---------------- */
  _buildRanges() {
    const layers = [
      { dist: 2600, height: 520, color: 0x4b3340, seed: 1 },
      { dist: 3900, height: 760, color: 0x7a4c56, seed: 2 },
      { dist: 5600, height: 980, color: 0xa86c62, seed: 3 },
    ];
    layers.forEach(({ dist, height, color, seed }) => {
      const N = 420;
      const pos = [];
      const idx = [];
      for (let i = 0; i <= N; i++) {
        const a = -Math.PI * 0.85 + (i / N) * Math.PI * 1.7;
        const x = Math.sin(a) * dist, z = -Math.cos(a) * dist;
        const r = 1 - Math.abs(fbm2(i * 0.045 + seed * 10, seed, 5) * 1.7);
        const top = height * (0.35 + 0.65 * Math.pow(Math.max(r, 0), 1.6));
        pos.push(x, top, z, x, -200, z);
        if (i < N) {
          const k = i * 2;
          idx.push(k, k + 1, k + 2, k + 1, k + 3, k + 2);
        }
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      g.setIndex(idx);
      const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color, fog: false, side: THREE.DoubleSide }));
      m.renderOrder = -90;
      this.scene.add(m);
    });
  }

  /* ---------------- terrain ---------------- */
  _terrainMesh(size, segs, drop) {
    const geo = new THREE.PlaneGeometry(size, size, segs, segs).rotateX(-Math.PI / 2);
    const p = geo.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i), z = p.getZ(i);
      let h = heightAt(x, z);
      if (drop) h -= drop * (1 - THREE.MathUtils.smoothstep(Math.max(Math.abs(x), Math.abs(z)), 112, 126));
      p.setY(i, h);
    }
    geo.computeVertexNormals();
    const n = geo.attributes.normal;
    const col = new Float32Array(p.count * 3);
    const c = new THREE.Color();
    // (colours are converted to linear space - keep them bright enough to survive)
    const grass = new THREE.Color(0x4a7a2a), lush = new THREE.Color(0x6a9a34), moss = new THREE.Color(0x356f52);
    const rock = new THREE.Color(0x7a6a6c), snow = new THREE.Color(0xe8dfe6);
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
      const slope = 1 - n.getY(i);
      const v = fbm2(x * 0.02, z * 0.02, 3) * 0.5 + 0.5;
      c.copy(grass).lerp(lush, v).lerp(moss, THREE.MathUtils.smoothstep(fbm2(x * 0.006 + 4, z * 0.006, 3), 0.1, 0.4));
      c.lerp(rock, THREE.MathUtils.smoothstep(slope, 0.25, 0.5));
      c.lerp(snow, THREE.MathUtils.smoothstep(y, 300, 380) * (1 - THREE.MathUtils.smoothstep(slope, 0.55, 0.8)));
      col.set([c.r, c.g, c.b], i * 3);
    }
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    const mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.96, metalness: 0 }));
    mesh.receiveShadow = true;
    return mesh;
  }

  _buildTerrain() {
    this.scene.add(this._terrainMesh(3600, Math.round(400 * Math.sqrt(QUALITY)), 2.2));
    this.scene.add(this._terrainMesh(240, Math.round(200 * Math.sqrt(QUALITY)), 0));
  }

  /* ---------------- vegetation ---------------- */
  _vegMaterial(isGrass) {
    return new THREE.ShaderMaterial({
      uniforms: {
        uTime: this.time,
        uSun: { value: SUN_DIR },
        uFogColor: { value: FOG_COLOR },
        uFogDensity: { value: FOG_DENSITY },
      },
      side: THREE.DoubleSide,
      vertexShader: /* glsl */ `
        attribute float aBloom;     // 0 stem/blade base .. 1 bloom/tip
        attribute vec3 aColor;      // per-instance bloom/tip colour
        attribute float aGlow;      // per-instance luminosity
        uniform float uTime;
        varying vec3 vCol; varying float vBloom; varying float vGlow; varying vec3 vW; varying vec3 vN;
        void main(){
          vec3 p = position;
          vec4 base = instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
          float sway = sin(uTime * 1.3 + base.x * 0.35 + base.z * 0.2) * 0.6 + sin(uTime * 2.7 + base.x) * 0.25;
          p.x += sway * 0.06 * p.y * p.y * ${isGrass ? '2.2' : '1.0'};
          vec4 w = modelMatrix * instanceMatrix * vec4(p, 1.0);
          vW = w.xyz;
          vN = normalize(mat3(modelMatrix * instanceMatrix) * normal);
          vCol = aColor; vBloom = aBloom; vGlow = aGlow;
          gl_Position = projectionMatrix * viewMatrix * w;
        }`,
      fragmentShader: /* glsl */ `
        uniform vec3 uSun, uFogColor; uniform float uFogDensity, uTime;
        varying vec3 vCol; varying float vBloom; varying float vGlow; varying vec3 vW; varying vec3 vN;
        void main(){
          // base colour matches the terrain's grass so the meadow blends into the ground
          vec3 stem = ${isGrass ? 'vec3(0.07, 0.17, 0.03)' : 'vec3(0.08, 0.16, 0.05)'};
          vec3 alb = mix(stem, vCol, ${isGrass ? 'smoothstep(0.1, 1.0, vBloom)' : 'step(0.5, vBloom)'});
          vec3 N = normalize(vN);
          vec3 V = normalize(cameraPosition - vW);
          float ndl = abs(dot(N, uSun)) * 0.6 + 0.4 * max(dot(N, uSun), 0.0);
          // translucency: leaves and petals glow when backlit by the low sun
          float back = pow(max(dot(-V, uSun), 0.0), 3.0);
          vec3 sunCol = vec3(1.0, 0.62, 0.32);
          vec3 sky = vec3(0.55, 0.42, 0.5);
          vec3 col = alb * (sunCol * ndl * 1.4 + sky * 0.8);
          col += alb * sunCol * (0.35 + back * 1.8) * (0.4 + vBloom);
          float pulse = 0.75 + 0.25 * sin(uTime * 1.7 + vW.x * 2.0 + vW.z);
          col += vCol * vGlow * pulse * ${isGrass ? 'pow(vBloom, 4.0) * 1.2' : 'step(0.5, vBloom) * 2.2'};
          float dist = length(vW - cameraPosition);
          float fog = 1.0 - exp(-pow(dist * uFogDensity, 2.0));
          gl_FragColor = vec4(mix(col, uFogColor, fog), 1.0);
        }`,
    });
  }

  _scatter(count, radius, accept) {
    const out = [];
    let tries = 0;
    while (out.length < count && tries < count * 8) {
      tries++;
      const r = radius * Math.sqrt(Math.random());
      const a = Math.random() * Math.PI * 2;
      const x = Math.cos(a) * r, z = Math.sin(a) * r * 0.75 - 4;
      const y = heightAt(x, z);
      const slope = Math.abs(heightAt(x + 0.5, z) - y) + Math.abs(heightAt(x, z + 0.5) - y);
      if (slope > 0.45) continue;
      if (accept && !accept(x, z)) continue;
      out.push({ x, y, z });
    }
    return out;
  }

  _instanced(geo, mat, spots, scaleFn, colorFn) {
    const n = spots.length;
    const mesh = new THREE.InstancedMesh(geo, mat, n);
    const colors = new Float32Array(n * 3), glow = new Float32Array(n);
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), e = new THREE.Euler();
    spots.forEach((p, i) => {
      const sc = scaleFn();
      q.setFromEuler(e.set((Math.random() - 0.5) * 0.25, Math.random() * Math.PI * 2, (Math.random() - 0.5) * 0.25));
      m.compose(new THREE.Vector3(p.x, p.y - 0.02, p.z), q, s.setScalar(sc));
      mesh.setMatrixAt(i, m);
      const { color, g } = colorFn();
      colors.set([color.r, color.g, color.b], i * 3);
      glow[i] = g;
    });
    geo.setAttribute('aColor', new THREE.InstancedBufferAttribute(colors, 3));
    geo.setAttribute('aGlow', new THREE.InstancedBufferAttribute(glow, 1));
    mesh.frustumCulled = false;
    return mesh;
  }

  _buildVegetation() {
    // ---- grass: single tapered blades, tips catch the sun; a few glow ----
    const blade = new THREE.BufferGeometry();
    blade.setAttribute('position', new THREE.Float32BufferAttribute([-0.025, 0, 0, 0.025, 0, 0, -0.012, 0.28, 0.01, 0.012, 0.28, 0.01, 0, 0.55, 0.03], 3));
    blade.setAttribute('normal', new THREE.Float32BufferAttribute([0, 0.3, 1, 0, 0.3, 1, 0, 0.3, 1, 0, 0.3, 1, 0, 0.3, 1], 3));
    blade.setAttribute('aBloom', new THREE.Float32BufferAttribute([0, 0, 0.5, 0.5, 1], 1));
    blade.setIndex([0, 1, 2, 1, 3, 2, 2, 3, 4]);
    const grassSpots = this._scatter(Math.round(90000 * QUALITY), 55);
    const tip = new THREE.Color(0x7c9450), gold = new THREE.Color(0xb89a5a), cyan = new THREE.Color(0x5af0d8);
    this.scene.add(
      this._instanced(blade, this._vegMaterial(true), grassSpots, () => 0.32 + Math.random() * 0.55, () => {
        const lum = Math.random() < 0.05;
        return { color: lum ? cyan : tip.clone().lerp(gold, Math.random()), g: lum ? 1 : 0 };
      })
    );

    // ---- strange flowers: thin stems with bulbous, softly luminous blooms ----
    const stem = new THREE.CylinderGeometry(0.006, 0.01, 0.42, 5, 1).translate(0, 0.21, 0);
    const bloom = new THREE.IcosahedronGeometry(0.055, 1).scale(1, 0.7, 1).translate(0, 0.45, 0);
    const petals = new THREE.ConeGeometry(0.075, 0.07, 7, 1, true).rotateX(Math.PI).translate(0, 0.43, 0);
    const flower = mergeTagged([stem, 0], [bloom, 1], [petals, 1]);
    const palette = [0xff3fb0, 0xc04dff, 0xffb347, 0xffe0f0, 0x5ad8ff];
    const flowerSpots = this._scatter(Math.round(3200 * QUALITY), 60);
    this.scene.add(
      this._instanced(flower, this._vegMaterial(false), flowerSpots, () => 0.7 + Math.random() * 0.9, () => ({
        color: new THREE.Color(palette[Math.floor(Math.random() * palette.length)]),
        g: 0.12 + Math.random() * 0.3,
      }))
    );

    // ---- lantern plants: tall curved stalks with a glowing seed orb ----
    const stalk = new THREE.CylinderGeometry(0.01, 0.02, 1.3, 6, 6).translate(0, 0.65, 0);
    const sp = stalk.attributes.position;
    for (let i = 0; i < sp.count; i++) sp.setX(i, sp.getX(i) + Math.pow(sp.getY(i) / 1.3, 2) * 0.18);
    const orb = new THREE.SphereGeometry(0.075, 14, 10).translate(0.18, 1.34, 0);
    const lantern = mergeTagged([stalk, 0], [orb, 1]);
    const lanternSpots = this._scatter(Math.round(140 * QUALITY), 55);
    this.scene.add(
      this._instanced(lantern, this._vegMaterial(false), lanternSpots, () => 0.8 + Math.random() * 0.8, () => ({
        color: new THREE.Color(Math.random() < 0.6 ? 0x9ff3ff : 0xffc56e),
        g: 0.5,
      }))
    );
  }

  _buildPollen() {
    const n = Math.round(1100 * QUALITY);
    const pos = new Float32Array(n * 3), col = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      const x = (Math.random() - 0.5) * 70, z = (Math.random() - 0.5) * 50 - 5;
      pos.set([x, heightAt(x, z) + 0.2 + Math.random() * 3.5, z], i * 3);
      col.set(Math.random() < 0.7 ? [1.0, 0.78, 0.4] : [0.5, 1.0, 0.92], i * 3);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    this.pollen = new THREE.Points(
      g,
      new THREE.ShaderMaterial({
        uniforms: { uTime: this.time, uPR: { value: Math.min(devicePixelRatio, 2) } },
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        vertexShader: /* glsl */ `
          attribute vec3 color; uniform float uTime, uPR; varying vec3 vC; varying float vA;
          void main(){
            vec3 p = position + vec3(sin(uTime * 0.3 + position.z) * 0.6, sin(uTime * 0.5 + position.x * 2.0) * 0.25, cos(uTime * 0.25 + position.x) * 0.6);
            vec4 mv = modelViewMatrix * vec4(p, 1.0);
            gl_Position = projectionMatrix * mv;
            gl_PointSize = clamp(16.0 / -mv.z, 1.0, 7.0) * uPR;
            vC = color; vA = 0.55 + 0.45 * sin(uTime * 2.0 + position.x * 5.0);
          }`,
        fragmentShader: `varying vec3 vC; varying float vA; void main(){ float d = length(gl_PointCoord-0.5)*2.0; float a = exp(-d*d*4.0)*vA; gl_FragColor = vec4(vC*a*1.4, a); }`,
      })
    );
    this.pollen.frustumCulled = false;
    this.scene.add(this.pollen);
  }

  _buildLights() {
    const sun = new THREE.DirectionalLight(0xffa868, 3.0);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    const sc = sun.shadow.camera;
    sc.left = sc.bottom = -14;
    sc.right = sc.top = 14;
    sc.near = 1;
    sc.far = 160;
    sun.shadow.bias = -0.0004;
    sun.shadow.normalBias = 0.03;
    this.sun = sun;
    this.scene.add(sun, sun.target);
    this.scene.add(new THREE.HemisphereLight(0x8a74b8, 0x1e2a14, 0.9));
    const fill = new THREE.DirectionalLight(0xc0a8e0, 0.7);
    fill.position.set(-20, 25, 60);
    this.scene.add(fill);
    const rim = new THREE.DirectionalLight(0xff8a5a, 0.8); // warm bounce from the sunset sky
    rim.position.set(-30, 10, -60);
    this.scene.add(rim);
  }

  setAstronaut(gltf) {
    this.astro = new Astronaut(gltf, { clone: true });
    this.motion = new AstronautMotion(this.astro);
    this.motion.pivot.set(0, 0, 0);
    this.scene.add(this.astro.root);
    this.scene.environment = gradientEnvironment(this.renderer, {
      zenith: 0x1a2240,
      horizon: 0xd88050,
      ground: 0x1a2412,
      sunDir: SUN_DIR,
      sunColor: 0xffb070,
      sunIntensity: 30,
      sunSharpness: 200,
    });
  }

  update(p, time, dt) {
    this.time.value = time;
    this.cam.apply(p, time);
    // never let the camera sink into the hillside
    const ground = heightAt(this.camera.position.x, this.camera.position.z) + 0.85;
    if (this.camera.position.y < ground) this.camera.position.y = ground;
    this.sky.position.copy(this.camera.position);

    if (this.motion) {
      // walk east along the ridge, then stop and turn toward the sunset / the giant
      const walkT = THREE.MathUtils.smoothstep(p, 0.08, 0.62);
      const x = THREE.MathUtils.lerp(-4.5, 2.2, walkT);
      const z = -0.6 * Math.sin(walkT * Math.PI);
      const moving = THREE.MathUtils.smoothstep(p, 0.06, 0.14) * (1 - THREE.MathUtils.smoothstep(p, 0.55, 0.64));
      const turn = THREE.MathUtils.smoothstep(p, 0.58, 0.8);
      // the suit faces model +X: yaw 0 walks along +x; 1.15 faces the giant
      const heading = Math.atan2(0.6 * Math.PI * Math.cos(walkT * Math.PI), 6.7); // follow the curve
      const yaw = THREE.MathUtils.lerp(heading, 1.15, turn);
      this.motion.setBase(new THREE.Vector3(x, heightAt(x, z), z), yaw);
      this.motion.weights.walk = moving;
      this.motion.walkSpeed = moving * 0.55;
      this.motion.update(time, dt);
      const a = this.astro.root.position;
      this.sun.position.copy(a).addScaledVector(SUN_DIR, 80);
      this.sun.target.position.copy(a);
    }
  }

  resize(w, h) {
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }
}

/** Merge geometries, tagging each one's vertices with aBloom = tag. */
function mergeTagged(...parts) {
  const pos = [], nor = [], tag = [], idx = [];
  let offset = 0;
  for (const [g0, t] of parts) {
    const g = g0.index ? g0 : g0;
    const p = g.attributes.position, n = g.attributes.normal;
    for (let i = 0; i < p.count; i++) {
      pos.push(p.getX(i), p.getY(i), p.getZ(i));
      nor.push(n.getX(i), n.getY(i), n.getZ(i));
      tag.push(t);
    }
    if (g.index) for (let i = 0; i < g.index.count; i++) idx.push(g.index.getX(i) + offset);
    else for (let i = 0; i < p.count; i++) idx.push(i + offset);
    offset += p.count;
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  out.setAttribute('aBloom', new THREE.Float32BufferAttribute(tag, 1));
  out.setIndex(idx);
  return out;
}
