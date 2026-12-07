import * as THREE from 'three';
import { fbm2 } from '../../utils/noise.js';
import { SUN_DIR, FOG_COLOR, VNOISE_GLSL } from './common.js';

/*
 * Far mountain ranges, beyond the terrain: real lit ridges (not flat
 * cut-outs) with forest on the lower slopes, bare rock on the steep faces,
 * snow on the highest summits, and more blue air the further they are.
 */
export function buildRanges() {
  const group = new THREE.Group();
  const layers = [
    { dist: 2300, depth: 900, height: 620, seed: 1, haze: 0.38 },
    { dist: 3500, depth: 1200, height: 900, seed: 2, haze: 0.58 },
    { dist: 5200, depth: 1500, height: 1250, seed: 3, haze: 0.74 },
  ];
  layers.forEach(({ dist, depth, height, seed, haze }) => {
    const NA = 520, NR = 30;
    const pos = [], idx = [];
    for (let i = 0; i <= NA; i++) {
      const a = -Math.PI * 0.9 + (i / NA) * Math.PI * 1.8;
      const ridge = 1 - Math.abs(fbm2(i * 0.022 + seed * 10, seed, 4) * 1.7);
      const crest = height * (0.3 + 0.7 * Math.pow(Math.max(ridge, 0), 1.5));
      for (let j = 0; j <= NR; j++) {
        const t = j / NR; // 0 front foot .. 1 back foot
        const r = dist + (t - 0.35) * depth;
        // a sharp crest a third of the way back, spurs and gullies down the faces
        const prof = Math.pow(Math.sin(Math.min(1, t / 0.35) * Math.PI * 0.5), 1.4) * (t > 0.35 ? 1 - ss01((t - 0.35) / 0.65) : 1);
        // gullies cut the faces but leave the crest line smooth (no saw teeth)
        const gully = fbm2(i * 0.07 + seed * 3, t * 3 + seed, 3) * 0.22 * Math.min(1, Math.abs(t - 0.35) * 5);
        const y = Math.max(-180, crest * prof * (1 + gully) - 150);
        pos.push(Math.sin(a) * r, y, -Math.cos(a) * r);
        if (i < NA && j < NR) {
          const k = i * (NR + 1) + j, k2 = k + NR + 1;
          idx.push(k, k2, k + 1, k + 1, k2, k2 + 1);
        }
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setIndex(idx);
    g.computeVertexNormals();
    const m = new THREE.Mesh(
      g,
      new THREE.ShaderMaterial({
        fog: false,
        side: THREE.DoubleSide,
        uniforms: { uSun: { value: SUN_DIR }, uHaze: { value: FOG_COLOR }, uAmt: { value: haze }, uTop: { value: height - 150 } },
        vertexShader: /* glsl */ `
          varying vec3 vW; varying vec3 vN;
          void main(){ vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; vN = normalize(mat3(modelMatrix) * normal); gl_Position = projectionMatrix * viewMatrix * w; }`,
        fragmentShader: /* glsl */ `
          uniform vec3 uSun, uHaze; uniform float uAmt, uTop;
          varying vec3 vW; varying vec3 vN;
          ${VNOISE_GLSL}
          void main(){
            vec3 N = normalize(vN);
            if (!gl_FrontFacing) N = -N;
            float slope = 1.0 - N.y;
            float h = vW.y / uTop;
            float n = vfbm(vW.xz * 0.004);
            vec3 forest = mix(vec3(0.05, 0.13, 0.05), vec3(0.12, 0.24, 0.08), vn(vW.xz * 0.03));
            vec3 rock = mix(vec3(0.17, 0.17, 0.18), vec3(0.3, 0.29, 0.27), n);
            vec3 alb = mix(forest, rock, smoothstep(0.35, 0.6, slope + (h - 0.55) * 0.8 + n * 0.25));
            float snow = smoothstep(0.8, 0.92, h + n * 0.15) * (1.0 - smoothstep(0.55, 0.75, slope));
            alb = mix(alb, vec3(0.92, 0.94, 0.97), snow);
            float ndl = max(dot(N, uSun), 0.0);
            vec3 col = alb * (vec3(1.0, 0.95, 0.85) * ndl * 1.6 + vec3(0.38, 0.5, 0.7) * 0.55);
            // aerial perspective, thicker low down where the valleys hold mist
            float air = clamp(uAmt + (1.0 - smoothstep(-150.0, uTop * 0.5, vW.y)) * 0.3, 0.0, 0.96);
            gl_FragColor = vec4(mix(col, uHaze, air), 1.0);
          }`,
      })
    );
    m.renderOrder = -90;
    group.add(m);
  });
  return group;
}

const ss01 = (t) => { t = Math.min(1, Math.max(0, t)); return t * t * (3 - 2 * t); };
