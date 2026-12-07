import * as THREE from 'three';

/*
 * The propulsion unit built into the life-support backpack.
 *
 * Everything mechanical is parented to the rig's spine bone, so it moves with
 * the torso. It is modelled in the GLB's model units (1 unit ≈ 1.9 m; the pack
 * spans y -0.09..0.42, its back face sits at x ≈ -0.19, |z| < 0.15, and the
 * suit faces +X).
 *
 *   deploy  0..1  a propulsion module slides out of the base of the pack; two
 *                 gimballed bell nozzles swing down into place; the cover
 *                 plates on the back slide apart to show the glowing vents
 *   thrust  0..1+ exhaust: a hot blue-white core with shock diamonds inside
 *                 an orange mantle and a soft outer glow, plus hot sparks and
 *                 volumetric smoke left behind in world space (they trail),
 *                 and an orange light that plays over the suit and backpack
 *   ignite  0..1  the ignition flash: a white-hot bloom at the throats
 *
 * Particles are simulated on the CPU in small fixed pools and use the film
 * clock, so they hang in the air in slow motion like everything else.
 */

const EXHAUST_DIR = new THREE.Vector3(-0.42, -1, 0).normalize(); // down and back, in model space
const NOZZLE_Z = 0.072;
const MODULE_POS = new THREE.Vector3(-0.128, -0.096, 0); // deployed module centre (model units)
const EXIT_R = 0.03;
const BELL_LEN = 0.06;

