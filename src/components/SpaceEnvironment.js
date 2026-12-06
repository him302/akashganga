import * as THREE from 'three';
import { Planet } from './Planet.js';
import { fbm2, fbm3, noise3 } from '../utils/noise.js';
import { glslNoise } from '../utils/noise.js';
import { createRockNormal, createGlowSprite } from '../utils/textures.js';

/*
 * The landing world: a rocky planetary rim hanging over the void, a giant
 * violet planet, nebula sky, stars and drifting dust. The astronaut is added
 * later (once the GLB has loaded) via `placeAstronaut`.
 *
 * Layout (world units = metres):
 *   - astronaut stands near the origin
 *   - the cliff edge runs along z ≈ -2.6 and falls away into space
 *   - the planet hangs far beyond the edge, up and to the left
 */

const PLANET_POS = new THREE.Vector3(150, 95, -470);
const PLANET_RADIUS = 175;

export class SpaceEnvironment {
  constructor(renderer) {
    this.renderer = renderer;
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x020107);
    this.scene.fog = new THREE.Fog(0x0b0618, 30, 140);

    this.camera = new THREE.PerspectiveCamera(38, window.innerWidth / window.innerHeight, 0.05, 3000);

    this.sunDir = new THREE.Vector3(1.0, 0.65, 0.55).normalize();

    this._buildSky();
    this._buildPlanet();
    this._buildLights();
    this._buildTerrain();
    this._buildRocks();
    this._buildDust();
    this._buildEnvironmentMap();

