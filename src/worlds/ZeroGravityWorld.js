import * as THREE from 'three';
import { glslNoiseDyn } from '../utils/noise.js';
import { createGlowSprite } from '../utils/textures.js';
import { gradientEnvironment, QUALITY } from '../utils/environment.js';
import { Starfield } from '../components/Starfield.js';
import { CameraController } from '../components/CameraController.js';
import { Astronaut } from '../components/Astronaut.js';
import { AstronautMotion } from '../animations/astronautAnimation.js';

/*
 * WORLD 02 — ZERO GRAVITY
 *
 * Nothing to stand on, nothing to orient by: an endless dark universe, a
 * faint galactic band, a ringed giant and a far spiral galaxy at the edges of
 * vision, and dust drifting past. The astronaut floats and slowly turns;
 * the camera orbits weightlessly, from a wide establishing view to a close
 * visor shot and away again, then the world breaks apart into particles.
 */

const KEY_DIR = new THREE.Vector3(-0.55, 0.35, 0.75).normalize();

export class ZeroGravityWorld {
  constructor({ renderer }) {
    this.renderer = renderer;
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x000000);
    this.camera = new THREE.PerspectiveCamera(45, window.innerWidth / window.innerHeight, 0.05, 60000);
    this.exposure = 1.05;
    this.bloom = { strength: 0.6, threshold: 0.8, radius: 0.5 };

    this._buildSky();
    this.stars = new Starfield({ count: Math.round(14000 * QUALITY), radius: 30000, band: new THREE.Vector3(0.3, 0.85, -0.42).normalize() });
    this.scene.add(this.stars.points);
    this._buildGiant();
    this._buildGalaxy();
    this._buildKeyStar();
    this._buildDust();

