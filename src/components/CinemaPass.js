import * as THREE from 'three';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';

/*
 * Film-camera post effects, driven per frame by the current world's
 * `cinema` settings (all optional, all default to off):
 *
 *   blur     radial motion blur toward the focus point (speed)
 *   dof      depth-of-field stand-in: the subject is kept in the focus point
 *            (the astronaut is framed there), so defocus grows with screen
 *            distance from it - a lens with a shallow plane of focus
 *   focus    focus point in UV (default centre)
 *   rays     volumetric light shafts radiating from `sun` (screen UV)
 *   flare    controlled lens ghosts + halo from the same light
 *   chroma   lateral chromatic aberration toward the frame edges
 *   bh, lens gravitational lensing around a black hole: bh = (u, v, radius)
 *            in screen space, lens = strength (light bends around the shadow)
 *   heat     heat haze: shimmering refraction along a plume that starts at
 *            heatPos and runs along heatDir (both screen UV)
 *   vignette, grain
 */
export const CINEMA_DEFAULTS = {
  blur: 0, dof: 0, focus: new THREE.Vector2(0.5, 0.5), rays: 0, flare: 0,
  sun: new THREE.Vector2(0.5, 0.5), sunVisible: 0, chroma: 0.0015, vignette: 0.28, grain: 0.035,
  bh: new THREE.Vector3(0.5, 0.5, 0), lens: 0,
  heat: 0, heatPos: new THREE.Vector2(0.5, 0.5), heatDir: new THREE.Vector2(0, -0.1),
};

