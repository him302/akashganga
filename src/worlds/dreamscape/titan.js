import * as THREE from 'three';
import { glslNoiseDyn } from '../../utils/noise.js';
import { SUN_DIR } from './common.js';

/*
 * Titan seen from space: an Earth-like moon (oceans, continents, island
 * chains, clouds, a blue atmosphere) that the astronaut falls toward. It is
 * a real sphere under the valley: the landing spot sits on its top, so the
 * terrain takes over seamlessly as he comes down through the atmosphere.
 */
export const TITAN_R = 50000; // scaled down so its curve and limb read from the fall

export function buildTitan(top) {
  const group = new THREE.Group();
  const center = new THREE.Vector3(top.x, top.y - TITAN_R, top.z);
  const U = {
    uSun: { value: SUN_DIR },
    uCenter: { value: center },
    uHome: { value: new THREE.Vector3(0, 1, 0) }, // direction of the landing spot from the centre
    uFade: { value: 1 },
    uOct: { value: 5 },
    uZero: { value: 0 },
  };
  const globe = new THREE.Mesh(
    new THREE.SphereGeometry(TITAN_R, 256, 128),
    new THREE.ShaderMaterial({
      uniforms: U,
      transparent: true,
      fog: false,
      vertexShader: /* glsl */ `
        varying vec3 vW; varying vec3 vN;
        void main(){ vN = normalize(mat3(modelMatrix) * normal); vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`,
      fragmentShader: /* glsl */ `
        uniform vec3 uSun, uCenter, uHome; uniform float uFade;
        varying vec3 vW; varying vec3 vN;
        ${glslNoiseDyn}
        void main(){
          vec3 N = normalize(vN);
          vec3 s = normalize(vW - uCenter);          // position on the unit sphere
          vec3 V = normalize(cameraPosition - vW);
          // continents, oceans and island chains
          vec3 q = s * 3.2;
          float c = fbm(q) * 0.8 + fbm(q * 3.1 + 11.0) * 0.28 - 0.03;
          c += fbm(q * 10.0 + 5.0) * 0.16 * smoothstep(-0.2, -0.02, c);
          float home = dot(s, uHome);                // 1 at the landing spot
          c = max(c, 0.24 * smoothstep(0.9982, 0.9996, home + fbm(q * 40.0) * 0.0009)); // the valley's land, with a ragged coast
          float land = smoothstep(0.0, 0.012, c);
          float shallow = smoothstep(-0.13, 0.0, c) * (1.0 - land);
          float veg = fbm(q * 5.0 + 3.0) * 0.5 + 0.5;
          float dry = smoothstep(0.08, 0.35, fbm(q * 1.6 + 21.0));
          vec3 ground = mix(vec3(0.05, 0.13, 0.035), vec3(0.18, 0.22, 0.07), veg);
          ground = mix(ground, vec3(0.46, 0.36, 0.2), dry * 0.8);
          ground = mix(ground, vec3(0.22, 0.2, 0.18), smoothstep(0.28, 0.4, c));
          ground = mix(ground, vec3(0.85, 0.87, 0.9), smoothstep(0.42, 0.5, c));
          // the valley's own forests around the landing spot, so the terrain blends in
          ground = mix(ground, vec3(0.05, 0.12, 0.04) * (0.8 + 0.4 * veg), smoothstep(0.9975, 0.9998, home));
          vec3 sea = mix(vec3(0.005, 0.03, 0.1), vec3(0.03, 0.24, 0.3), shallow * shallow);
          vec3 alb = mix(sea, ground, land);
          // weather: swirls of cloud, thinner over the landing valley
          float cl = smoothstep(0.58, 0.85, fbm(q * 2.4 + vec3(4.0, 0.0, 9.0) + fbm(q * 6.0) * 0.4) * 0.5 + 0.5);
          cl *= 1.0 - 0.8 * smoothstep(0.995, 0.9995, home);
          alb = mix(alb, vec3(0.92, 0.93, 0.95), cl * 0.9);
          float ndl = dot(N, uSun);
          float day = smoothstep(-0.08, 0.3, ndl);
          vec3 col = alb * (day * 1.6 + 0.01);
          // sun glint on the oceans
          vec3 H = normalize(uSun + V);
          col += vec3(1.0, 0.9, 0.75) * pow(max(dot(N, H), 0.0), 160.0) * (1.0 - land) * (1.0 - cl) * day * 1.2;
          // blue atmosphere, thickest toward the limb
          float rim = pow(1.0 - max(dot(N, V), 0.0), 3.0);
          col = mix(col, vec3(0.35, 0.6, 1.0) * (0.1 + day), rim * 0.65);
          gl_FragColor = vec4(col, uFade);
        }`,
    })
  );
  globe.position.copy(center);
  globe.renderOrder = -85;
  globe.frustumCulled = false;
  // the glowing shell of air around the limb
  const shell = new THREE.Mesh(
    new THREE.SphereGeometry(TITAN_R * 1.025, 128, 64),
    new THREE.ShaderMaterial({
      uniforms: U,
      transparent: true,
      depthWrite: false,
      side: THREE.BackSide,
      blending: THREE.AdditiveBlending,
      fog: false,
      vertexShader: /* glsl */ `
        varying vec3 vW; varying vec3 vN;
        void main(){ vN = normalize(mat3(modelMatrix) * normal); vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`,
      fragmentShader: /* glsl */ `
        uniform vec3 uSun; uniform float uFade;
        varying vec3 vW; varying vec3 vN;
        void main(){
          vec3 N = -normalize(vN);
          vec3 V = normalize(cameraPosition - vW);
          float f = pow(1.0 - abs(dot(N, V)), 4.0);
          float day = smoothstep(-0.3, 0.4, dot(N, uSun));
          gl_FragColor = vec4(vec3(0.3, 0.55, 1.0) * f * (0.15 + 1.4 * day) * uFade, 1.0);
        }`,
    })
  );
  shell.position.copy(center);
  shell.renderOrder = -84;
  shell.frustumCulled = false;
  group.add(globe, shell);
  group.userData.uniforms = U;
  return group;
}
