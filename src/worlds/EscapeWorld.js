import * as THREE from 'three';
import gsap from 'gsap';
import { glslNoiseDyn, fbm2 } from '../utils/noise.js';
import { createGlowSprite } from '../utils/textures.js';
import { gradientEnvironment, QUALITY } from '../utils/environment.js';
import { Starfield } from '../components/Starfield.js';
import { ParticleBursts } from '../components/ParticleBursts.js';
import { Astronaut } from '../components/Astronaut.js';
import { AstronautPerformance } from '../animations/AstronautPerformance.js';
import { BackpackThruster } from '../components/BackpackThruster.js';
import { events } from '../utils/events.js';
import { INTRO_SEC, P_INTRO } from './escapeTiming.js';

/*
 * WORLD 01 — ESCAPE
 *
 * The opening is a film that plays by itself (no scroll) over the first
 * P_INTRO of the world's progress; the scroll takes over after it. Everything
 * runs from one GSAP master timeline (positions below are in seconds of the
 * automatic opening):
 *
 *    0.0  RUNNING            third-person back view, a mysterious road at night
 *    5.0  SPRINTING          longer strides, stronger arms, deeper lean
 *    8.3  JUMP ANTICIPATION  plant, knees bend, hips drop, arms back
 *    8.95 TAKEOFF            he drives the road away; debris bursts up
 *    9.1  SLOW MOTION        time almost stops; the camera circles him
 *   11.4  THRUSTERS          the propulsion module deploys from the backpack
 *   12.75 IGNITION           then full burn: he accelerates up and forward
 *   13    HIGH-SPEED ASCENT  the city falls away, through the clouds,
 *                            the sky turns deep blue, the planet curves
 *   ~22   ATMOSPHERIC EXIT   black sky, stars, the limb of the planet below
 *   23.6  SHUTDOWN           the burn fades, the module retracts
 *   24.4  ZERO GRAVITY       weightless; the camera orbits him
 *   33    -> SCROLL          the scroll-driven journey continues from here:
 *         0.66 COSMIC TRAVEL, 0.82 BLACK HOLE
 *
 * His body is performed by AstronautPerformance; the backpack propulsion is
 * BackpackThruster.
 */

const INTRO_RATE = INTRO_SEC / P_INTRO; // film seconds per unit of progress during the opening
const EARTH_R = 80000; // the planet he leaves (a small world, so its curve shows early)
const EARTH_TOP = -1.5; // its surface under the road
const CLOUD_BASE = 420;
const CLOUD_TOP = 820;
const LIFT_MAX = 6000; // altitude when the burn ends (m)
const DAWN_DIR = new THREE.Vector3(0.6, 0.035, -0.8).normalize(); // the sun on the horizon, seen from the climb
const RUN_SPEED = 7.2; // m/s at speed 1
const FILM_PER_P = 30; // seconds of film across the whole world
const ROAD_W = 9;
// the red city around the road: centre, radius of its (irregular) limit, and how far its blocks reach sideways
const CITY = { cx: 0, cz: -260, radius: 900, reach: 900 };
const PYLON_STEP = 32;
const PYLON_X = 6.4;
// space, relative to where he leaves the road
const SUN_DIR = new THREE.Vector3(0.78, 0.42, -0.46).normalize(); // key light: from ahead-right
const PLANET_POS = new THREE.Vector3(2600, 1500, -17500);
const PLANET_R = 3200;
const BH_POS = new THREE.Vector3(-6500, 500, -13500);
const BH_R = 420;
// his route through space (relative to where gravity let go of him)
const ROUTE = new THREE.CatmullRomCurve3(
  [
    new THREE.Vector3(0, 0, 0),
    new THREE.Vector3(0, 30, -1800),
    new THREE.Vector3(250, 160, -6500),
    new THREE.Vector3(-1900, 320, -10400),
    // the last stretch falls straight in, on the line toward the black hole
    BH_POS.clone().add(new THREE.Vector3(-1900, 320, -10400).sub(BH_POS).setLength(BH_R * 3.2)),
  ],
  false,
  'centripetal'
);

const ss = THREE.MathUtils.smoothstep;
const ROUTE_LEN = ROUTE.getLength();

