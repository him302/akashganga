import * as THREE from 'three';
import { glslNoise } from '../utils/noise.js';

/*
 * The giant glowing violet planet. Its palette intentionally matches the
 * energy sphere born from the fingertip contact, so the core of the loading
 * sequence visually "becomes" this planet during the transition.
 */
export class Planet {
  constructor({ radius = 150, position = new THREE.Vector3(), lightDir = new THREE.Vector3(1, 0.3, 0.6) } = {}) {
    this.radius = radius;
    this.group = new THREE.Group();
    this.group.position.copy(position);

    this.uniforms = {
      uTime: { value: 0 },
      uLightDir: { value: lightDir.clone().normalize() },
      uGlow: { value: 1 },
    };

    // ---- surface ----
    const surface = new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      vertexShader: /* glsl */ `
        varying vec3 vObj;
        varying vec3 vNormalW;
        varying vec3 vViewW;
        void main(){
          vObj = normalize(position);
          vec4 wp = modelMatrix * vec4(position,1.0);
          vNormalW = normalize(mat3(modelMatrix) * normal);
          vViewW = normalize(cameraPosition - wp.xyz);
          gl_Position = projectionMatrix * viewMatrix * wp;
        }`,
      fragmentShader: /* glsl */ `
        uniform float uTime;
        uniform vec3 uLightDir;
        uniform float uGlow;
        varying vec3 vObj;
        varying vec3 vNormalW;
        varying vec3 vViewW;
        ${glslNoise}
        void main(){
          vec3 p = vObj;
          // latitudinal gas bands, warped by turbulence
          float warp = fbm(p * 3.0 + vec3(0.0, 0.0, uTime * 0.01));
          float bands = sin(p.y * 14.0 + warp * 3.2);
          float fine = fbm(vec3(p.x * 2.0, p.y * 30.0, p.z * 2.0) + warp);
          // a large storm vortex
          vec3 stormC = normalize(vec3(0.55, -0.2, 0.8));
          float sd = distance(p, stormC);
          float storm = smoothstep(0.28, 0.0, sd);
          float swirl = fbm(p * 8.0 + vec3(sd * 10.0 - uTime * 0.05));

          vec3 deep = vec3(0.10, 0.03, 0.26);
          vec3 violet = vec3(0.45, 0.25, 0.95);
          vec3 lavender = vec3(0.86, 0.78, 1.0);
          vec3 magenta = vec3(0.75, 0.25, 0.85);

          vec3 col = mix(deep, violet, smoothstep(-1.0, 1.0, bands));
          col = mix(col, lavender, smoothstep(0.25, 0.7, fine) * 0.55);
          col = mix(col, magenta, smoothstep(0.2, 0.6, warp) * 0.25);
          col = mix(col, lavender * 1.1, storm * (0.5 + 0.5 * swirl));

          vec3 n = normalize(vNormalW);
          float ndl = dot(n, normalize(uLightDir));
          float day = smoothstep(-0.25, 0.6, ndl);
          float fres = pow(1.0 - max(dot(n, normalize(vViewW)), 0.0), 3.0);

          // self-luminous glow so it reads as a "glowing" world, plus lit side
          vec3 emissive = col * 0.12 * uGlow;
          vec3 lit = col * day * 0.9;
          vec3 rim = vec3(0.75, 0.55, 1.0) * fres * 1.0 * uGlow;
          gl_FragColor = vec4(lit + emissive + rim, 1.0);
        }`,
    });
    this.surface = new THREE.Mesh(new THREE.SphereGeometry(radius, 128, 96), surface);
    this.surface.rotation.z = 0.25;
    this.group.add(this.surface);

    // ---- atmosphere (back-face fresnel shell) ----
    const atmo = new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      vertexShader: /* glsl */ `
        varying vec3 vNormalW;
        varying vec3 vViewW;
        void main(){
          vec4 wp = modelMatrix * vec4(position,1.0);
          vNormalW = normalize(mat3(modelMatrix) * normal);
          vViewW = normalize(cameraPosition - wp.xyz);
          gl_Position = projectionMatrix * viewMatrix * wp;
        }`,
      fragmentShader: /* glsl */ `
        uniform vec3 uLightDir;
        uniform float uGlow;
        varying vec3 vNormalW;
        varying vec3 vViewW;
        void main(){
          vec3 n = normalize(vNormalW);
          float d = dot(n, normalize(vViewW));
          float i = pow(clamp(0.62 + d, 0.0, 1.0), 4.0);
          float sun = 0.55 + 0.45 * smoothstep(-0.4, 0.8, dot(-n, normalize(uLightDir)));
          vec3 c = vec3(0.62, 0.45, 1.0) * i * 1.25 * sun * uGlow;
          gl_FragColor = vec4(c, i);
        }`,
      side: THREE.BackSide,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.atmosphere = new THREE.Mesh(new THREE.SphereGeometry(radius * 1.12, 96, 64), atmo);
    this.group.add(this.atmosphere);

    // ---- faint ring system ----
    const ringMat = new THREE.ShaderMaterial({
      uniforms: { uInner: { value: radius * 1.35 }, uOuter: { value: radius * 2.1 } },
      vertexShader: /* glsl */ `
        varying vec3 vPos;
        void main(){ vPos = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
      fragmentShader: /* glsl */ `
        uniform float uInner;
        uniform float uOuter;
        varying vec3 vPos;
        float h(float x){ return fract(sin(x*127.1)*43758.5453); }
        void main(){
          float r = length(vPos.xy);
          float t = (r - uInner) / (uOuter - uInner);
          if (t < 0.0 || t > 1.0) discard;
          float bands = 0.5 + 0.5 * sin(t * 90.0) * sin(t * 23.0 + 1.3);
          float gaps = smoothstep(0.0, 0.05, abs(t - 0.62));
          float edge = smoothstep(0.0, 0.08, t) * smoothstep(1.0, 0.85, t);
          float a = bands * gaps * edge * 0.12;
          gl_FragColor = vec4(vec3(0.78, 0.68, 1.0) * a, a);
        }`,
      side: THREE.DoubleSide,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.ring = new THREE.Mesh(new THREE.RingGeometry(radius * 1.35, radius * 2.1, 160, 1), ringMat);
    this.ring.rotation.set(-Math.PI / 2 + 0.32, 0.1, 0.35);
    this.group.add(this.ring);
  }

  update(time) {
    this.uniforms.uTime.value = time;
    this.surface.rotation.y = time * 0.004;
  }
}
