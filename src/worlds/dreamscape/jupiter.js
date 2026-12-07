import * as THREE from 'three';
import { glslNoiseDyn } from '../../utils/noise.js';
import { SUN_DIR } from './common.js';

/*
 * Jupiter, the giant planet this moon circles: cream and rust cloud belts,
 * turbulent edges, the Great Red Spot, lit from the side as a thick
 * crescent. It rides with the camera like the sky (always far away), black
 * space around it from orbit, fading into the blue in daylight.
 */
// behind him as seen from orbit (on his far side from the camera), lit full by the sun
export const JUPITER_DIR = new THREE.Vector3(0.62, 0.2, 0.86).normalize();
const DIST = 13500;
const RADIUS = 2300;

export function buildJupiter() {
  const U = { uSun: { value: SUN_DIR }, uDay: { value: 1 }, uTime: { value: 0 }, uOct: { value: 5 }, uZero: { value: 0 } };
  const mesh = new THREE.Mesh(
    new THREE.SphereGeometry(RADIUS, 128, 96),
    new THREE.ShaderMaterial({
      uniforms: U,
      transparent: true,
      depthWrite: false,
      fog: false,
      vertexShader: /* glsl */ `
        varying vec3 vP; varying vec3 vN;
        void main(){ vP = position / ${RADIUS.toFixed(1)}; vN = normalize(mat3(modelMatrix) * normal); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
      fragmentShader: /* glsl */ `
        uniform vec3 uSun; uniform float uDay, uTime;
        varying vec3 vP; varying vec3 vN;
        ${glslNoiseDyn}
        void main(){
          vec3 p = normalize(vP);
          // the planet's axis is tilted a little toward us
          float lat = p.y * 0.97 + p.z * 0.24;
          float lon = atan(p.z, p.x);
          // turbulence drags the belts sideways into swirls
          float w = fbm(vec3(lon * 2.0, lat * 9.0, uTime * 0.01)) * 0.06 + fbm(vec3(lon * 7.0, lat * 30.0, 3.0)) * 0.015;
          float y = lat + w;
          float bands = sin(y * 34.0) * 0.5 + 0.5;
          float belts = sin(y * 13.0 + 1.3) * 0.5 + 0.5;
          vec3 zone = vec3(0.93, 0.88, 0.78);  // pale zones
          vec3 belt = vec3(0.66, 0.43, 0.27);  // rust belts
          vec3 col = mix(zone, belt, smoothstep(0.35, 0.75, belts) * 0.85);
          col = mix(col, col * vec3(0.86, 0.8, 0.74), bands * 0.4);
          col = mix(col, vec3(0.78, 0.74, 0.7), smoothstep(0.75, 0.95, abs(lat)));  // greyer poles
          // the Great Red Spot
          vec2 gs = vec2((lon - 0.55) * 1.0, (lat + 0.36) * 2.6);
          float spot = exp(-dot(gs, gs) * 60.0);
          col = mix(col, vec3(0.75, 0.32, 0.2), spot * 0.85);
          col = mix(col, vec3(0.95, 0.88, 0.8), exp(-dot(gs, gs) * 22.0) * (1.0 - spot) * 0.35);
          // lighting: a thick crescent, soft terminator, limb darkening
          vec3 N = normalize(vN);
          float ndl = dot(N, uSun);
          float lit = smoothstep(-0.12, 0.45, ndl);
          vec3 V = vec3(0.0, 0.0, 1.0);
          col *= lit * 1.25 + 0.015;
          // daylight: the sky sits in front of it, the dark side vanishes
          float a = mix(1.0, 0.1 + 0.75 * lit, uDay);
          gl_FragColor = vec4(col, a);
        }`,
    })
  );
  mesh.renderOrder = -94;
  mesh.frustumCulled = false;
  mesh.userData.uniforms = U;
  mesh.userData.place = (camPos) => mesh.position.copy(camPos).addScaledVector(JUPITER_DIR, DIST);
  return mesh;
}