/** An ease built from a velocity profile v(x): integrates it into a lookup table. */
function profileEase(v, n = 512) {
  const c = new Float32Array(n + 1);
  for (let i = 1; i <= n; i++) c[i] = c[i - 1] + v((i - 0.5) / n) / n;
  for (let i = 0; i <= n; i++) c[i] /= c[n];
  return (x) => {
    const f = Math.min(1, Math.max(0, x)) * n;
    const i = Math.floor(f);
    return i >= n ? 1 : c[i] + (c[i + 1] - c[i]) * (f - i);
  };
}
// the climb: thrust builds the speed up, then it tapers off as the burn ends
const LIFT_EASE = profileEase((x) => Math.pow(x, 2.0) * (1 - 0.85 * ss(x, 0.68, 1)) + 0.002);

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
    this.cinema = { blur: 0, dof: 0, focus: new THREE.Vector2(0.5, 0.5), rays: 0, flare: 0, sun: new THREE.Vector2(), sunVisible: 0, chroma: 0.0018, vignette: 0.34, grain: 0.04, bh: new THREE.Vector3(0.5, 0.5, 0), lens: 0, heat: 0, heatPos: new THREE.Vector2(0.5, 0.5), heatDir: new THREE.Vector2(0, -0.1) };

    this.ft = 0; // film time (slows down in slow motion)
    this.travel = 0; // metres run down the road
    this.anchor = null; // where the world dissolves into space
    this.shake = 0;
    this.A = new THREE.Vector3(); // astronaut base position
    this.routeBase = new THREE.Vector3(); // where his route through space begins
    this._groundAnchor = new THREE.Vector3();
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
    this._buildFootpaths();
    this._buildPylons();
    this._buildCity();
    this._buildHorizon();
    this._buildMist();
    this._buildLights();
    this._buildSpace();
    this._buildEarth();
    this._buildClouds();
    this._buildStreaks();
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
    this._sunDir = SUN_DIR.clone();
    this.skyU = { uSpace: { value: 0 }, uTime: { value: 0 }, uSun: { value: this._sunDir }, uOct: { value: 5 }, uZero: { value: 0 }, uAtmo: { value: 0 }, uThin: { value: 0 }, uDip: { value: 0 }, uLimb: { value: 0 } };
    const sky = new THREE.Mesh(
      new THREE.SphereGeometry(40000, 64, 32),
      new THREE.ShaderMaterial({
        uniforms: this.skyU,
        side: THREE.BackSide,
        depthWrite: false,
        fog: false,
        vertexShader: `varying vec3 vD; void main(){ vD = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
        fragmentShader: /* glsl */ `
          uniform float uSpace, uTime, uAtmo, uThin, uDip, uLimb; uniform vec3 uSun;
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
            // ---- the climb: a deep blue atmosphere that thins to black ----
            float e = asin(clamp(h, -1.0, 1.0)) + uDip; // elevation above the true horizon
            float eu = max(e, 0.0);
            vec3 zen = mix(vec3(0.03, 0.1, 0.32), vec3(0.001, 0.003, 0.012), uThin);
            vec3 hor = mix(vec3(0.42, 0.62, 0.95), vec3(0.16, 0.36, 0.9), uThin);
            float bandW = mix(0.45, 0.05, uThin);
            vec3 atmo = mix(zen, hor, exp(-eu / bandW));
            float sdw = max(dot(d, uSun), 0.0);
            atmo += vec3(1.0, 0.6, 0.3) * pow(sdw, 5.0) * exp(-eu / (bandW * 0.8)) * 0.6;
            atmo += vec3(1.0, 0.95, 0.86) * (pow(sdw, 900.0) * 14.0 + pow(sdw, 60.0) * 0.35);
            vec3 col = mix(night, atmo, uAtmo);
            col = mix(col, space, uSpace);
            // the planet's limb: a thin luminous shell over the horizon, brightest toward the sun
            float lw = mix(0.035, 0.01, uThin);
            float limb = exp(-eu / lw) * smoothstep(-0.006, 0.0, e);
            vec2 hz = normalize(d.xz + 1e-5), sz = normalize(uSun.xz + 1e-5);
            col += vec3(0.28, 0.55, 1.0) * limb * uLimb * (0.35 + 1.4 * pow(max(dot(hz, sz), 0.0), 3.0));
            gl_FragColor = vec4(col, 1.0);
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
      new THREE.MeshStandardMaterial({ color: 0x6e7175, roughness: 0.5, metalness: 0.1 }),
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

  _buildFootpaths() {
    // raised green paving along both edges, from the kerb to just past the lamps
    const W = 5.2, H = 0.14, LEN = 3200;
    const mat = this._patch(
      new THREE.MeshStandardMaterial({ color: 0x2f8a46, roughness: 0.75, metalness: 0.0 }),
      160,
      `// square paving slabs with dark joints, a little worn
       vec2 fp = vFxW.xz;
       vec2 tile = abs(fract(fp / 1.2) - 0.5);
       float joint = 1.0 - smoothstep(0.455, 0.475, max(tile.x, tile.y));
       float fw = fxNoise(fp * 0.6) * 0.6 + fxNoise(fp * 4.0) * 0.4;
       diffuseColor.rgb *= (0.7 + 0.45 * fw) * (0.45 + 0.55 * joint);
       diffuseColor.rgb *= 1.0 - fxPress * 0.5;`,
      ``
    );
    this.footpaths = new THREE.Group();
    for (const side of [-1, 1]) {
      const fpMesh = new THREE.Mesh(new THREE.BoxGeometry(W, H, LEN), mat);
      fpMesh.position.set(side * (ROAD_W / 2 + W / 2), H / 2 - 0.02, 0);
      fpMesh.receiveShadow = true;
      // pale kerb stones on the road side
      const kerb = new THREE.Mesh(new THREE.BoxGeometry(0.22, H + 0.03, LEN), this._patch(new THREE.MeshStandardMaterial({ color: 0x9a9da2, roughness: 0.7 }), 160, ``, ``));
      kerb.position.set(side * (ROAD_W / 2 + 0.11), (H + 0.03) / 2 - 0.02, 0);
      kerb.receiveShadow = true;
      this.footpaths.add(fpMesh, kerb);
    }
    this.scene.add(this.footpaths);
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

  /* =================== city: towers lining both sides of the road =================== */
  _buildCity() {
    // three rows per side - low blocks near the road, towers further back -
    // laid out per 22 m segment from a hash, so the same city returns when
    // the film is scrolled backwards
    this.cityRows = [
      { x0: 15, x1: 27, h0: 9, h1: 34, gap: 0.12 },
      { x0: 33, x1: 58, h0: 22, h1: 75, gap: 0.18 },
      { x0: 64, x1: 115, h0: 45, h1: 170, gap: 0.25 },
    ];
    // ...and a whole red metropolis beyond them: blocks between streets, out to
    // an irregular city limit (see CITY), lower toward the edges
    for (let x = 124; x < CITY.reach; x += 46) {
      const out = (x - 124) / (CITY.reach - 124);
      this.cityRows.push({ x0: x, x1: x + 38, h0: 14 - 6 * out, h1: 120 - 70 * out, gap: 0.16 + 0.2 * out, sink: 14 });
    }
    this.citySegLen = 22;
    this.cityAhead = 60;
    this.cityBehind = 44; // he looks back down on it as he climbs
    const N = (this.cityAhead + this.cityBehind) * 2 * this.cityRows.length;
    const geo = new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0);
    this.citySeeds = new THREE.InstancedBufferAttribute(new Float32Array(N), 1).setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('aSeed', this.citySeeds);
    this.cityU = { uFogColor: { value: this.scene.fog.color }, uFogDensity: { value: this.scene.fog.density } };
    const mat = new THREE.ShaderMaterial({
      uniforms: { ...this._fxUniforms(), ...this.cityU },
      vertexShader: /* glsl */ `
        attribute float aSeed;
        varying vec3 vW; varying vec3 vN; varying vec3 vL; varying vec3 vS; varying float vSeed;
        void main(){
          vec3 sc = vec3(length(instanceMatrix[0].xyz), length(instanceMatrix[1].xyz), length(instanceMatrix[2].xyz));
          vL = position * sc; vS = sc; vSeed = aSeed; vN = normal;
          vec4 w = modelMatrix * instanceMatrix * vec4(position, 1.0);
          vW = w.xyz;
          gl_Position = projectionMatrix * viewMatrix * w;
        }`,
      fragmentShader: /* glsl */ `
        uniform vec3 uFogColor; uniform float uFogDensity;
        varying vec3 vW; varying vec3 vN; varying vec3 vL; varying vec3 vS; varying float vSeed;
        ${EscapeWorld.GLSL_FX}
        float h12(vec2 p){ vec3 p3 = fract(vec3(p.xyx) * .1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
        void main(){
          // the dissolve breaks the towers up raggedly in height too, not in whole columns
          float cut = fxDissolve(vW.xz, 420.0) + (fxNoise(vec2(vW.y * 0.35, (vW.x + vW.z) * 0.35)) - 0.5) * 0.3 * step(0.0001, uDissolve);
          if (cut < 0.0) discard;
          vec3 n = normalize(vN);
          vec3 base, win = vec3(0.0);
          if (n.y > 0.5) {
            base = vec3(0.05, 0.004, 0.004); // dark red roofs
            vec2 rc = abs(vL.xz) / (vS.xz * 0.5);
            win += vec3(1.0) * smoothstep(0.94, 0.99, max(rc.x, rc.y)) * 0.08;
          } else {
            bool sx = abs(n.x) > 0.5;
            float u = (sx ? vL.z : vL.x) + (sx ? vS.z : vS.x) * 0.5;
            float halfW = (sx ? vS.z : vS.x) * 0.5;
            float y = vL.y;
            float floorH = 3.4, colW = 2.0 + vSeed * 1.6;
            vec2 cell = vec2(floor(u / colW), floor(y / floorH));
            vec2 f = vec2(fract(u / colW), fract(y / floorH));
            float wmask = step(0.14, f.x) * step(f.x, 0.86) * step(0.22, f.y) * step(f.y, 0.8);
            float h = h12(cell + vSeed * 91.7 + n.xz * 17.0);
            float lit = step(0.74 - vSeed * 0.1, h);
            vec3 wc = vec3(1.0); // white window light
            float bright = 0.35 + 0.8 * fract(h * 37.0);
            // deep red facades with a faint panel grid
            base = mix(vec3(0.16, 0.008, 0.006), vec3(0.24, 0.014, 0.01), vSeed);
            base *= 0.85 + 0.15 * step(0.5, fract(y / floorH + 0.1));
            vec2 fw = fwidth(vec2(u / colW, y / floorH));
            float aa = 1.0 - smoothstep(0.25, 0.6, max(fw.x, fw.y));
            win += mix(vec3(1.0) * 0.06 * (0.4 + vSeed), wmask * lit * wc * bright * 0.9, aa);
            // street-level glow and vertical light seams on a few towers
            win += vec3(1.0, 0.35, 0.3) * exp(-y * 0.35) * 0.05;
            win += (1.0 - smoothstep(0.0, 0.5, halfW - abs(u - halfW))) * step(0.88, vSeed) * vec3(1.0) * 0.5;
            // a red aviation light on the tallest
            float top = step(100.0, vS.y) * (1.0 - smoothstep(0.0, 1.2, vS.y - y)) * step(halfW - 1.0, abs(u - halfW));
            win += top * vec3(1.0, 0.15, 0.1) * 1.5;
          }
          float d = length(vW - cameraPosition);
          float fog = 1.0 - exp(-pow(d * uFogDensity, 2.0));
          vec3 col = mix(base, uFogColor, fog * 0.85) + win * (1.0 - fog * 0.8);
          // the dissolve front glows as it eats the city
          col += vec3(0.55, 0.78, 1.0) * (1.0 - smoothstep(0.0, 0.015, cut)) * step(0.0001, uDissolve) * 0.7 * (1.0 - fog * 0.7);
          gl_FragColor = vec4(col, 1.0);
        }`,
    });
    this.cityMesh = new THREE.InstancedMesh(geo, mat, N);
    this.cityMesh.frustumCulled = false;
    this.scene.add(this.cityMesh);
    this._citySeg = null;
  }

  _placeCity(z) {
    const L = this.citySegLen;
    const seg0 = Math.floor(-z / L);
    if (seg0 === this._citySeg) return;
    this._citySeg = seg0;
    const hash = (a, b, c) => {
      const v = Math.sin(a * 127.1 + b * 311.7 + c * 74.7) * 43758.5453;
      return v - Math.floor(v);
    };
    const m = new THREE.Matrix4();
    let i = 0;
    for (let k = -this.cityBehind; k < this.cityAhead; k++) {
      const sIdx = seg0 + k;
      for (const side of [-1, 1]) {
        this.cityRows.forEach((r, row) => {
          const h = (c) => hash(sIdx, side * 3 + row, c);
          let height = r.h0 + (r.h1 - r.h0) * Math.pow(h(1), 1.6);
          const len = L * (0.55 + 0.4 * h(2));
          const depth = (r.x1 - r.x0) * (0.45 + 0.5 * h(3));
          const x = side * (r.x0 + depth / 2 + (r.x1 - r.x0 - depth) * h(4));
          const zc = -(sIdx + 0.5) * L + (h(5) - 0.5) * (L - len);
          // downtown towers near the centre, an uneven city limit further out
          const dc = Math.hypot(x - CITY.cx, zc - CITY.cz);
          const ang = Math.atan2(zc - CITY.cz, x - CITY.cx);
          const limit = CITY.radius * (0.8 + 0.2 * Math.sin(ang * 3 + 1) + 0.12 * Math.sin(ang * 7 + 4));
          height *= 1 + 0.9 * Math.exp(-((dc / 420) ** 2));
          if (h(0) < r.gap || dc > limit) height = 0.001; // an empty lot / open country
          const sink = height > 0.01 ? r.sink || 0 : 0; // the ground curves away under the outer blocks
          m.makeScale(depth, height + sink, len).setPosition(x, -sink, zc);
          this.cityMesh.setMatrixAt(i, m);
          this.citySeeds.setX(i, h(6));
          i++;
        });
      }
    }
    this.cityMesh.instanceMatrix.needsUpdate = true;
    this.citySeeds.needsUpdate = true;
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
    // slow motion: a hard cool rim light picks out the suit
    this.heroLight = new THREE.DirectionalLight(0xe6eeff, 0);
    this.scene.add(this.heroLight, this.heroLight.target);
  }

  /* =================== space (appears around him) =================== */
  _buildSpace() {
    this.space = new THREE.Group();
    this.spaceU = { uFade: { value: 0 }, uSun: { value: SUN_DIR }, uOct: { value: 5 }, uZero: { value: 0 } };
    // a massive ocean planet with an atmosphere
    const planet = new THREE.Mesh(
      new THREE.SphereGeometry(PLANET_R, 128, 96),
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
    planet.position.copy(PLANET_POS);
    this.planet = planet;
    // its atmosphere halo
    const halo = new THREE.Mesh(
      new THREE.SphereGeometry(PLANET_R * 1.06, 96, 64),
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
    moon.position.set(5200, -700, -9000);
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
    this._buildBlackHole();
    this._buildTunnel();
    this.space.visible = false;
    this.scene.add(this.space);
  }

  _buildBlackHole() {
    const g = (this.blackHole = new THREE.Group());
    g.position.copy(BH_POS);
    this.bhU = { uTime: { value: 0 }, uFade: this.spaceU.uFade, uOct: { value: 4 }, uZero: { value: 0 } };
    // the shadow
    const shadow = new THREE.Mesh(new THREE.SphereGeometry(BH_R, 64, 48), new THREE.MeshBasicMaterial({ color: 0x000000, fog: false, transparent: true }));
    this.bhShadow = shadow;
    // the accretion disk: hot inner edge, Keplerian shear, one side Doppler-brightened
    const disk = new THREE.Mesh(
      new THREE.RingGeometry(BH_R * 1.45, BH_R * 6.5, 256, 8),
      new THREE.ShaderMaterial({
        uniforms: this.bhU,
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
        fog: false,
        vertexShader: `varying vec2 vP; void main(){ vP = position.xy; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
        fragmentShader: /* glsl */ `
          uniform float uTime, uFade; varying vec2 vP;
          ${glslNoiseDyn}
          void main(){
            float r = length(vP) / ${BH_R.toFixed(1)};
            float a = atan(vP.y, vP.x);
            float sw = a + uTime * 1.8 / pow(r, 1.5);
            vec3 q = vec3(cos(sw) * r, sin(sw) * r, r * 0.7);
            float n = fbm(q * 1.6) * 0.5 + 0.5;
            float lanes = 0.6 + 0.4 * sin(r * 14.0 + n * 6.0);
            float heat = pow(1.6 / r, 1.7);
            vec3 col = mix(vec3(0.9, 0.28, 0.08), vec3(1.0, 0.86, 0.62), clamp(heat, 0.0, 1.0));
            col = mix(col, vec3(0.85, 0.9, 1.0), clamp(heat - 1.0, 0.0, 1.0) * 0.6);
            float dop = 0.55 + 0.75 * (0.5 + 0.5 * sin(a));
            float edge = smoothstep(1.45, 1.75, r) * (1.0 - smoothstep(3.5, 6.5, r));
            float I = edge * n * lanes * heat * dop * 2.4;
            gl_FragColor = vec4(col * I * uFade, 1.0);
          }`,
      })
    );
    disk.rotation.set(-Math.PI / 2 + 0.28, 0.35, 0);
    // the photon ring and its glow, always facing the viewer
    const ring = new THREE.Mesh(
      new THREE.PlaneGeometry(BH_R * 9, BH_R * 9),
      new THREE.ShaderMaterial({
        uniforms: this.bhU,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        fog: false,
        vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
        fragmentShader: /* glsl */ `
          uniform float uFade; varying vec2 vUv;
          void main(){
            float d = length(vUv - 0.5) * 9.0;
            float q = (d - 1.05) / 0.035;
            float ring = exp(-q * q) * 2.2;
            float halo = step(1.0, d) * exp(-(d - 1.0) * 1.1) * 0.22;
            gl_FragColor = vec4(vec3(1.0, 0.82, 0.6) * (ring + halo) * uFade, 1.0);
          }`,
      })
    );
    ring.renderOrder = 3;
    this.bhRing = ring;
    g.add(shadow, disk, ring);
    this.space.add(g);
  }

  _buildTunnel() {
    // a tunnel of light streaks wrapped around his path (it travels with him)
    this.tunnelU = { uAmt: { value: 0 }, uOff: { value: 0 } };
    const len = 1800;
    const geo = new THREE.CylinderGeometry(24, 24, len, 64, 1, true).rotateX(Math.PI / 2).translate(0, 0, -len * 0.35);
    this.tunnel = new THREE.Mesh(
      geo,
      new THREE.ShaderMaterial({
        uniforms: this.tunnelU,
        transparent: true,
        depthWrite: false,
        side: THREE.BackSide,
        blending: THREE.AdditiveBlending,
        fog: false,
        vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
        fragmentShader: /* glsl */ `
          uniform float uAmt, uOff; varying vec2 vUv;
          float h1(float n){ return fract(sin(n * 91.7) * 43758.5453); }
          void main(){
            float lanes = 110.0;
            float lane = floor(vUv.x * lanes);
            float h = h1(lane);
            float lx = fract(vUv.x * lanes) - 0.5;
            float mask = exp(-lx * lx * 60.0) * step(0.45, h);
            float along = vUv.y * ${len.toFixed(1)};
            float seg = fract((along - uOff * (0.7 + h * 0.6)) * (0.0018 + h * 0.002) + h * 7.0);
            float streak = smoothstep(0.0, 0.04, seg) * (1.0 - smoothstep(0.04, 0.45, seg));
            float ends = smoothstep(0.0, 0.25, vUv.y) * (1.0 - smoothstep(0.75, 1.0, vUv.y));
            vec3 col = mix(vec3(0.45, 0.75, 1.0), vec3(0.8, 0.55, 1.0), h1(lane + 3.0));
            float I = streak * mask * ends * uAmt * 1.6;
            gl_FragColor = vec4(col * I, 1.0);
          }`,
      })
    );
    this.tunnel.frustumCulled = false;
    this.tunnel.visible = false;
    this.scene.add(this.tunnel);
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

  /* =================== the planet below (seen as he climbs) =================== */
  _buildEarth() {
    // a spherical cap under him: hidden under the road at first, then the
    // ground he leaves; from altitude its horizon curves away
    this.earthU = {
      uSun: this.skyU.uSun, uThin: { value: 0 }, uAtmo: { value: 0 },
      uFogColor: { value: this.scene.fog.color }, uFogDensity: { value: 0.011 },
      uOct: { value: QUALITY < 1 ? 4 : 5 }, uZero: { value: 0 },
    };
    const geo = new THREE.SphereGeometry(EARTH_R, QUALITY < 1 ? 256 : 384, QUALITY < 1 ? 110 : 160, 0, Math.PI * 2, 0, 0.5);
    const mat = new THREE.ShaderMaterial({
      uniforms: this.earthU,
      fog: false,
      vertexShader: `varying vec3 vW; varying vec3 vN; void main(){ vN = normalize(mat3(modelMatrix) * normal); vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`,
      fragmentShader: /* glsl */ `
        uniform vec3 uSun, uFogColor; uniform float uThin, uAtmo, uFogDensity;
        varying vec3 vW; varying vec3 vN;
        ${glslNoiseDyn}
        float h12(vec2 p){ vec3 p3 = fract(vec3(p.xyx) * .1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
        void main(){
          vec3 N = normalize(vN);
          vec3 toC = vW - cameraPosition; float dist = length(toC); vec3 V = -toC / dist;
          // continents and oceans; island chains scattered through the shallow seas
          vec3 q = vW / 24000.0;
          float c = fbm(q) * 0.8 + fbm(q * 3.3 + 11.0) * 0.28 - 0.02;
          float isl = fbm(q * 11.0 + 5.0);
          c += isl * 0.16 * smoothstep(-0.2, -0.02, c);
          // the land the city stands on
          float home = length(vW.xz - vec2(${CITY.cx.toFixed(1)}, ${CITY.cz.toFixed(1)}));
          c = max(c, 0.22 * (1.0 - smoothstep(7000.0, 14000.0, home)));
          float land = smoothstep(0.0, 0.012, c);
          float shallow = smoothstep(-0.13, 0.0, c) * (1.0 - land);
          float ndl = dot(N, uSun);
          float day = smoothstep(-0.06, 0.3, ndl);
          float veg = fbm(q * 6.0 + 3.0) * 0.5 + 0.5;
          float dry = smoothstep(0.05, 0.35, fbm(q * 1.7 + 21.0));
          vec3 ground = mix(vec3(0.05, 0.12, 0.035), vec3(0.17, 0.2, 0.07), veg); // forest .. grassland
          ground = mix(ground, vec3(0.45, 0.34, 0.18), dry);                          // desert
          ground = mix(ground, vec3(0.2, 0.19, 0.18), smoothstep(0.28, 0.4, c));      // mountains
          ground = mix(ground, vec3(0.8, 0.82, 0.86), smoothstep(0.42, 0.5, c));      // snow on the peaks
          ground = mix(vec3(0.07, 0.07, 0.04), ground, smoothstep(0.0, 0.03, c));     // beaches and coastal flats
          vec3 sea = mix(vec3(0.004, 0.022, 0.085), vec3(0.02, 0.22, 0.28), shallow * shallow);
          vec3 alb = mix(sea, ground, land);
          float cl = smoothstep(0.6, 0.9, fbm(q * 4.0 + vec3(4.0, 0.0, 9.0)) * 0.5 + 0.5) * 0.8;
          cl *= smoothstep(1500.0, 7000.0, dist); // close by, the cloud deck is real geometry
          alb = mix(alb, vec3(0.86, 0.88, 0.92), cl * 0.85);
          vec3 col = alb * (day * 1.5 + 0.015);
          vec3 H = normalize(uSun + V);
          col += vec3(1.0, 0.85, 0.65) * pow(max(dot(N, H), 0.0), 220.0) * (1.0 - land) * (1.0 - cl) * day * 1.5;
          // the red city: blocks of red roofs between lit streets, spreading far
          // beyond the 3D towers by the road; more red cities across the land
          float sprawl = 1.0 - smoothstep(2600.0, 6500.0, home + fbm(vec3(vW.xz / 1800.0, 2.0)) * 2600.0);
          float towns = smoothstep(0.62, 0.78, fbm(q * 7.0 + 7.0) * 0.5 + 0.5) * land * (1.0 - smoothstep(0.25, 0.35, c));
          float urban = max(sprawl, towns) * (1.0 - cl);
          if (urban > 0.0) {
            vec2 bg = vW.xz / 48.0;
            vec2 bc = floor(bg), bf = fract(bg);
            float block = step(0.14, bf.x) * step(bf.x, 0.86) * step(0.14, bf.y) * step(bf.y, 0.86);
            float hb = h12(bc);
            block *= step(0.12, hb); // a few parks and squares
            vec3 roof = mix(vec3(0.14, 0.008, 0.006), vec3(0.26, 0.016, 0.01), h12(bc + 7.3));
            float win = step(0.8, h12(floor(vW.xz / 5.0))) * block * (1.0 - smoothstep(600.0, 2500.0, dist)); // windows only up close
            vec3 street = vec3(1.0, 0.62, 0.32) * (1.0 - block) * 0.22;
            vec3 cityc = roof * mix(block, 1.0, smoothstep(2000.0, 8000.0, dist) * 0.7) + vec3(1.0) * win * 0.45 + street * (1.0 - smoothstep(3000.0, 12000.0, dist) * 0.7);
            float fade = smoothstep(80.0, 600.0, dist) * (1.0 - smoothstep(26000.0, 60000.0, dist) * 0.6);
            col = mix(col, cityc, urban * fade);
          }
          // night side: towns, warm with a few cool lights
          vec2 g = vW.xz / 160.0;
          float town = smoothstep(0.58, 0.8, fbm(q * 9.0 + 7.0) * 0.5 + 0.5);
          float lit = step(0.78, h12(floor(g)));
          vec3 lights = mix(vec3(1.0, 0.62, 0.3), vec3(0.85, 0.9, 1.0), step(0.93, h12(floor(g) + 3.1))) * lit * town * land * (1.0 - cl);
          col += lights * (1.0 - day) * 1.3 * smoothstep(80.0, 400.0, dist) * (1.0 - smoothstep(9000.0, 22000.0, dist));
          // aerial perspective: blue, warm toward the sun, thinner the higher he is
          float sv = pow(max(dot(-V, uSun), 0.0), 5.0);
          vec3 haze = mix(vec3(0.25, 0.45, 0.85), vec3(1.0, 0.62, 0.35), sv * 0.6) * (0.06 + 0.94 * smoothstep(-0.1, 0.35, ndl));
          col = mix(col, haze, (1.0 - exp(-dist / mix(14000.0, 45000.0, uThin))) * uAtmo * mix(1.0, 0.55, uThin)); // thin air from orbit: the surface stays crisp
          float rim = pow(1.0 - max(dot(N, V), 0.0), 6.0);
          col += vec3(0.3, 0.55, 1.0) * rim * (0.15 + 0.85 * day) * uAtmo * 0.8;
          // the night haze over the road
          col = mix(col, uFogColor, 1.0 - exp(-pow(dist * uFogDensity, 2.0)));
          gl_FragColor = vec4(col, 1.0);
        }`,
    });
    this.earth = new THREE.Mesh(geo, mat);
    this.earth.frustumCulled = false;
    this.earth.renderOrder = -80;
    this.scene.add(this.earth);
  }

  /* =================== the cloud deck he climbs through =================== */
  _buildClouds() {
    this.cloudU = { uSun: this.skyU.uSun, uLit: { value: 0 }, uFade: { value: 1 }, uTime: { value: 0 } };
    const noise = /* glsl */ `
      float ch(vec2 p){ vec3 p3 = fract(vec3(p.xyx) * .1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
      float cn(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
        return mix(mix(ch(i), ch(i + vec2(1, 0)), f.x), mix(ch(i + vec2(0, 1)), ch(i + vec2(1, 1)), f.x), f.y); }
      float cfbm(vec2 p){ float s = 0.0, a = 0.5; for (int i = 0; i < 5; i++){ s += a * cn(p); p = p * 2.03 + vec2(1.7, 9.2); a *= 0.5; } return s; }
      vec3 cloudCol(float shade, vec3 V){
        float sunward = pow(max(dot(V, uSun), 0.0), 6.0);
        vec3 night = vec3(0.035, 0.042, 0.062) * shade;
        vec3 dayc = vec3(1.0, 0.97, 0.93) * shade + vec3(1.0, 0.6, 0.3) * sunward * 0.55;
        return mix(night, dayc, uLit);
      }`;
    // stacked slices read as a volume from above and below
    const n = QUALITY < 1 ? 5 : 8;
    this.clouds = new THREE.Group();
    const geo = new THREE.PlaneGeometry(34000, 34000, 1, 1).rotateX(-Math.PI / 2);
    for (let i = 0; i < n; i++) {
      const k = i / (n - 1);
      const m = new THREE.Mesh(
        geo,
        new THREE.ShaderMaterial({
          uniforms: { ...this.cloudU, uK: { value: k } },
          transparent: true,
          depthWrite: false,
          side: THREE.DoubleSide,
          fog: false,
          vertexShader: `varying vec3 vW; void main(){ vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`,
          fragmentShader: /* glsl */ `
            uniform vec3 uSun; uniform float uLit, uFade, uTime, uK;
            varying vec3 vW;
            ${noise}
            void main(){
              float n = cfbm(vW.xz / 1500.0 + vec2(uTime * 0.004, uK * 0.35));
              float mid = 1.0 - abs(uK - 0.45) * 1.6; // thickest a little below the middle
              float thr = 0.66 - 0.12 * mid; // broken cloud: the land shows through the gaps
              float d = smoothstep(thr, thr + 0.16, n);
              vec3 tc = vW - cameraPosition;
              float dist = length(tc);
              float a = d * 0.24 * (1.0 - smoothstep(9000.0, 16500.0, dist)) * uFade;
              a *= smoothstep(3.0, 40.0, abs(tc.y)); // a slice seen edge-on: the in-cloud fog takes over
              gl_FragColor = vec4(cloudCol(mix(0.45, 1.05, uK) * (0.75 + 0.25 * n), tc / dist), a);
            }`,
        })
      );
      m.position.y = CLOUD_BASE + k * (CLOUD_TOP - CLOUD_BASE);
      m.renderOrder = 4;
      m.frustumCulled = false;
      this.clouds.add(m);
    }
    // ...and soft billows around his path that stream past as he climbs through
    const np = Math.round(46 * Math.max(QUALITY, 0.6));
    const pg = new THREE.PlaneGeometry(1, 1);
    const off = new Float32Array(np * 4);
    for (let i = 0; i < np; i++) {
      const a = Math.random() * Math.PI * 2, r = 14 + Math.pow(Math.random(), 0.7) * 150;
      off.set([Math.cos(a) * r, CLOUD_BASE - 40 + Math.random() * (CLOUD_TOP - CLOUD_BASE + 80), Math.sin(a) * r - 30, 40 + Math.random() * 90], i * 4);
    }
    pg.setAttribute('aOff', new THREE.InstancedBufferAttribute(off, 4));
    this.puffU = { uCol: { value: new THREE.Vector2() } };
    this.puffs = new THREE.InstancedMesh(
      pg,
      new THREE.ShaderMaterial({
        uniforms: { ...this.cloudU, ...this.puffU },
        transparent: true,
        depthWrite: false,
        fog: false,
        vertexShader: /* glsl */ `
          attribute vec4 aOff; uniform vec2 uCol;
          varying vec2 vUv; varying float vSeed; varying float vD; varying vec3 vV;
          void main(){
            vec3 c = vec3(uCol.x + aOff.x, aOff.y, uCol.y + aOff.z);
            vec4 mv = viewMatrix * vec4(c, 1.0);
            mv.xy += position.xy * aOff.w;
            vD = -mv.z; vUv = uv; vSeed = fract(aOff.x * 0.013 + aOff.y * 0.71);
            vV = normalize(c - cameraPosition);
            gl_Position = projectionMatrix * mv;
          }`,
        fragmentShader: /* glsl */ `
          uniform vec3 uSun; uniform float uLit, uFade;
          varying vec2 vUv; varying float vSeed; varying float vD; varying vec3 vV;
          ${noise}
          void main(){
            vec2 p = vUv - 0.5;
            float n = cfbm(vUv * 3.0 + vSeed * 17.0);
            float a = (1.0 - smoothstep(0.15, 0.5, length(p) + (n - 0.5) * 0.35)) * 0.55;
            a *= smoothstep(4.0, 35.0, vD) * (1.0 - smoothstep(1500.0, 3000.0, vD)) * uFade;
            gl_FragColor = vec4(cloudCol(0.7 + 0.35 * n, vV), a);
          }`,
      }),
      np
    );
    this.puffs.frustumCulled = false;
    this.puffs.renderOrder = 5;
    this.clouds.add(this.puffs);
    this.scene.add(this.clouds);
  }

  /* =================== speed: streaks of air and ice rushing past =================== */
  _buildStreaks() {
    const n = Math.round(320 * Math.max(QUALITY, 0.5));
    const P = new Float32Array(n * 6), E = new Float32Array(n * 2);
    for (let i = 0; i < n; i++) {
      const x = Math.random(), y = Math.random(), z = Math.random();
      P.set([x, y, z, x, y, z], i * 6);
      E[i * 2 + 1] = 1;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(P, 3));
    g.setAttribute('aEnd', new THREE.BufferAttribute(E, 1));
    this.streakU = { uOrigin: { value: new THREE.Vector3() }, uVel: { value: new THREE.Vector3() }, uBox: { value: 70 }, uAmt: { value: 0 } };
    this.streaks = new THREE.LineSegments(
      g,
      new THREE.ShaderMaterial({
        uniforms: this.streakU,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        fog: false,
        vertexShader: /* glsl */ `
          attribute float aEnd; uniform vec3 uOrigin, uVel; uniform float uBox; varying float vA;
          void main(){
            vec3 p = mod(position * uBox - uOrigin, uBox) - uBox * 0.5;
            float d = length(p);
            vA = (1.0 - smoothstep(uBox * 0.3, uBox * 0.5, d)) * smoothstep(2.0, 7.0, d) * (1.0 - aEnd);
            gl_Position = projectionMatrix * viewMatrix * vec4(cameraPosition + p - uVel * aEnd, 1.0);
          }`,
        fragmentShader: `uniform float uAmt; varying float vA; void main(){ gl_FragColor = vec4(vec3(0.8, 0.88, 1.0) * vA * uAmt * 0.28, 1.0); }`,
      })
    );
    this.streaks.frustumCulled = false;
    this.streaks.visible = false;
    this.scene.add(this.streaks);
  }

  /* =================== the astronaut =================== */
  setAstronaut(gltf) {
    this.astro = new Astronaut(gltf, { clone: true });
    this.scene.add(this.astro.root);
    this.perf = new AstronautPerformance(this.astro);
    this.perf.onStep = (side, foot) => this._footfall(side, foot);
    this.thruster = new BackpackThruster(this.astro, { quality: Math.max(QUALITY, 0.5), pixelRatio: Math.min(devicePixelRatio, 2) });
    this.thruster.addTo(this.scene);
    this.scene.environment = gradientEnvironment(this.renderer, {
      zenith: 0x020308,
      horizon: 0x1a2540,
      ground: 0x050608,
      sunDir: new THREE.Vector3(-0.4, 0.5, -0.75).normalize(),
      sunColor: 0xc8d6ff,
      sunIntensity: 12,
    });
  }

  _footprint(p, big) {
    this.uPrint.value[this._print].set(p.x, p.z, this.ft, big ? 1.45 : 1);
    this._print = (this._print + 1) % this.uPrint.value.length;
  }

  /** Every footfall has weight: a faint print, a puff of dust, a soft thud. */
  _footfall(side, foot) {
    const p = foot.getWorldPosition(new THREE.Vector3());
    p.y = 0;
    p.z -= 0.08;
    this._footprint(p, false);
    const k = 0.45 + 0.35 * this.S.intensity;
    this.bursts.burst(p, { dust: Math.round(8 + 10 * k), embers: 1, rocks: Math.round(4 + 6 * k), power: 0.45 + 0.3 * k });
    events.emit('step');
  }

  /** The takeoff drives the planted foot into the road. */
  _takeoffImpact() {
    const foot = this.astro.bones.footL.getWorldPosition(new THREE.Vector3());
    const p = foot.setY(0);
    this._footprint(p, true);
    this.uImp.value[this._imp].set(p.x, p.z, this.ft, 0.9);
    this._imp = (this._imp + 1) % this.uImp.value.length;
    this.bursts.burst(p, { dust: 90, embers: 50, rocks: 90, power: 1.2 });
    this.shake = 0.6;
    this.flash.position.set(p.x, 0.12, p.z - 0.4);
    this.flashT = this.ft;
    events.emit('impact', 0.8);
  }

  /** Ignition close to the ground: the blast hits the road and throws up a ring of dust. */
  _ignitionBlast() {
    const p = new THREE.Vector3(this.A.x, 0, this.A.z + 0.4);
    this.uImp.value[this._imp].set(p.x, p.z, this.ft, 1.0);
    this._imp = (this._imp + 1) % this.uImp.value.length;
    this.bursts.burst(p, { dust: 140, embers: 70, rocks: 40, power: 1.5 });
    this.shake = 0.9;
    this.flash.position.set(p.x, 0.5, p.z);
    this.flashT = this.ft;
    events.emit('impact', 1.0);
  }

  /* =================== master timeline (GSAP) =================== */
  _buildTimeline() {
    // every element of the film is driven from this one state
    const S = (this.S = {
      // camera (relative to him, in his travel frame)
      camX: 0.3, camY: 1.05, camZ: 4.6, lookX: 0, lookY: 1.3, lookZ: -10, fov: 40, roll: 0, orbit: 0, dist: 1, handheld: 1,
      // body
      run: 0, speed: 0, intensity: 0.2, accel: 0, ground: 1, prep: 0, takeoff: 0, air: 0, float: 0, pull: 0,
      look: 0, bodyLean: 0, jump: 0, lift: 0, impactArm: 0, aerial: 0, thrustPose: 0,
      // propulsion
      thrustDeploy: 0, thrust: 0, ignite: 0,
      // film / world
      timeScale: 1, blur: 0, dof: 0.25, dissolve: 0, space: 0, route: 0, tunnel: 0, lens: 0, rays: 0, flare: 0, hero: 0,
    });
    const tl = gsap.timeline({ paused: true, defaults: { ease: 'sine.inOut' } });
    // the automatic opening is authored in seconds
    const T = (s) => (s / INTRO_SEC) * P_INTRO;
    const at = (vars, start, dur, ease) => tl.to(S, { ...vars, duration: T(dur), ...(ease ? { ease } : {}) }, T(start));

    // ---- RUNNING: a natural run toward the far light; the camera tracks behind ----
    at({ run: 1 }, 0.1, 0.8, 'power1.inOut');
    at({ speed: 0.85 }, 0.1, 1.8, 'power1.in');
    at({ camX: -0.25, camZ: 3.9, blur: 0.15 }, 0.2, 5.0);

    // ---- SPRINTING: longer strides, faster arms, stronger lean; the camera closes in ----
    at({ speed: 1.65 }, 5.0, 3.2, 'power2.in');
    at({ intensity: 1 }, 5.0, 2.6);
    at({ accel: 1 }, 5.0, 1.0, 'power2.out');
    at({ accel: 0.35 }, 6.0, 1.2);
    at({ camX: 0, camY: 0.85, camZ: 3.1, lookZ: -11, fov: 50, blur: 0.5, handheld: 1.25 }, 5.0, 3.1);

    // ---- JUMP ANTICIPATION: plant, knees bend, hips drop, torso forward, arms back ----
    at({ prep: 1, speed: 1.0, accel: 0 }, 8.3, 0.65, 'power2.inOut');
    at({ camY: 0.55, camZ: 3.5, lookY: 1.05, fov: 46 }, 8.3, 0.7, 'power2.inOut');

    // ---- TAKEOFF: he drives against the road, then leaves it ----
    at({ prep: 0, takeoff: 1, run: 0 }, 8.95, 0.2, 'power3.out');
    at({ impactArm: 1 }, 9.0, 0.01);
    at({ ground: 0 }, 9.08, 0.12, 'power2.in');
    at({ jump: 1 }, 9.08, 6.0, 'power2.out');
    at({ bodyLean: -0.12 }, 9.0, 0.6);
    at({ speed: 0.9 }, 9.1, 1.0, 'power1.out');

    // ---- SLOW MOTION: time nearly stops; arms open, debris hangs; the camera circles him ----
    at({ timeScale: 0.13 }, 9.1, 0.45, 'power2.out');
    at({ takeoff: 0, air: 1 }, 9.25, 2.6);
    at({ blur: 0.05, dof: 0.55, handheld: 0 }, 9.1, 0.6);
    at({ orbit: -1.85, camX: 0, camY: 0.95, camZ: 3.1, lookX: 0, lookY: 1.2, lookZ: 0, fov: 38 }, 9.15, 3.6, 'power2.inOut');
    at({ hero: 1 }, 9.2, 0.9);
    at({ timeScale: 1 }, 12.9, 1.8, 'power2.in');

    // ---- THRUSTER ACTIVATION: the module deploys, ignition, full burn ----
    at({ thrustDeploy: 1 }, 11.4, 1.2, 'power2.inOut');
    at({ ignite: 1 }, 12.75, 0.08, 'power4.out');
    at({ ignite: 0 }, 12.83, 0.9, 'power2.out');
    at({ thrust: 1 }, 12.75, 0.6, 'power2.out');
    at({ thrust: 1.35 }, 14.5, 1.5);
    at({ thrustPose: 1 }, 12.9, 1.6);
    at({ air: 0 }, 13.0, 1.4);
    at({ bodyLean: -0.62 }, 13.0, 2.2, 'power2.inOut');
    at({ hero: 0.35 }, 13.4, 1.5);
    // the camera drops below and behind him: he rises out of frame over the city
    at({ orbit: -0.35, camX: 0.2, camY: -1.3, camZ: 4.8, lookY: 2.4, lookZ: -2.5, fov: 46, dof: 0.25, blur: 0.3 }, 12.6, 2.0, 'power2.inOut');

    // ---- HIGH-SPEED ASCENT -> ATMOSPHERIC EXIT (sky, clouds and planet follow his altitude) ----
    tl.to(S, { lift: LIFT_MAX, duration: T(13.5), ease: LIFT_EASE }, T(12.85));
    at({ speed: 6.5 }, 13.0, 5.0, 'power2.in');
    at({ speed: 3 }, 21.0, 4.0);
    at({ camY: 1.6, camZ: 6.5, orbit: -0.15, lookY: 0.4, lookZ: -14, fov: 54, blur: 0.55 }, 15.6, 2.6, 'power2.inOut');
    at({ camY: 4.2, camZ: 9.5, orbit: 0.25, lookY: -2.2, lookZ: -22, fov: 52, blur: 0.25 }, 19.5, 4.5);

    // ---- ZERO-GRAVITY TRANSITION: the burn fades, the module retracts, he lets go ----
    at({ thrust: 0 }, 23.6, 2.2, 'power2.in');
    at({ thrustPose: 0 }, 24.2, 2.6);
    at({ thrustDeploy: 0 }, 26.2, 1.4, 'power2.inOut');
    at({ float: 1, bodyLean: -0.3, hero: 0 }, 24.4, 3.4);
    at({ speed: 0.15 }, 25.0, 4.0, 'power1.out');
    at({ look: 1 }, 26.0, 2.0);
    // ---- FLOATING: the camera moves around him to reveal the universe ----
    at({ orbit: 1.9, camX: 0, camY: 0.6, camZ: 5.2, lookX: 0, lookY: 0.9, lookZ: 0, fov: 42, blur: 0.05, dof: 0.4 }, 24.8, 4.9);
    at({ orbit: 0.55, camY: 0.8, camZ: 4.8, lookY: 0.95, lookZ: -3 }, 29.7, 3.3);

    // ======== the scroll takes over at P_INTRO ========
    tl.to(S, { route: 0.015, duration: 0.06, ease: 'none' }, P_INTRO)
      .to(S, { orbit: 0, dist: 1.1, camY: 0.75, lookY: 1.0, lookZ: -6, fov: 44, duration: 0.05 }, P_INTRO)
      .to(S, { rays: 0.7, flare: 0.3, duration: 0.03 }, P_INTRO)
      .to(S, { rays: 0, flare: 0, duration: 0.03 }, P_INTRO + 0.035);

    // ---- COSMIC TRAVEL: toward the planet, into a tunnel of light ----
    tl.to(S, { route: 0.56, duration: 0.16, ease: 'power1.in' }, 0.66)
      .to(S, { bodyLean: -0.35, fov: 56, blur: 0.6, duration: 0.12 }, 0.66) // still drifting, not flying
      .to(S, { tunnel: 1, duration: 0.08 }, 0.72);

    // ---- BLACK HOLE: pulled in, head first; the camera accelerates after him ----
    tl.to(S, { route: 1, duration: 0.18, ease: 'power3.in' }, 0.82)
      .to(S, { pull: 1, look: 0, bodyLean: -1.15, duration: 0.08, ease: 'power2.inOut' }, 0.82)
      .to(S, { lens: 1, rays: 0.6, duration: 0.1 }, 0.82)
      .to(S, { camZ: 3.6, camY: 1.55, lookY: 1.55, lookZ: -8, fov: 84, blur: 1.25, tunnel: 1.6, roll: 0.25, duration: 0.18, ease: 'power2.in' }, 0.82);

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

    // ---- the film clock: real seconds during the opening, the scroll after it ----
    const dp = this._lastP === undefined ? 0 : p - this._lastP;
    this._lastP = p;
    const rate = p <= P_INTRO + 1e-6 ? INTRO_RATE : FILM_PER_P;
    let dft = THREE.MathUtils.clamp(dp * rate, -0.12, 0.12) * S.timeScale;
    // once the opening has handed over, weightlessness keeps drifting between scrolls
    if (this.introDone && S.float > 0.5) dft += Math.min(dt, 0.05) * 0.5 * S.float; // incl. the black hole: he never freezes
    this.ft = Math.max(0, this.ft + dft);
    this.uFT.value = this.ft;
    if (dft < 0) this._rewind();

    // the takeoff impact and the ignition blast (forward only)
    if (S.impactArm > 0.5 && !this._impactDone && dft > 0 && this.astro) this._takeoffImpact();
    this._impactDone = S.impactArm >= 0.5;
    if (S.ignite > 0.5 && !this._igniteDone && dft > 0 && this.astro) {
      this._igniteDone = true;
      this._ignitionBlast();
    }
    if (S.ignite < 0.02 && S.thrust < 0.02) this._igniteDone = false;

    // ---- where he is ----
    const dTravel = dft * RUN_SPEED * S.speed;
    this.travel += dTravel;
    const jumpY = 3.6 * (1 - Math.pow(1 - S.jump, 2));
    const A = this.A;
    let heading = 0;
    if (S.route <= 0) {
      A.set(0, jumpY + S.lift, -this.travel);
      this.routeBase.copy(A);
    } else {
      A.copy(this.routeBase).add(ROUTE.getPointAt(S.route));
      const t = ROUTE.getTangentAt(S.route);
      heading = Math.atan2(-t.x, -t.z);
      // as the pull takes hold he turns to face the black hole itself
      if (S.pull > 0 && this.anchor) {
        const bh = _w.copy(BH_POS).add(this.anchor).sub(A);
        const toBH = Math.atan2(-bh.x, -bh.z);
        let d = toBH - heading;
        d = Math.atan2(Math.sin(d), Math.cos(d));
        heading += d * ss(S.pull, 0, 1);
      }
    }
    const alt = A.y;

    // ---- what the altitude does to the world ----
    const atmo = ss(alt, 150, 1400); //  the night gives way to a deep blue sky
    const thin = ss(alt, 1500, 5200); // ...which thins to black
    const space = Math.max(S.space, ss(alt, 2600, 5600));
    const limb = ss(alt, 700, 2800);
    const lit = ss(alt, 200, 900); //   sunlight above the clouds
    this._sunDir.copy(DAWN_DIR).lerp(SUN_DIR, ss(alt, 1500, 5600)).normalize();

    // ---- space is placed around where he reaches it ----
    if (space > 0) {
      if (!this.anchor) this.anchor = A.clone();
    } else this.anchor = null;
    const anchor = this.anchor || this._groundAnchor.copy(A);
    this.uAnchor.value.set(anchor.x, 0, anchor.z);
    this.uDissolve.value = S.dissolve;

    // ---- the land follows him (shaded in world space, so it never pops) ----
    const onLand = alt < 1600;
    this.road.visible = this.footpaths.visible = onLand;
    this.ground.visible = alt < 25; // above that the planet's surface takes over
    if (onLand) {
      this.road.position.z = A.z - 1400;
      this.footpaths.position.z = A.z - 1400;
      this.ground.position.set(0, -0.02, A.z);
      this.mist.position.set(0, 0, A.z - 60);
      this.horizon.position.set(0, 0, A.z);
    }
    const land = 1 - ss(alt, 40, 260);
    this.fadeU.value = 1 - ss(alt, 250, 1300);
    this.pylons.visible = this.lampHeads.visible = this.cones.visible = onLand && this.fadeU.value > 0.001;
    if (this.pylons.visible) this._placePylons(A.z);
    this.cityMesh.visible = onLand;
    if (this.cityMesh.visible) this._placeCity(A.z);
    this.mist.visible = alt < 150;
    this.mistU.uFade.value = 1 - ss(alt, 10, 120);
    this.mistU.uTime.value = time;
    this.horizon.children.forEach((m) => {
      if (m.material.opacity !== undefined) m.material.opacity = land;
    });
    this.horizon.visible = land > 0.002;
    this.grains.visible = S.dissolve > 0 && S.route < 0.2;
    if (this.anchor) this.grains.position.set(0, 0, this.anchor.z);
    this.earth.position.set(A.x, EARTH_TOP - EARTH_R, A.z);
    this.earth.visible = alt > 12; // until then it lies hidden under the road (skip its shading)

    // the nearest lamps light him
    const seg = Math.round(A.z / PYLON_STEP) * PYLON_STEP;
    const lz = [seg, seg - Math.sign(A.z - seg || -1) * PYLON_STEP];
    const lampK = 1 - ss(alt, 15, 160);
    this.lamps.forEach((l, i) => {
      l.position.set((i % 2 ? 1 : -1) * (PYLON_X - 1.15), 6.6, lz[i >> 1]);
      l.intensity = 70 * lampK; // (never hidden: a change in the light count recompiles every material)
    });
    this.moon.position.set(A.x - 18, A.y + 30, A.z - 26);
    this.moon.target.position.copy(A);
    this.moon.intensity = 1.4 * (1 - atmo);
    this.hemi.intensity = 0.55 * (1 - atmo) + 0.08 + 0.2 * space + 0.3 * atmo * (1 - space);
    const fa = this.flashT !== undefined ? this.ft - this.flashT : 99;
    this.flash.intensity = fa >= 0 && fa < 3 ? 1.4 * Math.exp(-fa * 3.5) : 0;

    // ---- space ----
    this.space.visible = space > 0.001;
    if (this.space.visible) {
      this.space.position.copy(anchor);
      // planets and the black hole only show once the sky behind them is black
      const sf = ss(space, 0.5, 1.0);
      this.spaceU.uFade.value = sf;
      this.sunSprite.material.opacity = space;
      this.spaceMoon.material.opacity = sf;
      this.bhShadow.material.opacity = sf;
      this.bhShadow.material.depthWrite = sf > 0.98;
      const ast = ss(space, 0.7, 1.0);
      this.asteroids.material.opacity = ast;
      this.asteroids.material.depthWrite = ast > 0.98;
      this.asteroids.visible = ast > 0.002;
      this.asteroidPivot.rotation.y = this.ft * 0.004;
      this.asteroidPivot.rotation.x = Math.sin(this.ft * 0.05) * 0.03;
      this.bhU.uTime.value = this.ft;
      this.bhRing.quaternion.copy(this.camera.quaternion);
    }
    this.sun.position.copy(A).addScaledVector(this._sunDir, 100);
    this.sun.target.position.copy(A);
    this.sun.intensity = 2.6 * Math.max(space, lit * 0.9);
    // a cool fill from behind the camera keeps him readable
    this.bounce.position.copy(A).add(_v.set(Math.sin(heading) * 0.8 + 0.3, 0.35, Math.cos(heading) * 0.8).multiplyScalar(100));
    this.bounce.intensity = 0.55 * space;

    // ---- light tunnel ----
    this.tunnel.visible = S.tunnel > 0.002;
    if (this.tunnel.visible) {
      this.tunnel.position.copy(A).setY(A.y + 0.9);
      this.tunnel.rotation.set(0, heading, 0);
      this.tunnelU.uAmt.value = S.tunnel;
      this.tunnelU.uOff.value = S.route * ROUTE_LEN;
    }

    // ---- him ----
    if (this.perf) {
      this.perf.update({
        pos: A,
        heading,
        dTravel,
        ft: this.ft,
        dft,
        S,
        lookAt: this.space.visible ? _w.copy(PLANET_POS).add(anchor) : null,
        realTime: time,
        realDt: dt,
      });
    }

    // ---- particles ----
    this.bursts.update(this.ft);

    // ---- camera: behind him in his travel frame; it circles him in slow motion and in zero-g ----
    const cam = this.camera;
    let turn = heading + S.orbit;
    if (this.introDone) turn += 0.2 * Math.sin((time - this.introDone) * 0.08) * S.float * (1 - S.pull); // a slow idle drift
    const rel = _v.set(S.camX, S.camY, S.camZ * S.dist).applyAxisAngle(UP, turn);
    const look = _u.set(S.lookX, S.lookY, S.lookZ).applyAxisAngle(UP, turn);
    cam.position.copy(A).add(rel);
    // the camera carries a little of each stride's weight
    if (this.perf) {
      const hh = S.handheld * S.run * S.ground;
      cam.position.y += Math.cos(2 * this.perf.phase) * 0.028 * hh;
      cam.position.addScaledVector(_w.set(Math.cos(heading), 0, -Math.sin(heading)), Math.sin(this.perf.phase) * 0.018 * hh);
    }
    this.shake *= Math.exp(-dt * 4.5);
    // the burn shakes the lens a little
    const rumble = Math.min(1, S.thrust) * (1 - space) * 0.25 + this.shake;
    if (rumble > 0.002) {
      cam.position.y += Math.sin(time * 61.0) * 0.04 * rumble;
      cam.position.x += Math.sin(time * 47.0 + 1.3) * 0.025 * rumble;
    }
    if (alt < 50) cam.position.y = Math.max(cam.position.y, 0.08);
    cam.lookAt(look.add(A));
    if (S.roll) cam.rotateZ(S.roll);
    const near = 0.05 + 0.45 * ss(alt, 5, 80); // more depth precision once the ground is far away
    if (Math.abs(cam.fov - S.fov) > 1e-3 || Math.abs(cam.near - near) > 1e-3) {
      cam.fov = S.fov;
      cam.near = near;
      cam.updateProjectionMatrix();
    }
    this.sky.position.copy(cam.position);
    this.stars.update(time, cam);

    // ---- sky, planet, clouds, fog (from the camera's altitude) ----
    const camAlt = Math.max(0, cam.position.y - EARTH_TOP);
    const inCloud = ss(cam.position.y, CLOUD_BASE - 20, CLOUD_BASE + 80) * (1 - ss(cam.position.y, CLOUD_TOP - 80, CLOUD_TOP + 20));
    this.skyU.uSpace.value = space;
    this.skyU.uTime.value = time;
    this.skyU.uAtmo.value = atmo;
    this.skyU.uThin.value = thin;
    this.skyU.uLimb.value = limb;
    this.skyU.uDip.value = Math.acos(EARTH_R / (EARTH_R + camAlt));
    this.stars.uniforms.uOpacity.value = Math.max(1 - atmo, ss(alt, 3200, 5800));
    this.scene.fog.density = 0.011 * (1 - ss(alt, 8, 140)) + 0.02 * inCloud;
    this.scene.fog.color.copy(this.fogColor).lerp(_c.setRGB(0.5, 0.52, 0.56).multiplyScalar(0.15 + 0.85 * lit), inCloud).multiplyScalar(1 - space);
    this.cityU.uFogDensity.value = this.scene.fog.density;
    this.earthU.uFogDensity.value = this.scene.fog.density;
    this.earthU.uAtmo.value = atmo;
    this.earthU.uThin.value = thin;
    this.clouds.visible = alt > 60 && alt < 4000 + 2000 * (1 - space);
    this.cloudU.uLit.value = lit;
    this.cloudU.uTime.value = time;
    this.cloudU.uFade.value = 1 - ss(alt, 3500, 6000);
    this.puffU.uCol.value.set(A.x, A.z);

    // ---- the backpack propulsion ----
    let haze = null;
    if (this.thruster) {
      haze = this.thruster.update({ deploy: S.thrustDeploy, thrust: S.thrust, ignite: S.ignite, dt: dft, time, camera: cam });
      if (dft < 0 && S.thrust <= 0 && S.ignite <= 0) this.thruster.clear();
    }
    this.bloom.strength = 0.6 + S.ignite * 0.45 + Math.min(S.thrust, 1) * 0.08;
    // the slow-motion rim light, from behind him and above
    this.heroLight.position.copy(A).add(_w.copy(A).sub(cam.position).setY(0).normalize().multiplyScalar(8)).add(_u.set(0, 6, 0));
    this.heroLight.target.position.copy(A).setY(A.y + 1);
    this.heroLight.intensity = S.hero * 3.4;

    // ---- air rushing past ----
    if (this._lastA && dt > 0) {
      const dA = _w.copy(A).sub(this._lastA);
      const speed = dA.length() / Math.max(dt, 1e-3);
      this.streakU.uOrigin.value.add(dA);
      this.streakU.uVel.value.copy(dA).normalize().multiplyScalar(THREE.MathUtils.clamp(speed * 0.02, 0, 9));
      this.streakU.uAmt.value = ss(speed, 12, 90) * (1 - ss(alt, 1800, 3600)) * ss(alt, 10, 40);
      this.streaks.visible = this.streakU.uAmt.value > 0.002 && speed < 5000;
    }
    (this._lastA || (this._lastA = new THREE.Vector3())).copy(A);

    // ---- cinema: motion blur, focus, rays, flare, lensing, heat haze ----
    const C = this.cinema;
    C.blur = S.blur * Math.min(1, S.speed + S.jump * 0.4 + S.route * 2.0 + S.thrust) * (0.4 + 0.6 * Math.min(1, S.timeScale * 1.4));
    C.dof = S.dof;
    const focus = _v.copy(A).setY(A.y + 1.0).project(cam);
    C.focus.set(focus.x * 0.5 + 0.5, focus.y * 0.5 + 0.5);
    C.rays = S.rays;
    C.flare = S.flare;
    C.sunVisible = 0;
    C.lens = 0;
    C.heat = haze ? haze.amt * 0.9 : 0;
    if (haze) {
      C.heatPos.set(haze.x, haze.y);
      C.heatDir.set(haze.dx, haze.dy);
    }
    if (this.space.visible) {
      // the black hole: lensing and (late) the source of the light shafts
      const bh = _w.copy(BH_POS).add(anchor);
      const d = bh.distanceTo(cam.position);
      const bp = bh.project(cam);
      if (bp.z < 1) {
        const rs = (BH_R / d) / Math.tan(THREE.MathUtils.degToRad(cam.fov) / 2) * 0.5;
        C.bh.set(bp.x * 0.5 + 0.5, bp.y * 0.5 + 0.5, rs);
        C.lens = S.lens * space;
      }
      const sp = _u.copy(cam.position).addScaledVector(this._sunDir, 1000).project(cam);
      const sunOn = sp.z < 1 ? 1 - ss(Math.max(Math.abs(sp.x), Math.abs(sp.y)), 0.9, 1.4) : 0;
      const bhOn = bp.z < 1 ? 1 - ss(Math.max(Math.abs(bp.x), Math.abs(bp.y)), 0.9, 1.4) : 0;
      const useBH = S.pull;
      C.sun.set(
        THREE.MathUtils.lerp(sp.x, bp.x, useBH) * 0.5 + 0.5,
        THREE.MathUtils.lerp(sp.y, bp.y, useBH) * 0.5 + 0.5
      );
      C.sunVisible = THREE.MathUtils.lerp(sunOn, bhOn, useBH) * space;
    }
  }

  /** Scrolling back: what happened later in the film never happened. */
  _rewind() {
    const t = this.ft;
    this.bursts.rewind(t);
    for (const v of this.uPrint.value) if (v.z > t) v.w = 0;
    for (const v of this.uImp.value) if (v.z > t) v.w = 0;
    if (this.flashT !== undefined && this.flashT > t) this.flashT = undefined;
  }

  /**
   * Make every effect that starts hidden visible for one shader compile, so
   * nothing compiles mid-film (the ignition must not hitch). Returns a restore fn.
   */
  prewarm() {
    const hidden = [];
    this.scene.traverse((o) => {
      if (!o.visible) {
        hidden.push(o);
        o.visible = true;
      }
    });
    return () => hidden.forEach((o) => (o.visible = false));
  }

  resize(w, h) {
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }
}

const UP = new THREE.Vector3(0, 1, 0);
const _v = new THREE.Vector3();
const _w = new THREE.Vector3();
const _u = new THREE.Vector3();
const _c = new THREE.Color();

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