export class BackpackThruster {
  constructor(astro, { quality = 1, pixelRatio = 1 } = {}) {
    this.astro = astro;
    const spine = astro.bones.spine;
    // the bone's frame is the model frame translated to the joint (rest pose has no rotation)
    spine.updateWorldMatrix(true, false);
    const jointModel = new THREE.Vector3(0, 0.06, 0); // rig_spine joint (AstronautRig.js)

    this.group = new THREE.Group();
    this.group.name = 'backpack-thruster';
    this.group.position.copy(jointModel).negate();
    spine.add(this.group);
    // the parts hide while stowed; the lights never do (a change in the scene's
    // light count would recompile every material mid-film)
    this.parts = [];

    this.time = 0;
    this.deploy = 0;
    this.thrust = 0;
    this.ignite = 0;

    const metal = new THREE.MeshStandardMaterial({ color: 0x8c9198, metalness: 1.0, roughness: 0.32, envMapIntensity: 1.2 });
    const darkMetal = new THREE.MeshStandardMaterial({ color: 0x2a2d33, metalness: 0.9, roughness: 0.45 });
    const shell = new THREE.MeshStandardMaterial({ color: 0xc9ccd1, metalness: 0.15, roughness: 0.55 });
    this.heatU = { uHeat: { value: 0 }, uTime: { value: 0 } };
    const hot = new THREE.ShaderMaterial({
      uniforms: this.heatU,
      vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
      fragmentShader: /* glsl */ `
        uniform float uHeat, uTime; varying vec2 vUv;
        void main(){
          float r = length(vUv - 0.5) * 2.0;
          vec3 c = mix(vec3(1.0, 0.95, 0.9), vec3(1.0, 0.45, 0.12), smoothstep(0.0, 0.9, r));
          float I = (1.0 - smoothstep(0.7, 1.0, r)) * uHeat * (6.0 + sin(uTime * 63.0) * 0.6);
          gl_FragColor = vec4(c * I + vec3(0.03) * (1.0 - uHeat), 1.0);
        }`,
    });
    this.mats = { metal, darkMetal, shell, hot };

    // ---- the propulsion module under the pack ----
    this.module = new THREE.Group();
    const housing = new THREE.Mesh(new THREE.BoxGeometry(0.075, 0.03, 0.22), shell);
    const rail = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.008, 0.235), darkMetal);
    rail.position.y = 0.017;
    const fins = new THREE.Mesh(new THREE.BoxGeometry(0.006, 0.026, 0.2), darkMetal);
    fins.position.set(-0.04, -0.002, 0);
    this.module.add(housing, rail, fins);
    this.group.add(this.module);
    this.parts.push(this.module);

    // ---- gimballed bell nozzles ----
    const prof = [];
    for (let i = 0; i <= 14; i++) {
      const t = i / 14;
      // throat -> bell, with a lip at the exit
      prof.push(new THREE.Vector2(0.011 + (EXIT_R - 0.011) * Math.pow(t, 1.6) + (i === 14 ? 0.002 : 0), -t * BELL_LEN));
    }
    const bellGeo = new THREE.LatheGeometry(prof, 32);
    const throatGeo = new THREE.CylinderGeometry(0.015, 0.013, 0.02, 20).translate(0, 0.008, 0);
    const ringGeo = new THREE.TorusGeometry(0.016, 0.0035, 8, 24).rotateX(Math.PI / 2);
    const exitGeo = new THREE.CircleGeometry(EXIT_R * 0.92, 24).rotateX(Math.PI / 2).translate(0, -BELL_LEN * 0.55, 0);

    this.nozzles = [];
    this.flames = [];
    this.flameU = { uThrust: { value: 0 }, uTime: { value: 0 }, uIgnite: { value: 0 } };
    for (const side of [-1, 1]) {
      const pivot = new THREE.Group(); // gimbal: swings from stowed to firing
      pivot.position.set(0, -0.012, side * NOZZLE_Z);
      const n = new THREE.Group();
      const bell = new THREE.Mesh(bellGeo, new THREE.MeshStandardMaterial({ color: 0x9aa0a8, metalness: 1, roughness: 0.28, side: THREE.DoubleSide }));
      const throat = new THREE.Mesh(throatGeo, darkMetal);
      const ring = new THREE.Mesh(ringGeo, metal);
      const glow = new THREE.Mesh(exitGeo, hot);
      n.add(bell, throat, ring, glow);
      pivot.add(n);
      this.module.add(pivot);

      // the exhaust plume, along the nozzle's -Y
      const flame = this._flame();
      flame.position.y = -BELL_LEN;
      n.add(flame);
      this.nozzles.push({ pivot, bell, n, side });
      this.flames.push(flame);
    }

    // ---- cover plates on the back face that slide apart over glowing vents ----
    this.vent = new THREE.Mesh(
      new THREE.PlaneGeometry(0.12, 0.085).rotateY(-Math.PI / 2),
      new THREE.ShaderMaterial({
        uniforms: this.heatU,
        vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
        fragmentShader: /* glsl */ `
          uniform float uHeat, uTime; varying vec2 vUv;
          void main(){
            float slats = smoothstep(0.25, 0.5, abs(fract(vUv.y * 7.0) - 0.5) * 2.0);
            float edge = smoothstep(0.0, 0.08, vUv.x) * smoothstep(1.0, 0.92, vUv.x);
            vec3 c = vec3(1.0, 0.5, 0.16) * (1.0 - slats) * edge * (0.25 + uHeat * 2.2);
            gl_FragColor = vec4(c + vec3(0.02, 0.022, 0.026) * slats, 1.0);
          }`,
      })
    );
    this.vent.position.set(-0.2045, -0.02, 0);
    this.plates = [-1, 1].map((s) => {
      const p = new THREE.Mesh(new THREE.BoxGeometry(0.006, 0.09, 0.064), shell);
      p.position.set(-0.2075, -0.02, s * 0.031);
      this.group.add(p);
      this.parts.push(p);
      return { mesh: p, side: s };
    });
    this.group.add(this.vent);
    this.parts.push(this.vent);

    // ---- light on the suit ----
    // placed a little way down the plume, so it washes over the suit instead of burning a hotspot
    this.light = new THREE.PointLight(0xff9a55, 0, 12, 2);
    this.light.position.set(-0.42, -0.55, 0);
    this.group.add(this.light);
    this.flashLight = new THREE.PointLight(0xdfe8ff, 0, 14, 2);
    this.flashLight.position.set(-0.4, -0.45, 0);
    this.group.add(this.flashLight);

    // ---- particles (world space) ----
    this.particles = this._particles(quality, pixelRatio);

    this._v = new THREE.Vector3();
    this._d = new THREE.Vector3();
    this._q = new THREE.Quaternion();
    this.exitWorld = [new THREE.Vector3(), new THREE.Vector3()];
    this.dirWorld = new THREE.Vector3(0, -1, 0);
  }

  /** Scene that receives the (world-space) particles. */
  addTo(scene) {
    scene.add(this.particles.sparks, this.particles.smoke);
  }

  _flame() {
    const g = new THREE.Group();
    const make = (rTop, rBot, outer) => {
      const geo = new THREE.CylinderGeometry(rTop, rBot, 1, 28, 24, true).translate(0, -0.5, 0);
      const m = new THREE.Mesh(
        geo,
        new THREE.ShaderMaterial({
          uniforms: { ...this.flameU, uOuter: { value: outer ? 1 : 0 } },
          transparent: true,
          depthWrite: false,
          side: THREE.DoubleSide,
          blending: THREE.AdditiveBlending,
          vertexShader: /* glsl */ `
            varying float vT; varying float vFace; varying vec2 vUv;
            void main(){
              vUv = uv;
              vT = -position.y; // 0 at the nozzle exit -> 1 at the tail
              vec4 mv = modelViewMatrix * vec4(position, 1.0);
              vec3 n = normalize(normalMatrix * normal);
              vFace = abs(dot(n, normalize(-mv.xyz)));
              gl_Position = projectionMatrix * mv;
            }`,
          fragmentShader: /* glsl */ `
            uniform float uThrust, uTime, uIgnite, uOuter;
            varying float vT; varying float vFace; varying vec2 vUv;
            float h(vec2 p){ return fract(sin(dot(p, vec2(41.3, 289.1))) * 43758.5453); }
            float n2(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
              return mix(mix(h(i), h(i + vec2(1, 0)), f.x), mix(h(i + vec2(0, 1)), h(i + vec2(1, 1)), f.x), f.y); }
            void main(){
              float t = vT;
              // turbulent flicker that streams down the plume
              float turb = n2(vec2(vUv.x * 9.0, t * 6.0 - uTime * 26.0)) * 0.6 + n2(vec2(vUv.x * 23.0, t * 15.0 - uTime * 47.0)) * 0.4;
              float core = pow(clamp(vFace, 1e-4, 1.0), uOuter > 0.5 ? 1.2 : 3.0);
              float fade = (1.0 - smoothstep(0.15, 1.0, t)) * smoothstep(0.0, 0.03, t);
              vec3 col;
              float I;
              if (uOuter < 0.5) {
                // shock diamonds: bright standing nodes along the hot core
                float dia = 0.55 + 0.45 * pow(clamp(0.5 + 0.5 * cos(t * 30.0), 0.0, 1.0), 3.0) * exp(-t * 2.5);
                vec3 blue = vec3(0.62, 0.78, 1.0), white = vec3(1.0, 0.96, 0.9), orange = vec3(1.0, 0.5, 0.16);
                col = mix(mix(white, blue, smoothstep(0.0, 0.25, t)), orange, smoothstep(0.25, 0.75, t));
                I = core * fade * dia * (0.75 + 0.5 * turb) * 1.5;
              } else {
                col = mix(vec3(1.0, 0.55, 0.22), vec3(0.6, 0.3, 0.18), t);
                I = core * fade * (0.35 + 0.65 * turb) * 0.22;
              }
              I *= min(uThrust, 1.6) + uIgnite * 1.2 * (1.0 - smoothstep(0.0, 0.4, t));
              gl_FragColor = vec4(max(col * I, 0.0), 1.0);
            }`,
        })
      );
      m.frustumCulled = false;
      return m;
    };
    g.add(make(EXIT_R * 0.8, EXIT_R * 1.5, false), make(EXIT_R * 1.0, EXIT_R * 4.0, true));
    return g;
  }

  _particles(quality, pr) {
    const make = (n, additive, tex) => {
      const g = new THREE.BufferGeometry();
      const pos = new Float32Array(n * 3).fill(0);
      const a = new Float32Array(n * 4); // size, alpha, heat, seed
      g.setAttribute('position', new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage));
      g.setAttribute('aInfo', new THREE.BufferAttribute(a, 4).setUsage(THREE.DynamicDrawUsage));
      const mat = new THREE.ShaderMaterial({
        uniforms: { uPR: { value: pr }, uMap: { value: tex } },
        transparent: true,
        depthWrite: false,
        blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
        vertexShader: /* glsl */ `
          attribute vec4 aInfo; uniform float uPR;
          varying float vA; varying float vHeat; varying float vSeed;
          void main(){
            vA = aInfo.y; vHeat = aInfo.z; vSeed = aInfo.w;
            if (vA <= 0.001) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); gl_PointSize = 0.0; return; }
            vec4 mv = modelViewMatrix * vec4(position, 1.0);
            gl_Position = projectionMatrix * mv;
            gl_PointSize = clamp(aInfo.x * 900.0 / -mv.z, 0.0, 260.0) * uPR;
            vA *= smoothstep(0.3, 1.2, -mv.z);
          }`,
        fragmentShader: additive
          ? /* glsl */ `
            varying float vA; varying float vHeat;
            void main(){
              float d = length(gl_PointCoord - 0.5) * 2.0;
              float a = exp(-d * d * 5.0) * vA;
              vec3 c = mix(vec3(1.0, 0.42, 0.12), vec3(1.0, 0.92, 0.75), vHeat);
              gl_FragColor = vec4(c * a * 1.6, a);
            }`
          : /* glsl */ `
            uniform sampler2D uMap;
            varying float vA; varying float vHeat; varying float vSeed;
            void main(){
              // a soft, lumpy puff (rotated per particle)
              vec2 p = gl_PointCoord - 0.5;
              float s = sin(vSeed * 6.283), c = cos(vSeed * 6.283);
              p = mat2(c, -s, s, c) * p;
              float tex = texture2D(uMap, p + 0.5).r;
              float a = tex * vA;
              vec3 col = mix(vec3(0.42, 0.44, 0.5), vec3(1.0, 0.55, 0.25) * 1.2, vHeat);
              gl_FragColor = vec4(col, a);
            }`,
      });
      const pts = new THREE.Points(g, mat);
      pts.frustumCulled = false;
      pts.renderOrder = additive ? 7 : 6;
      return { pts, n, pos, info: a, vel: new Float32Array(n * 3), age: new Float32Array(n).fill(1e9), life: new Float32Array(n), size: new Float32Array(n), cursor: 0, acc: 0 };
    };
    const smokeTex = puffTexture();
    const sparks = make(Math.round(700 * quality), true, null);
    const smoke = make(Math.round(260 * quality), false, smokeTex);
    return { sparks: sparks.pts, smoke: smoke.pts, S: sparks, K: smoke };
  }

  /**
   * @param o.deploy, o.thrust, o.ignite  stage weights
   * @param o.dt      film-time step (slow motion slows the exhaust too)
   * @param o.time    real time (shader flicker)
   * @param o.camera  for the heat-haze projection
   * @returns {{x,y,dx,dy,amt}} heat-haze placement in screen UV
   */
  update({ deploy, thrust, ignite, dt, time, camera }) {
    this.deploy = deploy;
    this.thrust = thrust;
    this.ignite = ignite;
    this.time += Math.max(0, dt);
    const on = deploy > 0.001;
    for (const o of this.parts) o.visible = on;

    // ---- mechanics ----
    const d1 = sm(0.0, 0.55, deploy); // module slides out
    const d2 = sm(0.35, 1.0, deploy); // nozzles swing down, plates open
    this.module.position.set(MODULE_POS.x + 0.02 * (1 - d1), MODULE_POS.y + 0.04 * (1 - d1), 0);
    this.module.scale.set(1, 0.4 + 0.6 * d1, 0.6 + 0.4 * d1);
    const fire = this._q.setFromUnitVectors(_down, EXHAUST_DIR);
    for (const nz of this.nozzles) {
      // stowed: folded flat against the module; deployed: aimed along the exhaust
      nz.pivot.quaternion.setFromAxisAngle(_z, (1 - d2) * -1.35).multiply(fire);
      nz.n.scale.setScalar(0.35 + 0.65 * d2);
      nz.pivot.position.z = nz.side * NOZZLE_Z * (0.6 + 0.4 * d2);
    }
    for (const p of this.plates) p.mesh.position.z = p.side * (0.031 + 0.07 * d2);
    this.vent.visible = on && d2 > 0.01;

    const heat = Math.min(1, thrust * 1.3 + ignite);
    this.heatU.uHeat.value = heat * d2;
    this.heatU.uTime.value = time;
    this.flameU.uThrust.value = thrust;
    this.flameU.uTime.value = time;
    this.flameU.uIgnite.value = ignite;
    const flick = 0.85 + 0.15 * Math.sin(time * 71.0) * Math.sin(time * 23.0 + 1.0);
    this.flames.forEach((f, i) => {
      f.visible = thrust + ignite > 0.003;
      // plume length (model units): short and stiff at ignition, long at full burn
      const L = (0.12 + 0.62 * Math.min(thrust, 1.4)) * (0.93 + 0.07 * Math.sin(time * 37 + i * 2.1)) + ignite * 0.12;
      f.scale.set(1 + ignite * 0.6, L, 1 + ignite * 0.6);
    });
    this.light.intensity = (Math.min(thrust, 1.2) * 3.5 + ignite * 4) * flick;
    this.flashLight.intensity = ignite * 5;

    // ---- world-space nozzle exits and exhaust direction ----
    this.group.updateWorldMatrix(true, true);
    this.nozzles.forEach((nz, i) => {
      nz.n.localToWorld(this.exitWorld[i].set(0, -BELL_LEN, 0));
    });
    const qw = this.nozzles[0].n.getWorldQuaternion(this._q);
    this.dirWorld.set(0, -1, 0).applyQuaternion(qw).normalize();

    // ---- particles ----
    const fdt = Math.max(0, Math.min(dt, 0.05));
    this._emit(this.particles.S, on ? (thrust * 420 + ignite * 900) * fdt : 0, (p, v, k) => {
      const e = this.exitWorld[k & 1];
      p.copy(e);
      v.copy(this.dirWorld).multiplyScalar(14 + Math.random() * 16).add(rnd(this._v, 4.5));
      return { life: 0.25 + Math.random() * 0.45, size: 0.012 + Math.random() * 0.02 };
    });
    this._emit(this.particles.K, on ? (thrust * 95 + ignite * 160) * fdt : 0, (p, v, k) => {
      const e = this.exitWorld[k & 1];
      p.copy(e).addScaledVector(this.dirWorld, 0.35 + Math.random() * 0.4);
      v.copy(this.dirWorld).multiplyScalar(5 + Math.random() * 5).add(rnd(this._v, 1.6));
      return { life: 2.2 + Math.random() * 2.0, size: 0.35 + Math.random() * 0.35 };
    });
    this._step(this.particles.S, fdt, 2.2, (age, life, s) => [s, (1 - age / life) * 0.9, 1 - age / life]);
    this._step(this.particles.K, fdt, 1.1, (age, life, s) => {
      const t = age / life;
      return [s * (1 + age * 2.4), sm(0, 0.06, t) * (1 - t) * (1 - t) * 0.22, Math.max(0, 1 - age * 4.0) * 0.45];
    });

    // ---- heat haze just past the nozzles (screen space) ----
    const haze = { x: 0.5, y: 0.5, dx: 0, dy: -1, amt: 0 };
    if (camera && on && thrust + ignite > 0.01) {
      const a = this._v.copy(this.exitWorld[0]).add(this.exitWorld[1]).multiplyScalar(0.5);
      const b = this._d.copy(a).addScaledVector(this.dirWorld, 1.2);
      a.project(camera);
      b.project(camera);
      if (a.z < 1 && b.z < 1) {
        haze.x = a.x * 0.5 + 0.5;
        haze.y = a.y * 0.5 + 0.5;
        haze.dx = (b.x - a.x) * 0.5;
        haze.dy = (b.y - a.y) * 0.5;
        haze.amt = Math.min(1.2, thrust + ignite);
      }
    }
    return haze;
  }

  _emit(P, count, init) {
    P.acc += count;
    let n = Math.floor(P.acc);
    P.acc -= n;
    n = Math.min(n, 60);
    const p = this._v, v = this._d;
    for (let i = 0; i < n; i++) {
      const j = P.cursor;
      P.cursor = (P.cursor + 1) % P.n;
      const o = init(p.set(0, 0, 0), v.set(0, 0, 0), j);
      // spread the spawns along the frame's motion so fast flight leaves a continuous trail
      const lag = Math.random();
      P.pos[j * 3] = p.x; P.pos[j * 3 + 1] = p.y; P.pos[j * 3 + 2] = p.z;
      P.vel[j * 3] = v.x; P.vel[j * 3 + 1] = v.y; P.vel[j * 3 + 2] = v.z;
      P.age[j] = lag * 0.016;
      P.life[j] = o.life;
      P.size[j] = o.size;
      P.info[j * 4 + 3] = Math.random();
    }
  }

  _step(P, dt, drag, look) {
    const k = Math.exp(-drag * dt);
    for (let j = 0; j < P.n; j++) {
      const age = (P.age[j] += dt);
      if (age > P.life[j]) {
        P.info[j * 4 + 1] = 0;
        continue;
      }
      P.vel[j * 3] *= k; P.vel[j * 3 + 1] *= k; P.vel[j * 3 + 2] *= k;
      P.pos[j * 3] += P.vel[j * 3] * dt;
      P.pos[j * 3 + 1] += P.vel[j * 3 + 1] * dt + (P === this.particles.K ? 0.4 * dt : 0);
      P.pos[j * 3 + 2] += P.vel[j * 3 + 2] * dt;
      const [s, a, heat] = look(age, P.life[j], P.size[j]);
      P.info[j * 4] = s;
      P.info[j * 4 + 1] = a;
      P.info[j * 4 + 2] = heat;
    }
    P.pts.geometry.attributes.position.needsUpdate = true;
    P.pts.geometry.attributes.aInfo.needsUpdate = true;
  }

  /** Scrolling back past the ignition: no exhaust, no lingering smoke. */
  clear() {
    for (const P of [this.particles.S, this.particles.K]) {
      P.age.fill(1e9);
      for (let j = 0; j < P.n; j++) P.info[j * 4 + 1] = 0;
      P.pts.geometry.attributes.aInfo.needsUpdate = true;
    }
  }
}