export function createCinemaPass() {
  const pass = new ShaderPass({
    uniforms: {
      tDiffuse: { value: null },
      uAspect: { value: 1 },
      uTime: { value: 0 },
      uBlur: { value: 0 },
      uDof: { value: 0 },
      uFocus: { value: new THREE.Vector2(0.5, 0.5) },
      uRays: { value: 0 },
      uFlare: { value: 0 },
      uSun: { value: new THREE.Vector2(0.5, 0.5) },
      uSunVis: { value: 0 },
      uChroma: { value: 0.0015 },
      uVignette: { value: 0.28 },
      uGrain: { value: 0.035 },
      uBH: { value: new THREE.Vector3(0.5, 0.5, 0) },
      uLens: { value: 0 },
      uHeat: { value: 0 },
      uHeatPos: { value: new THREE.Vector2(0.5, 0.5) },
      uHeatDir: { value: new THREE.Vector2(0, -0.1) },
    },
    vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: /* glsl */ `
      uniform sampler2D tDiffuse;
      uniform float uAspect, uTime, uBlur, uDof, uRays, uFlare, uSunVis, uChroma, uVignette, uGrain;
      uniform vec2 uFocus, uSun;
      uniform vec3 uBH; uniform float uLens;
      uniform float uHeat; uniform vec2 uHeatPos, uHeatDir;
      varying vec2 vUv;
      float h12(vec2 p){ vec3 p3 = fract(vec3(p.xyx) * .1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
      vec3 bright(vec2 uv){ vec3 c = texture2D(tDiffuse, clamp(uv, 0.0, 1.0)).rgb; return min(max(c - 1.0, 0.0), vec3(1.2)); }

      void main(){
        vec2 uv = vUv;
        // ---- gravitational lensing: light grazing the black hole is bent around it ----
        if (uLens > 0.0 && uBH.z > 0.0) {
          vec2 d = (uv - uBH.xy) * vec2(uAspect, 1.0);
          float r = max(length(d), 1e-4);
          float rs = uBH.z;
          float bend = uLens * rs * rs / r * smoothstep(rs * 0.9, rs * 1.6, r) * exp(-r / (rs * 9.0));
          uv -= (d / r) * bend / vec2(uAspect, 1.0);
        }
        // ---- heat haze behind the exhaust: hot air bends the light ----
        if (uHeat > 0.0) {
          vec2 ax = uHeatDir * vec2(uAspect, 1.0);
          float L = max(length(ax), 1e-3);
          vec2 dir = ax / L;
          vec2 q = (uv - uHeatPos) * vec2(uAspect, 1.0);
          float a = dot(q, dir) / L;                       // 0 at the nozzles -> 1 down the plume
          float w = abs(dot(q, vec2(-dir.y, dir.x)));
          float width = L * (0.12 + 0.3 * clamp(a, 0.0, 2.0));
          float m = smoothstep(-0.05, 0.12, a) * (1.0 - smoothstep(1.2, 2.4, a)) * (1.0 - smoothstep(0.4, 1.0, w / width));
          vec2 sp = vec2(a * 9.0 - uTime * 7.0, w / L * 14.0);
          vec2 off = vec2(sin(sp.x * 3.1 + sp.y) + sin(sp.x * 5.7 - sp.y * 2.3), cos(sp.x * 2.3 - sp.y * 1.7) + sin(sp.x * 6.1 + sp.y * 0.7)) * 0.5;
          uv += off * m * uHeat * 0.0045;
        }
        vec2 toF = uv - uFocus;
        float df = length(toF * vec2(uAspect, 1.0));
        float jit = h12(gl_FragCoord.xy + uTime);

        // ---- lens: chromatic aberration grows toward the edges ----
        vec2 ca = (uv - 0.5) * uChroma * dot(uv - 0.5, uv - 0.5) * 4.0;
        vec3 col = vec3(texture2D(tDiffuse, uv + ca).r, texture2D(tDiffuse, uv).g, texture2D(tDiffuse, uv - ca).b);

        // ---- depth of field (subject in the focus point stays sharp) ----
        if (uDof > 0.0) {
          float r = uDof * smoothstep(0.12, 0.75, df) * 0.012;
          vec3 acc = col;
          float ang = jit * 6.2831;
          for (int i = 0; i < 8; i++) {
            float a = ang + float(i) * 2.39996;
            float rr = r * sqrt((float(i) + 0.5) / 8.0);
            acc += texture2D(tDiffuse, uv + vec2(cos(a) / uAspect, sin(a)) * rr).rgb;
          }
          col = acc / 9.0;
        }

        // ---- radial motion blur (speed) ----
        if (uBlur > 0.0) {
          float s = uBlur * smoothstep(0.08, 0.6, df) * 0.06;
          vec3 acc = col;
          for (int i = 1; i < 9; i++) {
            float t = (float(i) + jit) / 9.0;
            acc += texture2D(tDiffuse, uv - toF * s * t).rgb;
          }
          col = acc / 9.0;
        }

        // ---- volumetric light shafts from the light source ----
        if (uRays > 0.0 && uSunVis > 0.0) {
          vec2 d = (uv - uSun) / 28.0;
          vec2 p = uv - d * jit;
          float decay = 1.0;
          vec3 acc = vec3(0.0);
          for (int i = 0; i < 28; i++) {
            p -= d;
            acc += bright(p) * decay;
            decay *= 0.955;
          }
          col += acc / 28.0 * uRays * uSunVis * 1.1;
        }

        // ---- controlled lens flare: a few ghosts and a faint halo ----
        if (uFlare > 0.0 && uSunVis > 0.0) {
          vec2 axis = vec2(0.5) - uSun;
          vec3 g = vec3(0.0);
          g += bright(uSun + axis * 0.6) * vec3(0.5, 0.7, 1.0);
          g += bright(uSun + axis * 1.3) * vec3(1.0, 0.7, 0.4);
          g += bright(uSun + axis * 1.75) * vec3(0.6, 1.0, 0.8);
          g += bright(uSun + axis * 2.2) * vec3(0.8, 0.6, 1.0);
          float hq = (length((uv - uSun) * vec2(uAspect, 1.0)) - 0.32) / 0.03; float halo = exp(-hq * hq);
          col += (g * 0.35 + vec3(0.6, 0.7, 1.0) * halo * 0.05) * uFlare * uSunVis;
        }

        // ---- film ----
        vec2 v = (uv - 0.5) * vec2(uAspect, 1.0);
        col *= 1.0 - uVignette * smoothstep(0.35, 1.1, length(v));
        col += (h12(uv * 1931.0 + fract(uTime * 7.0)) - 0.5) * uGrain * (0.25 + 0.75 * (1.0 - min(dot(col, vec3(0.333)), 1.0)));
        gl_FragColor = vec4(col, 1.0);
      }`,
  });
  return pass;
}

/** Push a world's cinema settings (or defaults) into the pass. */
export function applyCinema(pass, cinema, time, aspect) {
  const c = { ...CINEMA_DEFAULTS, ...(cinema || {}) };
  const u = pass.uniforms;
  u.uTime.value = time;
  u.uAspect.value = aspect;
  u.uBlur.value = c.blur;
  u.uDof.value = c.dof;
  u.uFocus.value.copy(c.focus);
  u.uRays.value = c.rays;
  u.uFlare.value = c.flare;
  u.uSun.value.copy(c.sun);
  u.uSunVis.value = c.sunVisible;
  u.uChroma.value = c.chroma;
  u.uVignette.value = c.vignette;
  u.uGrain.value = c.grain;
  u.uBH.value.copy(c.bh);
  u.uLens.value = c.lens;
  u.uHeat.value = c.heat;
  u.uHeatPos.value.copy(c.heatPos);
  u.uHeatDir.value.copy(c.heatDir);
}
