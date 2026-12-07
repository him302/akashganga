import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { fbm2, fbm3 } from '../utils/noise.js';
import { glslNoiseDyn } from '../utils/noise.js';
import { gradientEnvironment, QUALITY } from '../utils/environment.js';
import { CameraController } from '../components/CameraController.js';
import { Astronaut } from '../components/Astronaut.js';
import { AstronautMotion } from '../animations/astronautAnimation.js';
import { SUN_DIR, FOG_COLOR, FOG_DENSITY, SUN_COL, SKY_COL, FOG_GLSL, VNOISE_GLSL, rng } from './dreamscape/common.js';
import { heightAt, FALLS } from './dreamscape/terrain.js';
import { buildMoon } from './dreamscape/moon.js';
import { buildRanges } from './dreamscape/ranges.js';
import { buildWaterfall } from './dreamscape/waterfall.js';
import { buildTrees } from './dreamscape/trees.js';
import { FALL, fallState, SKYDIVE, LIE, SIT, SQUAT, HEAD_DIR, SIDE_DIR } from './dreamscape/skyfall.js';
import { TITAN_R, buildTitan } from './dreamscape/titan.js';
import { buildJupiter } from './dreamscape/jupiter.js';
import { TitanHud } from './dreamscape/hud.js';

export { heightAt };

// [species, x, z, scale, [lean x, lean z], seed] - the old broadleaf giants
// stand on the left of the frame, the cherries on the right and ahead
const PLANTS = [
  ['oak', -10, 1.2, 1.0, [0.35, 0.1], 3],
  ['oak', -27, -14, 1.1, [0.2, 0.2], 5],
  ['oak', -21, 15, 1.05, [0.3, -0.2], 7],
  ['oak', -46, -3, 1.2, [0.1, 0.0], 9],
  ['cherry', 10.5, -3.5, 1.15, [-0.3, 0.1], 11],
  ['cherry', 19, -17, 1.1, [-0.2, 0.2], 13],
  ['cherry', 28, -4, 1.25, [-0.3, 0.0], 17],
  ['cherry', 14, 13, 1.0, [-0.2, -0.3], 19],
  ['cherry', 4, -25, 0.95, [0.0, 0.2], 23],
  ['cherry', 36, -21, 1.2, [-0.2, 0.1], 29],
];

/*
 * WORLD 03 — DREAMSCAPE
 *
 * A sunlit valley. The astronaut walks a meadow ridge of deep, wind-combed
 * grass and white flowers. Old mossy broadleaf giants spread their crooked
 * limbs over the left of the frame; gnarled cherry trees in full pink bloom
 * shed petals on the breeze. Below, a river drops off a plateau as a tall
 * waterfall into a misty gorge, and forested mountains rise into low cloud.
 * A daytime moon hangs in the blue sky.
 *
 * Direction: the sun stands above the far left of frame (-Z, slightly left),
 * so the grass, leaves and blossom glow with backlight; the moon is up and to
 * the right; the falls are ahead, a little left. The ridge runs along X.
 */

export class DreamscapeWorld {
  constructor({ renderer }) {
    this.renderer = renderer;
    this.scene = new THREE.Scene();
    this.scene.fog = new THREE.FogExp2(FOG_COLOR, FOG_DENSITY);
    this.camera = new THREE.PerspectiveCamera(52, window.innerWidth / window.innerHeight, 0.1, 20000);
    this.exposure = 1.0;
    this.bloom = { strength: 0.24, threshold: 0.95, radius: 0.5 };
    this.cinema = {
      blur: 0, dof: 0.35, focus: new THREE.Vector2(0.5, 0.5), rays: 0.22, flare: 0.08,
      sun: new THREE.Vector2(0.5, 0.5), sunVisible: 0, chroma: 0.0015, vignette: 0.22, grain: 0.025,
    };
    this.H = heightAt(0, 0);
    this.time = { value: 0 };
    this.clock = 0; // world time: runs slow during the slow-motion landing
    this.impact = { value: new THREE.Vector4(0, 0, -1, 0) }; // x, z, progress, strength
    this.LAND = new THREE.Vector3(-1.5, heightAt(-1.5, 0), 0); // in the open, clear of the oak canopy
    this.terrainSink = { value: 0 }; // 1 from high up: the terrain's edges bend into the globe
    this._fall = fallState(FALL.start);
    this.titan = buildTitan(new THREE.Vector3(this.LAND.x, this.H - 40, this.LAND.z));
    this.scene.add(this.titan);
    this.hud = new TitanHud();
    this.fogU = { uFogColor: { value: FOG_COLOR }, uFogDensity: { value: FOG_DENSITY } };

    this._buildSky();
    this.moon = buildMoon();
    this.scene.add(this.moon);
    this.jupiter = buildJupiter();
    this.scene.add(this.jupiter);
    this.ranges = buildRanges();
    this.scene.add(this.ranges);
    this._buildTerrain();
    this.waterfall = buildWaterfall({ time: this.time, fogU: this.fogU, quality: QUALITY });
    this.scene.add(this.waterfall);
    this._buildGrass();
    this._buildFlowers();
    this._buildRocks();
    this.scene.add(buildTrees({ time: this.time, fogU: this.fogU, quality: QUALITY, plants: PLANTS }));
    this._buildPetals();
    this._buildPollen();
    this._buildLights();

    const H = this.H;
    // the walk and its shots, as before, now follow the landing (q = progress of the walk)
    const at = (q) => FALL.stand + q * (1 - FALL.stand);
    const L = this.LAND;
    const C = L.clone().addScaledVector(HEAD_DIR, 0.1).setY(L.y + 0.4); // his body, lying in the grass
    const k = (v) => [v.x, v.y, v.z];
    const off = (base, side, head, up) => k(base.clone().addScaledVector(SIDE_DIR, side).addScaledVector(HEAD_DIR, head).setY(base.y + up));
    // (in orbit and in the freefall the camera rides with him: see update())
    this.cam = new CameraController(this.camera, [
      // slow motion, straight down from above: he falls away from us into the grass
      { p: FALL.slow + 0.04, pos: off(C, 0, -0.5, 15), look: k(C), fov: 42 },
      { p: FALL.touch, pos: off(C, 0, -0.4, 6.2), look: k(C), fov: 40, roll: 0.25 },
      { p: FALL.wake, pos: off(C, 0, -0.35, 4.4), look: k(C), fov: 40, roll: 0.45 },
      // down at his level as he comes round and sits up
      { p: FALL.sit, pos: off(C, 3.0, -1.6, 0.6), look: off(C, 0, -0.2, 0.35), fov: 36 },
      { p: FALL.stand - 0.01, pos: off(C, 2.2, -3.4, 1.25), look: off(C, 0, 0, 1.2), fov: 38 },
      // ...and on into the walk
      { p: at(0.06), pos: [1.6, H + 1.35, 6.0], look: [-1.8, H + 1.2, -1.5], fov: 40, shift: -0.12 },
      { p: at(0.2), pos: [-5.2, H + 1.25, 5.4], look: [0, H + 1.6, -6], fov: 42, roll: 0.015, shift: -0.1 },
      { p: at(0.42), pos: [3.5, H + 1.15, 5.5], look: [-1, H + 3.5, -40], fov: 44 },
      { p: at(0.62), pos: [6.5, H + 1.8, 8.0], look: [6, H + 22, -200], fov: 48 },
      { p: at(0.82), pos: [8, H + 8, 20], look: [20, H + 70, -700], fov: 52 },
      { p: at(1.0), pos: [4, H + 16, 26], look: [40, H + 240, -1600], fov: 56 },
    ]);
    this.cam.handheld = 0.5;
  }

