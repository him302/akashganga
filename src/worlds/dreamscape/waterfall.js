import * as THREE from 'three';
import { fbm3 } from '../../utils/noise.js';
import { FALLS, cliffZ, heightAt, UPSTREAM, DOWNSTREAM, LIP_Y, POOL, POOL_Y } from './terrain.js';
import { SUN_DIR, FOG_GLSL, VNOISE_GLSL, rng } from './common.js';

/*
 * The gorge: a horseshoe cliff of wet dark rock hung with moss, a river
 * that runs over its lip as a tall white waterfall, a churning plunge pool
 * wrapped in spray, and the river winding away along the valley.
 */
export function buildWaterfall({ time, fogU, quality }) {
  const group = new THREE.Group();
  group.add(cliffWall(fogU));
  group.add(fallSheet(time, fogU));
  const waterMat = waterMaterial(time, fogU);
  group.add(ribbon(UPSTREAM, 22, waterMat));
  group.add(ribbon(DOWNSTREAM, 26, waterMat));
  group.add(pool(waterMat));
  group.add(spray(time, fogU, quality));
  group.add(mistBanks(time, fogU, quality));
  return group;
}

/* ---- the cliff: a curved wall from the valley floor to the plateau rim ---- */
function cliffWall(fogU) {
  const NX = 200, NY = 40;
  const x0 = FALLS.x - FALLS.half - 50, x1 = FALLS.x + FALLS.half + 50;
  const pos = [], col = [], idx = [];
  const c = new THREE.Color();
  for (let i = 0; i <= NX; i++) {
    const x = x0 + ((x1 - x0) * i) / NX;
    const cz = cliffZ(x);
    const slope = 2 * 0.011 * (x - FALLS.x);
    const nx = -slope / Math.hypot(slope, 1), nz = 1 / Math.hypot(slope, 1); // facing the meadow
    const bot = heightAt(x, cz + 12) - 4;
    const top = heightAt(x, cz - 18) + 0.5;
    const tall = Math.max(0, top - bot);
    for (let j = 0; j <= NY; j++) {
      const t = j / NY;
      const y = bot + tall * t;
      // strata, buttresses and overhangs; ledges catch moss
      const strata = Math.sin(y * 0.3 + fbm3(x * 0.05, y * 0.05, 1, 2) * 6) * 0.5;
      const butt = fbm3(x * 0.035, y * 0.012, 3, 4) * 9;
      const rough = fbm3(x * 0.25, y * 0.25, 5, 3) * 1.6;
      const bulge = Math.sin(t * Math.PI) * 4; // a slight belly, never quite vertical
      const d = (butt + strata + rough + bulge) * Math.min(1, tall / 20);
      pos.push(x + nx * d, y, cz + nz * d);
      const nearFall = Math.exp(-(((x - FALLS.x) / 40) ** 2));
      const moss = Math.max(0, fbm3(x * 0.06, y * 0.09, 9, 4) * 1.4 + 0.75 - nearFall * 0.55);
      const wet = Math.exp(-(((x - FALLS.x) / 22) ** 2)); // dark streaks beside the falls
      c.setRGB(0.24, 0.2, 0.18).lerp(new THREE.Color(0.38, 0.27, 0.2), Math.max(0, fbm3(x * 0.02, y * 0.03, 7, 3) + 0.3));
      c.lerp(new THREE.Color(0.09, 0.22, 0.06), Math.min(0.92, moss));
      c.lerp(new THREE.Color(0.16, 0.3, 0.08), Math.max(0, fbm3(x * 0.2, y * 0.2, 4, 2)) * moss * 0.6);
      c.multiplyScalar(1 - wet * 0.45);
      col.push(c.r, c.g, c.b);
      if (i < NX && j < NY) {
        const k = i * (NY + 1) + j, k2 = k + NY + 1;
        idx.push(k, k + 1, k2, k + 1, k2 + 1, k2);
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  const m = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, metalness: 0, side: THREE.DoubleSide }));
  m.receiveShadow = true;
  return m;
}