    this.astronaut = null;
  }

  /* ---------------- sky ---------------- */
  _buildSky() {
    const mat = new THREE.ShaderMaterial({
      uniforms: { uTime: { value: 0 } },
      vertexShader: /* glsl */ `
        varying vec3 vDir;
        void main(){ vDir = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
      fragmentShader: /* glsl */ `
        varying vec3 vDir;
        ${glslNoise}
        void main(){
          vec3 d = normalize(vDir);
          float n = fbm(d * 2.2);
          float n2 = fbm(d * 5.0 + 3.1);
          // nebula concentrated around the planet's side of the sky
          float mask = smoothstep(-0.2, 0.9, dot(d, normalize(vec3(0.35, 0.3, -1.0))));
          vec3 col = vec3(0.008, 0.004, 0.02);
          col += vec3(0.20, 0.08, 0.42) * smoothstep(0.0, 0.7, n) * mask * 0.55;
          col += vec3(0.05, 0.10, 0.30) * smoothstep(0.1, 0.8, n2) * 0.25;
          col += vec3(0.45, 0.20, 0.55) * pow(max(n * n2, 0.0), 1.5) * mask * 0.6;
          gl_FragColor = vec4(col, 1.0);
        }`,
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
    });
    this.sky = new THREE.Mesh(new THREE.SphereGeometry(1500, 64, 32), mat);
    this.scene.add(this.sky);

    // stars - several layers with varied brightness
    const count = 7000;
    const pos = new Float32Array(count * 3);
    const col = new Float32Array(count * 3);
    const size = new Float32Array(count);
    const c = new THREE.Color();
    for (let i = 0; i < count; i++) {
      const v = new THREE.Vector3().randomDirection().multiplyScalar(1200);
      pos.set([v.x, v.y, v.z], i * 3);
      c.setHSL(0.62 + Math.random() * 0.15, 0.4, 0.75 + Math.random() * 0.25);
      col.set([c.r, c.g, c.b], i * 3);
      size[i] = Math.pow(Math.random(), 6) * 6 + 0.8;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    g.setAttribute('aSize', new THREE.BufferAttribute(size, 1));
    const starMat = new THREE.ShaderMaterial({
      uniforms: { uTime: { value: 0 }, uPR: { value: Math.min(window.devicePixelRatio, 2) } },
      vertexShader: /* glsl */ `
        attribute float aSize;
        varying vec3 vColor;
        varying float vTw;
        uniform float uTime;
        uniform float uPR;
        void main(){
          vColor = color;
          vTw = 0.7 + 0.3 * sin(uTime * (1.0 + fract(position.x) * 3.0) + position.y);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0);
          gl_PointSize = aSize * uPR;
        }`,
      fragmentShader: /* glsl */ `
        varying vec3 vColor;
        varying float vTw;
        void main(){
          float d = length(gl_PointCoord - 0.5);
          float a = smoothstep(0.5, 0.0, d);
          gl_FragColor = vec4(vColor * a * vTw, a);
        }`,
      vertexColors: true,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      fog: false,
    });
    this.stars = new THREE.Points(g, starMat);
    this.scene.add(this.stars);
  }

  /* ---------------- planet ---------------- */
  _buildPlanet() {
    // light on the planet comes from the same "sun" that lights the rim
    this.planet = new Planet({ radius: PLANET_RADIUS, position: PLANET_POS, lightDir: this.sunDir });
    this.planet.group.traverse((o) => o.material && (o.material.fog = false));
    this.scene.add(this.planet.group);
  }

  get planetPosition() {
    return PLANET_POS.clone();
  }
  get planetRadius() {
    return PLANET_RADIUS;
  }

  /* ---------------- lights ---------------- */
  _buildLights() {
    this.scene.add(new THREE.HemisphereLight(0x8c88b8, 0x1a1414, 0.3));

    // distant sun - key light, casts the astronaut's shadow on the rock
    const sun = new THREE.DirectionalLight(0xfff4ec, 3.4);
    sun.position.copy(this.sunDir).multiplyScalar(20);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    sun.shadow.camera.near = 1;
    sun.shadow.camera.far = 60;
    const S = 9;
    sun.shadow.camera.left = sun.shadow.camera.bottom = -S;
    sun.shadow.camera.right = sun.shadow.camera.top = S;
    sun.shadow.bias = -0.0003;
    sun.shadow.normalBias = 0.03;
    this.scene.add(sun, sun.target);
    this.sun = sun;

    // the planet's violet glow - strong rim/back light from its direction
    const planetLight = new THREE.DirectionalLight(0xa47cff, 1.7);
    planetLight.position.copy(PLANET_POS).normalize().multiplyScalar(20);
    this.scene.add(planetLight);
    this.planetLight = planetLight;

    // soft violet bounce from the ground near the astronaut
    const bounce = new THREE.PointLight(0x7a5cd6, 0.5, 6, 2);
    bounce.position.set(0.6, 0.3, 1.2);
    this.scene.add(bounce);
  }

  /* ---------------- terrain ---------------- */
  heightAt(x, z) {
    // gentle rolling ground + rocky detail
    let h = fbm2(x * 0.12, z * 0.12, 5) * 1.2 + fbm2(x * 0.6 + 7, z * 0.6, 4) * 0.18;
    // flatten a little around the astronaut's standing spot
    const r = Math.hypot(x, z);
    h *= THREE.MathUtils.smoothstep(r, 0.4, 3.5) * 0.8 + 0.2;
    // rising rocky shoulder behind / to the right of the astronaut
    h += Math.max(0, x - 4) * 0.25 + Math.max(0, z - 4) * 0.12;
    // cliff: the ground breaks away into the void beyond the edge
    const edge = -2.6 + fbm2(x * 0.25, 3.3, 4) * 1.6 + Math.sin(x * 0.18) * 0.6;
    const drop = THREE.MathUtils.smoothstep(edge - z, 0.0, 1.4);
    h -= drop * drop * 45;
    // jagged cliff face
    h += drop * fbm2(x * 1.5, z * 1.5, 3) * 1.4;
    return h;
  }

  _buildTerrain() {
    const size = 90, seg = 300;
    const geo = new THREE.PlaneGeometry(size, size, seg, seg);
    geo.rotateX(-Math.PI / 2);
    geo.translate(0, 0, 20); // most of the plane is in front/behind; edge near z=-2.6
    const pos = geo.attributes.position;
    const colors = new Float32Array(pos.count * 3);
    const base = new THREE.Color(0x3a3436);
    const dark = new THREE.Color(0x15121a);
    const dust = new THREE.Color(0x6b5f66);
    const tint = new THREE.Color(0x3d2f5c);
    const c = new THREE.Color();
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i), z = pos.getZ(i);
      const y = this.heightAt(x, z);
      pos.setY(i, y);
      const n = fbm2(x * 0.8, z * 0.8, 3);
      c.copy(base).lerp(dust, THREE.MathUtils.clamp(n + 0.35, 0, 1) * 0.6);
      c.lerp(dark, THREE.MathUtils.clamp(-y * 0.05, 0, 1));
      c.lerp(tint, THREE.MathUtils.clamp(fbm2(x * 0.05, z * 0.05, 2) + 0.2, 0, 0.5));
      colors.set([c.r, c.g, c.b], i * 3);
    }
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geo.computeVertexNormals();

    const rockNormal = createRockNormal(noise3);
    rockNormal.repeat.set(40, 40);
    const mat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.94,
      metalness: 0.02,
      normalMap: rockNormal,
      normalScale: new THREE.Vector2(1.1, 1.1),
    });
    this.terrain = new THREE.Mesh(geo, mat);
    this.terrain.receiveShadow = true;
    this.terrain.castShadow = true;
    this.scene.add(this.terrain);
  }

  _buildRocks() {
    const mat = new THREE.MeshStandardMaterial({ color: 0x3b3538, roughness: 0.9, metalness: 0.05, flatShading: true });
    const rocks = new THREE.Group();
    const rng = (() => {
      let s = 12345;
      return () => ((s = (s * 16807) % 2147483647) / 2147483647);
    })();
    for (let i = 0; i < 55; i++) {
      const geo = new THREE.IcosahedronGeometry(1, 2);
      const p = geo.attributes.position;
      const seed = rng() * 50;
      for (let k = 0; k < p.count; k++) {
        const v = new THREE.Vector3().fromBufferAttribute(p, k);
        const d = 1 + fbm3(v.x * 1.6 + seed, v.y * 1.6, v.z * 1.6, 3) * 0.55;
        v.multiplyScalar(d);
        v.y *= 0.65;
        p.setXYZ(k, v.x, v.y, v.z);
      }
      geo.computeVertexNormals();
      const m = new THREE.Mesh(geo, mat);
      let x, z;
      do {
        x = (rng() - 0.5) * 30;
        z = -2 + rng() * 22;
      } while (Math.hypot(x, z) < 1.6);
      const scale = 0.08 + Math.pow(rng(), 3) * (Math.hypot(x, z) > 6 ? 1.6 : 0.45);
      m.scale.setScalar(scale);
      m.position.set(x, this.heightAt(x, z) + scale * 0.15, z);
      m.rotation.set(rng() * 3, rng() * 6, rng() * 3);
      m.castShadow = m.receiveShadow = true;
      rocks.add(m);
    }
    this.scene.add(rocks);
  }

  _buildDust() {
    // slow floating cosmic particles (continuity with the loading burst)
    const count = 500;
    const pos = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      pos.set([(Math.random() - 0.5) * 16, Math.random() * 6, (Math.random() - 0.5) * 16 - 2], i * 3);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    this.dust = new THREE.Points(
      g,
      new THREE.PointsMaterial({
        map: createGlowSprite('rgba(230,215,255,1)', 'rgba(150,110,255,0)', 32),
        size: 0.05,
        transparent: true,
        opacity: 0.6,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
    );
    this.scene.add(this.dust);
  }

  /** Environment map rendered from the sky + planet, for visor/suit reflections. */
  _buildEnvironmentMap() {
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    const envScene = new THREE.Scene();
    envScene.add(this.sky.clone());
    const p = new THREE.Mesh(
      new THREE.SphereGeometry(PLANET_RADIUS, 32, 16),
      new THREE.MeshBasicMaterial({ color: new THREE.Color(0x9b74ff).multiplyScalar(1.4) })
    );
    p.position.copy(PLANET_POS);
    envScene.add(p);
    const sunDisc = new THREE.Mesh(new THREE.SphereGeometry(60, 16, 8), new THREE.MeshBasicMaterial({ color: new THREE.Color(0xfff2e6).multiplyScalar(6) }));
    sunDisc.position.copy(this.sunDir).multiplyScalar(900);
    envScene.add(sunDisc);
    const ground = new THREE.Mesh(new THREE.CircleGeometry(1400, 32), new THREE.MeshBasicMaterial({ color: 0x1a1518 }));
    ground.rotation.x = -Math.PI / 2;
    ground.position.y = -2;
    envScene.add(ground);
    this.scene.environment = pmrem.fromScene(envScene, 0, 0.1, 3000).texture;
    this.scene.environmentIntensity = 0.45;
    pmrem.dispose();
  }

  /** Stand the user's astronaut on the rocky rim. */
  placeAstronaut(astronaut, { x = 0.15, z = -0.55, yaw = 0.0 } = {}) {
    this.astronaut = astronaut;
    // sample the ground under both feet so the model sits naturally
    const feet = [-0.15, 0.15].map((dx) => this.heightAt(x + dx, z));
    astronaut.root.position.set(x, Math.min(...feet) + 0.01, z);
    astronaut.root.rotation.y = yaw;
    this.scene.add(astronaut.root);
    this.sun.target.position.set(x, 0, z);
  }

  resize(w, h) {
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  update(time, dt) {
    this.planet.update(time);
    this.stars.material.uniforms.uTime.value = time;
    this.dust.rotation.y = time * 0.01;
    this.dust.position.y = Math.sin(time * 0.2) * 0.1;
    if (this.astronaut) this.astronaut.update(time, dt);
  }
}