const _down = new THREE.Vector3(0, -1, 0);
const _z = new THREE.Vector3(0, 0, 1);
const sm = (a, b, x) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
function rnd(v, s) {
  return v.set((Math.random() - 0.5) * 2 * s, (Math.random() - 0.5) * 2 * s, (Math.random() - 0.5) * 2 * s);
}

/** A soft, irregular smoke puff (canvas, generated once). */
let _puff = null;
function puffTexture() {
  if (_puff) return _puff;
  const S = 128;
  const c = document.createElement('canvas');
  c.width = c.height = S;
  const g = c.getContext('2d');
  g.fillStyle = '#000';
  g.fillRect(0, 0, S, S);
  for (let i = 0; i < 26; i++) {
    const a = Math.random() * Math.PI * 2, r = Math.random() * S * 0.2;
    const x = S / 2 + Math.cos(a) * r, y = S / 2 + Math.sin(a) * r, rad = S * (0.12 + Math.random() * 0.18);
    const gr = g.createRadialGradient(x, y, 0, x, y, rad);
    gr.addColorStop(0, 'rgba(255,255,255,0.35)');
    gr.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = gr;
    g.beginPath();
    g.arc(x, y, rad, 0, Math.PI * 2);
    g.fill();
  }
  _puff = new THREE.CanvasTexture(c);
  _puff.colorSpace = THREE.NoColorSpace;
  return _puff;
}
