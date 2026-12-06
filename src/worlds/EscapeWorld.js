import * as THREE from 'three';
import gsap from 'gsap';
import { glslNoiseDyn, fbm2 } from '../utils/noise.js';
import { createGlowSprite } from '../utils/textures.js';
import { gradientEnvironment, QUALITY } from '../utils/environment.js';
import { Starfield } from '../components/Starfield.js';
import { ParticleBursts } from '../components/ParticleBursts.js';
import { Astronaut } from '../components/Astronaut.js';
import { AstronautMotion } from '../animations/astronautAnimation.js';
import { events } from '../utils/events.js';

/*
 * WORLD 01 — ESCAPE
 *
 * One continuous shot, choreographed on a GSAP timeline that the scroll
 * scrubs (local progress p 0..1):
 *
 *   1  0.00  back shot: the astronaut, centred, on a long dark road
 *   2  0.07  the run - camera tracks behind at a constant distance
 *   3  0.22  the massive footstep - down to the boots, slow motion, impact
 *   4  0.40  the leap - back to the rear camera, a huge forward jump,
 *            slow motion at the apex
 *   5  0.58  entering space - the road dissolves into particles, gravity
 *            lets go, the camera circles him
 *   6  0.78  the cosmic reveal - pull back: planet, galaxies, asteroids
 *
 * The astronaut always faces down the road (-z); the camera stays behind him
 * through the run and the jump. While he runs the world moves on real time
 * (a constant running speed), so the gait is alive even if the scroll rests;
 * the scroll moves the story. Slow motion scales the film clock that drives
 * him, the particles, the ripples and the footprints.
 */

const RUN_SPEED = 7.2; // m/s
const ROAD_W = 9;
const PYLON_STEP = 32;
const PYLON_X = 6.4;
const SUN_DIR = new THREE.Vector3(-0.49, 0.34, -0.8).normalize(); // space key light

const ss = THREE.MathUtils.smoothstep;

export class EscapeWorld {
  constructor({ renderer }) {
    this.renderer = renderer;
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x000000);
    this.fogColor = new THREE.Color(0x070a12);
    this.scene.fog = new THREE.FogExp2(this.fogColor.clone(), 0.011);
    this.camera = new THREE.PerspectiveCamera(38, window.innerWidth / window.innerHeight, 0.05, 80000);
    this.exposure = 1.1;
    this.bloom = { strength: 0.6, threshold: 0.82, radius: 0.55 };
    this.cinema = { blur: 0, dof: 0, focus: new THREE.Vector2(0.5, 0.5), rays: 0, flare: 0, sun: new THREE.Vector2(), sunVisible: 0, chroma: 0.0018, vignette: 0.34, grain: 0.04 };

    this.ft = 0; // film time (slows down in slow motion)
    this.travel = 0; // metres run down the road
    this.anchor = null; // where the world dissolves into space
    this.shake = 0;
    this.A = new THREE.Vector3(); // astronaut base position
    this.uFT = { value: 0 };
    this.uDissolve = { value: 0 };
    this.uAnchor = { value: new THREE.Vector3() };
    this.uImp = { value: Array.from({ length: 4 }, () => new THREE.Vector4(0, 0, -100, 0)) };
    this.uPrint = { value: Array.from({ length: 10 }, () => new THREE.Vector4(0, 0, -100, 0)) };
    this._imp = 0;
    this._print = 0;

    this._buildSky();
    this.stars = new Starfield({ count: Math.round(14000 * QUALITY), radius: 30000, band: new THREE.Vector3(0.5, 0.6, 0.62).normalize() });
    this.scene.add(this.stars.points);
    this._buildGround();
    this._buildRoad();
    this._buildPylons();
    this._buildHorizon();
    this._buildMist();
    this._buildLights();
    this._buildSpace();
    this._buildRoadParticles();
    this.bursts = new ParticleBursts({ count: Math.round(6000 * Math.max(QUALITY, 0.6)), pixelRatio: Math.min(devicePixelRatio, 2) });
    this.scene.add(this.bursts.group);

