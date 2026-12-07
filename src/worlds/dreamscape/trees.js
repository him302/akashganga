import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { fbm3 } from '../../utils/noise.js';
import { heightAt } from './terrain.js';
import { SUN_DIR, SUN_COL, SKY_COL, FOG_GLSL, rng } from './common.js';

/*
 * Two kinds of tree, grown procedurally from bent, tapering limbs:
 *  - old broadleaf giants: a thick mossy trunk splitting into long, crooked,
 *    almost horizontal limbs, bark blotched with orange lichen and green moss,
 *    a loose airy canopy of leaves dotted with orange blossom;
 *  - cherry trees: a short gnarled trunk twisting into a fan of branches
 *    that disappear under dense clouds of deep-to-pale pink blossom.
 * Bark is one merged mesh; every leaf and flower is one instanced card.
 */

const KIND = { BLOSSOM: 0, LEAF: 1, FLOWER: 2 };

const SPECIES = {
  oak: {
    trunkLen: 3.0, trunkRad: 0.62, depth: 5, minY: 2.7,
    kids: (d, R) => (d >= 4 ? 3 + (R() < 0.4 ? 1 : 0) : 2 + (R() < 0.5 ? 1 : 0)),
    spread: (d) => (d >= 4 ? 1.15 : 0.75),
    lift: (d) => (d >= 4 ? -0.05 : d >= 2 ? 0.12 : -0.1),
    decay: 0.74, taper: 0.62, gnarl: 0.42, segs: 7,
    bark: { base: [0.28, 0.19, 0.13], lichen: [0.62, 0.3, 0.1], moss: [0.22, 0.34, 0.1], mossAmt: 0.9, lichenAmt: 0.8 },
    cluster: { from: 1, r: [1.0, 1.7], n: [70, 110], size: [0.32, 0.5] },
  },
  cherry: {
    trunkLen: 2.8, trunkRad: 0.46, depth: 5, minY: 2.2,
    kids: (d, R) => 2 + (R() < 0.55 ? 1 : 0),
    spread: (d) => (d >= 4 ? 0.85 : 0.65),
    lift: (d) => (d >= 3 ? 0.42 : 0.1),
    decay: 0.76, taper: 0.6, gnarl: 0.55, segs: 6,
    bark: { base: [0.2, 0.13, 0.13], lichen: [0.32, 0.22, 0.2], moss: [0.2, 0.24, 0.12], mossAmt: 0.25, lichenAmt: 0.5 },
    cluster: { from: 1, r: [0.8, 1.3], n: [70, 105], size: [0.22, 0.32] },
  },
};

export function buildTrees({ time, fogU, quality, plants }) {
  const wood = [];
  const cards = [];
  plants.forEach(([species, x, z, scale, lean, seed]) => {
    grow(SPECIES[species], new THREE.Vector3(x, heightAt(x, z) - 0.15, z), scale, lean, rng(seed * 7919), wood, cards, species, quality);
  });

  const bark = new THREE.Mesh(
    mergeGeometries(wood),
    new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.92, metalness: 0 })
  );
  bark.castShadow = true;
  bark.receiveShadow = true;

  const foliage = foliageMesh(cards, time, fogU);
  const group = new THREE.Group();
  group.add(bark, foliage);
  return group;
}