/* ---- the falling water ---- */
function fallSheet(time, fogU) {
  const W = 26, NX = 32, NY = 60;
  const cz = cliffZ(FALLS.x);
  const top = LIP_Y, bot = POOL_Y - 1;
  const pos = [], uv = [], idx = [];
  for (let j = 0; j <= NY; j++) {
    const t = j / NY; // 0 lip .. 1 pool
    const y = top - (top - bot) * t;
    // the water shoots out over the lip, then falls almost straight; it fans a little as it falls
    const out = 2 + 7 * Math.sqrt(t);
    for (let i = 0; i <= NX; i++) {
      const s = i / NX - 0.5;
      pos.push(FALLS.x + s * W * (1 + t * 0.5), y, cz + out + Math.abs(s) * -2);
      uv.push(i / NX, t);
      if (i < NX && j < NY) {
        const k = j * (NX + 1) + i, k2 = k + NX + 1;
        idx.push(k, k2, k + 1, k + 1, k2, k2 + 1);
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  const m = new THREE.Mesh(
    g,
    new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      uniforms: { uTime: time, uSun: { value: SUN_DIR }, uLen: { value: top - bot }, ...fogU },
      vertexShader: /* glsl */ `
        varying vec2 vUv; varying vec3 vW;
        void main(){ vUv = uv; vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`,
      fragmentShader: /* glsl */ `
        uniform float uTime, uLen; uniform vec3 uFogColor; uniform float uFogDensity;
        varying vec2 vUv; varying vec3 vW;
        ${FOG_GLSL}
        ${VNOISE_GLSL}
        void main(){
          // streaks race down (faster further down), several layers
          float y = vUv.y * uLen;
          float speed = 9.0 + vUv.y * 14.0;
          float s1 = vn(vec2(vUv.x * 38.0, (y - uTime * speed) * 0.09));
          float s2 = vn(vec2(vUv.x * 90.0 + 3.0, (y - uTime * speed * 1.2) * 0.22));
          float s3 = vfbm(vec2(vUv.x * 12.0, (y - uTime * speed * 0.8) * 0.05));
          float body = smoothstep(0.25, 0.75, s1 * 0.5 + s2 * 0.3 + s3 * 0.5);
          float edge = smoothstep(0.0, 0.12, vUv.x) * smoothstep(1.0, 0.88, vUv.x);
          // ragged edges that come and go
          edge *= smoothstep(0.15, 0.45, vn(vec2(vUv.x * 6.0, y * 0.05 - uTime * 2.0)) + 0.35);
          float a = edge * (0.55 + 0.45 * body);
          vec3 col = mix(vec3(0.42, 0.5, 0.52), vec3(0.96, 0.98, 1.0), body);
          col *= 0.9 + 0.25 * smoothstep(0.6, 1.0, s2);
          // the base disappears into its own spray
          a *= 1.0 - smoothstep(0.86, 1.0, vUv.y) * 0.6;
          gl_FragColor = vec4(applyFog(col, vW), a);
        }`,
    })
  );
  m.renderOrder = 2;
  return m;
}

/* ---- shared water surface ---- */
function waterMaterial(time, fogU) {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: { uTime: time, uSun: { value: SUN_DIR }, uImpact: { value: new THREE.Vector3(FALLS.x, POOL_Y, cliffZ(FALLS.x) + 8) }, ...fogU },
    vertexShader: /* glsl */ `
      attribute float aFlow;
      varying vec2 vUv; varying vec3 vW; varying float vFlow;
      void main(){ vUv = uv; vFlow = aFlow; vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`,
    fragmentShader: /* glsl */ `
      uniform float uTime; uniform vec3 uSun, uImpact, uFogColor; uniform float uFogDensity;
      varying vec2 vUv; varying vec3 vW; varying float vFlow;
      ${FOG_GLSL}
      ${VNOISE_GLSL}
      void main(){
        vec3 V = normalize(cameraPosition - vW);
        // flowing ripples along the river (uv.y runs downstream)
        vec2 p = vec2(vUv.x * 6.0, vUv.y - uTime * 0.35 * vFlow);
        float r1 = vfbm(p * vec2(1.0, 0.9));
        float r2 = vn(p * vec2(3.0, 2.6) + 4.0);
        vec3 N = normalize(vec3((r1 - 0.5) * 0.5 + (r2 - 0.5) * 0.25, 1.0, (r2 - 0.5) * 0.4));
        float fres = pow(1.0 - max(dot(N, V), 0.0), 3.0);
        vec3 deep = vec3(0.04, 0.17, 0.15), shallow = vec3(0.16, 0.36, 0.3);
        float edge = smoothstep(0.5, 0.15, abs(vUv.x - 0.5));
        vec3 col = mix(shallow, deep, edge);
        col = mix(col, vec3(0.62, 0.74, 0.88), 0.25 + fres * 0.55);
        vec3 H = normalize(uSun + V);
        col += vec3(1.0, 0.95, 0.85) * pow(max(dot(N, H), 0.0), 120.0) * 2.0;
        // foam: churned up below the falls, streaks over the rapids
        float dI = length(vW.xz - uImpact.xz);
        float foam = smoothstep(32.0, 4.0, dI) * smoothstep(0.35, 0.65, vfbm(vW.xz * 0.18 + vec2(0.0, -uTime * 0.6)) + smoothstep(18.0, 0.0, dI) * 0.4);
        foam += smoothstep(0.62, 0.8, r1) * 0.35 * vFlow;
        col = mix(col, vec3(0.95, 0.97, 1.0), clamp(foam, 0.0, 1.0));
        float a = smoothstep(0.0, 0.1, vUv.x) * smoothstep(1.0, 0.9, vUv.x);
        gl_FragColor = vec4(applyFog(col, vW), a * 0.92);
      }`,
  });
}