    this._buildTimeline();
  }

  /* =================== shared GLSL: impacts, footprints, dissolve =================== */
  static get GLSL_FX() {
    return /* glsl */ `
      uniform float uFT, uDissolve;
      uniform vec3 uAnchor;
      uniform vec4 uImp[4];
      uniform vec4 uPrint[10];
      float fxHash(vec2 p){ vec3 p3 = fract(vec3(p.xyx) * .1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
      float fxNoise(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
        return mix(mix(fxHash(i), fxHash(i + vec2(1, 0)), f.x), mix(fxHash(i + vec2(0, 1)), fxHash(i + vec2(1, 1)), f.x), f.y); }
      // energy from impacts (glow under the boot + expanding rings) and footprints
      vec3 fxImpacts(vec2 p, out float press, out float ringAmt){
        vec3 e = vec3(0.0); press = 0.0; ringAmt = 0.0;
        for (int i = 0; i < 4; i++){
          vec4 I = uImp[i];
          float age = uFT - I.z;
          if (I.w <= 0.0 || age < 0.0 || age > 7.0) continue;
          float d = length(p - I.xy);
          float glow = exp(-d * d * 9.0) * exp(-age * 2.5) * 0.3;
          float r1 = d - age * 4.2, r2 = d - age * 2.6, r3 = d - age * 6.0;
          float rings = exp(-r1 * r1 * 60.0) * exp(-age * 0.9) + 0.6 * exp(-r2 * r2 * 90.0) * exp(-age * 1.3) + 0.4 * exp(-r3 * r3 * 120.0) * exp(-age * 0.8);
          rings *= smoothstep(0.0, 0.15, age);
          ringAmt += rings * I.w;
          e += vec3(0.55, 0.75, 1.0) * (glow + rings * 0.28) * I.w;
        }
        for (int i = 0; i < 10; i++){
          vec4 F = uPrint[i];
          float age = uFT - F.z;
          if (F.w <= 0.0 || age < 0.0) continue;
          vec2 q = (p - F.xy) / F.w;
          vec2 sq = q / vec2(0.07, 0.155);
          float sole = length(vec2(sq.x * (1.0 + 0.25 * step(0.0, -q.y)), sq.y)); // a boot: wider toe
          float inside = 1.0 - smoothstep(0.82, 1.0, sole);
          float tread = step(0.45, fract(q.y * 26.0)) * 0.6 + 0.4;
          press = max(press, inside * tread * exp(-age * 0.04));
          float rq = (sole - 1.0) / 0.1; float rim = exp(-rq * rq);
          float big = step(1.2, F.w);
          e += vec3(0.62, 0.8, 1.0) * (rim * 1.6 + inside * tread * 0.7) * exp(-age * (big > 0.5 ? 0.9 : 2.5)) * (big > 0.5 ? 0.3 : 0.05);
        }
        return e;
      }
      // dissolve front: spreads outward from beneath him, ragged with noise
      float fxDissolve(vec2 p, float radius){
        if (uDissolve <= 0.0) return 1.0;
        float dv = length(p - uAnchor.xz) / radius * 0.72 + fxNoise(p * 0.22) * 0.2 + fxNoise(p * 1.3) * 0.08;
        // ...and by the end nothing of the land is left, however far
        return dv - uDissolve * 1.3 - smoothstep(0.75, 1.0, uDissolve) * 20.0;
      }`;
  }

  _fxUniforms() {
    return { uFT: this.uFT, uDissolve: this.uDissolve, uAnchor: this.uAnchor, uImp: this.uImp, uPrint: this.uPrint };
  }

  /** Inject the FX into a MeshStandardMaterial (keeps PBR lighting, shadows and fog). */
  _patch(mat, radius, fragDiffuse, fragEmissive) {
    mat.onBeforeCompile = (sh) => {
      Object.assign(sh.uniforms, this._fxUniforms());
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vFxW;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvFxW = (modelMatrix * vec4(transformed, 1.0)).xyz;');
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', `#include <common>\nvarying vec3 vFxW;\n${EscapeWorld.GLSL_FX}`)
        .replace(
          '#include <map_fragment>',
          `#include <map_fragment>
           float fxCut = fxDissolve(vFxW.xz, ${radius.toFixed(1)});
           if (fxCut < 0.0) discard;
           float fxPress, fxRing;
           vec3 fxE = fxImpacts(vFxW.xz, fxPress, fxRing);
           ${fragDiffuse}`
        )
        .replace(
          '#include <emissivemap_fragment>',
          `#include <emissivemap_fragment>
           totalEmissiveRadiance += fxE;
           totalEmissiveRadiance += vec3(0.55, 0.78, 1.0) * (1.0 - smoothstep(0.0, 0.035, fxCut)) * step(0.0001, uDissolve) * 3.0;
           ${fragEmissive}`
        );
    };
    mat.needsUpdate = true;
    return mat;
  }

  /* =================== sky: night -> deep space =================== */
  _buildSky() {
    this.skyU = { uSpace: { value: 0 }, uTime: { value: 0 }, uSun: { value: SUN_DIR }, uOct: { value: 5 }, uZero: { value: 0 } };
    const sky = new THREE.Mesh(
      new THREE.SphereGeometry(40000, 64, 32),
      new THREE.ShaderMaterial({
        uniforms: this.skyU,
        side: THREE.BackSide,
        depthWrite: false,
        fog: false,
        vertexShader: `varying vec3 vD; void main(){ vD = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
        fragmentShader: /* glsl */ `
          uniform float uSpace, uTime; uniform vec3 uSun;
          varying vec3 vD;
          ${glslNoiseDyn}
          void main(){
            vec3 d = normalize(vD);
            float h = d.y;
            // ---- night over the road ----
            vec3 night = mix(vec3(0.012, 0.016, 0.027), vec3(0.0012, 0.0016, 0.004), smoothstep(-0.02, 0.45, h));
            night += vec3(0.05, 0.065, 0.09) * exp(-abs(h) * 16.0) * 0.6;              // horizon haze
            float ahead = pow(max(dot(d, normalize(vec3(0.0, 0.015, -1.0))), 0.0), 30.0);
            night += vec3(0.32, 0.42, 0.6) * ahead * exp(-max(h, 0.0) * 12.0) * 0.45;   // the light at the end of the road
            vec3 bn = normalize(vec3(0.5, 0.6, 0.62));
            float band = pow(1.0 - abs(dot(d, bn)), 8.0);
            float n = fbm(d * 3.5) * 0.5 + 0.5;
            float lanes = smoothstep(0.5, 0.72, fbm(d * 8.0 + 3.0) * 0.5 + 0.5);
            vec3 mw = mix(vec3(0.07, 0.07, 0.1), vec3(0.13, 0.1, 0.09), n) * band * n * (1.0 - lanes * 0.7);
            night += mw * smoothstep(-0.02, 0.2, h);
            // ---- deep space: nebulae, the galactic plane, the sun's glare ----
            float n1 = fbm(d * 1.4 + vec3(3.0, 0.0, 1.0)) * 0.5 + 0.5;
            float n2 = fbm(d * 2.6 + vec3(7.0, 1.0, 2.0)) * 0.5 + 0.5;
            float wisps = fbm(d * 6.5 + vec3(1.0, 5.0, 3.0)) * 0.5 + 0.5;
            vec3 neb = vec3(0.5, 0.1, 0.32) * smoothstep(0.52, 0.85, n1) * 0.55;
            neb += vec3(0.06, 0.3, 0.52) * smoothstep(0.5, 0.85, n2) * 0.45 * (1.0 - smoothstep(0.55, 0.8, n1));
            neb += vec3(0.75, 0.42, 0.18) * smoothstep(0.66, 0.92, n2 * n1 * 1.25) * 0.25;
            neb *= 0.45 + 0.9 * wisps;
            float sd = max(dot(d, uSun), 0.0);
            vec3 space = vec3(0.0012, 0.0012, 0.0025) + neb * 0.7 + mw * 2.4;
            space += vec3(1.0, 0.86, 0.7) * (pow(sd, 1800.0) * 12.0 + pow(sd, 90.0) * 0.18 + pow(sd, 8.0) * 0.025);
            gl_FragColor = vec4(mix(night, space, uSpace), 1.0);
          }`,
      })
    );
    sky.renderOrder = -100;
    sky.frustumCulled = false;
    this.sky = sky;
    this.scene.add(sky);
  }

  /* =================== the land =================== */
  _buildGround() {
    const mat = this._patch(
      new THREE.MeshStandardMaterial({ color: 0x0b0c10, roughness: 0.92, metalness: 0.0 }),
      420,
      `float gn = fxNoise(vFxW.xz * 0.08) * 0.6 + fxNoise(vFxW.xz * 0.9) * 0.4;
       diffuseColor.rgb *= 0.55 + 0.7 * gn;
       diffuseColor.rgb *= 1.0 - fxPress * 0.5;`,
      ``
    );
    this.ground = new THREE.Mesh(new THREE.PlaneGeometry(9000, 9000, 1, 1).rotateX(-Math.PI / 2), mat);
    this.ground.position.y = -0.02;
    this.ground.receiveShadow = true;
    this.scene.add(this.ground);
  }

  _buildRoad() {
    const hw = (ROAD_W / 2).toFixed(2);
    const mat = this._patch(
      new THREE.MeshStandardMaterial({ color: 0x15171c, roughness: 0.38, metalness: 0.35 }),
      160,
      `// graphite road plates, 6 m long, with fine seams; a little worn and damp
       vec2 rp = vFxW.xz;
       float ax = abs(rp.x);
       float seamZ = 1.0 - smoothstep(0.0, 0.03, abs(fract(rp.y / 6.0) - 0.5) * 6.0 - 2.96);
       float seamX = 1.0 - smoothstep(0.0, 0.03, abs(ax - 1.6));
       float seams = max(seamZ, seamX);
       float wear = fxNoise(rp * 0.35) * 0.6 + fxNoise(rp * 3.0) * 0.4;
       diffuseColor.rgb *= (0.7 + 0.5 * wear) * (1.0 - seams * 0.55);
       diffuseColor.rgb *= 1.0 - fxPress * 0.6;
       float edgeLine = 1.0 - smoothstep(0.03, 0.06, abs(ax - (${hw} - 0.35)));
       float dots = (1.0 - smoothstep(0.035, 0.06, ax)) * step(fract(rp.y / 3.0), 0.12);
       float fxSeams = seams;`,
      `// thin cool guide lines at the edges and embedded light dots down the centre
       totalEmissiveRadiance += vec3(0.75, 0.86, 1.0) * (edgeLine * 0.5 + dots * 0.9);
       // the plate seams light up as an impact ring passes over them
       totalEmissiveRadiance += vec3(0.5, 0.72, 1.0) * fxSeams * fxRing * 0.8;`
    );
    // roughness: damp patches mirror the lamps
    const prev = mat.onBeforeCompile;
    mat.onBeforeCompile = (sh) => {
      prev(sh);
      sh.fragmentShader = sh.fragmentShader.replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
         roughnessFactor = mix(0.16, 0.55, smoothstep(0.35, 0.7, fxNoise(vFxW.xz * 0.18)));`
      );
    };
    this.road = new THREE.Mesh(new THREE.PlaneGeometry(ROAD_W, 3200, 1, 1).rotateX(-Math.PI / 2), mat);
    this.road.receiveShadow = true;
    this.scene.add(this.road);
  }

  _buildPylons() {
    // slim dark lamp posts with an arm over the road, every 32 m on both sides
    const N = 2 * 70;
    const post = new THREE.BoxGeometry(0.22, 7, 0.22).translate(0, 3.5, 0);
    const arm = new THREE.BoxGeometry(1.6, 0.12, 0.16).translate(-0.7, 6.9, 0);
    const geo = mergeBoxes(post, arm);
    this.pylons = new THREE.InstancedMesh(geo, new THREE.MeshStandardMaterial({ color: 0x1a1c22, roughness: 0.5, metalness: 0.7 }), N);
    this.pylons.castShadow = false;
    const head = new THREE.BoxGeometry(0.7, 0.06, 0.22).translate(-1.15, 6.82, 0);
    this.fadeU = { value: 1 };
    this.lampHeads = new THREE.InstancedMesh(
      head,
      new THREE.ShaderMaterial({
        uniforms: { uFade: this.fadeU },
        vertexShader: `void main(){ gl_Position = projectionMatrix * viewMatrix * modelMatrix * instanceMatrix * vec4(position, 1.0); }`,
        fragmentShader: `uniform float uFade; void main(){ gl_FragColor = vec4(vec3(4.0, 4.4, 5.0) * uFade, 1.0); }`,
      }),
      N
    );
    // a soft volumetric cone of light under every lamp
    const cone = new THREE.ConeGeometry(2.4, 6.7, 28, 1, true).translate(0, 6.7 / 2, 0).rotateX(Math.PI).translate(0, 6.8, 0);
    this.cones = new THREE.InstancedMesh(
      cone,
      new THREE.ShaderMaterial({
        uniforms: { uFade: this.fadeU },
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
        vertexShader: /* glsl */ `
          varying float vY; varying vec3 vN; varying vec3 vV; varying float vDist;
          void main(){
            vec4 w = modelMatrix * instanceMatrix * vec4(position, 1.0);
            vY = clamp(position.y / 6.8, 0.0, 1.0);
            vN = normalize(mat3(modelMatrix * instanceMatrix) * normal);
            vV = normalize(cameraPosition - w.xyz);
            vDist = length(cameraPosition - w.xyz);
            gl_Position = projectionMatrix * viewMatrix * w;
          }`,
        fragmentShader: /* glsl */ `
          uniform float uFade;
          varying float vY; varying vec3 vN; varying vec3 vV; varying float vDist;
          void main(){
            float facing = pow(abs(dot(normalize(vN), normalize(vV))), 1.6);
            float a = facing * (0.08 + 0.92 * vY * vY) * 0.07;
            a *= smoothstep(1.5, 6.0, vDist) * exp(-vDist * 0.006) * uFade;
            gl_FragColor = vec4(vec3(0.85, 0.9, 1.0) * a, a);
          }`,
      }),
      N
    );
    this.pylons.frustumCulled = this.lampHeads.frustumCulled = this.cones.frustumCulled = false;
    this.scene.add(this.pylons, this.lampHeads, this.cones);
    this._pylonSeg = null;
  }

  _placePylons(z) {
    const seg = Math.round(z / PYLON_STEP);
    if (seg === this._pylonSeg) return;
    this._pylonSeg = seg;
    const m = new THREE.Matrix4();
    const flip = new THREE.Matrix4().makeRotationY(Math.PI);
    let i = 0;
    for (let k = -20; k < 50; k++) {
      const pz = (seg - k) * PYLON_STEP;
      for (const side of [-1, 1]) {
        m.makeTranslation(side * PYLON_X, 0, pz);
        if (side < 0) m.multiply(flip);
        this.pylons.setMatrixAt(i, m);
        this.lampHeads.setMatrixAt(i, m);
        this.cones.setMatrixAt(i, new THREE.Matrix4().makeTranslation(side * (PYLON_X - 1.15), 0, pz));
        i++;
      }
    }
    this.pylons.instanceMatrix.needsUpdate = this.lampHeads.instanceMatrix.needsUpdate = this.cones.instanceMatrix.needsUpdate = true;
  }

  _buildHorizon() {
    // mesas and ranges far away, as silhouettes against the haze
    this.horizon = new THREE.Group();
    [
      { dist: 2200, height: 140, color: 0x080b12, seed: 1 },
      { dist: 3400, height: 260, color: 0x0b0f18, seed: 2 },
    ].forEach(({ dist, height, color, seed }) => {
      const N = 360, pos = [], idx = [];
      for (let i = 0; i <= N; i++) {
        const a = (i / N) * Math.PI * 2;
        const x = Math.sin(a) * dist, z = -Math.cos(a) * dist;
        // a gap far ahead, where the road disappears
        const gap = 1 - 0.85 * Math.exp(-Math.pow(Math.atan2(Math.sin(a), Math.cos(a)) / 0.12, 2));
        const r = Math.max(0, 1 - Math.abs(fbm2(i * 0.05 + seed * 10, seed, 5) * 1.6));
        const top = height * (0.25 + 0.75 * Math.pow(r, 1.4)) * gap;
        pos.push(x, top, z, x, -40, z);
        if (i < N) idx.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 1, i * 2 + 3, i * 2 + 2);
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      g.setIndex(idx);
      const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color, fog: false, transparent: true, side: THREE.DoubleSide }));
      m.renderOrder = -90;
      this.horizon.add(m);
    });
    // distant lights: a few settlements and beacons out in the dark
    const n = Math.round(700 * Math.max(QUALITY, 0.6));
    const p = new Float32Array(n * 3), c = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      const a = (Math.random() - 0.5) * Math.PI * 1.6 + (Math.random() < 0.5 ? 0 : Math.PI);
      const cluster = Math.floor(Math.random() * 9);
      const ca = cluster * 0.7 - 2.8 + (Math.random() - 0.5) * 0.06;
      const r = 900 + ((cluster * 397) % 1700) + Math.random() * 80;
      const ang = Math.random() < 0.8 ? ca : a;
      p.set([Math.sin(ang) * r, Math.random() < 0.9 ? Math.random() * 8 : 20 + Math.random() * 90, -Math.cos(ang) * r], i * 3);
      const warm = Math.random() < 0.35;
      c.set(warm ? [1.0, 0.72, 0.45] : [0.75, 0.85, 1.0], i * 3);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(p, 3));
    g.setAttribute('color', new THREE.BufferAttribute(c, 3));
    this.farLights = new THREE.Points(
      g,
      new THREE.PointsMaterial({ size: 2.2, sizeAttenuation: false, vertexColors: true, transparent: true, depthWrite: false, fog: false, blending: THREE.AdditiveBlending, map: createGlowSprite('rgba(255,255,255,1)', 'rgba(255,255,255,0)', 32) })
    );
    this.horizon.add(this.farLights);
    this.scene.add(this.horizon);
  }

  _buildMist() {
    // low layers of drifting ground mist: volume read from grazing angles
    this.mistU = { uTime: { value: 0 }, uFade: { value: 1 } };
    this.mist = new THREE.Group();
    [0.25, 0.9, 2.2].forEach((y, i) => {
      const m = new THREE.Mesh(
        new THREE.PlaneGeometry(420, 420).rotateX(-Math.PI / 2),
        new THREE.ShaderMaterial({
          uniforms: { ...this.mistU, uSeed: { value: i * 17.0 } },
          transparent: true,
          depthWrite: false,
          fog: false,
          vertexShader: `varying vec3 vW; void main(){ vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`,
          fragmentShader: /* glsl */ `
            uniform float uTime, uFade, uSeed; varying vec3 vW;
            float h(vec2 p){ vec3 p3 = fract(vec3(p.xyx) * .1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
            float n(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
              return mix(mix(h(i), h(i + vec2(1, 0)), f.x), mix(h(i + vec2(0, 1)), h(i + vec2(1, 1)), f.x), f.y); }
            void main(){
              vec2 p = vW.xz * 0.045 + vec2(uTime * 0.02, uTime * 0.012) + uSeed;
              float m = n(p) * 0.55 + n(p * 2.3 - uTime * 0.03) * 0.3 + n(p * 5.1) * 0.15;
              float d = length(vW - cameraPosition);
              float a = smoothstep(0.42, 0.85, m) * smoothstep(2.0, 14.0, d) * (1.0 - smoothstep(90.0, 200.0, d)) * 0.16 * uFade;
              gl_FragColor = vec4(vec3(0.14, 0.17, 0.22), a);
            }`,
        })
      );
      m.position.y = y;
      m.renderOrder = 5;
      this.mist.add(m);
    });
    this.scene.add(this.mist);
  }

  _buildLights() {
    this.hemi = new THREE.HemisphereLight(0x2c3a5c, 0x07080c, 0.55);
    this.scene.add(this.hemi);
    // cool moonlight from ahead-left: rims him against the road for the back shot
    this.moon = new THREE.DirectionalLight(0xb8c8ff, 1.4);
    this.moon.castShadow = true;
    this.moon.shadow.mapSize.set(2048, 2048);
    const sc = this.moon.shadow.camera;
    sc.left = sc.bottom = -7;
    sc.right = sc.top = 7;
    sc.near = 1;
    sc.far = 120;
    this.moon.shadow.bias = -0.0004;
    this.moon.shadow.normalBias = 0.03;
    this.scene.add(this.moon, this.moon.target);
    // the nearest street lamps (both sides)
    this.lamps = [0, 1, 2, 3].map(() => {
      const l = new THREE.PointLight(0xdfe8ff, 70, 30, 2);
      this.scene.add(l);
      return l;
    });
    // the flash under the boot
    this.flash = new THREE.PointLight(0x9cc4ff, 0, 14, 2);
    this.scene.add(this.flash);
    // space: the sun and the planet's bounce
    this.sun = new THREE.DirectionalLight(0xfff1e0, 0);
    this.scene.add(this.sun, this.sun.target);
    this.bounce = new THREE.DirectionalLight(0xa8b8d8, 0);
    this.scene.add(this.bounce);
  }

  /* =================== space (appears around him) =================== */
  _buildSpace() {
    this.space = new THREE.Group();
    this.spaceU = { uFade: { value: 0 }, uSun: { value: SUN_DIR }, uOct: { value: 5 }, uZero: { value: 0 } };
    // a massive ocean planet with an atmosphere
    const planet = new THREE.Mesh(
      new THREE.SphereGeometry(3200, 128, 96),
      new THREE.ShaderMaterial({
        uniforms: this.spaceU,
        fog: false,
        transparent: true,
        vertexShader: `varying vec3 vN; varying vec3 vO; varying vec3 vW; void main(){ vO = normalize(position); vN = normalize(mat3(modelMatrix) * normal); vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`,
        fragmentShader: /* glsl */ `
          uniform float uFade; uniform vec3 uSun;
          varying vec3 vN; varying vec3 vO; varying vec3 vW;
          ${glslNoiseDyn}
          void main(){
            vec3 N = normalize(vN), V = normalize(cameraPosition - vW);
            float c = fbm(vO * 2.2) * 0.7 + fbm(vO * 7.0) * 0.3;
            vec3 ocean = mix(vec3(0.01, 0.05, 0.12), vec3(0.02, 0.12, 0.2), smoothstep(-0.2, 0.3, c));
            vec3 land = mix(vec3(0.16, 0.12, 0.08), vec3(0.32, 0.28, 0.22), smoothstep(0.2, 0.5, c));
            vec3 alb = mix(ocean, land, smoothstep(0.18, 0.24, c));
            float cl = smoothstep(0.1, 0.55, fbm(vO * 4.0 + vec3(c * 0.5)) * 0.5 + 0.5);
            alb = mix(alb, vec3(0.85, 0.88, 0.92), cl * 0.75);
            float ndl = dot(N, uSun);
            vec3 col = alb * smoothstep(-0.1, 0.6, ndl) * 1.15;
            float rim = pow(1.0 - max(dot(N, V), 0.0), 3.0);
            col += vec3(0.25, 0.55, 1.0) * rim * smoothstep(-0.35, 0.3, ndl) * 1.6;
            col += vec3(1.0, 0.55, 0.3) * rim * exp(-ndl * ndl * 25.0) * 0.6;
            gl_FragColor = vec4(col, uFade);
          }`,
      })
    );
    planet.position.set(-9400, 570, 1050);
    this.planet = planet;
    // its atmosphere halo
    const halo = new THREE.Mesh(
      new THREE.SphereGeometry(3200 * 1.06, 96, 64),
      new THREE.ShaderMaterial({
        uniforms: this.spaceU,
        fog: false,
        transparent: true,
        depthWrite: false,
        side: THREE.BackSide,
        blending: THREE.AdditiveBlending,
        vertexShader: `varying vec3 vN; varying vec3 vW; void main(){ vN = normalize(mat3(modelMatrix) * normal); vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`,
        fragmentShader: /* glsl */ `
          uniform float uFade; uniform vec3 uSun; varying vec3 vN; varying vec3 vW;
          void main(){
            vec3 N = normalize(vN), V = normalize(cameraPosition - vW);
            float rim = pow(1.0 - abs(dot(N, V)), 6.0);
            float lit = smoothstep(-0.25, 0.45, dot(N, uSun));
            gl_FragColor = vec4(vec3(0.3, 0.6, 1.0) * rim * lit * 1.1 * uFade, 1.0);
          }`,
      })
    );
    halo.position.copy(planet.position);
    // a small moon
    const moon = new THREE.Mesh(new THREE.SphereGeometry(380, 48, 32), new THREE.MeshStandardMaterial({ color: 0x9a948c, roughness: 0.95, transparent: true, opacity: 0, fog: false }));
    moon.position.set(-4200, -900, 2600);
    this.spaceMoon = moon;
    this.space.add(planet, halo, moon);

    // galaxies far away
    const galaxyMat = (tint) =>
      new THREE.ShaderMaterial({
        uniforms: { ...this.spaceU, uTint: { value: new THREE.Color(tint) } },
        transparent: true,
        depthWrite: false,
        fog: false,
        blending: THREE.AdditiveBlending,
        vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
        fragmentShader: /* glsl */ `
          uniform float uFade; uniform vec3 uTint; varying vec2 vUv;
          ${glslNoiseDyn}
          void main(){
            vec2 p = (vUv - 0.5) * 2.0; p.y *= 2.2;
            float r = length(p), a = atan(p.y, p.x);
            float arms = pow(0.5 + 0.5 * cos(2.0 * (a - log(r + 0.02) * 2.4)), 3.0);
            float n = fbm(vec3(p * 5.0, 2.0)) * 0.5 + 0.5;
            vec3 col = uTint * arms * exp(-r * 3.0) * n * 1.4 + vec3(1.0, 0.86, 0.66) * exp(-r * r * 50.0) * 1.6;
            gl_FragColor = vec4(col * 0.7 * uFade, 1.0);
          }`,
      });
    [
      [new THREE.Vector3(-16000, 7000, 9000), 4200, 0.6, 0x9ab4ff],
      [new THREE.Vector3(-14000, -5000, -12000), 2600, -0.4, 0xffb8d8],
      [new THREE.Vector3(9000, 9000, -16000), 1800, 1.1, 0xb8ffe6],
    ].forEach(([pos, size, roll, tint]) => {
      const m = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), galaxyMat(tint));
      m.position.copy(pos);
      m.scale.set(size, size, 1);
      m.lookAt(0, 0, 0);
      m.rotateZ(roll);
      this.space.add(m);
    });

    // the sun itself
    const sun = new THREE.Sprite(new THREE.SpriteMaterial({ map: createGlowSprite('rgba(255,255,255,1)', 'rgba(255,210,170,0)', 256), color: 0xfff4e6, transparent: true, depthWrite: false, fog: false, blending: THREE.AdditiveBlending, opacity: 0 }));
    sun.position.copy(SUN_DIR).multiplyScalar(26000);
    sun.scale.setScalar(1000);
    this.sunSprite = sun;
    this.space.add(sun);

    // asteroids drifting nearby
    const rock = new THREE.IcosahedronGeometry(1, 3);
    const rp = rock.attributes.position;
    const v = new THREE.Vector3();
    for (let i = 0; i < rp.count; i++) {
      v.fromBufferAttribute(rp, i);
      const k = 1 + fbm2(v.x * 1.7 + v.z, v.y * 1.7 - v.z, 4) * 0.45;
      rp.setXYZ(i, v.x * k, v.y * k * 0.8, v.z * k);
    }
    rock.computeVertexNormals();
    const n = Math.round(170 * Math.max(QUALITY, 0.6));
    this.asteroids = new THREE.InstancedMesh(rock, new THREE.MeshStandardMaterial({ color: 0x5a554f, roughness: 0.95, metalness: 0.05, transparent: true, opacity: 0 }), n);
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), e = new THREE.Euler();
    for (let i = 0; i < n; i++) {
      // a loose belt around the path, never right on top of him
      const a = Math.random() * Math.PI * 2;
      const r = 26 + Math.pow(Math.random(), 1.6) * 420;
      const p = new THREE.Vector3(Math.cos(a) * r, (Math.random() - 0.5) * r * 0.55, Math.sin(a) * r - 60);
      const sz = Math.random() < 0.1 ? 4 + Math.random() * 9 : 0.4 + Math.pow(Math.random(), 2) * 3;
      m.compose(p, q.setFromEuler(e.set(Math.random() * 6, Math.random() * 6, Math.random() * 6)), s.set(sz, sz * (0.6 + Math.random() * 0.5), sz * (0.7 + Math.random() * 0.4)));
      this.asteroids.setMatrixAt(i, m);
    }
    this.asteroids.frustumCulled = false;
    this.asteroidPivot = new THREE.Group();
    this.asteroidPivot.add(this.asteroids);
    this.space.add(this.asteroidPivot);
    this.space.visible = false;
    this.scene.add(this.space);
  }

  _buildRoadParticles() {
    // the road and the ground near it, as millions of grains waiting to lift
    const n = Math.round(90000 * Math.max(QUALITY, 0.5));
    const rest = new Float32Array(n * 3), info = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      const onRoad = Math.random() < 0.62;
      const x = onRoad ? (Math.random() - 0.5) * ROAD_W : (Math.random() < 0.5 ? -1 : 1) * (ROAD_W / 2 + Math.pow(Math.random(), 1.5) * 26);
      const z = (Math.random() - 0.62) * 300;
      rest.set([x, 0.01, z], i * 3);
      const d = Math.hypot(x, z);
      info.set([d / (onRoad ? 160 : 420) * 0.72 + Math.random() * 0.26, Math.random(), onRoad ? 1 : 0], i * 3);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(rest, 3));
    g.setAttribute('aInfo', new THREE.BufferAttribute(info, 3));
    this.grains = new THREE.Points(
      g,
      new THREE.ShaderMaterial({
        uniforms: { uDissolve: this.uDissolve, uFT: this.uFT, uPR: { value: Math.min(devicePixelRatio, 2) } },
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        vertexShader: /* glsl */ `
          attribute vec3 aInfo; uniform float uDissolve, uFT, uPR;
          varying float vA; varying vec3 vC;
          void main(){
            float rel = uDissolve * 1.3 - aInfo.x;
            if (rel <= 0.0) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); gl_PointSize = 0.0; return; }
            float age = rel * 16.0;
            vec3 p = position;
            float sw = aInfo.y * 6.283;
            p += vec3(sin(sw + age * 0.6), 0.0, cos(sw + age * 0.5)) * age * 0.35;
            p.y += age * (0.8 + aInfo.y * 1.6) + age * age * 0.25;
            vec4 mv = modelViewMatrix * vec4(p, 1.0);
            gl_Position = projectionMatrix * mv;
            gl_PointSize = clamp((0.05 + aInfo.y * 0.07) * 300.0 / -mv.z, 0.6, 6.0) * uPR;
            vA = smoothstep(0.0, 0.03, rel) * exp(-age * 0.22) * (0.6 + 0.4 * sin(uFT * 3.0 + sw * 9.0));
            vC = mix(vec3(0.6, 0.8, 1.0), vec3(1.0, 0.85, 0.6), step(0.82, aInfo.y));
          }`,
        fragmentShader: `varying float vA; varying vec3 vC; void main(){ float d = length(gl_PointCoord - 0.5) * 2.0; float a = exp(-d * d * 4.0) * vA; gl_FragColor = vec4(vC * a * 2.2, a); }`,
      })
    );
    this.grains.frustumCulled = false;
    this.grains.visible = false;
    this.scene.add(this.grains);
  }

  /* =================== the astronaut =================== */
  setAstronaut(gltf) {
    this.astro = new Astronaut(gltf, { clone: true });
    this.motion = new AstronautMotion(this.astro);
    this.motion.pivot.set(0, 0, 0);
    this.motion.overlays = this.overlays = [
      { pose: TAKEOFF, weight: 0 },
      { pose: LEAP, weight: 0 },
    ];
    this.motion.onStep = (side, foot) => this._footfall(side, foot);
    this.scene.add(this.astro.root);
    this.scene.environment = gradientEnvironment(this.renderer, {
      zenith: 0x020308,
      horizon: 0x1a2540,
      ground: 0x050608,
      sunDir: new THREE.Vector3(-0.4, 0.5, -0.75).normalize(),
      sunColor: 0xc8d6ff,
      sunIntensity: 12,
    });
  }

  _footfall(side, foot) {
    const p = new THREE.Vector3();
    foot.getWorldPosition(p);
    p.y = 0;
    // the boot lands slightly ahead of the ankle joint
    p.z -= 0.08;
    const S = this.S;
    const big = S.impact > 0.5 && side === 'L' && !this._impactDone;
    if (big) this._impactDone = true;
    this.uPrint.value[this._print].set(p.x, p.z, this.ft, big ? 1.65 : 1);
    this._print = (this._print + 1) % this.uPrint.value.length;
    if (big) {
      this.uImp.value[this._imp].set(p.x, p.z, this.ft, 1);
      this._imp = (this._imp + 1) % this.uImp.value.length;
      this.bursts.burst(p, { dust: 70, embers: 110, rocks: 80, power: 1.25 });
      this.shake = 1;
      this.flash.position.set(p.x, 0.12, p.z - 0.4);
      this.flashT = this.ft;
      events.emit('impact', 1);
    } else {
      this.bursts.burst(p, { dust: 10, embers: 2, rocks: 6, power: 0.55 });
      events.emit('step');
    }
  }

  /* =================== choreography (GSAP) =================== */
  _buildTimeline() {
    // everything the shot needs, tweened on one timeline scrubbed by p
    const S = (this.S = {
      camX: 0, camY: 0.72, camZ: 3.7, lookX: 0, lookY: 1.36, lookZ: -6, fov: 38, roll: 0, orbit: 0, dist: 1,
      speed: 0, timeScale: 1, blur: 0, dof: 0.15, focusFoot: 0, impact: 0,
      jump: 0, lift: 0, takeoff: 0, leap: 0, float: 0, swim: 0, lean: -0.05,
      dissolve: 0, space: 0, rays: 0, flare: 0, handheld: 0.4,
    });
    const tl = gsap.timeline({ paused: true, defaults: { ease: 'sine.inOut' } });
    // 1 · back shot: a slow push-in, he breathes, the road waits
    tl.to(S, { camZ: 3.2, camY: 0.66, duration: 0.07 }, 0);
    // 2 · the run
    tl.to(S, { speed: 1, duration: 0.06, ease: 'power2.in' }, 0.07)
      .to(S, { camY: 0.95, camZ: 3.6, lookY: 1.4, lookZ: -9, fov: 42, blur: 0.65, dof: 0.35, lean: -0.12, handheld: 1, duration: 0.07 }, 0.07);
    // 3 · the massive footstep: down to the boots, time slows, impact
    tl.to(S, { camX: 0.62, camY: 0.26, camZ: 1.55, lookX: 0.02, lookY: 0.2, lookZ: -0.5, fov: 34, blur: 0.2, dof: 1, focusFoot: 1, duration: 0.08, ease: 'power2.inOut' }, 0.22)
      .to(S, { timeScale: 0.2, duration: 0.07, ease: 'power2.inOut' }, 0.23)
      .to(S, { impact: 1, duration: 0.01 }, 0.29)
      .to(S, { impact: 0, duration: 0.01 }, 0.385);
    // 4 · back to the rear camera; momentum; the leap
    tl.to(S, { camX: 0, camY: 0.85, camZ: 3.7, lookX: 0, lookY: 1.45, lookZ: -9, fov: 42, dof: 0.35, focusFoot: 0, blur: 0.75, duration: 0.07 }, 0.385)
      .to(S, { timeScale: 1, speed: 1.15, duration: 0.05, ease: 'power2.in' }, 0.385)
      .to(S, { takeoff: 1, duration: 0.025, ease: 'power2.in' }, 0.455)
      .to(S, { takeoff: 0, leap: 1, duration: 0.03, ease: 'power2.out' }, 0.48)
      .to(S, { jump: 0.18, lean: -0.24, duration: 0.03, ease: 'power2.out' }, 0.48)
      // slow motion: suspended at the top of the leap, the road begins to let go
      .to(S, { timeScale: 0.22, blur: 0.15, duration: 0.04, ease: 'power2.out' }, 0.5)
      .to(S, { camY: -0.35, camZ: 4.6, lookY: 2.3, fov: 46, duration: 0.08 }, 0.5)
      .to(S, { jump: 1, duration: 0.1, ease: 'sine.out' }, 0.51)
      .to(S, { dissolve: 0.28, duration: 0.07, ease: 'power1.in' }, 0.55);
    // 5 · entering space: gravity lets go, the world becomes light, the camera circles
    tl.to(S, { dissolve: 1, space: 1, duration: 0.18, ease: 'power1.inOut' }, 0.6)
      .to(S, { lift: 45, duration: 0.2, ease: 'power2.in' }, 0.6)
      .to(S, { float: 1, leap: 0, lean: 0, speed: 0.22, timeScale: 0.75, handheld: 0, duration: 0.12 }, 0.62)
      .to(S, { orbit: 1.0, camY: 0.6, camZ: 5.2, lookY: 1.0, lookZ: 0, fov: 40, dof: 0.5, duration: 0.18 }, 0.6);
    // 6 · the reveal: pull back into an enormous universe
    tl.to(S, { orbit: 1.25, dist: 5.2, camY: 1.4, lookY: 2.5, fov: 50, rays: 0.8, flare: 0.35, swim: 0.35, dof: 0.25, duration: 0.22, ease: 'power2.inOut' }, 0.78);
    tl.set({}, {}, 1);
    // record every tween's start values in order, so scrubbing works both ways
    tl.time(1, true);
    tl.time(0, true);
    this.tl = tl;
  }

  /* =================== per frame =================== */
  update(p, time, dt) {
    const S = this.S;
    this.tl.time(THREE.MathUtils.clamp(p, 0, 1), true);
    if (S.impact < 0.5) this._impactDone = false;
    const fdt = dt * S.timeScale;
    this.ft += fdt;
    this.uFT.value = this.ft;

    // ---- where he is ----
    this.travel += fdt * RUN_SPEED * S.speed;
    const jumpY = 4.2 * (1 - Math.pow(1 - S.jump, 2));
    const A = this.A.set(0, jumpY + S.lift - 0.12 * S.takeoff, -this.travel);
    const inAir = S.jump > 0.001;

    // ---- the dissolve anchors where he left the ground ----
    if (S.dissolve > 0 || S.space > 0) {
      if (!this.anchor) this.anchor = new THREE.Vector3(0, 0, A.z);
    } else this.anchor = null;
    const anchor = this.anchor || this.A;
    this.uAnchor.value.set(anchor.x, 0, anchor.z);
    this.uDissolve.value = S.dissolve;

    // ---- the land follows him (it is shaded in world space, so it never pops) ----
    this.road.position.z = A.z - 1400;
    this.ground.position.set(0, -0.02, A.z);
    this.mist.position.set(0, 0, A.z - 60);
    this.horizon.position.set(0, 0, A.z);
    this._placePylons(A.z);
    const land = 1 - ss(S.space, 0.0, 0.55);
    this.fadeU.value = 1 - ss(S.dissolve, 0.05, 0.55);
    this.pylons.visible = this.lampHeads.visible = this.cones.visible = this.fadeU.value > 0.001;
    this.mistU.uFade.value = 1 - ss(S.dissolve, 0.0, 0.4);
    this.mistU.uTime.value = time;
    this.horizon.children.forEach((m) => {
      if (m.material.opacity !== undefined) m.material.opacity = land;
    });
    this.horizon.visible = land > 0.002;
    this.road.visible = this.ground.visible = S.dissolve < 0.999;
    this.grains.visible = S.dissolve > 0;
    if (this.anchor) this.grains.position.set(0, 0, this.anchor.z);

    // the nearest lamps light him
    const seg = Math.round(A.z / PYLON_STEP) * PYLON_STEP;
    const lz = [seg, seg - Math.sign(A.z - seg || -1) * PYLON_STEP];
    this.lamps.forEach((l, i) => {
      l.position.set((i % 2 ? 1 : -1) * (PYLON_X - 1.15), 6.6, lz[i >> 1]);
      l.intensity = 70 * this.fadeU.value;
    });
    this.moon.position.set(A.x - 18, A.y + 30, A.z - 26);
    this.moon.target.position.copy(A);
    this.moon.intensity = 1.4 * land;
    this.hemi.intensity = 0.55 * land + 0.08 + 0.2 * S.space;

    // impact flash
    const fa = this.flashT !== undefined ? this.ft - this.flashT : 99;
    this.flash.intensity = fa < 3 ? 1.4 * Math.exp(-fa * 3.5) : 0;

    // ---- space ----
    this.space.visible = S.space > 0.001;
    if (this.space.visible) {
      this.space.position.copy(anchor);
      this.spaceU.uFade.value = S.space;
      this.sunSprite.material.opacity = S.space;
      this.spaceMoon.material.opacity = S.space;
      const ast = ss(S.space, 0.45, 0.9);
      this.asteroids.material.opacity = ast;
      this.asteroids.material.depthWrite = ast > 0.98;
      this.asteroids.visible = ast > 0.002;
      this.asteroidPivot.rotation.y = this.ft * 0.004;
      this.asteroidPivot.rotation.x = Math.sin(this.ft * 0.05) * 0.03;
    }
    this.sun.position.copy(A).addScaledVector(SUN_DIR, 100);
    this.sun.target.position.copy(A);
    this.sun.intensity = 2.6 * S.space;
    // a cool fill from behind the camera (starlight / the small moon) keeps him readable
    this.bounce.position.copy(A).add(new THREE.Vector3(0.75, 0.25, 0.6).multiplyScalar(100));
    this.bounce.intensity = 0.55 * S.space;
    this.skyU.uSpace.value = S.space;
    this.skyU.uTime.value = time;
    const fd = THREE.MathUtils.lerp(0.011, 0.0, ss(S.space, 0, 0.7));
    this.scene.fog.density = fd;
    this.scene.fog.color.copy(this.fogColor).multiplyScalar(1 - S.space);

    // ---- him ----
    if (this.motion) {
      this.motion.setBase(A, Math.PI / 2, 0, S.lean);
      this.motion.weights.run = inAir ? 0 : 1;
      this.motion.weights.float = S.float;
      this.motion.weights.swim = S.swim;
      this.overlays[0].weight = S.takeoff;
      this.overlays[1].weight = S.leap * (1 - S.float);
      this.motion.update(this.ft, fdt);
    }

    // ---- particles ----
    this.bursts.update(this.ft);

    // ---- camera: relative to him, behind; it may circle and pull back ----
    const cam = this.camera;
    const rel = new THREE.Vector3(S.camX, S.camY, S.camZ * S.dist).applyAxisAngle(UP, S.orbit);
    const look = new THREE.Vector3(S.lookX, S.lookY, S.lookZ).applyAxisAngle(UP, S.orbit);
    cam.position.copy(A).add(rel);
    // a runner's camera: weight in the bob, never jitter
    const hh = S.handheld * S.speed * (inAir ? 0.3 : 1);
    cam.position.x += Math.sin(time * 2.1) * 0.025 * hh;
    cam.position.y += Math.abs(Math.sin(time * 4.6)) * 0.03 * hh;
    // impact shake: fast, decaying, mostly vertical
    this.shake *= Math.exp(-dt * 4.5);
    if (this.shake > 0.002) {
      const k = this.shake;
      cam.position.y += Math.sin(time * 61.0) * 0.045 * k;
      cam.position.x += Math.sin(time * 47.0 + 1.3) * 0.03 * k;
    }
    cam.position.y = Math.max(cam.position.y, 0.08);
    cam.lookAt(look.add(A));
    if (S.roll) cam.rotateZ(S.roll);
    if (Math.abs(cam.fov - S.fov) > 1e-3) {
      cam.fov = S.fov;
      cam.updateProjectionMatrix();
    }
    this.sky.position.copy(cam.position);
    this.stars.update(time, cam);

    // ---- cinema: motion blur, focus, rays, flare ----
    const C = this.cinema;
    C.blur = S.blur * Math.min(1, S.speed + S.jump * 0.5) * (0.4 + 0.6 * Math.min(1, S.timeScale * 1.4));
    C.dof = S.dof;
    const focus = _v.copy(A).setY(A.y + 0.95);
    if (this.astro && S.focusFoot > 0) {
      this.astro.bones.footL.getWorldPosition(_w);
      focus.lerp(_w, S.focusFoot);
    }
    focus.project(cam);
    C.focus.set(focus.x * 0.5 + 0.5, focus.y * 0.5 + 0.5);
    const sp = _v.copy(cam.position).addScaledVector(SUN_DIR, 1000).project(cam);
    C.sun.set(sp.x * 0.5 + 0.5, sp.y * 0.5 + 0.5);
    const onScreen = sp.z < 1 ? (1 - ss(Math.max(Math.abs(sp.x), Math.abs(sp.y)), 0.9, 1.4)) : 0;
    C.sunVisible = onScreen * S.space;
    C.rays = S.rays;
    C.flare = S.flare;
  }

  resize(w, h) {
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }
}

