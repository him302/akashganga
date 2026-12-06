import * as THREE from 'three';
import { Pass, FullScreenQuad } from 'three/examples/jsm/postprocessing/Pass.js';

/*
 * First pass of the post chain. Renders the active world - or, while the
 * journey crosses from one world to the next, renders BOTH worlds into
 * off-screen targets and composites them with a physically-motivated
 * transition instead of a plain cross-fade:
 *
 *   HYPERSPACE  the outgoing world is radially smeared into light (stars
 *               stretch into trails), a tunnel of streaks peaks, and the new
 *               world decelerates out of the same blur.
 *   DISSOLVE    the outgoing world breaks apart along a noise front into
 *               glittering particles that scatter outward, revealing the next.
 */
export const TRANSITION = { HYPERSPACE: 0, DISSOLVE: 1 };

const fragment = /* glsl */ `
uniform sampler2D tA;
uniform sampler2D tB;
uniform float uK;
uniform float uTime;
uniform float uAspect;
uniform int uMode;
uniform int uZero;
varying vec2 vUv;

float hash(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float vnoise(vec2 p){
  vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1,0)), f.x), mix(hash(i + vec2(0,1)), hash(i + vec2(1,1)), f.x), f.y);
}
float fbm(vec2 p){ float s = 0.0, a = 0.5; for (int i = 0; i < 5 + uZero; i++){ s += a * vnoise(p); p *= 2.03; a *= 0.5; } return s; }

vec3 zoomBlur(sampler2D t, vec2 uv, float amt){
  vec3 acc = vec3(0.0); float w = 0.0;
  for (int i = 0; i < 20 + uZero; i++){
    float f = float(i) / 19.0;
    vec2 q = 0.5 + (uv - 0.5) * (1.0 - amt * f);
    float wi = 1.0 - f * 0.55;
    acc += texture2D(t, q).rgb * wi; w += wi;
  }
  return acc / w;
}

void main(){
  float k = uK;
  vec2 d = (vUv - 0.5) * vec2(uAspect, 1.0);
  float r = length(d);
  vec3 col;

  if (uMode == 0) {
    // ---------------- hyperspace ----------------
    float outA = smoothstep(0.0, 0.55, k);
    float inB = 1.0 - smoothstep(0.42, 1.0, k);
    vec3 a = zoomBlur(tA, vUv, outA * outA * 0.9) * (1.0 + outA * 1.2);
    vec3 b = zoomBlur(tB, vUv, inB * inB * 0.9) * (1.0 + inB * 0.8);
    float peak = 1.0 - abs(k * 2.0 - 1.0);
    // tunnel streaks: angular lanes with light packets racing outward
    float ang = atan(d.y, d.x) / 6.28318 + 0.5;
    float s = 0.0;
    for (int j = 0; j < 2 + uZero; j++){
      float fj = float(j);
      float lanes = 140.0 + fj * 110.0;
      float lane = floor(ang * lanes);
      float h = hash(vec2(lane, fj * 7.1));
      float edge = abs(fract(ang * lanes) - 0.5) * 2.0;
      float pkt = fract(h * 17.0 - uTime * (0.6 + h * 1.6) * (1.0 + peak * 3.0) + log(r + 0.02) * 0.9);
      s += step(0.55, h) * pow(pkt, 10.0) * (1.0 - edge) * smoothstep(0.05, 0.5, r);
    }
    vec3 tunnelCol = mix(vec3(0.55, 0.7, 1.0), vec3(1.0, 0.92, 0.85), smoothstep(0.6, 0.0, r));
    vec3 tunnel = tunnelCol * s * pow(peak, 1.5) * 3.0;
    tunnel += vec3(0.8, 0.86, 1.0) * exp(-r * r * 10.0) * pow(peak, 2.0) * 2.2;
    col = mix(a, b, smoothstep(0.44, 0.56, k)) + tunnel + vec3(0.9, 0.93, 1.0) * pow(peak, 10.0) * 1.4;
  } else {
    // ---------------- particle dissolve ----------------
    vec2 q = d * 3.0;
    float n = fbm(q + vec2(0.0, uTime * 0.05)) * 0.75 + (1.0 - smoothstep(0.0, 1.0, r)) * 0.25;
    float e = mix(-0.08, 1.08, k); // dissolve front (centre first, then out)
    n = 1.0 - n; // centre dissolves first
    float m = smoothstep(e - 0.015, e + 0.015, n);  // 1 = still world A
    float band = 1.0 - smoothstep(0.0, 0.07, abs(n - e));
    // world A near the front scatters outward like dust
    vec2 dir = normalize(d + 1e-4);
    vec2 uvA = vUv + vec2(dir.x / uAspect, dir.y) * band * 0.025 * (0.5 + hash(floor(vUv * 300.0)));
    vec3 a = texture2D(tA, uvA).rgb;
    vec3 b = texture2D(tB, vUv).rgb;
    // glittering particles living on the front
    vec2 g = vUv * vec2(uAspect, 1.0) * 260.0;
    vec2 cell = floor(g);
    float h = hash(cell);
    float sp = step(0.82, h) * smoothstep(0.42, 0.0, length(fract(g) - 0.5));
    float tw = 0.6 + 0.4 * sin(uTime * 9.0 + h * 50.0);
    vec3 spark = mix(vec3(1.0, 0.82, 0.55), vec3(0.75, 0.85, 1.0), step(0.91, h)) * sp * tw * band * 4.0;
    col = mix(b, a, m) + spark + vec3(1.0, 0.9, 0.8) * band * 0.18;
  }
  gl_FragColor = vec4(col, 1.0);
}`;

export class TransitionPass extends Pass {
  constructor(journey) {
    super();
    this.journey = journey;
    this.needsSwap = false;
    const opts = { type: THREE.HalfFloatType, samples: 4 };
    this.rtA = new THREE.WebGLRenderTarget(1, 1, opts);
    this.rtB = new THREE.WebGLRenderTarget(1, 1, opts);
    this.uniforms = {
      tA: { value: this.rtA.texture },
      tB: { value: this.rtB.texture },
      uK: { value: 0 },
      uTime: { value: 0 },
      uAspect: { value: 1 },
      uMode: { value: 0 },
      uZero: { value: 0 },
    };
    this.quad = new FullScreenQuad(
      new THREE.ShaderMaterial({
        uniforms: this.uniforms,
        vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`,
        fragmentShader: fragment,
        depthTest: false,
        depthWrite: false,
      })
    );
  }

  setSize(w, h) {
    this.rtA.setSize(w, h);
    this.rtB.setSize(w, h);
    this.uniforms.uAspect.value = w / h;
  }

  render(renderer, writeBuffer, readBuffer) {
    const j = this.journey;
    const target = this.renderToScreen ? null : readBuffer;
    const tr = j.transition;
    if (!tr) {
      const w = j.current;
      renderer.setRenderTarget(target);
      renderer.clear();
      if (w) renderer.render(w.scene, w.camera);
      return;
    }
    renderer.setRenderTarget(this.rtA);
    renderer.clear();
    renderer.render(tr.from.scene, tr.from.camera);
    renderer.setRenderTarget(this.rtB);
    renderer.clear();
    renderer.render(tr.to.scene, tr.to.camera);
    this.uniforms.uK.value = tr.k;
    this.uniforms.uMode.value = tr.mode;
    this.uniforms.uTime.value = j.time;
    renderer.setRenderTarget(target);
    this.quad.render(renderer);
  }
}