  /* ---------------- sky: clear blue, bright sun, drifting cumulus ---------------- */
  _buildSky() {
    this.skyU = { uSun: { value: SUN_DIR }, uTime: this.time, uOct: { value: 5 }, uZero: { value: 0 }, uHaze: { value: FOG_COLOR }, uSpace: { value: 0 } };
    const sky = new THREE.Mesh(
      new THREE.SphereGeometry(15000, 64, 32),
      new THREE.ShaderMaterial({
        uniforms: this.skyU,
        side: THREE.BackSide,
        depthWrite: false,
        fog: false,
        vertexShader: `varying vec3 vD; void main(){ vD = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
        fragmentShader: /* glsl */ `
          uniform vec3 uSun, uHaze; uniform float uTime, uSpace;
          varying vec3 vD;
          float sh(vec3 p){ p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
          ${glslNoiseDyn}
          void main(){
            vec3 d = normalize(vD);
            float h = d.y;
            float sd = max(dot(d, uSun), 0.0);
            vec3 zen = vec3(0.07, 0.2, 0.55);
            vec3 mid = vec3(0.24, 0.47, 0.85);
            vec3 hor = uHaze * 1.02;
            vec3 col = mix(hor, mid, smoothstep(0.0, 0.12, h));
            col = mix(col, zen, smoothstep(0.12, 0.7, h));
            // bright, slightly warm glow around the sun, and the disc itself
            col += vec3(1.0, 0.94, 0.8) * pow(sd, 8.0) * 0.28;
            col += vec3(1.0, 0.96, 0.86) * pow(sd, 90.0) * 0.9;
            col += vec3(1.0, 0.98, 0.92) * smoothstep(0.99935, 0.9997, sd) * 22.0;
            if (h < 0.0) col = hor;
            // fair-weather cumulus on a curved layer
            if (h > 0.0) {
              vec2 uv = d.xz / (h + 0.09);
              vec2 wind = vec2(uTime * 0.008, uTime * 0.002);
              float n = fbm(vec3(uv * 0.42 + wind, 1.0)) * 0.5 + 0.5;
              float det = fbm(vec3(uv * 1.9 + wind * 2.0, 4.0)) * 0.5 + 0.5;
              float c = smoothstep(0.5, 0.68, n * 0.78 + det * 0.3);
              c *= smoothstep(0.0, 0.06, h) * (1.0 - smoothstep(0.32, 0.62, h));
              // tops lit white, bellies blue-grey; silver edges near the sun
              float lit = smoothstep(0.45, 0.85, n * 0.7 + det * 0.45);
              vec3 cc = mix(vec3(0.56, 0.62, 0.74), vec3(1.05, 1.03, 1.0), lit);
              cc += vec3(1.0, 0.95, 0.85) * pow(sd, 10.0) * (1.0 - c) * 1.6;
              col = mix(col, cc, c * 0.95);
              // thin high cirrus streaks
              float ci = smoothstep(0.55, 0.85, fbm(vec3(uv.x * 0.18, uv.y * 1.4, 9.0)) * 0.5 + 0.5);
              col = mix(col, vec3(0.95, 0.97, 1.0), ci * 0.25 * smoothstep(0.1, 0.4, h));
            }
            // high up the air thins out: black sky and stars
            if (uSpace > 0.0) {
              vec3 g = floor(d * 900.0);
              float st = sh(g);
              float star = step(0.9965, st) * (0.4 + 0.6 * sh(g + 7.0));
              vec3 space = vec3(star) * mix(vec3(1.0, 0.85, 0.7), vec3(0.75, 0.85, 1.0), sh(g + 3.0));
              space += vec3(1.0, 0.98, 0.92) * smoothstep(0.9993, 0.99975, sd) * 22.0 + vec3(1.0, 0.9, 0.75) * pow(sd, 200.0) * 0.6;
              col = mix(col, space, uSpace);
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

  /* ---------------- terrain ---------------- */
  // a coarse sheet for the whole valley, with finer patches where it matters:
  // the meadow underfoot and the gorge (the coarse sheet sinks under them)
  _terrainMesh({ cx = 0, cz = 0, w, d, segs, holes = [] }) {
    const nx = Math.round(segs * Math.min(1, w / d)), nz = Math.round(segs * Math.min(1, d / w));
    const geo = new THREE.PlaneGeometry(w, d, nx, nz).rotateX(-Math.PI / 2).translate(cx, 0, cz);
    const p = geo.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i), z = p.getZ(i);
      let h = heightAt(x, z);
      for (const o of holes) {
        const m = Math.max(Math.abs(x - o.cx) - o.w / 2, Math.abs(z - o.cz) - o.d / 2);
        h -= o.drop * (1 - THREE.MathUtils.smoothstep(m, -10, 4));
      }
      p.setY(i, h);
    }
    geo.computeVertexNormals();
    const n = geo.attributes.normal;
    const col = new Float32Array(p.count * 3);
    const c = new THREE.Color();
    const grass = new THREE.Color(0x40651f), lush = new THREE.Color(0x587a2c), moss = new THREE.Color(0x2d4f1c);
    const rock = new THREE.Color(0x6f6a64);
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
      const slope = 1 - n.getY(i);
      const v = fbm2(x * 0.02, z * 0.02, 3) * 0.5 + 0.5;
      c.copy(grass).lerp(lush, v).lerp(moss, THREE.MathUtils.smoothstep(fbm2(x * 0.006 + 4, z * 0.006, 3), 0.1, 0.4));
      c.lerp(rock, THREE.MathUtils.smoothstep(slope, 0.42, 0.68) * THREE.MathUtils.smoothstep(y, 60, 160));
      col.set([c.r, c.g, c.b], i * 3);
    }
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    const mesh = new THREE.Mesh(geo, this._terrainMaterial());
    mesh.receiveShadow = true;
    return mesh;
  }

  /** PBR ground; away from the meadow it turns into forested mountainside,
   *  bare rock on the steep faces and snow only on the highest summits. */
  _terrainMaterial() {
    const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.96, metalness: 0 });
    mat.onBeforeCompile = (sh) => {
      sh.uniforms.uSink = this.terrainSink;
      sh.uniforms.uTop = { value: this.H - 40 };
      sh.uniforms.uLand = { value: this.LAND };
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vTW; varying vec3 vTN; varying float vEdge; uniform float uSink, uTop; uniform vec3 uLand;')
        .replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
          {
            // seen from high up, the patch's square edges bend down into the moon's
            // curved surface (the globe underneath takes over), so no plateau shows
            float r = length(transformed.xz - uLand.xz);
            float sq = max(abs(transformed.x), abs(transformed.z));
            vEdge = smoothstep(1050.0, 1760.0, max(r * 0.93, sq)) * uSink;
            transformed.y = mix(transformed.y, uTop - r * r / ${(2 * TITAN_R).toFixed(1)} - 8.0, vEdge);
          }`
        )
        .replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\nvTW = (modelMatrix * vec4(transformed, 1.0)).xyz; vTN = normalize(mat3(modelMatrix) * objectNormal);');
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', `#include <common>
varying vec3 vTW; varying vec3 vTN; varying float vEdge;
${VNOISE_GLSL}`)
        .replace(
          '#include <color_fragment>',
          `#include <color_fragment>
          {
            float far = smoothstep(150.0, 320.0, length(vTW.xz));
            if (far > 0.0) {
              float slope = 1.0 - normalize(vTN).y;
              float n1 = vfbm(vTW.xz * 0.012);
              // forest canopy: clumps of trees, sunlit crowns and dark gaps
              float crowns = vn(vTW.xz * 0.16) * 0.6 + vn(vTW.xz * 0.43) * 0.4;
              vec3 forest = mix(vec3(0.035, 0.09, 0.03), vec3(0.11, 0.23, 0.06), smoothstep(0.25, 0.8, crowns));
              forest = mix(forest, vec3(0.16, 0.27, 0.07), smoothstep(0.55, 0.8, n1) * 0.6);
              // cliffs: layered rock, streaked
              float strata = vn(vec2(vTW.x * 0.05 + vTW.z * 0.05, vTW.y * 0.012)) * 0.7 + vn(vTW.xz * 0.2 + vTW.y * 0.05) * 0.3; // streaks, not bands
              vec3 rock = mix(vec3(0.15, 0.15, 0.15), vec3(0.33, 0.31, 0.28), strata * 0.6 + n1 * 0.4);
              rock = mix(rock, vec3(0.26, 0.27, 0.2), smoothstep(0.6, 0.85, vn(vTW.xz * 0.09)) * 0.5);
              vec3 alpine = mix(vec3(0.3, 0.33, 0.18), rock, 0.4);
              float tl = 260.0 + n1 * 80.0;                       // treeline
              vec3 c = mix(forest, alpine, smoothstep(tl - 40.0, tl + 30.0, vTW.y));
              c = mix(c, rock, smoothstep(0.5, 0.72, slope + n1 * 0.15));
              float snow = smoothstep(430.0, 500.0, vTW.y + n1 * 60.0) * (1.0 - smoothstep(0.5, 0.7, slope));
              c = mix(c, vec3(0.86, 0.89, 0.94), snow * smoothstep(0.25, 0.6, vn(vTW.xz * 0.05) + (1.0 - slope) * 0.6));
              diffuseColor.rgb = mix(diffuseColor.rgb, c, far);
            }
            // the meadow: patches of lusher and drier grass, never one flat green
            float patchy = vfbm(vTW.xz * 0.05) * 0.6 + vn(vTW.xz * 0.6) * 0.4;
            diffuseColor.rgb *= mix(0.82, 1.12, patchy) * (1.0 - far) + far;
            diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.05, 0.12, 0.04), vEdge * 0.7); // the globe's forest
          }`
        )
        .replace(
          '#include <normal_fragment_maps>',
          `#include <normal_fragment_maps>
          {
            // rock relief on the mountains: ridges, gullies and boulders that catch the sun
            float far = smoothstep(150.0, 320.0, length(vTW.xz));
            if (far > 0.0) {
              vec2 p = vTW.xz;
              float e = 2.0;
              float h0 = vfbm(p * 0.03) * 7.0;
              float hx = vfbm((p + vec2(e, 0.0)) * 0.03) * 7.0;
              float hz = vfbm((p + vec2(0.0, e)) * 0.03) * 7.0;
              vec3 wn = normalize(normalize(vTN) - vec3(hx - h0, 0.0, hz - h0) / e * 0.45 * far * far);
              normal = normalize((viewMatrix * vec4(wn, 0.0)).xyz);
            }
          }`
        );
    };
    return mat;
  }

  _buildTerrain() {
    const near = { cx: 0, cz: 0, w: 240, d: 240, drop: 2.2 };
    const gorge = { cx: FALLS.x + 200, cz: -500, w: 800, d: 520, drop: 8 };
    this.scene.add(this._terrainMesh({ w: 3600, d: 3600, segs: Math.round(400 * Math.sqrt(QUALITY)), holes: [near, gorge] }));
    this.scene.add(this._terrainMesh({ ...near, segs: Math.round(200 * Math.sqrt(QUALITY)) }));
    this.scene.add(this._terrainMesh({ ...gorge, segs: Math.round(280 * Math.sqrt(QUALITY)) }));
  }

  _scatter(count, radius, accept, maxSlope = 0.45) {
    const out = [];
    let tries = 0;
    while (out.length < count && tries < count * 8) {
      tries++;
      const r = radius * Math.sqrt(Math.random());
      const a = Math.random() * Math.PI * 2;
      const x = Math.cos(a) * r, z = Math.sin(a) * r * 0.75 - 4;
      const y = heightAt(x, z);
      const slope = Math.abs(heightAt(x + 0.5, z) - y) + Math.abs(heightAt(x, z + 0.5) - y);
      if (slope > maxSlope) continue;
      if (accept && !accept(x, z)) continue;
      out.push({ x, y, z });
    }
    return out;
  }

  /** InstancedMesh at the given spots, with per-instance aColor. */
  _instanced(geo, mat, spots, scaleFn, colorFn, tilt = 0.25) {
    const n = spots.length;
    const mesh = new THREE.InstancedMesh(geo, mat, n);
    const colors = new Float32Array(n * 3);
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), e = new THREE.Euler(), v = new THREE.Vector3();
    const color = new THREE.Color();
    spots.forEach((p, i) => {
      q.setFromEuler(e.set((Math.random() - 0.5) * tilt, Math.random() * Math.PI * 2, (Math.random() - 0.5) * tilt));
      m.compose(v.set(p.x, p.y - 0.02, p.z), q, s.setScalar(scaleFn(p)));
      mesh.setMatrixAt(i, m);
      colorFn(color, p);
      colors.set([color.r, color.g, color.b], i * 3);
    });
    geo.setAttribute('aColor', new THREE.InstancedBufferAttribute(colors, 3));
    mesh.frustumCulled = false;
    return mesh;
  }

  /* ---------------- grass: dense clumps of curved blades, combed by the wind ---------------- */
  _grassClump(blades) {
    const pos = [], nor = [], tip = [], idx = [];
    const R = rng(7);
    for (let b = 0; b < blades; b++) {
      const a = R() * Math.PI * 2;
      const off = Math.sqrt(R()) * 0.13;
      const ox = Math.cos(a) * off, oz = Math.sin(a) * off;
      const h = 0.42 + R() * 0.4;
      const w = 0.022 + R() * 0.012;
      const face = R() * Math.PI * 2;
      const fx = Math.cos(face), fz = Math.sin(face);
      const lean = 0.12 + R() * 0.25;
      const base = pos.length / 3;
      // 4 segments, tapering to a point and arching outward
      for (let s = 0; s <= 4; s++) {
        const t = s / 4;
        const y = t * h;
        const bend = lean * t * t;
        const cx = ox + Math.cos(a) * bend, cz = oz + Math.sin(a) * bend;
        const ww = s === 4 ? 0 : w * (1 - t * 0.85);
        pos.push(cx - fz * ww, y, cz + fx * ww, cx + fz * ww, y, cz - fx * ww);
        const nx = fx * 0.8 + Math.cos(a) * 0.2, nz = fz * 0.8 + Math.sin(a) * 0.2;
        nor.push(nx, 0.45, nz, nx, 0.45, nz);
        tip.push(t, t);
        if (s < 4) {
          const k = base + s * 2;
          idx.push(k, k + 1, k + 2, k + 1, k + 3, k + 2);
        }
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
    g.setAttribute('aTip', new THREE.Float32BufferAttribute(tip, 1));
    g.setIndex(idx);
    return g;
  }

  _grassMaterial() {
    return new THREE.ShaderMaterial({
      uniforms: { uTime: this.time, uSun: { value: SUN_DIR }, uImpact: this.impact, ...this.fogU },
      side: THREE.DoubleSide,
      vertexShader: /* glsl */ `
        attribute float aTip; attribute vec3 aColor;
        uniform float uTime; uniform vec4 uImpact;
        varying vec3 vCol; varying float vTip; varying vec3 vW; varying vec3 vN;
        void main(){
          vec3 p = position;
          vec4 base = instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
          // gusts roll across the meadow as waves, plus a quick flutter
          float gust = sin(dot(base.xz, vec2(0.16, 0.07)) - uTime * 1.5) * 0.5 + 0.5;
          float sway = gust * 0.9 + sin(uTime * 2.9 + base.x * 1.7 + base.z) * 0.18;
          float bend = aTip * aTip;
          p.x += sway * 0.22 * bend;
          p.z += sway * 0.08 * bend;
          p.y -= sway * 0.05 * bend;
          vec4 w = modelMatrix * instanceMatrix * vec4(p, 1.0);
          // the landing: a ring of flattened grass races outward from the impact
          if (uImpact.z >= 0.0) {
            vec2 d = w.xz - uImpact.xy;
            float r = length(d);
            float ring = uImpact.z * 7.0;
            float wave = exp(-pow((r - ring) / 1.1, 2.0)) * (1.0 - uImpact.z) + exp(-r * r / 1.5) * 0.7;
            w.xz += d / max(r, 0.01) * wave * 0.4 * bend;
            w.y -= wave * 0.3 * bend;
          }
          vW = w.xyz;
          vN = normalize(mat3(modelMatrix * instanceMatrix) * normal);
          vCol = aColor * (0.9 + gust * 0.2); vTip = aTip;
          gl_Position = projectionMatrix * viewMatrix * w;
        }`,
      fragmentShader: /* glsl */ `
        uniform vec3 uSun, uFogColor; uniform float uFogDensity;
        varying vec3 vCol; varying float vTip; varying vec3 vW; varying vec3 vN;
        ${FOG_GLSL}
        void main(){
          vec3 alb = mix(vec3(0.04, 0.1, 0.02), vCol, smoothstep(0.0, 0.8, vTip));
          vec3 N = normalize(vN);
          vec3 V = normalize(cameraPosition - vW);
          float ndl = abs(dot(N, uSun)) * 0.55 + 0.45 * max(dot(N, uSun), 0.0);
          // blades glow when backlit by the sun
          float back = pow(max(dot(-V, uSun), 0.0), 2.5);
          float ao = mix(0.5, 1.0, vTip);
          vec3 col = alb * (${SUN_COL} * ndl * 1.3 + ${SKY_COL} * 0.55) * ao;
          col += vCol * vec3(1.0, 0.98, 0.7) * back * 0.6 * vTip * vTip;
          gl_FragColor = vec4(applyFog(col, vW), 1.0);
        }`,
    });
  }

  _buildGrass() {
    const keepClear = (x, z) => !(Math.abs(z) < 0.6 && x > -5 && x < 2.6 && Math.random() < 0.6);
    const tips = [0x5f8a2c, 0x6e9334, 0x4f7a24, 0x8d9548, 0x587f2a].map((c) => new THREE.Color(c));
    const straw = new THREE.Color(0xa89a5c);
    const pick = (c) => { c.copy(tips[Math.floor(Math.random() * tips.length)]).lerp(tips[3], Math.random() * 0.3); if (Math.random() < 0.08) c.lerp(straw, 0.6 + Math.random() * 0.4); return c; };
    const mat = this._grassMaterial();
    // dense where the camera looks, coarser clumps further out
    const near = this._scatter(Math.round(34000 * Math.sqrt(QUALITY)), 26, keepClear);
    this.scene.add(this._instanced(this._grassClump(7), mat, near, () => 0.42 + Math.random() * 0.4, pick, 0.3));
    const far = this._scatter(Math.round(18000 * QUALITY), 62, (x, z) => Math.hypot(x, z + 4) > 22);
    this.scene.add(this._instanced(this._grassClump(6), mat, far, () => 0.6 + Math.random() * 0.5, pick, 0.3));
    // the wide shots: a sparse, tall fringe so the far meadow is not bare
    const fringe = this._scatter(Math.round(16000 * QUALITY), 150, (x, z) => Math.hypot(x, z + 4) > 55, 0.8);
    this.scene.add(this._instanced(this._grassClump(5), mat, fringe, () => 1.1 + Math.random() * 0.7, pick, 0.3));
  }

  /* ---------------- white meadow flowers (daisies, a few buttercups) ---------------- */
  _buildFlowers() {
    const stem = new THREE.CylinderGeometry(0.004, 0.006, 0.5, 4, 1).translate(0, 0.25, 0);
    const petals = [];
    for (let i = 0; i < 11; i++) {
      const p = new THREE.PlaneGeometry(0.018, 0.05).translate(0, 0.03, 0).rotateX(-Math.PI / 2 + 0.35).rotateY((i / 11) * Math.PI * 2);
      petals.push(p);
    }
    const ring = mergeGeometries(petals).translate(0, 0.5, 0);
    const centre = new THREE.SphereGeometry(0.012, 8, 5).scale(1, 0.55, 1).translate(0, 0.505, 0);
    const flower = mergeTagged([stem, 0], [ring, 1], [centre, 2]);
    const mat = new THREE.ShaderMaterial({
      uniforms: { uTime: this.time, uSun: { value: SUN_DIR }, ...this.fogU },
      side: THREE.DoubleSide,
      vertexShader: /* glsl */ `
        attribute float aTag; attribute vec3 aColor;
        uniform float uTime;
        varying vec3 vCol; varying float vTag; varying vec3 vW; varying vec3 vN;
        void main(){
          vec3 p = position;
          vec4 base = instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
          float gust = sin(dot(base.xz, vec2(0.16, 0.07)) - uTime * 1.5) * 0.5 + 0.5;
          float sway = gust * 0.8 + sin(uTime * 2.3 + base.x * 2.0 + base.z) * 0.2;
          p.x += sway * 0.35 * p.y * p.y;
          vec4 w = modelMatrix * instanceMatrix * vec4(p, 1.0);
          vW = w.xyz;
          vN = normalize(mat3(modelMatrix * instanceMatrix) * normal);
          vCol = aColor; vTag = aTag;
          gl_Position = projectionMatrix * viewMatrix * w;
        }`,
      fragmentShader: /* glsl */ `
        uniform vec3 uSun, uFogColor; uniform float uFogDensity;
        varying vec3 vCol; varying float vTag; varying vec3 vW; varying vec3 vN;
        ${FOG_GLSL}
        void main(){
          vec3 alb = vTag < 0.5 ? vec3(0.07, 0.2, 0.03) : (vTag < 1.5 ? vCol : vec3(1.0, 0.68, 0.06));
          vec3 N = normalize(vN);
          vec3 V = normalize(cameraPosition - vW);
          float ndl = abs(dot(N, uSun)) * 0.5 + 0.5;
          float back = pow(max(dot(-V, uSun), 0.0), 3.0);
          vec3 col = alb * (${SUN_COL} * ndl * 1.25 + ${SKY_COL} * 0.55);
          col += alb * back * 0.5 * step(0.5, vTag);
          gl_FragColor = vec4(applyFog(col, vW), 1.0);
        }`,
    });
    // in drifts: patches where the noise allows, thinner elsewhere
    const cams = [[-0.8, 6.2], [-5.2, 5.4], [3.5, 5.5], [6.5, 8], [2, 16]];
    const spots = this._scatter(Math.round(12000 * QUALITY), 48, (x, z) =>
      !cams.some(([cx, cz]) => Math.hypot(x - cx, z - cz) < 2.2) && (fbm2(x * 0.09 + 2, z * 0.09, 3) > -0.05 || Math.random() < 0.15));
    const white = new THREE.Color(0xfbfbf6), cream = new THREE.Color(0xfff3d6), yellow = new THREE.Color(0xffd23a), pink = new THREE.Color(0xf7c6d6);
    this.scene.add(
      this._instanced(flower, mat, spots, () => 0.85 + Math.random() * 0.4, (c) => {
        const r = Math.random();
        c.copy(r < 0.72 ? white : r < 0.84 ? cream : r < 0.94 ? yellow : pink);
      }, 0.4)
    );
  }

  /* ---------------- mossy boulders ---------------- */
  _buildRocks() {
    const R = rng(21);
    const geos = [0, 1, 2].map((k) => {
      const g = new THREE.IcosahedronGeometry(1, 3);
      const p = g.attributes.position;
      const v = new THREE.Vector3();
      for (let i = 0; i < p.count; i++) {
        v.fromBufferAttribute(p, i);
        const d = 1 + fbm3(v.x * 1.4 + k * 5, v.y * 1.4, v.z * 1.4, 4) * 0.45;
        v.multiplyScalar(d);
        v.y *= 0.62;
        if (v.y < -0.1) v.y = -0.1 + (v.y + 0.1) * 0.3; // flat-ish base
        p.setXYZ(i, v.x, v.y, v.z);
      }
      g.computeVertexNormals();
      // grey stone with moss on the upward faces
      const n = g.attributes.normal;
      const col = new Float32Array(p.count * 3);
      const c = new THREE.Color();
      const stone = new THREE.Color(0x8b8984), dark = new THREE.Color(0x55524f), moss = new THREE.Color(0x4c7a26);
      for (let i = 0; i < p.count; i++) {
        c.copy(stone).lerp(dark, fbm3(p.getX(i) * 3, p.getY(i) * 3, p.getZ(i) * 3, 3) * 0.5 + 0.35);
        c.lerp(moss, THREE.MathUtils.smoothstep(n.getY(i) + fbm3(p.getX(i) * 2 + 9, p.getY(i) * 2, p.getZ(i) * 2, 3) * 0.4, 0.55, 0.85) * 0.85);
        col.set([c.r, c.g, c.b], i * 3);
      }
      g.setAttribute('color', new THREE.BufferAttribute(col, 3));
      return g;
    });
    const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.92, metalness: 0 });
    const cams = [[-0.8, 6.2], [-5.2, 5.4], [3.5, 5.5], [6.5, 8], [8, 20], [4, 26], [2, 16]];
    let placed = 0, tries = 0;
    while (placed < 22 && tries < 400) {
      tries++;
      const x = (R() - 0.5) * 80, z = (R() - 0.5) * 60 - 6;
      if (Math.abs(z) < 3 && x > -8 && x < 5) continue; // the walking line
      if (cams.some(([cx, cz]) => Math.hypot(x - cx, z - cz) < 4.5)) continue;
      if (PLANTS.some(([, px, pz]) => Math.hypot(x - px, z - pz) < 4)) continue;
      const s = 0.5 + Math.pow(R(), 2) * 2.4;
      const m = new THREE.Mesh(geos[placed % 3], mat);
      m.position.set(x, heightAt(x, z) - s * 0.25, z);
      m.rotation.set((R() - 0.5) * 0.3, R() * Math.PI * 2, (R() - 0.5) * 0.3);
      m.scale.set(s * (0.8 + R() * 0.5), s, s * (0.8 + R() * 0.5));
      m.receiveShadow = true;
      this.scene.add(m);
      placed++;
    }
  }

  /* ---------------- petals drifting down on the breeze ---------------- */
  _buildPetals() {
    const n = Math.round(2600 * QUALITY);
    const box = new THREE.Vector3(48, 14, 44);
    const pos = new Float32Array(n * 3), seed = new Float32Array(n * 4);
    for (let i = 0; i < n; i++) {
      pos.set([(Math.random() - 0.5) * box.x, (Math.random() - 0.5) * box.y, (Math.random() - 0.5) * box.z], i * 3);
      seed.set([Math.random(), Math.random(), Math.random(), Math.random()], i * 4);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('aSeed', new THREE.BufferAttribute(seed, 4));
    this.petalU = { uTime: this.time, uPR: { value: Math.min(devicePixelRatio, 2) }, uCenter: { value: new THREE.Vector3() }, uBox: { value: box }, ...this.fogU };
    this.petals = new THREE.Points(
      g,
      new THREE.ShaderMaterial({
        uniforms: this.petalU,
        transparent: true,
        depthWrite: false,
        vertexShader: /* glsl */ `
          attribute vec4 aSeed;
          uniform float uTime, uPR; uniform vec3 uCenter, uBox;
          varying float vSpin; varying float vFlip; varying vec3 vC; varying vec3 vW;
          void main(){
            vec3 p = position;
            p += vec3(uTime * (0.5 + aSeed.x * 0.4), -uTime * (0.35 + aSeed.w * 0.45), uTime * 0.12);
            p.x += sin(uTime * 1.3 + aSeed.x * 40.0) * 0.5;
            p.z += cos(uTime * 1.1 + aSeed.y * 40.0) * 0.35;
            p = mod(p - uCenter + uBox * 0.5, uBox) - uBox * 0.5 + uCenter;
            vec4 mv = modelViewMatrix * vec4(p, 1.0);
            gl_Position = projectionMatrix * mv;
            gl_PointSize = clamp(1.6 / -mv.z * 140.0 * 0.12, 1.0, 22.0) * uPR;
            vSpin = uTime * (1.5 + aSeed.z * 2.5) + aSeed.y * 20.0;
            vFlip = abs(cos(uTime * (1.0 + aSeed.w * 2.0) + aSeed.x * 9.0));
            vC = mix(vec3(1.0, 0.88, 0.93), vec3(1.0, 0.48, 0.7), aSeed.z);
            // a few catch the sun and sparkle
            vC *= aSeed.w > 0.82 ? 1.9 : 1.0;
            vW = (modelMatrix * vec4(p, 1.0)).xyz;
          }`,
        fragmentShader: /* glsl */ `
          uniform vec3 uFogColor; uniform float uFogDensity;
          varying float vSpin; varying float vFlip; varying vec3 vC; varying vec3 vW;
          ${FOG_GLSL}
          void main(){
            vec2 q = gl_PointCoord - 0.5;
            float cs = cos(vSpin), sn = sin(vSpin);
            q = vec2(cs * q.x - sn * q.y, sn * q.x + cs * q.y);
            q.x /= max(vFlip, 0.25);
            q.y /= 0.62;
            float d = length(q) * 2.0;
            float a = 1.0 - smoothstep(0.75, 1.0, d);
            if (a < 0.02) discard;
            vec3 col = vC * (0.95 + 0.25 * vFlip);
            gl_FragColor = vec4(applyFog(col, vW), a * 0.95);
          }`,
      })
    );
    this.petals.frustumCulled = false;
    this.scene.add(this.petals);
  }

  /* ---------------- motes of dust and pollen in the sunlight ---------------- */
  _buildPollen() {
    const n = Math.round(700 * QUALITY);
    const pos = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      const x = (Math.random() - 0.5) * 60, z = (Math.random() - 0.5) * 44 - 5;
      pos.set([x, heightAt(x, z) + 0.2 + Math.random() * 4, z], i * 3);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    this.pollen = new THREE.Points(
      g,
      new THREE.ShaderMaterial({
        uniforms: { uTime: this.time, uPR: { value: Math.min(devicePixelRatio, 2) } },
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        vertexShader: /* glsl */ `
          uniform float uTime, uPR; varying float vA;
          void main(){
            vec3 p = position + vec3(sin(uTime * 0.3 + position.z) * 0.6, sin(uTime * 0.5 + position.x * 2.0) * 0.25, cos(uTime * 0.25 + position.x) * 0.6);
            vec4 mv = modelViewMatrix * vec4(p, 1.0);
            gl_Position = projectionMatrix * mv;
            gl_PointSize = clamp(10.0 / -mv.z, 1.0, 4.0) * uPR;
            vA = 0.5 + 0.5 * sin(uTime * 2.0 + position.x * 5.0);
          }`,
        fragmentShader: `varying float vA; void main(){ float d = length(gl_PointCoord-0.5)*2.0; float a = exp(-d*d*4.0)*vA; gl_FragColor = vec4(vec3(1.0, 0.95, 0.8)*a*0.9, a); }`,
      })
    );
    this.pollen.frustumCulled = false;
    this.scene.add(this.pollen);
  }

  _buildLights() {
    const sun = new THREE.DirectionalLight(0xfff0da, 3.8);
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
    this.scene.add(new THREE.HemisphereLight(0xbcd6ff, 0x3d5a22, 0.8));
    const fill = new THREE.DirectionalLight(0xdce8ff, 0.35); // skylight from behind the camera
    fill.position.set(-20, 25, 60);
    this.scene.add(fill);
  }

  setAstronaut(gltf) {
    this.astro = new Astronaut(gltf, { clone: true });
    this.motion = new AstronautMotion(this.astro);
    this.motion.pivot.set(0, 0.95, 0); // turns about the centre of mass (falling), upright yaw is unaffected
    this.scene.add(this.astro.root);
    this.scene.environment = gradientEnvironment(this.renderer, {
      zenith: 0x2f63b8,
      horizon: 0xc6dbee,
      ground: 0x3a5a22,
      sunDir: SUN_DIR,
      sunColor: 0xfff2dc,
      sunIntensity: 30,
      sunSharpness: 200,
    });
  }

  update(p, time, dt) {
    const ss = THREE.MathUtils.smoothstep, lerp = THREE.MathUtils.lerp;
    // slow motion around the landing: the wind, petals and the body all slow down
    const fall = fallState(p, this._fall);
    const rate = 1 - 0.88 * fall.slow;
    this.clock += Math.max(0, dt) * rate;
    const wt = this.clock;
    const realDt = dt;
    dt *= rate;
    this.time.value = wt;
    this.cam.apply(p, wt);

    // in orbit, through the atmosphere and in the freefall the camera rides with him
    const ride = 1 - ss(p, FALL.slow - 0.01, FALL.slow + 0.04);
    if (ride > 0) {
      const T = _v2.copy(fall.offset).add(this.LAND);
      T.y += 0.5;
      const pan = ss(p, FALL.pull - 0.03, FALL.pull + 0.03); //   from Jupiter down to the moon below
      const orbit = ss(p, FALL.entry, FALL.free + 0.02); // swings round him to the valley side
      const th = Math.PI * (1 - orbit);
      const dist = lerp(6.5, 4.4, orbit);
      const sway = Math.sin(wt * 0.7) * 0.3 * orbit;
      _v3.copy(T)
        .addScaledVector(SIDE_DIR, Math.cos(th) * dist + sway)
        .addScaledVector(HEAD_DIR, -Math.sin(th) * dist * 0.6 + 0.8 * orbit);
      _v3.y = T.y + lerp(lerp(0.8, 5.5, pan), 2.0, orbit);
      this.camera.position.lerp(_v3, ride);
      // look: past him at Jupiter, then down at the moon, then just ahead of him
      _look.copy(T).addScaledVector(SIDE_DIR, lerp(12, 1, pan)).setY(T.y + lerp(2.2, -9, pan));
      _v3.copy(T).addScaledVector(HEAD_DIR, 1.2);
      _v3.y = T.y - 0.6;
      _look.lerp(_v3, orbit);
      _v4.copy(this.cam._look).lerp(_look, ride);
      this.camera.fov = lerp(this.camera.fov, lerp(50, 55, orbit), ride);
      this.camera.lookAt(_v4);
      this.camera.rotateZ(Math.sin(wt * 1.3) * 0.03 * ride * orbit); // buffeted by the wind
    }
    // never let the camera sink into the hillside
    const ground = heightAt(this.camera.position.x, this.camera.position.z) + 0.85;
    if (this.camera.position.y < ground) this.camera.position.y = ground;

    // the air thins with height: black sky and stars, no haze, the whole moon below
    const camAlt = this.camera.position.y - this.H;
    const space = ss(camAlt, 2000, 16000);
    this.skyU.uSpace.value = space;
    const haze = 1 - ss(camAlt, 250, 4000);
    this.fogU.uFogDensity.value = FOG_DENSITY * haze;
    this.scene.fog.density = FOG_DENSITY * haze;
    const tU = this.titan.userData.uniforms;
    tU.uFade.value = ss(camAlt, 140, 650);
    this.terrainSink.value = ss(camAlt, 140, 650);
    this.titan.visible = tU.uFade.value > 0.001;
    this.moon.visible = camAlt < 3000;
    // from high up the far ranges and the mist would read as rings and blots on the moon's face
    this.ranges.visible = this.waterfall.visible = camAlt < 1400;
    this.jupiter.userData.place(this.camera.position);
    this.jupiter.userData.uniforms.uDay.value = 1 - space;
    this.jupiter.userData.uniforms.uTime.value = wt;
    // depth range follows the altitude (the moon below is tens of km away)
    const far = camAlt > 600 ? camAlt * 2.2 + 120000 : 20000;
    const near = camAlt > 600 ? 0.3 : 0.1;
    const high = camAlt > 6000;
    if (this._high !== high && this.astro) {
      this._high = high;
      if (!this.groundStuff) {
        const keep = new Set([this.sky, this.moon, this.jupiter, this.titan, this.astro.root]);
        this.groundStuff = this.scene.children.filter((o) => !keep.has(o) && !o.isLight && !o.isCamera);
      }
      for (const o of this.groundStuff) o.visible = !high;
    }
    if (this.camera.far !== far || this.camera.near !== near) {
      this.camera.far = far;
      this.camera.near = near;
    }
    this.camera.updateProjectionMatrix();

    this.cinema.chroma = 0.0015 + fall.slow * 0.004;
    this.cinema.vignette = 0.22 + fall.slow * 0.18 + space * 0.1;
    this.impact.value.set(this.LAND.x, this.LAND.z, fall.impact, 1);
    this.sky.position.copy(this.camera.position);
    // the petal volume travels with the camera (it wraps, so nothing pops)
    this.petalU.uCenter.value.set(this.camera.position.x, this.H + 4, this.camera.position.z - 10);

    const q = (p - FALL.stand) / (1 - FALL.stand); // progress of the walk
    if (this.motion) {
      // walk east along the ridge, then stop and turn toward the giant
      const walkT = ss(q, 0.1, 0.62);
      const x = lerp(this.LAND.x, 2.2, walkT);
      const z = -0.6 * Math.sin(walkT * Math.PI);
      const moving = ss(q, 0.08, 0.16) * (1 - ss(q, 0.55, 0.64));
      const turn = ss(q, 0.58, 0.8);
      // the suit faces model +X: yaw 0 walks along +x; 1.15 faces the giant
      const heading = Math.atan2(0.6 * Math.PI * Math.cos(walkT * Math.PI), 2.2 - this.LAND.x); // follow the curve
      const yaw = lerp(heading, 1.15, turn);
      const base = _v5.set(x, heightAt(x, z), z);
      if (p < FALL.stand) {
        base.add(fall.offset);
        base.y -= fall.drop;
        this.motion.setBase(base, fall.yaw, fall.pitch, fall.roll);
      } else this.motion.setBase(base, yaw);
      this.motion.weights.float = fall.float;
      this.motion.weights.walk = moving;
      this.motion.walkSpeed = moving * 0.55;
      // out cold: his head lies to one side until he comes round
      LIE.head[1] = 0.55 * (1 - fall.wakeHead);
      const ov = this.motion.overlays;
      ov.length = 0;
      ov.push(
        { pose: SKYDIVE, weight: fall.sky },
        { pose: LIE, weight: fall.lie },
        { pose: SIT, weight: fall.sit },
        { pose: SQUAT, weight: fall.squat }
      );
      // limbs flutter in the wind while falling
      if (fall.sky > 0) {
        const f = fall.sky;
        SKYDIVE.elbowL[2] = 1.25 + Math.sin(wt * 9.0) * 0.06 * f;
        SKYDIVE.elbowR[2] = 1.25 + Math.sin(wt * 8.3 + 1) * 0.06 * f;
        SKYDIVE.kneeL[2] = -1.25 + Math.sin(wt * 7.1 + 2) * 0.08 * f;
        SKYDIVE.kneeR[2] = -1.25 + Math.sin(wt * 6.7 + 3) * 0.08 * f;
      }
      this.motion.update(wt, dt);
      const a = this.astro.root.position;
      this.sun.position.copy(a).addScaledVector(SUN_DIR, 80);
      this.sun.target.position.copy(a);

      // focus on the astronaut; god rays from the sun when it is in frame
      this.camera.updateMatrixWorld();
      const f = _v.copy(a).setY(a.y + 1.1).project(this.camera);
      this.cinema.focus.set(f.x * 0.5 + 0.5, f.y * 0.5 + 0.5);
    }
    const sp = _v.copy(this.camera.position).addScaledVector(SUN_DIR, 1000).project(this.camera);
    this.cinema.sun.set(sp.x * 0.5 + 0.5, sp.y * 0.5 + 0.5);
    this.cinema.sunVisible = sp.z < 1 ? 1 - ss(Math.max(Math.abs(sp.x), Math.abs(sp.y)), 0.9, 1.5) : 0;
    // depth of field eases off as the camera pulls back to the wide shots; none in orbit
    this.cinema.dof = 0.35 * (1 - ss(q, 0.5, 0.75)) * (0.3 + 0.7 * (1 - fall.sky)) * (1 - space) * (1 - ride * 0.6);

    // live readouts in the corners
    this.hud.update({
      p,
      alt: Math.max(0, fall.height),
      phase: fall.phase,
      slow: fall.slow,
      rate,
      time: wt,
      walking: this.motion ? this.motion.gait : 0,
      pos: this.astro ? this.astro.root.position : this.LAND,
      falls: FALLS,
      dt: realDt,
    });
  }

  resize(w, h) {
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }
}

const _v = new THREE.Vector3(), _v2 = new THREE.Vector3(), _v3 = new THREE.Vector3(), _v4 = new THREE.Vector3(), _v5 = new THREE.Vector3(), _look = new THREE.Vector3();

/** Merge geometries, tagging each one's vertices with aTag = tag. */
function mergeTagged(...parts) {
  const pos = [], nor = [], tag = [], idx = [];
  let offset = 0;
  for (const [g, t] of parts) {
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
  out.setAttribute('aTag', new THREE.Float32BufferAttribute(tag, 1));
  out.setIndex(idx);
  return out;
}
