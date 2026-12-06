import * as THREE from 'three';
import { glslNoiseDyn } from '../utils/noise.js';
import { createGlowSprite } from '../utils/textures.js';
import { gradientEnvironment, QUALITY } from '../utils/environment.js';
import { Starfield } from '../components/Starfield.js';
import { CameraController } from '../components/CameraController.js';
import { Astronaut } from '../components/Astronaut.js';
import { AstronautMotion } from '../animations/astronautAnimation.js';

/*
 * WORLD 01 — ORIGIN
 *
 * Two acts inside one scene:
 *   A (p 0 → 0.5)  a red megacity at night. The astronaut sprints down the
 *                  asphalt of the main avenue, crouches, jumps - and the jump
 *                  becomes a launch: up past the towers, through the cloud
 *                  deck, into orbit.
 *   B (p 0.5 → 1)  above the clouds is orbit: Earth with the night side's
 *                  city lights under us and sunrise on the horizon; the
 *                  astronaut floats in the foreground. At the end the camera
 *                  accelerates past the astronaut toward deep space
 *                  (-> hyperspace transition into World 02).
 * The cloud crossing hides the change of scale between the two acts.
 */

const GLSL_HASH = /* glsl */ `
float hash12(vec2 p){ vec3 p3 = fract(vec3(p.xyx) * .1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }`;

const BLOCK = 70; //   block size (m)
const ROAD = 22; //    avenue width (m)
const PITCH = BLOCK + ROAD;
const CITY_R = 2100;

// the run: down the main avenue toward -z, then the launch
const RUN_Z0 = 1150, RUN_Z1 = 1078;
const P_JUMP = 0.32; // take-off
const LAUNCH_H = 1380; // metres climbed by p = 0.5
const AVE_X = PITCH / 2;

const EARTH_R = 6000;
const ORBIT_ALT = 420;
// the Sun sits just above the limb: night (and city lights) below us, sunrise on the horizon
const SUN_DIR = new THREE.Vector3(0.92, 0.16, 0.22).normalize();

export class OriginWorld {
  constructor({ renderer }) {
    this.renderer = renderer;
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x000000);
    this.camera = new THREE.PerspectiveCamera(50, window.innerWidth / window.innerHeight, 0.3, 80000);
    this.exposure = 1.0;
    this.bloom = { strength: 0.55, threshold: 0.9, radius: 0.45 };
    this.fog = { color: new THREE.Color(0x0b0d1c), density: 0.00042 };

    this.city = new THREE.Group();
    this.orbit = new THREE.Group();
    this.scene.add(this.city, this.orbit);

    this._buildSky();
    this._buildCity();
    this._buildTraffic();
    this._buildClouds();
    this._buildEarth();
    this._buildOrbitLights();

    this.stars = new Starfield({ count: Math.round(9000 * QUALITY), radius: 30000 });
    this.orbit.add(this.stars.points);

