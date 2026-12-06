import * as THREE from 'three';
import { MarchingCubes } from 'three/examples/jsm/objects/MarchingCubes.js';
import { mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { glslNoiseDyn } from '../utils/noise.js';
import { createGlowSprite } from '../utils/textures.js';

/*
 * Cosmic human hands - "sculpted from the fabric of the universe".
 *
 * Geometry: one anatomical RIGHT hand is described as a signed distance field
 * (tapered capsules for every phalanx and metacarpal, a rounded palm, thenar /
 * hypothenar pads and a short wrist). Each finger blends smoothly into the
 * palm but fingers never blend into each other, so there is no false webbing.
 * The field is polygonised once with marching cubes, normals come from the
 * SDF gradient, and every vertex is skinned to a 16-bone skeleton using
 * distances to the bone capsules, so the fingers bend like real joints.
 *
 * Look: translucent charcoal skin with nebula veins, star dust and a
 * silver-blue rim (custom shader), plus ~2,000 real 3D stars *inside* the
 * volume that follow the bones.
 *
 * Local frame (right hand): +Y fingers, -Z palm, -X thumb side, wrist at 0.
 * The left hand is a mirrored instance.
 */

/* ======================= anatomy (metres) ======================= */

const FINGERS = {
  index: { base: [-0.022, 0.012, 0.0], knuckle: [-0.028, 0.094, 0.0], len: [0.041, 0.025, 0.021], r: [0.0098, 0.0088, 0.008, 0.0071], spread: 0.1 },
  middle: { base: [-0.007, 0.012, 0.0], knuckle: [-0.008, 0.099, 0.001], len: [0.046, 0.029, 0.022], r: [0.01, 0.0091, 0.0082, 0.0073], spread: 0.0 },
  ring: { base: [0.008, 0.012, 0.0], knuckle: [0.012, 0.094, 0.0], len: [0.043, 0.027, 0.021], r: [0.0094, 0.0086, 0.0078, 0.0069], spread: -0.1 },
  pinky: { base: [0.02, 0.01, 0.0], knuckle: [0.03, 0.083, -0.001], len: [0.033, 0.02, 0.019], r: [0.0084, 0.0076, 0.007, 0.0062], spread: -0.22 },
};
const THUMB = {
  base: [-0.02, 0.02, -0.007],
  dir: [-0.72, 0.64, -0.3],
  len: [0.043, 0.031, 0.027],
  r: [0.0128, 0.0114, 0.0102, 0.0088],
};
// rest pose used to build the mesh: gently relaxed
const REST_CURL = { index: [0.12, 0.15, 0.08], middle: [0.14, 0.18, 0.1], ring: [0.16, 0.2, 0.12], pinky: [0.2, 0.24, 0.14], thumb: [0.1, 0.12, 0.1] };

/* ======================= skeleton ======================= */

function buildSkeleton() {
  const bones = [];
  const named = {};
  const root = new THREE.Bone();
  root.name = 'wrist';
  bones.push(root);

  const tips = {};
  for (const [name, f] of Object.entries(FINGERS)) {
    const kn = new THREE.Vector3(...f.knuckle);
    const mcp = new THREE.Bone();
    mcp.position.copy(kn);
    mcp.rotation.set(-REST_CURL[name][0], 0, f.spread, 'ZXY');
    root.add(mcp);
    const pip = new THREE.Bone();
    pip.position.set(0, f.len[0], 0);
    pip.rotation.x = -REST_CURL[name][1];
    mcp.add(pip);
    const dip = new THREE.Bone();
    dip.position.set(0, f.len[1], 0);
    dip.rotation.x = -REST_CURL[name][2];
    pip.add(dip);
    const tip = new THREE.Object3D();
    tip.position.set(0, f.len[2] + f.r[3] * 0.92, 0); // on the skin of the pad
    dip.add(tip);
    named[name] = [mcp, pip, dip];
    tips[name] = tip;
    bones.push(mcp, pip, dip);
  }
  // thumb: oriented along its own axis, curls about its local X
  const cmc = new THREE.Bone();
  cmc.position.set(...THUMB.base);
  const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), new THREE.Vector3(...THUMB.dir).normalize());
  const roll = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), -0.9);
  cmc.quaternion.copy(q.multiply(roll));
  cmc.rotateX(-REST_CURL.thumb[0]);
  root.add(cmc);
  const tmcp = new THREE.Bone();
  tmcp.position.set(0, THUMB.len[0], 0);
  tmcp.rotation.x = -REST_CURL.thumb[1];
  cmc.add(tmcp);
  const tip_ = new THREE.Bone();
  tip_.position.set(0, THUMB.len[1], 0);
  tip_.rotation.x = -REST_CURL.thumb[2];
  tmcp.add(tip_);
  named.thumb = [cmc, tmcp, tip_];
  bones.push(cmc, tmcp, tip_);

  for (const b of bones) b.userData.rest = b.quaternion.clone();
  return { root, bones, named, tips };
}