function ribbon(path, width, mat) {
  const pos = [], uv = [], flow = [], idx = [];
  let along = 0;
  for (let i = 0; i < path.length; i++) {
    const p = path[i], q = path[Math.min(i + 1, path.length - 1)], o = path[Math.max(i - 1, 0)];
    const dx = q.x - o.x, dz = q.z - o.z, l = Math.hypot(dx, dz) || 1;
    const nx = -dz / l, nz = dx / l;
    if (i > 0) along += Math.hypot(p.x - path[i - 1].x, p.z - path[i - 1].z);
    const y = p.level;
    pos.push(p.x - nx * width * 0.5, y, p.z - nz * width * 0.5, p.x + nx * width * 0.5, y, p.z + nz * width * 0.5);
    uv.push(0, along / 30, 1, along / 30);
    // steeper reaches run faster
    const drop = i > 0 ? Math.max(0, path[i - 1].level - p.level) : 0;
    const f = 0.6 + Math.min(2, drop * 1.5);
    flow.push(f, f);
    if (i < path.length - 1) {
      const k = i * 2;
      idx.push(k, k + 2, k + 1, k + 1, k + 2, k + 3);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute('aFlow', new THREE.Float32BufferAttribute(flow, 1));
  g.setIndex(idx);
  const m = new THREE.Mesh(g, mat);
  m.renderOrder = 1;
  return m;
}

function pool(mat) {
  const g = new THREE.CircleGeometry(POOL.r + 10, 48).rotateX(-Math.PI / 2);
  const p = g.attributes.position;
  const uv = g.attributes.uv;
  const flow = new Float32Array(p.count).fill(0.4);
  for (let i = 0; i < p.count; i++) uv.setXY(i, 0.5, (p.getZ(i) + 40) / 30); // calm, no side fade
  g.setAttribute('aFlow', new THREE.BufferAttribute(flow, 1));
  const m = new THREE.Mesh(g, mat);
  m.position.set(POOL.x, POOL_Y, POOL.z);
  m.renderOrder = 1;
  return m;
}

/* ---- spray billowing up from the plunge pool ---- */
function billboardMaterial(time, fogU, fragment) {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: { uTime: time, uSun: { value: SUN_DIR }, ...fogU },
    vertexShader: /* glsl */ `
      attribute vec4 aData; // x: phase, y: size, z: rise, w: alpha
      uniform float uTime;
      varying vec2 vUv; varying float vA; varying vec3 vW; varying float vSeed;
      void main(){
        vUv = uv;
        vec3 c = (instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
        float life = fract(uTime * 0.05 * (0.6 + aData.x) + aData.x * 7.0);
        c.y += aData.z * life;
        c.x += sin(uTime * 0.2 + aData.x * 20.0) * aData.y * 0.15;
        float size = aData.y * (0.6 + life * 0.8);
        vA = aData.w * sin(life * 3.14159) ;
        vSeed = aData.x;
        vec4 mv = viewMatrix * vec4(c, 1.0);
        mv.xy += position.xy * size;
        vW = c;
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */ `
      uniform float uTime; uniform vec3 uFogColor; uniform float uFogDensity;
      varying vec2 vUv; varying float vA; varying vec3 vW; varying float vSeed;
      ${FOG_GLSL}
      ${VNOISE_GLSL}
      void main(){ ${fragment} }`,
  });
}

const SOFT_CLOUD = /* glsl */ `
  vec2 q = vUv - 0.5;
  float n = vfbm(vUv * 3.0 + vSeed * 11.0 + uTime * 0.02);
  float a = smoothstep(0.5, 0.0, length(q) + (n - 0.5) * 0.35) * vA;
  if (a < 0.003) discard;
  gl_FragColor = vec4(applyFog(vec3(0.93, 0.95, 0.97), vW), a);`;

function sprites(count, place, mat) {
  const mesh = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1), mat, count);
  const data = new Float32Array(count * 4);
  const m = new THREE.Matrix4();
  for (let i = 0; i < count; i++) {
    const { p, size, rise, alpha, phase } = place(i);
    m.makeTranslation(p.x, p.y, p.z);
    mesh.setMatrixAt(i, m);
    data.set([phase, size, rise, alpha], i * 4);
  }
  mesh.geometry.setAttribute('aData', new THREE.InstancedBufferAttribute(data, 4));
  mesh.frustumCulled = false;
  return mesh;
}

function spray(time, fogU, quality) {
  const R = rng(91);
  const cz = cliffZ(FALLS.x);
  const mesh = sprites(Math.round(70 * quality), () => ({
    p: new THREE.Vector3(FALLS.x + (R() - 0.5) * 34, POOL_Y + R() * 6, cz + 6 + R() * 22),
    size: 14 + R() * 22,
    rise: 20 + R() * 30,
    alpha: 0.32,
    phase: R(),
  }), billboardMaterial(time, fogU, SOFT_CLOUD));
  mesh.renderOrder = 3;
  return mesh;
}

/* ---- low cloud caught on the mountainsides, like rain-forest mist ---- */
function mistBanks(time, fogU, quality) {
  const R = rng(57);
  const mesh = sprites(Math.round(30 * quality), () => {
    const a = -Math.PI * 0.75 + R() * Math.PI * 1.5;
    const d = 520 + R() * 900;
    const x = Math.sin(a) * d, z = -Math.cos(a) * d;
    return { p: new THREE.Vector3(x, heightAt(x, z) * 0.4 + 40 + R() * 160, z), size: 260 + R() * 360, rise: 10, alpha: 0.2, phase: R() };
  }, billboardMaterial(time, fogU, SOFT_CLOUD));
  mesh.renderOrder = 4;
  return mesh;
}
