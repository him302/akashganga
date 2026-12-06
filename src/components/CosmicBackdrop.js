import * as THREE from 'three';
import { glslNoiseDyn } from '../utils/noise.js';

/*
 * Background of the contact scene: deep-black space, distant stars, faint
 * nebula clouds, and a black-hole-like energy tunnel centred behind the
 * contact point (radial light streaks + swirling gravitational falloff).
 * `intensity` is animated: subtle while the hands approach, flaring at contact.
 */
export class CosmicBackdrop {
  constructor(camera, center) {
    this.group = new THREE.Group();
    this.uniforms = {
      uTime: { value: 0 },
      uIntensity: { value: 0.35 },
      uAspect: { value: window.innerWidth / window.innerHeight },
      uOct: { value: 4 },
      uZero: { value: 0 },
    };

    // a screen-filling quad far behind the hands (follows the camera framing)
    const dist = 14;
    const h = 2 * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) * dist * 1.25;
    const plane = new THREE.Mesh(
      new THREE.PlaneGeometry(h * 3, h * 1.6),
      new THREE.ShaderMaterial({
        uniforms: this.uniforms,
        vertexShader: /* glsl */ `
          varying vec2 vP;
          void main(){ vP = position.xy; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
        fragmentShader: /* glsl */ `
          uniform float uTime;
          uniform float uIntensity;
          varying vec2 vP;
          ${glslNoiseDyn}
          void main(){
            vec2 p = vP / 6.0;
            float r = length(p);
            float a = atan(p.y, p.x);
            // gravitational swirl: angle twists more strongly near the core
            float tw = a + 0.22 / (r + 0.2) + uTime * 0.02;

            // faint nebula clouds
            float neb = fbm(vec3(p * 1.3, 2.0) + vec3(0.0, 0.0, uTime * 0.01));
            float neb2 = fbm(vec3(p * 3.1 + 7.0, 4.0));
            vec3 col = vec3(0.0);
            col += vec3(0.05, 0.07, 0.14) * smoothstep(0.0, 0.8, neb) * 0.55;
            col += vec3(0.12, 0.06, 0.16) * smoothstep(0.2, 0.9, neb * neb2 * 2.0) * 0.4;

            // radial light streaks converging on the tunnel core
            float s = 0.0;
            for (int k = 0; k < 2 + uZero; k++){
              float fk = float(k);
              float n = snoise(vec3(cos(tw) * (8.0 + fk * 14.0), sin(tw) * (8.0 + fk * 14.0), fk * 3.0 + uTime * 0.05));
              s += pow(max(n, 0.0), 3.0) * (1.0 - fk * 0.4);
            }
            float fall = exp(-r * 1.6) * smoothstep(0.06, 0.3, r);
            float core = exp(-r * r * 140.0);
            float ring = exp(-pow((r - 0.16) / 0.05, 2.0)) * 0.35;
            vec3 streakCol = mix(vec3(0.55, 0.62, 1.0), vec3(0.85, 0.75, 1.0), core);
            col += streakCol * (s * fall * 0.6 + core * 0.3 + ring) * uIntensity;

            gl_FragColor = vec4(col, 1.0);
          }`,
        depthWrite: false,
        fog: false,
      })
    );
    plane.position.copy(center).setZ(center.z - dist);
    plane.renderOrder = -10;
    this.group.add(plane);

    // distant stars (varied sizes, a few bright ones)
    const count = 2600;
    const pos = new Float32Array(count * 3);
    const size = new Float32Array(count);
    for (let i = 0; i < count; i++) {
      pos.set([(Math.random() - 0.5) * 40, (Math.random() - 0.5) * 26, -6 - Math.random() * 10], i * 3);
      size[i] = Math.pow(Math.random(), 8) * 7 + 0.7;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('aSize', new THREE.BufferAttribute(size, 1));
    this.stars = new THREE.Points(
      g,
      new THREE.ShaderMaterial({
        uniforms: { uTime: this.uniforms.uTime, uPR: { value: Math.min(window.devicePixelRatio, 2) } },
        vertexShader: /* glsl */ `
          attribute float aSize;
          uniform float uTime; uniform float uPR;
          varying float vTw;
          void main(){
            vTw = 0.6 + 0.4 * sin(uTime * (0.8 + fract(position.x * 3.7) * 2.5) + position.y * 5.0);
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
            gl_PointSize = aSize * uPR;
          }`,
        fragmentShader: /* glsl */ `
          varying float vTw;
          void main(){
            float d = length(gl_PointCoord - 0.5);
            float a = smoothstep(0.5, 0.0, d);
            gl_FragColor = vec4(vec3(0.85, 0.9, 1.0) * a * vTw, a);
          }`,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      })
    );
    this.stars.renderOrder = -9;
    this.group.add(this.stars);
  }

  update(time) {
    this.uniforms.uTime.value = time;
  }
}
