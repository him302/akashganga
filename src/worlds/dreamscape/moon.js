import * as THREE from 'three';
import { MOON_DIR, SUN_DIR } from './common.js';

/*
 * A daytime moon: grey highlands, dark maria, craters of every size with
 * bright rims and the odd ray system, lit as a waxing gibbous and seen
 * through the blue sky (its unlit side is almost invisible, as in daylight).
 */
export function buildMoon() {
  const dist = 11000;
  const radius = 420; // ~4.4 degrees across: larger than the real 0.5, still believable
  // light it as a gibbous: mostly toward the camera, from the side of the sun
  const toCam = MOON_DIR.clone().negate();
  const light = toCam.clone().multiplyScalar(1.5).add(SUN_DIR.clone().setY(0.25).normalize().multiplyScalar(0.6)).normalize();
  const mat = new THREE.ShaderMaterial({
    fog: false,
    transparent: true,
    depthWrite: false,
    uniforms: { uLight: { value: light }, uSky: { value: new THREE.Color(0.3, 0.52, 0.88) } },
    vertexShader: /* glsl */ `
      varying vec3 vO; varying vec3 vN; varying vec3 vW;
      void main(){
        vO = normalize(position);
        vN = normalize(mat3(modelMatrix) * normal);
        vec4 w = modelMatrix * vec4(position, 1.0);
        vW = w.xyz;
        gl_Position = projectionMatrix * viewMatrix * w;
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 uLight, uSky;
      varying vec3 vO; varying vec3 vN; varying vec3 vW;
      vec3 h33(vec3 p){ p = fract(p * vec3(.1031, .1030, .0973)); p += dot(p, p.yxz + 33.33); return fract((p.xxy + p.yxx) * p.zyx); }
      float n3(vec3 p){ vec3 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
        float a = h33(i).x, b = h33(i + vec3(1,0,0)).x, c = h33(i + vec3(0,1,0)).x, d = h33(i + vec3(1,1,0)).x;
        float e = h33(i + vec3(0,0,1)).x, g = h33(i + vec3(1,0,1)).x, h = h33(i + vec3(0,1,1)).x, k = h33(i + vec3(1,1,1)).x;
        return mix(mix(mix(a,b,f.x), mix(c,d,f.x), f.y), mix(mix(e,g,f.x), mix(h,k,f.x), f.y), f.z); }
      float fbm3(vec3 p){ float s = 0.0, a = 0.5; for (int i = 0; i < 6; i++){ s += a * n3(p); p = p * 2.07 + 3.1; a *= 0.5; } return s; }
      // craters on a 3D cell grid: returns (albedo change, height)
      vec2 craters(vec3 p, float scale, float density){
        vec3 q = p * scale; vec3 i = floor(q); vec2 acc = vec2(0.0);
        for (int x = -1; x <= 1; x++) for (int y = -1; y <= 1; y++) for (int z = -1; z <= 1; z++){
          vec3 c = i + vec3(x, y, z);
          vec3 r = h33(c);
          if (r.z > density) continue;
          vec3 ctr = c + 0.2 + 0.6 * r;
          float rad = 0.25 + 0.35 * h33(c + 7.0).x;
          float d = length(q - ctr) / rad;
          if (d > 2.4) continue;
          float bowl = d < 1.0 ? -(1.0 - d * d) : 0.0;
          float rim = exp(-pow((d - 1.0) / 0.16, 2.0));
          float ejecta = exp(-pow(max(d - 1.0, 0.0) / 0.7, 2.0)) * 0.35;
          acc.x += rim * 0.22 + ejecta * 0.12 - (d < 0.8 ? 0.06 : 0.0);
          acc.y += bowl * 0.6 + rim * 0.35;
        }
        return acc;
      }
      void main(){
        vec3 p = normalize(vO);
        // highlands and maria
        float m = fbm3(p * 1.6 + 4.0);
        float maria = smoothstep(0.5, 0.6, m);
        float alb = mix(0.72, 0.38, maria);
        alb *= 0.88 + 0.24 * fbm3(p * 9.0);
        vec2 c1 = craters(p, 3.0, 0.35);
        vec2 c2 = craters(p, 8.0, 0.45);
        vec2 c3 = craters(p, 22.0, 0.55);
        alb += c1.x * 1.2 + c2.x * 0.8 + c3.x * 0.5;
        // a fresh crater with bright rays
        vec3 ray0 = normalize(vec3(-0.35, -0.45, 0.82));
        float rd = acos(clamp(dot(p, ray0), -1.0, 1.0));
        float rays = pow(max(0.0, sin(atan(p.y - ray0.y, p.x - ray0.x) * 13.0 + fbm3(p * 6.0) * 4.0)), 6.0) * exp(-rd * 3.0);
        alb += rays * 0.25 + exp(-pow(rd / 0.05, 2.0)) * 0.35;
        // relief: tilt the lighting with the crater heights
        float hgt = c1.y + c2.y * 0.6 + c3.y * 0.35;
        vec3 N = normalize(vN);
        float ndl = dot(N, uLight);
        float lit = smoothstep(-0.05, 0.25, ndl + hgt * 0.06) * (0.55 + 0.45 * max(ndl, 0.0));
        vec3 moon = vec3(0.96, 0.95, 0.92) * alb * lit * 1.35;
        // in daylight the sky sits in front of it: the lit side reads pale, the dark side vanishes
        float vis = smoothstep(0.0, 0.18, lit);
        vec3 col = uSky * 0.18 + moon;
        gl_FragColor = vec4(col, 0.12 + 0.82 * vis);
      }`,
  });
  const moon = new THREE.Mesh(new THREE.SphereGeometry(radius, 96, 64), mat);
  moon.position.copy(MOON_DIR).multiplyScalar(dist);
  // turn a nice face toward the meadow
  moon.lookAt(0, 0, 0);
  moon.renderOrder = -95;
  return moon;
}
