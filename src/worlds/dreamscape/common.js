import * as THREE from 'three';

// shared look of the Dreamscape world
export const SUN_DIR = new THREE.Vector3(-0.32, 0.3, -1).normalize();
export const MOON_DIR = new THREE.Vector3(0.45, 0.42, -1).normalize();
export const FOG_COLOR = new THREE.Color(0xc6dbee);
export const FOG_DENSITY = 0.0003;
export const SUN_COL = 'vec3(1.0, 0.95, 0.84)';
export const SKY_COL = 'vec3(0.42, 0.58, 0.82)';

// fog, the same curve everywhere so the custom shaders blend with the PBR ones
export const FOG_GLSL = /* glsl */ `
  vec3 applyFog(vec3 col, vec3 w){
    float d = length(w - cameraPosition);
    return mix(col, uFogColor, 1.0 - exp(-pow(d * uFogDensity, 2.0)));
  }`;

// cheap value noise for the GPU (no uniforms needed)
export const VNOISE_GLSL = /* glsl */ `
  float vh(vec2 p){ vec3 p3 = fract(vec3(p.xyx) * .1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
  float vn(vec2 p){ vec2 i = floor(p), f = fract(p); vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(mix(vh(i), vh(i + vec2(1, 0)), u.x), mix(vh(i + vec2(0, 1)), vh(i + vec2(1, 1)), u.x), u.y); }
  float vfbm(vec2 p){ float s = 0.0, a = 0.5; for (int i = 0; i < 5; i++){ s += a * vn(p); p = p * 2.03 + 17.1; a *= 0.5; } return s; }`;

/** Small deterministic RNG so the scenery is the same every visit. */
export function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const ss = THREE.MathUtils.smoothstep;