    // act A camera keys are relative to the runner (added to his position
    // each frame), so the camera runs with him and then chases the launch
    this.camRun = new CameraController(this.camera, [
      { p: 0.0, pos: [4.5, 1.3, -8.5], look: [0, 1.2, 0], fov: 40 },
      { p: 0.1, pos: [6.5, 1.15, -1.5], look: [0, 1.1, -0.5], fov: 38 },
      { p: 0.16, pos: [4.5, 1.3, 3.5], look: [0, 1.2, -1.5], fov: 40 },
      { p: 0.22, pos: [1.8, 1.5, 6.0], look: [0, 1.4, -8], fov: 44 },
      { p: 0.29, pos: [3.4, 0.7, 3.9], look: [0, 1.0, -3], fov: 40 },
      { p: 0.335, pos: [3.6, 0.45, 5.2], look: [0, 3.2, -2], fov: 46 },
      { p: 0.37, pos: [3.0, -3.5, 6.0], look: [0, 1.5, 0], fov: 48 },
      // above him, looking down: he rises toward us, the red city falls away
      { p: 0.42, pos: [2.5, 6.5, -4.5], look: [0, 0.2, 1.5], fov: 52 },
      { p: 0.46, pos: [2.0, 5.0, -3.0], look: [0, 0.5, 1.0], fov: 50 },
      { p: 0.5, pos: [1.5, 2.5, 3.0], look: [0, 1.2, 0], fov: 46 },
    ]);
    this.camRun.handheld = 1.0;
    this.runner = null;
    this._runPos = new THREE.Vector3();
    this.camOrbit = new CameraController(this.camera, [
      { p: 0.5, pos: [0.55, 1.55, 2.3], look: [0, 1.15, 0], fov: 38 },
      { p: 0.62, pos: [1.9, 1.35, 4.4], look: [0, 0.95, 0], fov: 40, roll: -0.03, shift: 0.12 },
      { p: 0.74, pos: [-2.8, 0.6, 6.8], look: [0, 0.3, -4], fov: 44, roll: 0.04, shift: 0.1 },
      { p: 0.88, pos: [-2.2, 0.8, 10.5], look: [0, -1.0, -14], fov: 46, roll: 0.02, shift: 0.1 },
      { p: 1.0, pos: [2, 34, -46], look: [0, 260, -2400], fov: 64 },
      { p: 1.1, pos: [4, 80, -160], look: [0, 500, -4000], fov: 72 },
    ]);
    this.camOrbit.float = 0.25;
  }

  /* ======================= sky ======================= */
  _buildSky() {
    this.skyU = { uSpace: { value: 0 }, uTime: { value: 0 } };
    const sky = new THREE.Mesh(
      new THREE.SphereGeometry(60000, 48, 24),
      new THREE.ShaderMaterial({
        uniforms: this.skyU,
        side: THREE.BackSide,
        depthWrite: false,
        vertexShader: `varying vec3 vD; void main(){ vD = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
        fragmentShader: /* glsl */ `
          uniform float uSpace;
          varying vec3 vD;
          ${GLSL_HASH}
          void main(){
            vec3 d = normalize(vD);
            // night over a megacity: light-polluted horizon, deep navy zenith
            float h = max(d.y, 0.0);
            vec3 night = mix(vec3(0.06, 0.035, 0.04), vec3(0.015, 0.018, 0.045), smoothstep(0.0, 0.22, h));
            night = mix(night, vec3(0.006, 0.008, 0.022), smoothstep(0.2, 0.9, h));
            night += vec3(0.12, 0.05, 0.12) * exp(-h * 18.0) * 0.5;
            vec2 g = vec2(atan(d.z, d.x) * 300.0, d.y * 300.0);
            float st = step(0.996, hash12(floor(g))) * smoothstep(0.15, 0.6, h);
            night += st * 0.35;
            vec3 col = mix(night, vec3(0.0), uSpace);
            gl_FragColor = vec4(col, 1.0);
          }`,
      })
    );
    sky.renderOrder = -100;
    sky.frustumCulled = false;
    this.sky = sky;
    this.scene.add(sky);
  }

  /* ======================= megacity ======================= */
  _buildCity() {
    const rng = mulberry32(7);
    const towers = [];
    const n = Math.ceil(CITY_R / PITCH);
    for (let bx = -n; bx <= n; bx++) {
      for (let bz = -n; bz <= n; bz++) {
        const cx = bx * PITCH, cz = bz * PITCH;
        const r = Math.hypot(cx, cz);
        if (r > CITY_R) continue;
        if (rng() > QUALITY + 0.15) continue;
        const downtown = Math.exp(-Math.pow(r / 650, 2));
        const outskirts = THREE.MathUtils.smoothstep(r, CITY_R * 0.55, CITY_R);
        // split each block into 1-4 lots
        const split = rng() < 0.55 ? 2 : 1;
        const lot = BLOCK / split;
        for (let i = 0; i < split; i++) {
          for (let j = 0; j < split; j++) {
            if (rng() < 0.12 + outskirts * 0.4) continue;
            const w = lot * (0.55 + rng() * 0.38);
            const d = lot * (0.55 + rng() * 0.38);
            let h = 14 + Math.pow(rng(), 2) * 55 * (1 - outskirts * 0.7);
            h += downtown * (60 + Math.pow(rng(), 1.5) * 380);
            const x = cx - BLOCK / 2 + lot * (i + 0.5) + (rng() - 0.5) * (lot - w) * 0.8;
            const z = cz - BLOCK / 2 + lot * (j + 0.5) + (rng() - 0.5) * (lot - d) * 0.8;
            towers.push({ x, z, w, d, h, seed: rng() });
            // setback tier on tall towers (gives skylines a stepped silhouette)
            if (h > 160 && rng() < 0.7) towers.push({ x, z, w: w * 0.62, d: d * 0.62, h: h * (1.12 + rng() * 0.25), seed: rng() });
          }
        }
      }
    }
    this.towers = towers;

    const geo = new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0);
    const seeds = new Float32Array(towers.length);
    this.cityU = {
      uFogColor: { value: this.fog.color },
      uFogDensity: { value: this.fog.density },
      uTime: { value: 0 },
    };
    const mat = new THREE.ShaderMaterial({
      uniforms: this.cityU,
      vertexShader: /* glsl */ `
        attribute float aSeed;
        varying vec3 vWorld; varying vec3 vN; varying vec3 vLocal; varying vec3 vScale; varying float vSeed;
        void main(){
          vec3 sc = vec3(length(instanceMatrix[0].xyz), length(instanceMatrix[1].xyz), length(instanceMatrix[2].xyz));
          vLocal = position * sc; vScale = sc; vSeed = aSeed; vN = normal;
          vec4 wp = modelMatrix * instanceMatrix * vec4(position, 1.0);
          vWorld = wp.xyz;
          gl_Position = projectionMatrix * viewMatrix * wp;
        }`,
      fragmentShader: /* glsl */ `
        uniform vec3 uFogColor; uniform float uFogDensity; uniform float uTime;
        varying vec3 vWorld; varying vec3 vN; varying vec3 vLocal; varying vec3 vScale; varying float vSeed;
        ${GLSL_HASH}
        void main(){
          vec3 n = normalize(vN);
          vec3 col;
          if (n.y > 0.5) {
            col = vec3(0.09, 0.01, 0.008); // red roofs
            // rooftop service lights
            vec2 rc = abs(vLocal.xz) / (vScale.xz * 0.5);
            col += vec3(1.0) * smoothstep(0.92, 0.99, max(rc.x, rc.y)) * 0.4;
          } else {
            bool sx = abs(n.x) > 0.5;
            float u = sx ? vLocal.z : vLocal.x;
            float halfW = (sx ? vScale.z : vScale.x) * 0.5;
            float y = vLocal.y;
            float floorH = 3.5, colW = 2.4 + vSeed * 1.6;
            vec2 cell = vec2(floor(u / colW), floor(y / floorH));
            vec2 f = vec2(fract(u / colW), fract(y / floorH));
            float win = step(0.16, f.x) * step(f.x, 0.84) * step(0.2, f.y) * step(f.y, 0.8);
            float h = hash12(cell + vSeed * 91.7 + n.xz * 17.0);
            float lit = step(0.72 - vSeed * 0.12, h);
            vec3 wc = h > 0.9 ? vec3(0.9, 0.95, 1.0) : vec3(1.0); // white window light
            float bright = 0.35 + 0.75 * fract(h * 37.0);
            col = mix(vec3(0.13, 0.012, 0.01), vec3(0.22, 0.025, 0.018), vSeed) * (0.75 + 0.25 * smoothstep(0.0, 300.0, y)); // red facades
            // far away the window grid is finer than a pixel: fade it to its average glow
            vec2 fw = fwidth(vec2(u / colW, y / floorH));
            float aa = 1.0 - smoothstep(0.22, 0.55, max(fw.x, fw.y));
            vec3 avgWin = vec3(1.0) * (0.3 + vSeed * 0.12) * 0.3;
            col += mix(avgWin, win * lit * wc * bright * 1.25, aa);
            // street glow washing the lowest floors
            col += vec3(1.0, 0.3, 0.22) * exp(-y * 0.15) * 0.12;
            // architectural light seams on some towers (cool white / amber)
            float seam = (1.0 - smoothstep(0.0, 0.7, halfW - abs(u))) * step(0.84, vSeed);
            col += seam * vec3(1.0) * 1.4;
            // crown band
            col += (1.0 - smoothstep(0.0, 2.2, vScale.y - y)) * step(0.55, vSeed) * step(120.0, vScale.y) * vec3(0.9, 0.95, 1.0) * 1.1;
          }
          float dist = length(vWorld - cameraPosition);
          float fog = 1.0 - exp(-pow(dist * uFogDensity, 2.0));
          gl_FragColor = vec4(mix(col, uFogColor, fog), 1.0);
        }`,
    });
    const mesh = new THREE.InstancedMesh(geo, mat, towers.length);
    const m4 = new THREE.Matrix4();
    towers.forEach((t, i) => {
      m4.makeScale(t.w, t.h, t.d).setPosition(t.x, 0, t.z);
      mesh.setMatrixAt(i, m4);
      seeds[i] = t.seed;
    });
    geo.setAttribute('aSeed', new THREE.InstancedBufferAttribute(seeds, 1));
    mesh.frustumCulled = false;
    this.city.add(mesh);

    // ---- streets ----
    const ground = new THREE.Mesh(
      new THREE.PlaneGeometry(9000, 9000).rotateX(-Math.PI / 2),
      new THREE.ShaderMaterial({
        uniforms: this.cityU,
        vertexShader: `varying vec3 vW; void main(){ vec4 w = modelMatrix * vec4(position,1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`,
        fragmentShader: /* glsl */ `
          uniform vec3 uFogColor; uniform float uFogDensity;
          varying vec3 vW;
          ${GLSL_HASH}
          float vnoise(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
            return mix(mix(hash12(i), hash12(i + vec2(1, 0)), f.x), mix(hash12(i + vec2(0, 1)), hash12(i + vec2(1, 1)), f.x), f.y); }
          // white road paint: centre double line, dashed lanes, edge lines, zebra crossings
          float paint(float across, float along, float gAlong){
            float a = abs(across);
            float m = 0.0;
            m += 1.0 - smoothstep(0.05, 0.09, abs(a - 0.2));                        // double centre line
            m += (1.0 - smoothstep(0.06, 0.1, abs(a - 4.0))) * step(fract(along / 9.0), 0.45); // lane dashes
            m += 1.0 - smoothstep(0.07, 0.11, abs(a - 7.6));                        // edge lines
            float zebra = (step(gAlong, ${(ROAD + 4.5).toFixed(1)}) * step(${(ROAD + 1.0).toFixed(1)}, gAlong)
                         + step(${(PITCH - 4.5).toFixed(1)}, gAlong) * step(gAlong, ${(PITCH - 1.0).toFixed(1)}));
            m += zebra * step(fract(across / 1.3), 0.5) * step(a, 7.6);
            return clamp(m, 0.0, 1.0);
          }
          void main(){
            vec2 q = vW.xz - ${(BLOCK / 2).toFixed(1)};
            vec2 g = mod(q, ${PITCH.toFixed(1)});
            vec2 rd = step(g, vec2(${ROAD.toFixed(1)}));
            float road = max(rd.x, rd.y);
            float inter = rd.x * rd.y;
            float r = length(vW.xz);
            float inCity = 1.0 - smoothstep(${(CITY_R * 0.9).toFixed(1)}, ${(CITY_R * 1.25).toFixed(1)}, r);
            vec2 across = g - ${(ROAD / 2).toFixed(1)};
            // 3 m concrete sidewalks along each road (not inside intersections)
            float side = max(rd.x * step(8.0, abs(across.x)), rd.y * step(8.0, abs(across.y))) * (1.0 - inter);
            float asphalt = road * (1.0 - side);

            // pixel footprint: fine detail fades out with distance (no shimmer)
            float fw = fwidth(vW.x) + fwidth(vW.z);
            float fine = 1.0 - smoothstep(0.04, 0.25, fw);
            float grain = mix(0.5, hash12(floor(vW.xz * 30.0)), fine);
            float blot = vnoise(vW.xz * 0.3) * 0.6 + vnoise(vW.xz * 1.7) * 0.4;
            vec3 asph = vec3(0.034, 0.034, 0.037) * (0.7 + 0.45 * blot) * (0.82 + 0.36 * grain);
            vec3 slab = vec3(0.085, 0.083, 0.08) * (0.85 + 0.25 * vnoise(vW.xz * 1.3));
            float joint = max(step(fract(q.y / 2.0), 0.03), step(fract(q.x / 2.0), 0.03)) * fine;
            slab *= 1.0 - joint * 0.35;
            vec3 col = vec3(0.012, 0.011, 0.012); // under the towers
            col = mix(col, asph, asphalt);
            col = mix(col, slab, side);
            float m = rd.x * (1.0 - inter) * paint(across.x, q.y, g.y) + rd.y * (1.0 - inter) * paint(across.y, q.x, g.x);
            col = mix(col, vec3(0.42) * (0.75 + 0.25 * vnoise(vW.xz * 3.0)), m * asphalt * mix(0.6, 1.0, fine));

            // white LED street lights every 28 m on both kerbs, plus the city's glow
            float px = rd.x * exp(-pow(mod(q.y, 28.0) - 14.0, 2.0) * 0.012) * (0.55 + 0.45 * exp(-pow(abs(across.x) - 9.5, 2.0) * 0.02));
            float pz = rd.y * exp(-pow(mod(q.x, 28.0) - 14.0, 2.0) * 0.012) * (0.55 + 0.45 * exp(-pow(abs(across.y) - 9.5, 2.0) * 0.02));
            float light = 0.45 + 3.2 * max(px, pz) * inCity;
            col *= light;
            col += road * vec3(0.06, 0.01, 0.008) * 0.12 * inCity; // red bounce from the facades
            float dist = length(vW - cameraPosition);
            float fog = 1.0 - exp(-pow(dist * uFogDensity, 2.0));
            gl_FragColor = vec4(mix(col, uFogColor, fog), 1.0);
          }`,
      })
    );
    this.city.add(ground);

    // lamp heads along the main avenue (white LED), matching the light pools
    const lamps = [];
    for (let z = 49 - 28 * 30; z < 1500; z += 28) for (const sx of [-1, 1]) lamps.push(AVE_X + sx * 9.5, 8, z);
    const lg = new THREE.BufferGeometry();
    lg.setAttribute('position', new THREE.Float32BufferAttribute(lamps, 3));
    this.city.add(new THREE.Points(lg, new THREE.PointsMaterial({
      color: 0xffffff, size: 0.9, map: createGlowSprite('rgba(255,255,255,1)', 'rgba(255,255,255,0)', 32),
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    })));
    // the runner is lit by the city glow, the moon and the nearest lamps
    this.city.add(new THREE.HemisphereLight(0x6f7ab0, 0x8a3028, 1.1));
    const moon = new THREE.DirectionalLight(0xc8d4ff, 0.7);
    moon.position.set(-300, 600, 400);
    this.city.add(moon);
    this.lampLights = [new THREE.PointLight(0xffffff, 90, 45, 2), new THREE.PointLight(0xffffff, 90, 45, 2)];
    this.lampLights.forEach((l) => this.city.add(l));

    // ---- aviation lights on the tallest towers ----
    const tall = towers.filter((t) => t.h > 190);
    const ap = new Float32Array(tall.length * 3);
    tall.forEach((t, i) => ap.set([t.x, t.h + 2, t.z], i * 3));
    const ag = new THREE.BufferGeometry();
    ag.setAttribute('position', new THREE.BufferAttribute(ap, 3));
    this.aviation = new THREE.Points(
      ag,
      new THREE.PointsMaterial({
        color: 0xff2a1a,
        size: 2.2,
        sizeAttenuation: false,
        map: createGlowSprite('rgba(255,255,255,1)', 'rgba(255,40,20,0)', 32),
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      })
    );
    this.city.add(this.aviation);
  }

  _buildTraffic() {
    const count = Math.round(7000 * QUALITY);
    const n = Math.ceil(CITY_R / PITCH);
    const data = new Float32Array(count * 4); // axis, lane coord, speed, phase
    const y = new Float32Array(count);
    for (let i = 0; i < count; i++) {
      const axis = Math.random() < 0.5 ? 0 : 1;
      let road = (Math.floor(Math.random() * (2 * n + 1)) - n) * PITCH + PITCH / 2;
      if (axis === 1 && road === PITCH / 2) road += PITCH * (Math.random() < 0.5 ? -1 : 1); // the runner's avenue stays clear
      const dir = Math.random() < 0.5 ? -1 : 1;
      const flying = Math.random() < 0.08;
      const lane = road + dir * (1.5 + Math.random() * 7.5);
      data.set([axis, lane, dir * (flying ? 40 + Math.random() * 60 : 9 + Math.random() * 16), Math.random() * 10000], i * 4);
      y[i] = flying ? 70 + Math.random() * 170 : 1.0;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(count * 3), 3));
    g.setAttribute('aCar', new THREE.BufferAttribute(data, 4));
    g.setAttribute('aY', new THREE.BufferAttribute(y, 1));
    this.traffic = new THREE.Points(
      g,
      new THREE.ShaderMaterial({
        uniforms: { uTime: this.cityU.uTime, uPR: { value: Math.min(devicePixelRatio, 2) }, uFogColor: this.cityU.uFogColor, uFogDensity: this.cityU.uFogDensity },
        vertexShader: /* glsl */ `
          attribute vec4 aCar; attribute float aY;
          uniform float uTime, uPR, uFogDensity;
          varying vec3 vCol; varying float vFog;
          void main(){
            float L = ${(CITY_R * 2.2).toFixed(1)};
            float along = mod(aCar.w + uTime * aCar.z, L) - L * 0.5;
            vec3 p = aCar.x < 0.5 ? vec3(along, aY, aCar.y) : vec3(aCar.y, aY, along);
            vec4 mv = modelViewMatrix * vec4(p, 1.0);
            gl_Position = projectionMatrix * mv;
            bool air = aY > 10.0;
            vCol = air ? vec3(0.7, 0.85, 1.0) : (aCar.z > 0.0 ? vec3(1.0, 0.92, 0.8) : vec3(1.0, 0.16, 0.08));
            gl_PointSize = clamp((air ? 900.0 : 500.0) / -mv.z, 1.0, 6.0) * uPR;
            float dist = length(mv.xyz);
            vFog = exp(-pow(dist * uFogDensity, 2.0)) * (1.0 - smoothstep(${(CITY_R * 0.95).toFixed(1)}, ${(CITY_R * 1.1).toFixed(1)}, length(p.xz)));
          }`,
        fragmentShader: /* glsl */ `
          varying vec3 vCol; varying float vFog;
          void main(){ float d = length(gl_PointCoord - 0.5) * 2.0; float a = exp(-d * d * 3.5) * vFog; gl_FragColor = vec4(vCol * a * 1.6, a); }`,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      })
    );
    this.traffic.frustumCulled = false;
    this.city.add(this.traffic);
  }

  /* ======================= cloud deck + veil ======================= */
  _buildClouds() {
    this.cloudU = { uTime: { value: 0 }, uOct: { value: 5 }, uZero: { value: 0 }, uVeil: { value: 0 } };
    const cloudMat = (y, tint) =>
      new THREE.ShaderMaterial({
        uniforms: { ...this.cloudU, uY: { value: y }, uTint: { value: new THREE.Color(tint) } },
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
        vertexShader: `varying vec3 vW; void main(){ vec4 w = modelMatrix * vec4(position,1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`,
        fragmentShader: /* glsl */ `
          uniform float uTime, uY; uniform vec3 uTint;
          varying vec3 vW;
          ${glslNoiseDyn}
          void main(){
            float n = fbm(vec3(vW.xz * 0.00045 + vec2(uTime * 0.004, 0.0), uY * 0.01)) * 0.5 + 0.5;
            float cov = smoothstep(0.42, 0.72, n);
            float below = step(cameraPosition.y, uY);
            // undersides glow with the city; tops are cool, moonlit
            vec3 col = mix(vec3(0.07, 0.07, 0.11), uTint, below) * (0.6 + n * 0.8);
            float dist = length(vW.xz - cameraPosition.xz);
            float a = cov * 0.85 * (1.0 - smoothstep(6000.0, 14000.0, dist));
            gl_FragColor = vec4(col, a);
          }`,
      });
    this.cloudLayers = [1080, 1180, 1290].map((y, i) => {
      const m = new THREE.Mesh(new THREE.PlaneGeometry(30000, 30000).rotateX(-Math.PI / 2), cloudMat(y, i === 0 ? 0x3a2418 : 0x2a1e24));
      m.position.y = y;
      m.renderOrder = 5 + i;
      this.city.add(m);
      return m;
    });

    // camera-attached veil: the inside of the cloud as the camera crosses it
    this.veil = new THREE.Mesh(
      new THREE.PlaneGeometry(2, 2),
      new THREE.ShaderMaterial({
        uniforms: this.cloudU,
        transparent: true,
        depthTest: false,
        depthWrite: false,
        vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`,
        fragmentShader: /* glsl */ `
          uniform float uTime, uVeil;
          varying vec2 vUv;
          ${glslNoiseDyn}
          void main(){
            float n = fbm(vec3(vUv * vec2(2.2, 1.4), uTime * 0.08)) * 0.5 + 0.5;
            float a = clamp(uVeil * (0.75 + n * 0.6), 0.0, 1.0);
            vec3 col = mix(vec3(0.05, 0.05, 0.08), vec3(0.42, 0.44, 0.52), n) * (0.4 + uVeil * 0.6);
            gl_FragColor = vec4(col, a);
          }`,
      })
    );
    this.veil.frustumCulled = false;
    this.veil.renderOrder = 999;
    this.scene.add(this.veil);
  }

  /* ======================= orbit ======================= */
  _buildEarth() {
    const earth = new THREE.Group();
    earth.position.set(0, -EARTH_R - ORBIT_ALT, 0);
    // tilt the globe so the orbit passes over mid-latitudes, not over the pole
    earth.rotation.x = 1.1;
    this.earth = earth;
    this.orbit.add(earth);
    this.earthU = { uSun: { value: SUN_DIR }, uTime: { value: 0 }, uOct: { value: 5 }, uZero: { value: 0 } };

    const vert = /* glsl */ `
      varying vec3 vN; varying vec3 vObj; varying vec3 vW;
      void main(){ vObj = normalize(position); vec4 w = modelMatrix * vec4(position,1.0); vW = w.xyz; vN = normalize(mat3(modelMatrix) * normal); gl_Position = projectionMatrix * viewMatrix * w; }`;

    const surface = new THREE.Mesh(
      new THREE.SphereGeometry(EARTH_R, 192, 128),
      new THREE.ShaderMaterial({
        uniforms: this.earthU,
        vertexShader: vert,
        fragmentShader: /* glsl */ `
          uniform vec3 uSun;
          varying vec3 vN; varying vec3 vObj; varying vec3 vW;
          ${glslNoiseDyn}
          void main(){
            vec3 p = normalize(vObj);
            float c = fbm(p * 1.7 + 3.0) * 0.85 + fbm(p * 6.0 + 11.0) * 0.22;
            // a continent lies beneath the orbit (the city we came from is down there)
            c += 0.16 * smoothstep(0.93, 0.995, normalize(vN).y);
            float land = smoothstep(0.04, 0.075, c);
            float lat = abs(p.y);
            vec3 ocean = mix(vec3(0.004, 0.018, 0.05), vec3(0.01, 0.06, 0.11), smoothstep(-0.05, 0.05, c));
            float dry = smoothstep(-0.1, 0.35, fbm(p * 3.3 + 5.0)) * (1.0 - smoothstep(0.3, 0.55, lat));
            vec3 landCol = mix(vec3(0.045, 0.085, 0.03), vec3(0.3, 0.22, 0.12), dry);
            landCol = mix(landCol, vec3(0.75, 0.8, 0.86), smoothstep(0.74, 0.86, lat));
            vec3 alb = mix(ocean, landCol, land);
            vec3 N = normalize(vN), V = normalize(cameraPosition - vW);
            float ndl = dot(N, uSun);
            float day = smoothstep(-0.08, 0.2, ndl);
            vec3 col = alb * max(ndl, 0.0) * 1.9;
            vec3 H = normalize(uSun + V);
            col += (1.0 - land) * pow(max(dot(N, H), 0.0), 320.0) * vec3(1.0, 0.82, 0.6) * 0.9 * step(0.0, ndl);
            // the night side: cities, clustered near coasts and away from poles
            float coast = 1.0 - smoothstep(0.075, 0.2, c);
            float region = smoothstep(-0.05, 0.3, fbm(p * 18.0 + 2.0));
            float sprawl = smoothstep(0.05, 0.45, fbm(p * 90.0 + 7.0) * 0.5 + 0.5 - 0.25 + region * 0.35);
            float cities = land * region * sprawl * (0.45 + coast * 0.8) * (1.0 - smoothstep(0.6, 0.78, lat));
            col += vec3(1.0, 0.62, 0.3) * cities * cities * (1.0 - day) * 1.6;
            // atmospheric haze toward the limb, orange at the terminator
            // (seen from low orbit nearly everything is grazing, so keep it to the limb)
            float fres = pow(1.0 - max(dot(N, V), 0.0), 7.0);
            vec3 haze = mix(vec3(0.9, 0.38, 0.14), vec3(0.22, 0.48, 1.0), smoothstep(0.0, 0.35, ndl));
            col += haze * smoothstep(-0.1, 0.25, ndl) * fres * 0.9;
            gl_FragColor = vec4(col, 1.0);
          }`,
      })
    );
    earth.add(surface);

    const clouds = new THREE.Mesh(
      new THREE.SphereGeometry(EARTH_R * 1.004, 160, 110),
      new THREE.ShaderMaterial({
        uniforms: this.earthU,
        transparent: true,
        depthWrite: false,
        vertexShader: vert,
        fragmentShader: /* glsl */ `
          uniform vec3 uSun; uniform float uTime;
          varying vec3 vN; varying vec3 vObj; varying vec3 vW;
          ${glslNoiseDyn}
          void main(){
            vec3 p = normalize(vObj);
            vec3 q = p * 4.5 + vec3(uTime * 0.002, 0.0, 0.0);
            float n = fbm(q + fbm(q * 0.7) * 0.6);
            float a = smoothstep(0.08, 0.5, n) * 0.75;
            float ndl = dot(normalize(vN), uSun);
            vec3 col = vec3(1.0, 0.97, 0.93) * max(ndl, 0.0) * 0.8 + vec3(1.0, 0.5, 0.25) * exp(-pow(ndl * 16.0, 2.0)) * 0.12;
            gl_FragColor = vec4(col, a * (0.25 + 0.75 * smoothstep(-0.25, 0.05, ndl)));
          }`,
      })
    );
    earth.add(clouds);
    this.clouds = clouds;

    const atmo = new THREE.Mesh(
      new THREE.SphereGeometry(EARTH_R * 1.012, 160, 80),
      new THREE.ShaderMaterial({
        uniforms: this.earthU,
        transparent: true,
        depthWrite: false,
        side: THREE.BackSide,
        blending: THREE.AdditiveBlending,
        vertexShader: vert,
        fragmentShader: /* glsl */ `
          uniform vec3 uSun;
          varying vec3 vN; varying vec3 vObj; varying vec3 vW;
          void main(){
            vec3 N = normalize(vN), V = normalize(cameraPosition - vW);
            float rim = pow(1.0 - abs(dot(N, V)), 9.0);
            float ndl = dot(-N, uSun);
            vec3 col = mix(vec3(1.0, 0.45, 0.18), vec3(0.32, 0.6, 1.0), smoothstep(-0.12, 0.12, ndl));
            gl_FragColor = vec4(col * rim * smoothstep(-0.3, 0.1, ndl) * 1.6, 1.0);
          }`,
      })
    );
    earth.add(atmo);
  }

  _buildOrbitLights() {
    const sun = new THREE.DirectionalLight(0xfff1de, 3.4);
    sun.position.copy(SUN_DIR).multiplyScalar(100);
    this.orbit.add(sun);
    this.orbit.add(new THREE.HemisphereLight(0x0a0c14, 0x2a4a88, 0.55)); // earthshine from below
    // the Sun itself
    const glow = new THREE.Sprite(
      new THREE.SpriteMaterial({ map: createGlowSprite('rgba(255,255,255,1)', 'rgba(255,200,140,0)', 256), color: 0xfff4e6, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true })
    );
    glow.position.copy(SUN_DIR).multiplyScalar(30000);
    glow.scale.setScalar(2600);
    const halo = glow.clone();
    halo.material = glow.material.clone();
    halo.material.opacity = 0.25;
    halo.scale.setScalar(14000);
    this.sunSprites = [glow, halo];
    this.orbit.add(glow, halo);
  }

  setAstronaut(gltf) {
    this.astro = new Astronaut(gltf, { clone: true });
    this.motion = new AstronautMotion(this.astro);
    this.motion.weights.float = 1;
    this.motion.weights.tumble = 0.25;
    this.motion.weights.swim = 0.45; // slow, half-strength strokes while drifting above the Earth
    this.motion.tumbleAxis.set(0.2, 1, 0.1).normalize();
    this.motion.setBase(new THREE.Vector3(0, 0, 0), -2.6, 0.12, 0.08); // three-quarter view, toward camera
    this.orbit.add(this.astro.root);

    // the same astronaut, down on the street, for the run and the launch
    this.runner = new Astronaut(gltf, { clone: true });
    this.runMotion = new AstronautMotion(this.runner);
    this.runMotion.pivot.set(0, 0, 0);
    const crouch = {
      thighL: [0, 0, 0.95], thighR: [0, 0, 0.85], kneeL: [0, 0, -1.55], kneeR: [0, 0, -1.45],
      footL: [0, 0, 0.5], footR: [0, 0, 0.45], spine: [0, 0, -0.32], chest: [0, 0, -0.12], head: [0, 0, 0.3],
      shoulderL: [0.12, 0, -0.45], shoulderR: [-0.12, 0, -0.45], elbowL: [0, 0, 0.35], elbowR: [0, 0, 0.35],
    };
    const launch = {
      thighL: [0, 0, -0.06], thighR: [0, 0, 0.04], kneeL: [0, 0, -0.12], kneeR: [0, 0, -0.05],
      footL: [0, 0, -0.55], footR: [0, 0, -0.5], spine: [0, 0, 0.06], head: [0, 0, 0.28],
      shoulderL: [0.06, 0, -0.18], shoulderR: [-0.06, 0, -0.16], elbowL: [0, 0, 0.12], elbowR: [0, 0, 0.12],
    };
    this.runOverlays = [{ pose: crouch, weight: 0 }, { pose: launch, weight: 0 }];
    this.runMotion.overlays = this.runOverlays;
    this.city.add(this.runner.root);
    this.scene.environment = gradientEnvironment(this.renderer, {
      zenith: 0x000000,
      horizon: 0x1a2c4c,
      ground: 0x0a1a38,
      sunDir: SUN_DIR,
      sunColor: 0xfff0dc,
      sunIntensity: 40,
    });
  }

  /* ======================= per frame ======================= */
  update(p, time, dt) {
    const inOrbit = p >= 0.5;
    this.city.visible = !inOrbit;
    this.orbit.visible = inOrbit;
    this.skyU.uSpace.value = inOrbit ? 1 : 0;
    this.cityU.uTime.value = time;
    this.cloudU.uTime.value = time;
    this.earthU.uTime.value = time;

    // the cloud crossing hides the change of scale
    const veil = THREE.MathUtils.smoothstep(p, 0.465, 0.495) * (1 - THREE.MathUtils.smoothstep(p, 0.52, 0.6));
    this.cloudU.uVeil.value = veil;
    this.veil.visible = veil > 0.001;

    if (inOrbit) {
      this.camOrbit.apply(p, time);
      this.earth.rotation.y = time * 0.002;
      this.clouds.rotation.y = time * 0.0006;
    } else {
      this._updateRun(Math.max(p, 0), time, dt);
    }
    this.sky.position.copy(this.camera.position);
    this.stars.update(time, this.camera);
    this.aviation.material.opacity = 0.35 + 0.65 * (Math.sin(time * 3.1) > 0.6 ? 1 : 0);

    if (this.motion) this.motion.update(time, dt);
  }

  _updateRun(p, time, dt) {
    const ss = THREE.MathUtils.smoothstep;
    const A = this._runPos;
    // run (constant speed per scroll), then the jump becomes a launch
    const runT = Math.min(p / P_JUMP, 1);
    const t = Math.max(0, (p - P_JUMP) / (0.5 - P_JUMP));
    const crouch = ss(p, 0.285, 0.31) * (1 - ss(p, 0.315, 0.33));
    A.set(AVE_X, LAUNCH_H * Math.pow(t, 2.8) - 0.17 * crouch, THREE.MathUtils.lerp(RUN_Z0, RUN_Z1, runT) - 40 * t);

    if (this.runMotion) {
      // the suit faces model +X: yaw pi/2 points it down the avenue (-z)
      const yaw = Math.PI / 2 + t * 0.7;
      const lean = -0.14 * (1 - ss(p, 0.28, 0.3)) - 0.2 * ss(p, 0.32, 0.34) * (1 - ss(p, 0.36, 0.45));
      this.runMotion.setBase(A, yaw, 0, lean);
      this.runMotion.weights.run = 1 - ss(p, 0.28, 0.3);
      this.runOverlays[0].weight = crouch;
      this.runOverlays[1].weight = ss(p, 0.315, 0.335);
      this.runMotion.update(time, dt);
    }
    // nearest lamp on each kerb lights him
    const lz = Math.round((A.z - 49) / 28) * 28 + 49;
    this.lampLights[0].position.set(AVE_X - 9.5, 8, lz);
    this.lampLights[1].position.set(AVE_X + 9.5, 8, lz);

    // the camera runs with him, then chases the launch
    this.camRun.apply(p, time);
    this.camera.position.add(A);
    this.camera.position.y = Math.max(this.camera.position.y, 0.35);
  }

  resize(w, h) {
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }
}

function mulberry32(a) {
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