/* ---------------- growth ---------------- */
function grow(spec, base, scale, lean, R, wood, cards, species, quality) {
  const up = new THREE.Vector3(lean[0] * 0.3, 1, lean[1] * 0.3).normalize();
  const minY = base.y + spec.minY * scale;
  const limb = (start, dir, len, rad, depth, isTrunk) => {
    // a crooked polyline: every step turns a little, limbs avoid the ground
    const pts = [start.clone()];
    const d = dir.clone();
    const step = len / spec.segs;
    const p = start.clone();
    const tmp = new THREE.Vector3();
    for (let k = 0; k < spec.segs; k++) {
      tmp.set(R() - 0.5, (R() - 0.5) * 0.6, R() - 0.5).multiplyScalar(spec.gnarl * (isTrunk ? 0.6 : 1));
      d.add(tmp);
      d.y += spec.lift(depth) * 0.25;
      d.normalize();
      p.addScaledVector(d, step);
      if (!isTrunk && p.y < minY) { p.y = minY + R() * 0.2; d.y = Math.abs(d.y) * 0.5 + 0.05; d.normalize(); }
      pts.push(p.clone());
    }
    const r1 = rad * spec.taper;
    wood.push(tube(pts, rad, r1, isTrunk ? 14 : depth >= 3 ? 9 : depth >= 1 ? 6 : 4, spec.bark, isTrunk, base.y, scale));

    // foliage on the outer limbs
    if (depth <= spec.cluster.from) {
      const nClusters = depth === 0 ? 2 : 1;
      for (let c = 0; c < nClusters; c++) {
        const at = pts[Math.min(pts.length - 1, Math.floor(pts.length * (depth === 0 ? 0.5 + c * 0.5 : 0.95)))];
        addCluster(spec, at, scale, R, cards, species, quality);
      }
    }
    if (depth === 0) return;

    const kids = spec.kids(depth, R);
    for (let k = 0; k < kids; k++) {
      // branch off along the outer part of this limb (not only at its tip)
      const at = k === 0 ? 1 : 0.5 + R() * 0.45;
      const i = Math.round(at * (pts.length - 1));
      const from = pts[i];
      const tan = pts[Math.min(i + 1, pts.length - 1)].clone().sub(pts[Math.max(i - 1, 0)]).normalize();
      const az = (k / kids) * Math.PI * 2 + R() * 1.4;
      const side = new THREE.Vector3(Math.cos(az), 0, Math.sin(az));
      const nd = tan.clone().addScaledVector(side, spec.spread(depth) * (0.7 + R() * 0.6));
      nd.y += spec.lift(depth);
      nd.normalize();
      const rAt = rad + (r1 - rad) * at;
      limb(from, nd, len * spec.decay * (0.85 + R() * 0.3), rAt * (k === 0 ? 0.78 : 0.66), depth - 1, false);
    }
  };
  limb(base, up, spec.trunkLen * scale, spec.trunkRad * scale, spec.depth, true);
}

function addCluster(spec, at, scale, R, cards, species, quality) {
  const cl = spec.cluster;
  const rc = (cl.r[0] + R() * (cl.r[1] - cl.r[0])) * scale;
  const n = Math.round((cl.n[0] + R() * (cl.n[1] - cl.n[0])) * (0.55 + 0.45 * quality));
  const centre = at.clone();
  centre.y += rc * (species === 'oak' ? -0.15 : 0.2);
  for (let i = 0; i < n; i++) {
    const u = R() * 2 - 1, th = R() * Math.PI * 2, rr = Math.cbrt(R());
    const s = Math.sqrt(1 - u * u);
    const off = new THREE.Vector3(s * Math.cos(th), u * (species === 'oak' ? 0.55 : 0.7), s * Math.sin(th)).multiplyScalar(rr * rc);
    const outer = rr * (0.55 + 0.45 * (u * 0.5 + 0.5)); // outside & top of the cluster catch the light
    let kind = species === 'oak' ? KIND.LEAF : KIND.BLOSSOM;
    let size = (cl.size[0] + R() * (cl.size[1] - cl.size[0])) * scale;
    let color;
    if (species === 'oak') {
      if (R() < 0.035) { kind = KIND.FLOWER; size *= 0.55; color = [1.0, 0.36 + R() * 0.12, 0.08]; }
      else { const g = R(); color = [0.05 + g * 0.12, 0.2 + g * 0.18, 0.02 + g * 0.03]; }
    } else {
      // deep rose in the shade, pale pink and white at the sunlit rim
      const t = Math.min(1, outer * 0.8 + R() * 0.45);
      color = [0.97, 0.14 + t * 0.42, 0.48 + t * 0.3];
      if (R() < 0.04) color = [1.0, 0.8, 0.9];
    }
    cards.push({ p: centre.clone().add(off), s: size, shade: 0.28 + 0.72 * outer, kind, color });
  }
}