const UP = new THREE.Vector3(0, 1, 0);
const _v = new THREE.Vector3();
const _w = new THREE.Vector3();

// gathering for the jump: plant, sink, arms back
const TAKEOFF = {
  thighL: [0, 0, 0.55], kneeL: [0, 0, -1.15], footL: [0, 0, 0.45],
  thighR: [0, 0, -0.3], kneeR: [0, 0, -0.45], footR: [0, 0, -0.55],
  spine: [0, 0, -0.3], chest: [0, 0, -0.1], head: [0, 0, 0.25],
  shoulderL: [0.12, 0, -0.45], shoulderR: [-0.12, 0, -0.4], elbowL: [0, 0, 0.45], elbowR: [0, 0, 0.45],
};
// in the air: lead knee driven forward, trail leg extended back, arms reaching
const LEAP = {
  thighL: [0, 0, 0.95], kneeL: [0, 0, -1.05], footL: [0, 0, 0.15],
  thighR: [0, 0, -0.45], kneeR: [0, 0, -0.85], footR: [0, 0, -0.45],
  spine: [0, 0, -0.12], chest: [0, 0, -0.04], head: [0, 0, 0.22],
  shoulderL: [0.14, 0, -0.3], shoulderR: [-0.14, 0, 0.5], elbowL: [0, 0, 0.55], elbowR: [0, 0, 0.7],
};

/** Merge non-indexed-compatible box geometries into one (positions + normals + index). */
function mergeBoxes(...geos) {
  const pos = [], nor = [], idx = [];
  let off = 0;
  for (const g of geos) {
    pos.push(...g.attributes.position.array);
    nor.push(...g.attributes.normal.array);
    idx.push(...Array.from(g.index.array, (i) => i + off));
    off += g.attributes.position.count;
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  out.setIndex(idx);
  return out;
}