/* ======================= signed distance field ======================= */

const _pa = new THREE.Vector3(), _ba = new THREE.Vector3();
function sdTaperedCapsule(p, a, b, ra, rb) {
  _pa.subVectors(p, a);
  _ba.subVectors(b, a);
  const h = THREE.MathUtils.clamp(_pa.dot(_ba) / _ba.dot(_ba), 0, 1);
  return _pa.addScaledVector(_ba, -h).length() - THREE.MathUtils.lerp(ra, rb, h);
}
function smin(a, b, k) {
  const h = THREE.MathUtils.clamp(0.5 + (0.5 * (b - a)) / k, 0, 1);
  return THREE.MathUtils.lerp(b, a, h) - k * h * (1 - h);
}
function sdEllipsoid(p, c, r) {
  const x = (p.x - c.x) / r.x, y = (p.y - c.y) / r.y, z = (p.z - c.z) / r.z;
  const k0 = Math.sqrt(x * x + y * y + z * z);
  const k1 = Math.sqrt((x / r.x) ** 2 + (y / r.y) ** 2 + (z / r.z) ** 2);
  return (k0 * (k0 - 1)) / Math.max(k1, 1e-6);
}
function sdRoundBox(p, c, half, r) {
  const qx = Math.abs(p.x - c.x) - half.x, qy = Math.abs(p.y - c.y) - half.y, qz = Math.abs(p.z - c.z) - half.z;
  const out = Math.hypot(Math.max(qx, 0), Math.max(qy, 0), Math.max(qz, 0));
  return out + Math.min(Math.max(qx, qy, qz), 0) - r;
}

/** Capsule list in rest pose, each tagged with its bone and its "chain" group. */
function buildCapsules(rig) {
  rig.root.updateMatrixWorld(true);
  const caps = [];
  const wp = (o, local = new THREE.Vector3()) => local.clone().applyMatrix4(o.matrixWorld);
  for (const [name, f] of Object.entries(FINGERS)) {
    const [mcp, pip, dip] = rig.named[name];
    const k = wp(mcp), p = wp(pip), d = wp(dip), t = wp(dip, new THREE.Vector3(0, f.len[2], 0));
    caps.push({ a: new THREE.Vector3(...f.base), b: k, ra: f.r[0] * 1.02, rb: f.r[0], bone: 0, group: name, kind: 'meta' });
    caps.push({ a: k, b: p, ra: f.r[0], rb: f.r[1], bone: mcp, group: name, kind: 'finger' });
    caps.push({ a: p, b: d, ra: f.r[1], rb: f.r[2], bone: pip, group: name, kind: 'finger' });
    caps.push({ a: d, b: t, ra: f.r[2], rb: f.r[3], bone: dip, group: name, kind: 'finger' });
  }
  {
    const [cmc, mcp, ip] = rig.named.thumb;
    const a = wp(cmc), b = wp(mcp), c = wp(ip), t = wp(ip, new THREE.Vector3(0, THUMB.len[2], 0));
    caps.push({ a, b, ra: THUMB.r[0], rb: THUMB.r[1], bone: cmc, group: 'thumb', kind: 'finger' });
    caps.push({ a: b, b: c, ra: THUMB.r[1], rb: THUMB.r[2], bone: mcp, group: 'thumb', kind: 'finger' });
    caps.push({ a: c, b: t, ra: THUMB.r[2], rb: THUMB.r[3], bone: ip, group: 'thumb', kind: 'finger' });
  }
  for (const c of caps) if (c.bone === 0) c.bone = rig.root;
  return caps;
}

