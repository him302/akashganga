import * as THREE from 'three';
import { glslNoiseDyn as glslNoise } from '../utils/noise.js';
import { LightningArcs } from './LightningArcs.js';
import { createGlowSprite } from '../utils/textures.js';

/*
 * Cosmic energy born where the two index fingertips touch.
 * Visual parts (all additive, bloom-friendly):
 *   core      - violet-white plasma sphere (custom shader) that grows until it
 *               becomes the giant planet of the landing scene
 *   halo      - soft glow sprite around the core
 *   wave      - expanding circular shockwave (custom shader)
 *   particles - burst of floating cosmic dust (custom shader)
 *   flare     - soft purple lens flare: glow + anamorphic streak + ghosts
 *   arcs      - delicate plasma filaments bridging the fingertips + tendrils
 *   wave2     - a second, slower energy ripple
 *
 * The values in `this.state` are animated by animations/loadingTransition.js.
 */

const VIOLET = new THREE.Color(0x9d6bff);
const WHITE = new THREE.Color(0xfaf6ff);

export class EnergyTransition {
  constructor(scene, camera, origin) {
    this.scene = scene;
    this.camera = camera;
    this.origin = origin.clone();

    this.state = {
      core: 0, //   sphere radius (world units)
      energy: 0, // brightness of core/halo
      wave: 0, //   shockwave progress 0..1
      waveAlpha: 0,
      flare: 0, //  lens flare intensity
      arcs: 0, //   plasma filament intensity
      wave2: 0,
      wave2Alpha: 0,
    };
    // fingertip positions (world) for the bridging filaments; set by the scene
    this.tipA = origin.clone();
    this.tipB = origin.clone();
    this.arcs = new LightningArcs(scene);

    this.group = new THREE.Group();
    this.group.position.copy(this.origin);
    this.group.visible = false;
    scene.add(this.group);

    this._buildCore();
    this._buildHalo();
    this._buildWave();
    this._buildParticles();
    this._buildFlare();
  }