    this.cam = new CameraController(this.camera, [
      { p: -0.1, pos: [0, 8, 40], look: [0, 2, -200], fov: 60 },
      { p: 0.0, pos: [-1.5, 4, 20], look: [0, 0.4, 0], fov: 40, shift: 0.2 },
      { p: 0.22, pos: [-6.5, 1.4, 9.5], look: [0, 0.9, 0], fov: 38, roll: 0.05, shift: 0.22 },
      { p: 0.45, pos: [-2.4, 1.6, 4.4], look: [0, 1.1, 0], fov: 34, roll: -0.04, shift: 0.22 },
      { p: 0.62, pos: [1.2, 2.4, 5.2], look: [0, 0.9, 0], fov: 36, roll: 0.06, shift: 0.18 },
      { p: 0.8, pos: [4.5, 5.5, 3.0], look: [0, 0.6, 0], fov: 42, roll: -0.05, shift: 0.1 },
      { p: 1.0, pos: [3, 14, -16], look: [-60, -10, 200], fov: 52 },
      { p: 1.1, pos: [2, 18, -24], look: [-80, -20, 300], fov: 55 },
    ]);
    this.cam.float = 1;
  }

  _buildSky() {
    this.skyU = { uOct: { value: 5 }, uZero: { value: 0 } };
    const sky = new THREE.Mesh(
      new THREE.SphereGeometry(40000, 64, 32),
      new THREE.ShaderMaterial({
        uniforms: this.skyU,
        side: THREE.BackSide,
        depthWrite: false,
        vertexShader: `varying vec3 vD; void main(){ vD = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
        fragmentShader: /* glsl */ `
          varying vec3 vD;
          ${glslNoiseDyn}
          void main(){
            vec3 d = normalize(vD);
            vec3 bandN = normalize(vec3(0.3, 0.85, -0.42));
            float b = 1.0 - abs(dot(d, bandN));
            float band = pow(b, 7.0);
            float n = fbm(d * 3.0) * 0.5 + 0.5;
            float lanes = smoothstep(0.45, 0.7, fbm(d * 7.0 + 4.0) * 0.5 + 0.5);
            vec3 col = vec3(0.0);
            col += mix(vec3(0.05, 0.05, 0.08), vec3(0.12, 0.09, 0.07), n) * band * n * 0.55;
            col *= 1.0 - lanes * band * 0.8; // dust lanes
            col += vec3(0.04, 0.02, 0.06) * smoothstep(0.55, 0.85, n) * pow(b, 3.0) * 0.25;
            gl_FragColor = vec4(col, 1.0);
          }`,
      })
    );
    sky.renderOrder = -100;
    sky.frustumCulled = false;
    this.sky = sky;
    this.scene.add(sky);
  }

  _buildGiant() {
    // a banded ringed giant far away, partly in shadow
    const g = new THREE.Group();
    g.position.set(-3400, -2100, -7200);
    g.scale.setScalar(2.3);
    this.giantU = { uLight: { value: new THREE.Vector3(0.9, 0.3, -0.6).normalize() }, uOct: { value: 5 }, uZero: { value: 0 } };
    const planet = new THREE.Mesh(
      new THREE.SphereGeometry(900, 96, 64),
      new THREE.ShaderMaterial({
        uniforms: this.giantU,
        vertexShader: `varying vec3 vN; varying vec3 vO; void main(){ vO = normalize(position); vN = normalize(mat3(modelMatrix) * normal); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
        fragmentShader: /* glsl */ `
          uniform vec3 uLight;
          varying vec3 vN; varying vec3 vO;
          ${glslNoiseDyn}
          void main(){
            float y = vO.y + fbm(vO * 3.0) * 0.06;
            float bands = sin(y * 26.0) * 0.5 + 0.5;
            vec3 a = vec3(0.4, 0.27, 0.17), b = vec3(0.13, 0.1, 0.1);
            vec3 alb = mix(b, a, bands) * (0.85 + 0.3 * fbm(vec3(vO.x * 2.0, y * 40.0, vO.z * 2.0)));
            float ndl = dot(normalize(vN), uLight);
            vec3 col = alb * smoothstep(-0.12, 0.7, ndl) * 1.15;
            float rim = pow(1.0 - abs(normalize(vN).z), 4.0);
            col += vec3(0.45, 0.4, 0.38) * rim * smoothstep(-0.1, 0.4, ndl) * 0.35;
            gl_FragColor = vec4(col, 1.0);
          }`,
      })
    );
    const ring = new THREE.Mesh(
      new THREE.RingGeometry(1150, 2100, 192, 1),
      new THREE.ShaderMaterial({
        uniforms: this.giantU,
        transparent: true,
        side: THREE.DoubleSide,
        depthWrite: false,
        vertexShader: `varying vec2 vP; void main(){ vP = position.xy; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
        fragmentShader: /* glsl */ `
          varying vec2 vP;
          float h(float x){ return fract(sin(x * 91.3) * 47453.5); }
          void main(){
            float r = (length(vP) - 1150.0) / 950.0;
            float f = floor(r * 160.0);
            float dens = 0.35 + 0.65 * h(f) * smoothstep(0.0, 0.1, r) * (1.0 - smoothstep(0.85, 1.0, r));
            dens *= 1.0 - 0.85 * step(0.55, r) * step(r, 0.6); // a Cassini-like gap
            vec3 col = mix(vec3(0.5, 0.42, 0.34), vec3(0.75, 0.66, 0.55), h(f + 3.0));
            gl_FragColor = vec4(col * 0.42, dens * 0.6);
          }`,
      })
    );
    ring.rotation.x = -1.25;
    ring.rotation.y = 0.35;
    g.add(planet, ring);
    // a small icy moon
    const moon = new THREE.Mesh(new THREE.SphereGeometry(110, 48, 32), new THREE.MeshStandardMaterial({ color: 0xb8c4d0, roughness: 0.9 }));
    moon.position.set(1900, -500, 900);
    g.add(moon);
    this.giant = g;
    this.scene.add(g);
  }

  _buildGalaxy() {
    const m = new THREE.Mesh(
      new THREE.PlaneGeometry(1, 1),
      new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        uniforms: { uOct: { value: 4 }, uZero: { value: 0 } },
        vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
        fragmentShader: /* glsl */ `
          varying vec2 vUv;
          ${glslNoiseDyn}
          void main(){
            vec2 p = (vUv - 0.5) * 2.0;
            p.y *= 2.4; // inclined disc
            float r = length(p);
            float a = atan(p.y, p.x);
            float arms = pow(0.5 + 0.5 * cos(2.0 * (a - log(r + 0.02) * 2.2)), 3.0);
            float n = fbm(vec3(p * 6.0, 1.0)) * 0.5 + 0.5;
            float disc = exp(-r * 3.2);
            vec3 col = vec3(0.65, 0.72, 1.0) * arms * disc * n * 1.2 + vec3(1.0, 0.85, 0.65) * exp(-r * r * 60.0) * 1.4;
            gl_FragColor = vec4(col * 0.6, 1.0);
          }`,
      })
    );
    m.position.set(9000, 3800, -14000);
    m.scale.set(2600, 2600, 1);
    m.lookAt(0, 0, 0);
    this.scene.add(m);
  }

  _buildKeyStar() {
    const key = new THREE.DirectionalLight(0xfff4e8, 2.9);
    key.position.copy(KEY_DIR).multiplyScalar(50);
    const rim = new THREE.DirectionalLight(0xa9b8ff, 0.45);
    rim.position.set(0.6, -0.2, -0.8).multiplyScalar(50);
    this.scene.add(key, rim, new THREE.AmbientLight(0x10121a, 0.4));
    const s = new THREE.Sprite(
      new THREE.SpriteMaterial({ map: createGlowSprite('rgba(255,255,255,1)', 'rgba(255,220,180,0)', 256), color: 0xfff3e4, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending })
    );
    s.position.copy(KEY_DIR).multiplyScalar(25000);
    s.scale.setScalar(900);
    this.keyStar = s;
    this.scene.add(s);
  }

  _buildDust() {
    // fine cosmic dust drifting through a volume around the astronaut:
    // close particles streak past and give the weightless camera parallax
    const n = Math.round(2600 * QUALITY);
    const pos = new Float32Array(n * 3);
    const sz = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      pos.set([(Math.random() - 0.5) * 60, (Math.random() - 0.5) * 40, (Math.random() - 0.5) * 60], i * 3);
      sz[i] = 0.3 + Math.pow(Math.random(), 4) * 2.0;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('aSize', new THREE.BufferAttribute(sz, 1));
    this.dustU = { uTime: { value: 0 }, uPR: { value: Math.min(devicePixelRatio, 2) } };
    this.dust = new THREE.Points(
      g,
      new THREE.ShaderMaterial({
        uniforms: this.dustU,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        vertexShader: /* glsl */ `
          attribute float aSize; uniform float uTime, uPR; varying float vA;
          void main(){
            vec3 p = position + vec3(uTime * 0.25, sin(uTime * 0.1 + position.x) * 0.4, uTime * 0.12);
            p = mod(p + vec3(30.0, 20.0, 30.0), vec3(60.0, 40.0, 60.0)) - vec3(30.0, 20.0, 30.0);
            vec4 mv = modelViewMatrix * vec4(p, 1.0);
            gl_Position = projectionMatrix * mv;
            float d = -mv.z;
            gl_PointSize = clamp(aSize * 40.0 / d, 0.5, 9.0) * uPR;
            vA = smoothstep(0.3, 2.0, d) * (1.0 - smoothstep(18.0, 30.0, d));
          }`,
        fragmentShader: `varying float vA; void main(){ float d = length(gl_PointCoord - 0.5) * 2.0; float a = exp(-d*d*3.0) * vA * 0.5; gl_FragColor = vec4(vec3(0.75, 0.8, 1.0) * a, a); }`,
      })
    );
    this.dust.frustumCulled = false;
    this.scene.add(this.dust);
  }

  setAstronaut(gltf) {
    this.astro = new Astronaut(gltf, { clone: true });
    this.motion = new AstronautMotion(this.astro);
    this.motion.weights.float = 1;
    this.motion.weights.tumble = 1;
    this.motion.tumbleRate = 0.09;
    this.motion.tumbleAxis.set(0.45, 1, 0.3).normalize();
    this.scene.add(this.astro.root);
    this.scene.environment = gradientEnvironment(this.renderer, {
      zenith: 0x000000,
      horizon: 0x05060a,
      ground: 0x000000,
      sunDir: KEY_DIR,
      sunColor: 0xfff2e2,
      sunIntensity: 45,
      extra: { dir: new THREE.Vector3(0.6, -0.2, -0.8), color: 0x6a78b8, intensity: 0.8, sharpness: 6 },
    });
  }

  update(p, time, dt) {
    this.cam.apply(p, time);
    this.dustU.uTime.value = time;
    this.giant.rotation.y = time * 0.004;
    if (this.motion) {
      // the astronaut swims head-first across the void (+X is the suit's front;
      // the body leans into the direction of travel), with a slow arc
      const q = THREE.MathUtils.clamp(p, -0.1, 1.1);
      const pos = new THREE.Vector3(THREE.MathUtils.lerp(-2.4, 2.6, q), Math.sin(q * Math.PI) * 0.7 - 0.35, THREE.MathUtils.lerp(-0.6, 1.0, q));
      const yaw = -0.6 + Math.sin(q * 2.2) * 0.12; // three-quarter toward the camera, heading right
      this.motion.setBase(pos, yaw, 0.12 * Math.sin(time * 0.2), -0.45 + Math.sin(q * 3.0) * 0.1);
      this.motion.weights.swim = 1;
      this.motion.weights.tumble = 0;
      this.motion.update(time, dt);
      // the camera dollies along at 75%: the swimmer moves through frame
      // while the dust streams past
      this.camera.position.x += pos.x * 0.75;
      this.camera.position.y += pos.y * 0.75;
      this.camera.position.z += pos.z * 0.75;
    }
    this.sky.position.copy(this.camera.position);
    this.stars.update(time, this.camera);
  }

  resize(w, h) {
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }
}