function makeSDF(caps) {
  const palmC = new THREE.Vector3(0.0, 0.052, 0.0);
  const palmH = new THREE.Vector3(0.028, 0.036, 0.0035);
  const thenarC = new THREE.Vector3(-0.024, 0.032, -0.006);
  const thenarR = new THREE.Vector3(0.017, 0.024, 0.013);
  const hypoC = new THREE.Vector3(0.026, 0.04, -0.004);
  const hypoR = new THREE.Vector3(0.012, 0.028, 0.011);
  const wristA = new THREE.Vector3(0, -0.11, 0), wristB = new THREE.Vector3(0, 0.008, 0);
  const sq = new THREE.Vector3();
  const groups = ['index', 'middle', 'ring', 'pinky', 'thumb'];
  const byGroup = Object.fromEntries(groups.map((g) => [g, caps.filter((c) => c.group === g)]));

  return function sdf(p) {
    // palm & wrist are flatter than they are wide
    sq.set(p.x, p.y, p.z * 1.45);
    let palm = sdTaperedCapsule(sq, wristA, wristB, 0.027, 0.025);
    palm = smin(palm, sdRoundBox(p, palmC, palmH, 0.011), 0.018);
    palm = smin(palm, sdEllipsoid(p, thenarC, thenarR), 0.012);
    palm = smin(palm, sdEllipsoid(p, hypoC, hypoR), 0.01);
    for (const g of groups) {
      for (const c of byGroup[g]) if (c.kind === 'meta') palm = smin(palm, sdTaperedCapsule(p, c.a, c.b, c.ra, c.rb), 0.012);
    }
    // each finger: joints softly merged; joins the palm smoothly; fingers
    // combined with a HARD min so neighbouring fingers never web together
    let d = Infinity;
    for (const g of groups) {
      let f = Infinity;
      for (const c of byGroup[g]) if (c.kind === 'finger') f = smin(f === Infinity ? 1 : f, sdTaperedCapsule(p, c.a, c.b, c.ra, c.rb), 0.003);
      d = Math.min(d, smin(palm, f, g === 'thumb' ? 0.014 : 0.007));
    }
    return d;
  };
}

/* ======================= mesh generation (cached) ======================= */

let cached = null;