  _buildCore() {
    this.coreMat = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uEnergy: { value: 0 },
        uOct: { value: 4 },
        uZero: { value: 0 },
        uViolet: { value: VIOLET.clone() },
        uWhite: { value: WHITE.clone() },
      },
      vertexShader: /* glsl */ `
        varying vec3 vNormal;
        varying vec3 vView;
        varying vec3 vPos;
        void main(){
          vPos = position;
          vec4 mv = modelViewMatrix * vec4(position,1.0);
          vView = normalize(-mv.xyz);
          vNormal = normalize(normalMatrix * normal);
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: /* glsl */ `
        uniform float uTime;
        uniform float uEnergy;
        uniform vec3 uViolet;
        uniform vec3 uWhite;
        varying vec3 vNormal;
        varying vec3 vView;
        varying vec3 vPos;
        ${glslNoise}
        void main(){
          vec3 n = normalize(vNormal);
          float facing = abs(dot(n, normalize(vView)));
          float fres = pow(1.0 - facing, 2.2);
          vec3 p = normalize(vPos) * 2.5;
          float swirl = fbm(p + vec3(uTime*0.35, -uTime*0.22, uTime*0.18));
          float filaments = smoothstep(0.15, 0.6, abs(swirl));
          float core = pow(facing, 3.0);
          vec3 col = mix(uViolet, uWhite, clamp(core*1.2 + filaments*0.35, 0.0, 1.0));
          col += uViolet * fres * 1.6;
          float a = (core * 1.4 + fres * 0.9 + filaments * 0.4) * uEnergy;
          gl_FragColor = vec4(col * a * 2.2, a);
        }`,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.core = new THREE.Mesh(new THREE.SphereGeometry(1, 64, 48), this.coreMat);
    this.core.scale.setScalar(0.0001);
    this.group.add(this.core);
  }

  _buildHalo() {
    this.halo = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: createGlowSprite('rgba(255,250,255,1)', 'rgba(140,90,255,0)'),
        color: 0xd9c4ff,
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        depthTest: false,
        opacity: 0,
      })
    );
    this.halo.renderOrder = 10;
    this.group.add(this.halo);
  }

  _buildWave() {
    this.waveMat = new THREE.ShaderMaterial({
      uniforms: { uProgress: { value: 0 }, uAlpha: { value: 0 }, uColor: { value: new THREE.Color(0xc7a6ff) } },
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
      fragmentShader: /* glsl */ `
        uniform float uProgress;
        uniform float uAlpha;
        uniform vec3 uColor;
        varying vec2 vUv;
        void main(){
          float d = length(vUv - 0.5) * 2.0;
          float r = uProgress;
          float w = mix(0.012, 0.07, uProgress);
          float ring = smoothstep(r - w, r, d) * (1.0 - smoothstep(r, r + w * 0.35, d));
          float inner = (1.0 - smoothstep(0.0, r, d)) * 0.05 * (1.0 - uProgress);
          float a = (ring + inner) * uAlpha;
          gl_FragColor = vec4(mix(uColor, vec3(1.0), ring*0.5) * a * 0.9, a);
        }`,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      depthTest: false,
    });
    this.wave = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), this.waveMat);
    this.wave.scale.setScalar(0.5);
    this.wave.renderOrder = 9;
    this.group.add(this.wave);

    this.wave2Mat = this.waveMat.clone();
    this.wave2Mat.uniforms.uColor.value = new THREE.Color(0xe4dcff);
    this.wave2 = new THREE.Mesh(this.wave.geometry, this.wave2Mat);
    this.wave2.scale.setScalar(0.32);
    this.wave2.renderOrder = 9;
    this.group.add(this.wave2);
  }

  _buildParticles() {
    const count = 2600;
    this.pCount = count;
    const pos = new Float32Array(count * 3);
    const life = new Float32Array(count);
    const size = new Float32Array(count);
    this.pVel = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      size[i] = 0.25 + Math.pow(Math.random(), 3.0) * 1.6;
      life[i] = 0;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('aLife', new THREE.BufferAttribute(life, 1));
    g.setAttribute('aSize', new THREE.BufferAttribute(size, 1));

    this.pMat = new THREE.ShaderMaterial({
      uniforms: {
        uPixelRatio: { value: Math.min(window.devicePixelRatio, 2) },
        uTex: { value: createGlowSprite('rgba(255,255,255,1)', 'rgba(170,120,255,0)', 64) },
      },
      vertexShader: /* glsl */ `
        attribute float aLife;
        attribute float aSize;
        uniform float uPixelRatio;
        varying float vLife;
        void main(){
          vLife = aLife;
          vec4 mv = modelViewMatrix * vec4(position,1.0);
          gl_Position = projectionMatrix * mv;
          gl_PointSize = aSize * 1.5 * uPixelRatio * (1.0 / max(-mv.z, 0.05));
        }`,
      fragmentShader: /* glsl */ `
        uniform sampler2D uTex;
        varying float vLife;
        void main(){
          vec4 t = texture2D(uTex, gl_PointCoord);
          vec3 col = mix(vec3(0.62,0.44,1.0), vec3(1.0), smoothstep(0.6,1.0,vLife));
          float a = t.a * smoothstep(0.0, 0.25, vLife);
          gl_FragColor = vec4(col * a * 0.85, a);
        }`,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.particles = new THREE.Points(g, this.pMat);
    this.particles.frustumCulled = false;
    this.group.add(this.particles);
  }

  _buildFlare() {
    // soft purple lens flare: a wide glow, a horizontal anamorphic streak,
    // and a few ghosts placed along the optical axis toward the lower-right.
    this.flare = new THREE.Group();
    this.flare.renderOrder = 11;
    const glowTex = createGlowSprite('rgba(220,190,255,1)', 'rgba(120,70,255,0)');
    const make = (scaleX, scaleY, color, opacity) => {
      const s = new THREE.Sprite(
        new THREE.SpriteMaterial({
          map: glowTex,
          color,
          transparent: true,
          opacity: 0,
          blending: THREE.AdditiveBlending,
          depthTest: false,
          depthWrite: false,
        })
      );
      s.scale.set(scaleX, scaleY, 1);
      s.userData.baseOpacity = opacity;
      s.renderOrder = 11;
      return s;
    };
    this.flareParts = [
      make(0.045, 0.045, 0xa47bff, 0.25), // broad glow
      make(0.7, 0.006, 0xd9c8ff, 0.55), // anamorphic streak
      make(0.35, 0.002, 0xffffff, 0.5), // thin core streak
    ];
    this.flareParts.forEach((p) => this.flare.add(p));

    // ghosts (offset along a fixed axis, like real lens reflections)
    const axis = new THREE.Vector3(0.25, -0.15, 0);
    [
      [0.22, 0.05, 0x7f5cff, 0.25],
      [0.38, 0.11, 0xb59bff, 0.15],
      [-0.18, 0.035, 0x9a7bff, 0.2],
    ].forEach(([d, size, color, op]) => {
      const g = make(size, size, color, op);
      g.position.copy(axis).multiplyScalar(d);
      this.flare.add(g);
      this.flareParts.push(g);
    });
    this.group.add(this.flare);
  }

  /** Show the (still tiny) core and halo before contact, without the burst. */
  prime() {
    if (this.group.visible) return;
    this.particles.geometry.attributes.aLife.array.fill(0);
    this.particles.geometry.attributes.aLife.needsUpdate = true;
    this.group.visible = true;
  }

  /** Fire the particle burst (called at the moment of contact). */
  burst() {
    this.group.visible = true;
    const pos = this.particles.geometry.attributes.position.array;
    const life = this.particles.geometry.attributes.aLife.array;
    const v = new THREE.Vector3();
    for (let i = 0; i < this.pCount; i++) {
      v.randomDirection();
      // flatten slightly toward the screen plane so the burst reads well
      v.z *= 0.45;
      const speed = 0.02 + Math.pow(Math.random(), 2.0) * 0.3;
      this.pVel[i * 3] = v.x * speed;
      this.pVel[i * 3 + 1] = v.y * speed;
      this.pVel[i * 3 + 2] = v.z * speed;
      pos[i * 3] = pos[i * 3 + 1] = pos[i * 3 + 2] = 0;
      life[i] = 0.7 + Math.random() * 0.3;
    }
    this.particles.geometry.attributes.position.needsUpdate = true;
    this.particles.geometry.attributes.aLife.needsUpdate = true;
  }

  update(time, dt) {
    if (!this.group.visible) return;
    const s = this.state;

    this.coreMat.uniforms.uTime.value = time;
    this.coreMat.uniforms.uEnergy.value = s.energy;
    this.core.scale.setScalar(Math.max(s.core, 0.0001));
    this.core.rotation.y = time * 0.2;

    this.halo.material.opacity = Math.min(0.8, s.energy * 0.6);
    this.halo.scale.setScalar(0.006 + s.core * 4.0 + s.energy * 0.006);

    this.waveMat.uniforms.uProgress.value = s.wave;
    this.waveMat.uniforms.uAlpha.value = s.waveAlpha;
    this.wave2Mat.uniforms.uProgress.value = s.wave2;
    this.wave2Mat.uniforms.uAlpha.value = s.wave2Alpha;
    this.arcs.update(dt, s.arcs, this.tipA, this.tipB, this.origin);

    this.flareParts.forEach((p) => (p.material.opacity = p.userData.baseOpacity * s.flare));
    this.flare.children[1].scale.x = 0.7 + s.flare * 0.25 + Math.sin(time * 3.0) * 0.03;

    // particles: drift outward with drag, then float
    const pos = this.particles.geometry.attributes.position.array;
    const life = this.particles.geometry.attributes.aLife.array;
    const drag = Math.exp(-dt * 1.6);
    for (let i = 0; i < this.pCount; i++) {
      if (life[i] <= 0) continue;
      const k = i * 3;
      this.pVel[k] *= drag;
      this.pVel[k + 1] = this.pVel[k + 1] * drag + dt * 0.004; // gentle upward float
      this.pVel[k + 2] *= drag;
      pos[k] += this.pVel[k] * dt + Math.sin(time * 0.8 + i) * 0.00008;
      pos[k + 1] += this.pVel[k + 1] * dt;
      pos[k + 2] += this.pVel[k + 2] * dt;
      life[i] = Math.max(0, life[i] - dt * 0.12);
    }
    this.particles.geometry.attributes.position.needsUpdate = true;
    this.particles.geometry.attributes.aLife.needsUpdate = true;
  }
}
