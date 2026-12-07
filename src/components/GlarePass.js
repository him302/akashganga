import * as THREE from 'three';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';

/*
 * The full-screen glare, in screen space, at the very end of the post chain
 * (after tone mapping, so "white" really is white). Everything grows out of
 * one point: the exact screen position of the fingertip contact.
 *
 *   uPoint   A  a tiny, intensely bright white-violet centre (+ thin rays)
 *   uRadius  B-D  a circular front of light racing outward; 1 = the farthest
 *            screen corner, so it covers any aspect ratio. The front is
 *            violet-fringed, slightly ragged, and refracts the image behind it
 *   uWhite   how white the area inside the front is (D: ~0.98, E: held)
 *   uReveal  F  the white dissolves from the centre outward, along a soft,
 *            uneven edge that also refracts, uncovering the next world
 *   uEdge    the residual glow that lingers around the screen edges
 *   uPush    screen-space push-in of the revealed world (0.9 -> 1)
 *
 * The pass is only enabled during the transition, so it costs nothing outside it.
 */
export function createGlarePass() {
  const pass = new ShaderPass({
    uniforms: {
      tDiffuse: { value: null },
      uCenter: { value: new THREE.Vector2(0.5, 0.5) },
      uAspect: { value: window.innerWidth / window.innerHeight },
      uTime: { value: 0 },
      uPoint: { value: 0 },
      uRays: { value: 0 },
      uRadius: { value: 0 },
      uWhite: { value: 0 },
      uReveal: { value: 0 },
      uEdge: { value: 0 },
      uPush: { value: 1 },
    },
    vertexShader: /* glsl */ `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: /* glsl */ `
      uniform sampler2D tDiffuse;
      uniform vec2 uCenter;
      uniform float uAspect, uTime, uPoint, uRays, uRadius, uWhite, uReveal, uEdge, uPush;
      varying vec2 vUv;

      // smooth angular noise (periodic in the angle, so no seam)
      float ang(float a, float f, float t){
        return 0.5 + 0.5 * (sin(a * f + t) * 0.6 + sin(a * f * 2.3 - t * 1.3 + 1.7) * 0.4);
      }

      void main(){
        // distance from the contact point, in units of the farthest corner
        vec2 d = vUv - uCenter; d.x *= uAspect;
        vec2 c0 = vec2(uCenter.x * uAspect, uCenter.y), c1 = vec2((1.0 - uCenter.x) * uAspect, 1.0 - uCenter.y);
        float maxR = length(max(c0, c1));
        float r = length(d) / maxR;
        float a = atan(d.y, d.x);
        vec2 dir = length(d) > 1e-5 ? normalize(d) : vec2(0.0);

        // the expanding front: ragged with fine streaks, never a perfect disc
        float rag = ang(a, 7.0, uTime * 0.6) * 0.65 + ang(a, 23.0, -uTime) * 0.35;
        float R = uRadius * (1.0 + 0.06 * (rag - 0.5));
        float front = exp(-pow((r - R) / (0.025 + 0.06 * uRadius), 2.0)) * step(0.001, uRadius);

        // the reveal: white dissolving from the centre outward, uneven edge
        float rv = uReveal * 1.6 - 0.15;
        // unevenness grows with the opening, so it never starts as a spiky hole
        float wob = smoothstep(0.0, 0.6, r);
        float dn = r + wob * (0.09 * (ang(a, 5.0, 2.0 + uTime * 0.25) - 0.5) + 0.035 * (ang(a, 17.0, uTime * 0.4) - 0.5));
        float keep = uReveal > 0.0 ? smoothstep(rv - 0.16, rv + 0.03, dn) : 1.0;
        float rfront = uReveal > 0.0 && uReveal < 1.0 ? exp(-pow((dn - rv + 0.09) / 0.07, 2.0)) : 0.0;

        // refraction and chromatic split along both fronts
        float bend = front * 0.022 * (1.0 - uReveal) + rfront * 0.006;
        vec2 o = dir * bend; o.x /= uAspect;
        vec2 uv = uCenter + (vUv - uCenter) / uPush;   // push-in
        vec3 col;
        col.r = texture2D(tDiffuse, clamp(uv + o * 1.35, 0.001, 0.999)).r;
        col.g = texture2D(tDiffuse, clamp(uv + o, 0.001, 0.999)).g;
        col.b = texture2D(tDiffuse, clamp(uv + o * 0.65, 0.001, 0.999)).b;

        vec3 violet = vec3(0.74, 0.58, 1.0);
        vec3 white = vec3(0.985, 0.975, 1.0);

        // B-E: everything inside the front turns to light (white core, violet rim)
        float inside = 1.0 - smoothstep(R - 0.08 - 0.25 * R, R + 0.015, r);
        vec3 light = mix(violet, white, smoothstep(R * 0.98, R * 0.45, r) * 0.85 + 0.15 * uWhite);
        float cover = inside * uWhite * step(0.001, uRadius) * keep;
        // exposure-like: highlights blow out first and the image burns into light
        // (a plain mix would pass through a smoky grey on dark scenes)
        col = light - (light - col) * exp(-5.0 * clamp(cover, 0.0, 1.0)) * (1.0 - smoothstep(0.97, 1.0, cover));
        col += violet * front * 0.9 * uWhite * keep;
        col += mix(violet, white, 0.6) * rfront * 0.75 * (1.0 - uReveal * uReveal); // the light's thinning edge glows

        // A: the point of light, and thin rays shooting from it
        float core = exp(-pow(r / 0.006, 2.0)) * 2.0 + exp(-r * 22.0) * 0.55 + exp(-r * 6.0) * 0.12;
        col += mix(violet, white, exp(-r * 30.0)) * core * uPoint;
        float rays = pow(ang(a, 31.0, 0.0), 18.0) + 0.6 * pow(ang(a, 13.0, 2.4), 24.0);
        col += violet * rays * exp(-r * 4.5) * uRays * 0.5;

        // residual glow hugging the screen edges as the world settles in
        vec2 e = abs(vUv - 0.5) * 2.0;
        float edge = pow(max(e.x, e.y), 5.0) * 0.6 + pow(length(e) * 0.72, 6.0) * 0.4;
        col += mix(violet, white, 0.35) * edge * uEdge * 0.55;

        gl_FragColor = vec4(min(col, vec3(1.0)), 1.0);
      }`,
  });
  pass.enabled = false;
  return pass;
}