function generateHandAsset() {
  if (cached) return cached;
  const rig = buildSkeleton();
  const caps = buildCapsules(rig);
  const sdf = makeSDF(caps);

  // ---- marching cubes over a cube that encloses the hand ----
  const RES = 150;
  const center = new THREE.Vector3(-0.004, 0.058, 0);
  const half = 0.152;
  const mc = new MarchingCubes(RES, new THREE.MeshBasicMaterial(), false, false, 90000);
  mc.isolation = 0;
  const p = new THREE.Vector3();
  const f = mc.field;
  for (let z = 0; z < RES; z++) {
    const wz = center.z + ((z - RES / 2) / (RES / 2)) * half;
    const zIn = Math.abs(wz) < 0.04;
    for (let y = 0; y < RES; y++) {
      const wy = center.y + ((y - RES / 2) / (RES / 2)) * half;
      for (let x = 0; x < RES; x++) {
        const i = x + y * RES + z * RES * RES;
        if (!zIn) { f[i] = -1; continue; }
        const wx = center.x + ((x - RES / 2) / (RES / 2)) * half;
        f[i] = -sdf(p.set(wx, wy, wz)); // inside > 0
      }
    }
  }
  mc.update();
  const vcount = mc.count;
  const pos = new Float32Array(vcount * 3);
  for (let i = 0; i < vcount * 3; i += 3) {
    pos[i] = center.x + mc.positionArray[i] * half;
    pos[i + 1] = center.y + mc.positionArray[i + 1] * half;
    pos[i + 2] = center.z + mc.positionArray[i + 2] * half;
  }
  mc.geometry.dispose();

  let geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo = mergeVertices(geo, 1e-6);

  // ---- smooth normals from the SDF gradient ----
  const P = geo.attributes.position;
  const normals = new Float32Array(P.count * 3);
  const e = 0.0007;
  const n = new THREE.Vector3();
  for (let i = 0; i < P.count; i++) {
    p.fromBufferAttribute(P, i);
    const x = p.x, y = p.y, z = p.z;
    n.set(
      sdf(p.set(x + e, y, z)) - sdf(p.set(x - e, y, z)),
      sdf(p.set(x, y + e, z)) - sdf(p.set(x, y - e, z)),
      sdf(p.set(x, y, z + e)) - sdf(p.set(x, y, z - e))
    ).normalize();
    normals.set([n.x, n.y, n.z], i * 3);
  }
  geo.setAttribute('normal', new THREE.BufferAttribute(normals, 3));

  // ---- make the winding agree with the outward normals ----
  const idx = geo.index.array;
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), fn = new THREE.Vector3();
  let agree = 0;
  for (let t = 0; t < Math.min(idx.length, 3000); t += 3) {
    a.fromBufferAttribute(P, idx[t]);
    b.fromBufferAttribute(P, idx[t + 1]);
    c.fromBufferAttribute(P, idx[t + 2]);
    fn.subVectors(b, a).cross(c.sub(a));
    n.fromBufferAttribute(geo.attributes.normal, idx[t]);
    agree += Math.sign(fn.dot(n));
  }
  if (agree < 0) for (let t = 0; t < idx.length; t += 3) [idx[t + 1], idx[t + 2]] = [idx[t + 2], idx[t + 1]];

  // ---- skin weights from distances to bone capsules ----
  const boneIndex = new Map(rig.bones.map((bn, i) => [bn, i]));
  const skinIndex = new Uint16Array(P.count * 4);
  const skinWeight = new Float32Array(P.count * 4);
  const capD = new Float32Array(caps.length);
  for (let i = 0; i < P.count; i++) {
    p.fromBufferAttribute(P, i);
    let best = 0;
    for (let k = 0; k < caps.length; k++) {
      const cp = caps[k];
      capD[k] = sdTaperedCapsule(p, cp.a, cp.b, cp.ra, cp.rb);
      if (capD[k] < capD[best]) best = k;
    }
    // only bones of the same finger chain (and the palm) may influence a vertex
    const group = caps[best].group;
    const acc = new Map();
    const pd = capD[best];
    for (let k = 0; k < caps.length; k++) {
      const cp = caps[k];
      if (cp.group !== group && cp.bone !== rig.root) continue;
      const w = Math.exp(-Math.max(capD[k] - pd, 0) / 0.0045);
      if (w < 1e-3) continue;
      const bi = boneIndex.get(cp.bone);
      acc.set(bi, (acc.get(bi) || 0) + w);
    }
    if (p.y < 0.03 && capD[best] > -0.5) acc.set(0, (acc.get(0) || 0) + Math.max(0, (0.03 - p.y) * 40));
    const top = [...acc.entries()].sort((u, v) => v[1] - u[1]).slice(0, 4);
    const sum = top.reduce((s, [, w]) => s + w, 0) || 1;
    top.forEach(([bi, w], j) => {
      skinIndex[i * 4 + j] = bi;
      skinWeight[i * 4 + j] = w / sum;
    });
    if (!top.length) skinWeight[i * 4] = 1;
  }
  geo.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(skinIndex, 4));
  geo.setAttribute('skinWeight', new THREE.Float32BufferAttribute(skinWeight, 4));
  geo.computeBoundingSphere();
  geo.boundingSphere.radius += 0.15; // fingers move; avoid culling

  // ---- interior stars: points inside the volume, bound to a bone ----
  const stars = [];
  const rand = mulberry(7);
  const STAR_COUNT = 2200;
  let guard = 0;
  while (stars.length < STAR_COUNT && guard++ < 400000) {
    p.set(-0.11 + rand() * 0.2, -0.08 + rand() * 0.29, -0.03 + rand() * 0.06);
    if (sdf(p) > -0.0012) continue;
    let best = 0, bd = Infinity;
    for (let k = 0; k < caps.length; k++) {
      const d = sdTaperedCapsule(p, caps[k].a, caps[k].b, caps[k].ra, caps[k].rb);
      if (d < bd) { bd = d; best = k; }
    }
    const bone = p.y < 0.005 ? rig.root : caps[best].bone;
    stars.push({ rest: p.clone(), bone: boneIndex.get(bone), size: Math.pow(rand(), 7) * 5 + 0.6, hue: rand() });
  }

  cached = { geometry: geo, stars };
  return cached;
}