/* ---------------- tapered, bumpy tube for a limb ---------------- */
function tube(pts, r0, r1, radial, bark, isTrunk, groundY, scale) {
  const curve = new THREE.CatmullRomCurve3(pts);
  const len = curve.getLength();
  const segs = Math.max(3, Math.round(len / (isTrunk ? 0.25 : 0.4)));
  const frames = curve.computeFrenetFrames(segs, false);
  const pos = [], nor = [], col = [], idx = [];
  const p = new THREE.Vector3(), n = new THREE.Vector3();
  const c = new THREE.Color();
  for (let i = 0; i <= segs; i++) {
    const t = i / segs;
    curve.getPointAt(t, p);
    let r = r0 + (r1 - r0) * t;
    // the trunk flares into roots
    if (isTrunk) r *= 1 + 0.9 * Math.exp(-(((p.y - groundY) / (0.45 * scale)) ** 2));
    for (let j = 0; j <= radial; j++) {
      const a = (j / radial) * Math.PI * 2;
      n.copy(frames.normals[i]).multiplyScalar(Math.cos(a)).addScaledVector(frames.binormals[i], Math.sin(a));
      // fluted, knotted bark
      const bump = 1 + 0.12 * Math.sin(a * 5 + t * 6) * (isTrunk ? 1.4 : 0.6) + fbm3(p.x * 1.8 + n.x, p.y * 1.8 + n.y, p.z * 1.8 + n.z, 3) * 0.25;
      const q = p.clone().addScaledVector(n, r * bump);
      pos.push(q.x, q.y, q.z);
      nor.push(n.x, n.y, n.z);
      // bark: brown, with orange lichen blotches and moss on the upper side
      const ln = fbm3(q.x * 2.2, q.y * 2.2, q.z * 2.2, 3);
      const mn = fbm3(q.x * 1.3 + 9, q.y * 1.3, q.z * 1.3, 3);
      c.setRGB(...bark.base).multiplyScalar(0.8 + 0.4 * (fbm3(q.x * 6, q.y * 6, q.z * 6, 2) + 0.5));
      c.lerp(new THREE.Color(...bark.lichen), Math.max(0, Math.min(1, (ln - 0.05) * 3)) * bark.lichenAmt);
      c.lerp(new THREE.Color(...bark.moss), Math.max(0, Math.min(1, (n.y * 0.9 + mn * 1.4 - 0.1) * 1.6)) * bark.mossAmt);
      col.push(c.r, c.g, c.b);
      if (i < segs && j < radial) {
        const k = i * (radial + 1) + j, k2 = k + radial + 1;
        idx.push(k, k2, k + 1, k + 1, k2, k2 + 1);
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(idx);
  return g;
}

/* ---------------- leaves & blossom: one instanced card each ---------------- */
function foliageMesh(cards, time, fogU) {
  const n = cards.length;
  const geo = new THREE.PlaneGeometry(1, 1);
  const mesh = new THREE.InstancedMesh(
    geo,
    new THREE.ShaderMaterial({
      uniforms: { uTime: time, uSun: { value: SUN_DIR }, ...fogU },
      side: THREE.DoubleSide,
      vertexShader: /* glsl */ `
        attribute vec3 aColor; attribute vec2 aInfo; // x: shade, y: kind
        uniform float uTime;
        varying vec2 vUv; varying vec3 vCol; varying float vShade; varying float vKind; varying vec3 vW; varying vec3 vN;
        void main(){
          vUv = uv;
          vec4 b = instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
          vec4 w = modelMatrix * instanceMatrix * vec4(position, 1.0);
          float sw = sin(uTime * 1.1 + b.x * 0.3 + b.z * 0.25) * 0.6 + sin(uTime * 2.7 + b.y * 2.0 + b.x) * 0.25;
          w.x += sw * 0.05 * aInfo.x; w.y += sw * 0.015; w.z += sw * 0.02;
          vW = w.xyz;
          vN = normalize(mat3(modelMatrix * instanceMatrix) * vec3(0.0, 0.0, 1.0));
          vCol = aColor; vShade = aInfo.x; vKind = aInfo.y;
          gl_Position = projectionMatrix * viewMatrix * w;
        }`,
      fragmentShader: /* glsl */ `
        uniform vec3 uSun, uFogColor; uniform float uFogDensity;
        varying vec2 vUv; varying vec3 vCol; varying float vShade; varying float vKind; varying vec3 vW; varying vec3 vN;
        ${FOG_GLSL}
        void main(){
          vec2 q = vUv - 0.5;
          vec3 alb = vCol;
          if (vKind < 0.5) {
            // five-petal blossom with a notch in each petal and a darker heart
            float r = length(q) * 2.0, a = atan(q.y, q.x);
            float petal = 0.62 + 0.38 * abs(cos(a * 2.5));
            petal -= 0.12 * pow(abs(sin(a * 5.0)), 18.0);
            if (r > petal) discard;
            alb = mix(vCol * vec3(0.85, 0.55, 0.7), vCol, smoothstep(0.08, 0.35, r));
          } else if (vKind < 1.5) {
            // a spray of three pointed leaves
            float m = 0.0;
            for (int i = 0; i < 3; i++) {
              float ang = (float(i) - 1.0) * 0.75;
              vec2 d = mat2(cos(ang), -sin(ang), sin(ang), cos(ang)) * (q + vec2(0.0, 0.42));
              d.y -= 0.34;
              float w = 0.15 * (1.0 - pow(abs(d.y) / 0.36, 1.6));
              m = max(m, step(abs(d.x), w) * step(abs(d.y), 0.36));
            }
            if (m < 0.5) discard;
            alb *= 0.85 + 0.3 * smoothstep(-0.4, 0.4, q.y);
          } else {
            // a small round orange flower
            float r = length(q) * 2.0, a = atan(q.y, q.x);
            if (r > 0.7 + 0.3 * abs(cos(a * 3.0))) discard;
          }
          vec3 N = normalize(vN);
          vec3 V = normalize(cameraPosition - vW);
          float ndl = abs(dot(N, uSun)) * 0.5 + 0.5;
          float back = pow(max(dot(-V, uSun), 0.0), 2.0);
          vec3 col = alb * (${SUN_COL} * ndl * 1.05 * vShade + ${SKY_COL} * 0.42 * (0.45 + 0.55 * vShade));
          // light glowing through leaves and petals
          col += alb * ${SUN_COL} * back * (vKind > 0.5 && vKind < 1.5 ? 0.4 : 0.45) * vShade;
          gl_FragColor = vec4(applyFog(col, vW), 1.0);
        }`,
    }),
    n
  );
  const colors = new Float32Array(n * 3), info = new Float32Array(n * 2);
  const m = new THREE.Matrix4(), rot = new THREE.Quaternion(), e = new THREE.Euler(), s = new THREE.Vector3();
  const R = rng(4242);
  cards.forEach((k, i) => {
    rot.setFromEuler(e.set(R() * Math.PI, R() * Math.PI * 2, R() * Math.PI));
    m.compose(k.p, rot, s.setScalar(k.s));
    mesh.setMatrixAt(i, m);
    colors.set(k.color, i * 3);
    info.set([k.shade, k.kind], i * 2);
  });
  geo.setAttribute('aColor', new THREE.InstancedBufferAttribute(colors, 3));
  geo.setAttribute('aInfo', new THREE.InstancedBufferAttribute(info, 2));
  mesh.frustumCulled = false;
  return mesh;
}