function mulberry(a) {
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/* ======================= cosmic skin shader ======================= */

const skinVertex = /* glsl */ `
#include <common>
#include <skinning_pars_vertex>
varying vec3 vRest;
varying vec3 vRestN;
varying vec3 vNormalW;
varying vec3 vWorld;
void main(){
  #include <skinbase_vertex>
  #include <begin_vertex>
  #include <beginnormal_vertex>
  #include <skinnormal_vertex>
  #include <skinning_vertex>
  vec4 wp = modelMatrix * vec4(transformed, 1.0);
  vWorld = wp.xyz;
  vNormalW = normalize(mat3(modelMatrix) * objectNormal);
  vRest = position;
  vRestN = normal;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const skinFragment = /* glsl */ `
uniform float uTime;
uniform vec4 uSpark;        // xyz world position, w intensity
uniform vec3 uSparkColor;
uniform float uOpacity;
uniform float uSideGain;    // back faces are dimmer (far wall of the volume)
uniform vec2 uFade;         // rest-space y range where the wrist dissolves
varying vec3 vRest;
varying vec3 vRestN;
varying vec3 vNormalW;
varying vec3 vWorld;
${glslNoiseDyn}
vec3 hash33(vec3 p3){ p3 = fract(p3 * vec3(.1031,.1030,.0973)); p3 += dot(p3, p3.yxz+33.33); return fract((p3.xxy + p3.yxx)*p3.zyx); }
float hash13(vec3 p3){ p3 = fract(p3 * .1031); p3 += dot(p3, p3.zyx + 31.32); return fract((p3.x + p3.y) * p3.z); }

float starLayer(vec3 p, float density, out float hue){
  vec3 ip = floor(p);
  vec3 h = hash33(ip);
  hue = h.z;
  float on = step(1.0 - density, hash13(ip + 7.7));
  float d = length(fract(p) - (0.2 + 0.6 * h));
  return on * smoothstep(0.16, 0.0, d);
}

void main(){
  vec3 N = normalize(vNormalW);
  vec3 V = normalize(cameraPosition - vWorld);
  // three renders BackSide by flipping frontFace, so gl_FrontFacing is not
  // reliable here: orient the normal toward the viewer explicitly instead
  float backPass = step(dot(N, V), 0.0);
  if (backPass > 0.5) N = -N;
  float facing = clamp(dot(N, V), 0.0, 1.0);
  float fres = pow(1.0 - facing, 2.3);

  // nebula + filament veins sampled at increasing depth below the skin
  // (in rest space, so the universe inside travels with the hand)
  vec3 p = vRest * 30.0;
  float neb = 0.0, veins = 0.0, warm = 0.0, vio = 0.0;
  for (int k = 0; k < 3 + uZero; k++){
    float fk = float(k);
    vec3 q = p - vRestN * fk * 0.45 + fk * 1.7;
    float n = snoise(q * (1.0 + fk * 0.55) + vec3(0.0, uTime * 0.04, 0.0));
    neb += smoothstep(0.05, 0.85, n) * (0.6 - fk * 0.15);
    // sparse luminous filaments: ridges only where a slow mask allows them
    float mask = smoothstep(0.35, 0.8, snoise(q * 0.35 + 11.0 + fk));
    float r = 1.0 - abs(snoise(q * 1.6 + 5.0 - vec3(uTime * 0.03)));
    veins += pow(r, 16.0) * mask * (1.0 - fk * 0.3);
    warm += smoothstep(0.6, 0.95, n) * (0.5 - fk * 0.12);
    vio += smoothstep(0.2, 0.9, snoise(q * 0.5 - 3.0)) * (0.5 - fk * 0.12);
  }

  // star dust embedded in the skin (two scales)
  float hue1, hue2;
  // fade each layer out when its cells shrink below a few pixels (no white noise)
  float px = length(fwidth(vRest));
  float s1 = starLayer(vRest * 260.0, 0.07, hue1) * (1.0 - smoothstep(0.3, 0.75, px * 260.0));
  float s2 = starLayer(vRest * 620.0 + 3.0, 0.08, hue2) * 0.55 * (1.0 - smoothstep(0.3, 0.75, px * 620.0));
  float tw = 0.7 + 0.3 * sin(uTime * 3.0 + hue1 * 40.0);
  vec3 starCol = mix(vec3(0.75, 0.85, 1.0), vec3(1.0, 0.78, 0.5), step(0.7, hue1));

  // NOTE: linear values - the output pass encodes to sRGB, so keep these low
  vec3 base = vec3(0.0035, 0.004, 0.0065);                        // dark charcoal glass
  vec3 col = base;
  col += mix(vec3(0.012, 0.02, 0.045), vec3(0.035, 0.016, 0.05), vio) * neb; // nebula haze
  col += vec3(0.16, 0.1, 0.06) * warm * 0.12;                    // warm star clusters
  col += vec3(0.35, 0.45, 0.8) * veins * 0.22;                   // faint filaments
  col += starCol * (s1 * tw * 1.5 + s2 * 0.9);
  col += vec3(0.5, 0.62, 0.95) * (fres * 0.6 + pow(1.0 - facing, 6.0) * 0.6); // silver-blue contour                     // silver-blue contour

  // light from the contact spark (white-violet, subtle blue fringe)
  vec3 Ls = uSpark.xyz - vWorld;
  float dl = length(Ls);
  float att = uSpark.w / (1.0 + pow(dl / 0.045, 2.0));
  float lam = 0.35 + 0.65 * max(dot(N, Ls / max(dl, 1e-4)), 0.0);
  col += uSparkColor * att * lam;

  float alpha = 0.42 + fres * 0.5 + veins * 0.2 + (s1 + s2) * 0.5 + att * 0.3;
  alpha *= smoothstep(uFade.x, uFade.y, vRest.y) * uOpacity * mix(1.0, uSideGain, backPass);
  gl_FragColor = vec4(col, clamp(alpha, 0.0, 1.0));
}
`;

const starVertex = /* glsl */ `
attribute float aSize;
attribute float aHue;
attribute float aRestY;
uniform float uPR;
uniform float uTime;
uniform vec2 uFade;
uniform float uOpacity;
varying vec3 vColor;
varying float vA;
void main(){
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mv;
  float tw = 0.65 + 0.35 * sin(uTime * (1.5 + aHue * 4.0) + aHue * 50.0);
  gl_PointSize = aSize * uPR * (0.55 / max(-mv.z, 0.05)) * (0.8 + 0.2 * tw) * 1.5;
  vColor = aHue > 0.78 ? vec3(1.0, 0.8, 0.55) : (aHue < 0.15 ? vec3(0.6, 0.78, 1.0) : vec3(1.0));
  vA = tw * smoothstep(uFade.x, uFade.y, aRestY) * uOpacity;
}
`;
const starFragment = /* glsl */ `
uniform sampler2D uTex;
varying vec3 vColor;
varying float vA;
void main(){
  vec4 t = texture2D(uTex, gl_PointCoord);
  gl_FragColor = vec4(vColor * t.a * vA * 0.8, t.a * vA);
}
`;

export class CosmicHand {
  /** @param {'left'|'right'} side */
  constructor(side = 'right') {
    this.side = side;
    const asset = generateHandAsset();

    this.root = new THREE.Group();
    this.root.name = `${side}-cosmic-hand`;
    this.mirror = new THREE.Group();
    if (side === 'left') this.mirror.scale.x = -1;
    this.root.add(this.mirror);

    this.uniforms = {
      uTime: { value: 0 },
      uSpark: { value: new THREE.Vector4(0, 0, 0, 0) },
      uSparkColor: { value: new THREE.Color(0xe2d2ff) },
      uOpacity: { value: 1 },
      uFade: { value: new THREE.Vector2(-0.085, -0.02) },
      uOct: { value: 4 },
      uZero: { value: 0 },
    };
    const mat = (sideMode, gain) =>
      new THREE.ShaderMaterial({
        vertexShader: skinVertex,
        fragmentShader: skinFragment,
        uniforms: { ...this.uniforms, uSideGain: { value: gain } },
        transparent: true,
        depthWrite: false,
        side: sideMode,
      });

    // skeleton: bind in rest pose at identity, then parent into the scene
    const rig = buildSkeleton();
    this.rig = rig;
    this.back = new THREE.SkinnedMesh(asset.geometry, mat(THREE.BackSide, 0.45));
    this.front = new THREE.SkinnedMesh(asset.geometry, mat(THREE.FrontSide, 1.0));
    this.back.add(rig.root);
    this.back.updateMatrixWorld(true);
    const skeleton = new THREE.Skeleton(rig.bones);
    this.back.bind(skeleton);
    this.front.bind(skeleton, this.back.bindMatrix);
    this.back.renderOrder = 1;
    this.front.renderOrder = 2;
    this.back.frustumCulled = this.front.frustumCulled = false;
    this.mirror.add(this.back, this.front);

    // interior stars (CPU-skinned: one bone each)
    this.starData = asset.stars;
    const n = this.starData.length;
    const g = new THREE.BufferGeometry();
    this.starPos = new Float32Array(n * 3);
    const size = new Float32Array(n), hue = new Float32Array(n), restY = new Float32Array(n);
    this.starLocal = [];
    const inv = new THREE.Matrix4();
    this.back.updateMatrixWorld(true);
    this.starData.forEach((s, i) => {
      size[i] = s.size;
      hue[i] = s.hue;
      restY[i] = s.rest.y;
      inv.copy(rig.bones[s.bone].matrixWorld).invert();
      this.starLocal.push(s.rest.clone().applyMatrix4(inv));
    });
    g.setAttribute('position', new THREE.BufferAttribute(this.starPos, 3));
    g.setAttribute('aSize', new THREE.BufferAttribute(size, 1));
    g.setAttribute('aHue', new THREE.BufferAttribute(hue, 1));
    g.setAttribute('aRestY', new THREE.BufferAttribute(restY, 1));
    this.stars = new THREE.Points(
      g,
      new THREE.ShaderMaterial({
        vertexShader: starVertex,
        fragmentShader: starFragment,
        uniforms: {
          uPR: { value: Math.min(window.devicePixelRatio, 2) },
          uTime: this.uniforms.uTime,
          uFade: this.uniforms.uFade,
          uOpacity: this.uniforms.uOpacity,
          uTex: { value: createGlowSprite('rgba(255,255,255,1)', 'rgba(160,190,255,0)', 64) },
        },
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      })
    );
    this.stars.frustumCulled = false;
    this.stars.renderOrder = 3;
    this.stars.matrixAutoUpdate = false; // positions are written in world space

    this.fingers = rig.named;
    this.indexTip = rig.tips.index;
    this._v = new THREE.Vector3();
  }

  /** Curl a finger (radians per joint, + toward the palm), relative to rest. */
  curlFinger(name, angles) {
    const bones = this.fingers[name];
    for (let i = 0; i < bones.length; i++) {
      const b = bones[i];
      const restCurl = REST_CURL[name][i];
      b.quaternion.copy(b.userData.rest);
      b.rotateX(-((angles[i] ?? restCurl) - restCurl));
    }
  }

  getIndexTipWorld(target = new THREE.Vector3()) {
    return this.indexTip.getWorldPosition(target);
  }

  /** Call after the hand's transform/pose is final for the frame. */
  update(time) {
    this.uniforms.uTime.value = time;
    this.root.updateMatrixWorld(true);
    const bones = this.rig.bones;
    for (let i = 0; i < this.starLocal.length; i++) {
      this._v.copy(this.starLocal[i]).applyMatrix4(bones[this.starData[i].bone].matrixWorld);
      this.starPos[i * 3] = this._v.x;
      this.starPos[i * 3 + 1] = this._v.y;
      this.starPos[i * 3 + 2] = this._v.z;
    }
    this.stars.geometry.attributes.position.needsUpdate = true;
  }

  setSpark(pos, intensity) {
    this.uniforms.uSpark.value.set(pos.x, pos.y, pos.z, intensity);
  }
}
