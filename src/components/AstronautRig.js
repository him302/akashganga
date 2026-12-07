import * as THREE from 'three';

/*
 * Auto-rig for the user's astronaut.
 *
 * The Tripo GLB is one rigid mesh with no skeleton, so nothing can bend.
 * This builds a skinned copy at load time: a 16-bone humanoid skeleton is
 * placed from the measured proportions of the mesh, and every vertex gets
 * skin weights from body-region rules (legs separate below the crotch; the
 * sleeves are traced over the surface itself, see armWeights).
 *
 * Model space (measured): Y up, the suit faces +X, its width runs along Z.
 *   height 0.98 (-0.49 .. 0.49), crotch y ≈ -0.10, shoulders y ≈ 0.22,
 *   arms at |z| > 0.185 down to the hands at y ≈ -0.11, feet at y ≈ -0.42.
 * The original file is untouched; only the in-memory scene is replaced.
 */

// [name, parent, model-space joint position]
const JOINTS = [
  ['hips', null, [0, -0.06, 0]],
  ['spine', 'hips', [0, 0.06, 0]],
  ['chest', 'spine', [0, 0.18, 0]],
  ['head', 'chest', [0.02, 0.31, 0]],
  ...['L', 'R'].flatMap((s) => {
    const z = s === 'L' ? -1 : 1;
    return [
      [`shoulder${s}`, 'chest', [0, 0.225, 0.19 * z]],
      [`elbow${s}`, `shoulder${s}`, [0.01, 0.075, 0.21 * z]],
      [`hand${s}`, `elbow${s}`, [0.04, -0.065, 0.21 * z]],
      [`thigh${s}`, 'hips', [0, -0.085, 0.085 * z]],
      [`knee${s}`, `thigh${s}`, [0.005, -0.255, 0.09 * z]],
      [`foot${s}`, `knee${s}`, [-0.02, -0.415, 0.1 * z]],
    ];
  }),
];

const ss = (a, b, x) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/**
 * Which vertices belong to the arms, found on the surface itself.
 *
 * The sleeves are closed tubes that only touch the torso at a few points, so
 * every vertex is given to whichever is nearer *along the surface*: the outer
 * half of a sleeve (certainly arm) or the torso / backpack / legs (certainly
 * not). That follows the real sleeve whatever its shape - a cylinder test
 * either missed the inner half of the sleeve (which then stayed on the body
 * and tore open when the arm swung) or grabbed the body. Around the shoulder,
 * where the arm really is part of the torso, the weight is then relaxed over
 * the surface so the deltoid stretches smoothly instead of splitting.
 * Returns a per-vertex arm weight (0..1) for the side its z sign gives.
 */
function armWeights(P, index) {
  const count = P.count;
  // UV seams split vertices that share a position: weld them for connectivity
  const ids = new Int32Array(count);
  const key = new Map();
  let n = 0;
  for (let i = 0; i < count; i++) {
    const k = `${P.getX(i)},${P.getY(i)},${P.getZ(i)}`;
    let v = key.get(k);
    if (v === undefined) key.set(k, (v = n++));
    ids[i] = v;
  }
  const X = new Float32Array(n), Y = new Float32Array(n), Z = new Float32Array(n);
  for (let i = 0; i < count; i++) { X[ids[i]] = P.getX(i); Y[ids[i]] = P.getY(i); Z[ids[i]] = P.getZ(i); }

  // adjacency (CSR, duplicates are harmless)
  const I = index;
  const deg = new Uint32Array(n + 1);
  for (let t = 0; t < I.length; t++) deg[ids[I[t]] + 1] += 2;
  for (let i = 0; i < n; i++) deg[i + 1] += deg[i];
  const adj = new Int32Array(deg[n]);
  const fill = deg.slice(0, n);
  for (let t = 0; t < I.length; t += 3) {
    const a = ids[I[t]], b = ids[I[t + 1]], c = ids[I[t + 2]];
    adj[fill[a]++] = b; adj[fill[a]++] = c;
    adj[fill[b]++] = a; adj[fill[b]++] = c;
    adj[fill[c]++] = a; adj[fill[c]++] = b;
  }

  // multi-source Dijkstra: 1 = arm, 0 = everything else
  const dist = new Float32Array(n).fill(Infinity);
  const lab = new Uint8Array(n);
  const heap = new MinHeap(n);
  for (let i = 0; i < n; i++) {
    const az = Math.abs(Z[i]);
    let s = -1;
    if (isArmSeed(X[i], Y[i], az)) s = 1;
    else if (az < 0.1 || X[i] < -0.06 || (Y[i] > 0.2 && az < 0.16) || Y[i] > 0.28 || Y[i] < -0.13) s = 0;
    if (s >= 0) { dist[i] = 0; lab[i] = s; heap.push(i, 0); }
  }
  while (heap.size) {
    const i = heap.pop();
    const d = dist[i];
    for (let k = deg[i]; k < deg[i + 1]; k++) {
      const j = adj[k];
      const nd = d + Math.hypot(X[i] - X[j], Y[i] - Y[j], Z[i] - Z[j]);
      if (nd < dist[j]) { dist[j] = nd; lab[j] = lab[i]; heap.push(j, nd); }
    }
  }

  // relax the weight over the shoulder; below it the split stays clean
  let w = Float32Array.from(lab);
  const free = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const az = Math.abs(Z[i]);
    free[i] = Y[i] > 0.14 && Y[i] < 0.3 && az > 0.11 && X[i] > -0.075 && !isArmSeed(X[i], Y[i], az) ? 1 : 0;
  }
  let next = new Float32Array(w);
  for (let it = 0; it < 120; it++) {
    for (let i = 0; i < n; i++) {
      if (!free[i]) continue;
      let s = 0;
      const k0 = deg[i], k1 = deg[i + 1];
      for (let k = k0; k < k1; k++) s += w[adj[k]];
      next[i] = k1 > k0 ? s / (k1 - k0) : w[i];
    }
    [w, next] = [next, w];
  }
  const out = new Float32Array(count);
  for (let i = 0; i < count; i++) out[i] = w[ids[i]];
  return out;
}

// certainly arm: the outer half of the sleeve, from the glove up to the deltoid
const isArmSeed = (x, y, az) => az > 0.2 && x > -0.03 && y < 0.18 && y > -0.07;

class MinHeap {
  constructor(cap) { this.i = new Int32Array(cap * 4); this.k = new Float32Array(cap * 4); this.size = 0; }
  push(i, k) {
    if (this.size >= this.i.length) {
      const ni = new Int32Array(this.i.length * 2); ni.set(this.i); this.i = ni;
      const nk = new Float32Array(this.k.length * 2); nk.set(this.k); this.k = nk;
    }
    let p = this.size++;
    while (p > 0) {
      const q = (p - 1) >> 1;
      if (this.k[q] <= k) break;
      this.i[p] = this.i[q]; this.k[p] = this.k[q]; p = q;
    }
    this.i[p] = i; this.k[p] = k;
  }
  pop() {
    const top = this.i[0];
    const li = this.i[--this.size], lk = this.k[this.size];
    let p = 0;
    for (;;) {
      let c = 2 * p + 1;
      if (c >= this.size) break;
      if (c + 1 < this.size && this.k[c + 1] < this.k[c]) c++;
      if (this.k[c] >= lk) break;
      this.i[p] = this.i[c]; this.k[p] = this.k[c]; p = c;
    }
    this.i[p] = li; this.k[p] = lk;
    return top;
  }
}

function weightsFor(x, y, z, armW) {
  const w = {};
  const add = (n, v) => { if (v > 1e-4) w[n] = (w[n] || 0) + v; };
  const s = z < 0 ? 'L' : 'R';

  // arms: found on the surface (see armWeights); the shoulder joint itself
  // turns into the chest above the deltoid
  const arm = armW * (1 - ss(0.22, 0.29, y));
  // legs: everything below the crotch
  const leg = (1 - ss(-0.135, -0.07, y)) * (1 - arm);
  const torso = Math.max(0, 1 - arm - leg);

  if (arm > 0) {
    const upper = ss(0.045, 0.105, y);
    const hand = 1 - ss(-0.085, -0.045, y);
    add(`shoulder${s}`, arm * upper);
    add(`hand${s}`, arm * (1 - upper) * hand);
    add(`elbow${s}`, arm * (1 - upper) * (1 - hand));
  }
  if (leg > 0) {
    const above = ss(-0.29, -0.22, y); // thigh vs shin
    const foot = 1 - ss(-0.435, -0.395, y);
    add(`thigh${s}`, leg * above);
    add(`foot${s}`, leg * (1 - above) * foot);
    add(`knee${s}`, leg * (1 - above) * (1 - foot));
  }
  if (torso > 0) {
    const head = ss(0.3, 0.345, y) * ss(-0.07, 0.0, x);
    const chest = ss(0.08, 0.17, y) * (1 - head);
    const hips = 1 - ss(-0.06, 0.04, y);
    add('head', torso * head);
    add('chest', torso * chest);
    add('hips', torso * (1 - head - chest) * hips);
    add('spine', torso * Math.max(0, 1 - head - chest) * (1 - hips));
  }
  return w;
}

/** Replace the GLB's rigid mesh with a skinned, rigged copy (once). */
export function rigAstronaut(gltf) {
  if (gltf.userData.rigged) return gltf;
  let src = null;
  gltf.scene.traverse((o) => { if (o.isMesh && !src) src = o; });
  if (!src) return gltf;

  // ---- skeleton ----
  const bones = {};
  const world = {};
  JOINTS.forEach(([name, parent, pos]) => {
    const b = new THREE.Bone();
    b.name = `rig_${name}`;
    world[name] = new THREE.Vector3(...pos);
    if (parent) {
      b.position.copy(world[name]).sub(world[parent]);
      bones[parent].add(b);
    } else b.position.copy(world[name]);
    bones[name] = b;
  });
  const order = JOINTS.map(([n]) => n);
  const index = Object.fromEntries(order.map((n, i) => [n, i]));

  // ---- skin weights ----
  const geo = src.geometry.clone();
  const P = geo.attributes.position;
  const armW = geo.index ? armWeights(P, geo.index.array) : new Float32Array(P.count);
  const si = new Uint16Array(P.count * 4);
  const sw = new Float32Array(P.count * 4);
  for (let i = 0; i < P.count; i++) {
    const w = Object.entries(weightsFor(P.getX(i), P.getY(i), P.getZ(i), armW[i]))
      .sort((a, b) => b[1] - a[1])
      .slice(0, 4);
    const sum = w.reduce((t, [, v]) => t + v, 0) || 1;
    w.forEach(([n, v], k) => {
      si[i * 4 + k] = index[n];
      sw[i * 4 + k] = v / sum;
    });
    if (!w.length) { si[i * 4] = index.spine; sw[i * 4] = 1; }
  }
  geo.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(si, 4));
  geo.setAttribute('skinWeight', new THREE.Float32BufferAttribute(sw, 4));

  // Where a sleeve happens to touch the body below the shoulder, the few
  // triangles joining them would stretch into a sheet when the arm swings:
  // drop just those (they sit in the armpit / against the hip, out of sight).
  if (geo.index) {
    const I = geo.index.array;
    const keep = [];
    for (let t = 0; t < I.length; t += 3) {
      const a = I[t], b = I[t + 1], c = I[t + 2];
      const lo = Math.min(armW[a], armW[b], armW[c]), hi = Math.max(armW[a], armW[b], armW[c]);
      const top = Math.max(P.getY(a), P.getY(b), P.getY(c));
      if (hi - lo > 0.5 && top < 0.12) continue;
      keep.push(a, b, c);
    }
    geo.setIndex(keep);
  }
  geo.userData.armWeight = armW; // for debugging the split

  const mesh = new THREE.SkinnedMesh(geo, src.material);
  mesh.name = src.name;
  mesh.position.copy(src.position);
  mesh.quaternion.copy(src.quaternion);
  mesh.scale.copy(src.scale);
  mesh.add(bones.hips);
  mesh.updateMatrixWorld(true);
  mesh.bind(new THREE.Skeleton(order.map((n) => bones[n])));
  mesh.frustumCulled = false;

  src.parent.add(mesh);
  src.parent.remove(src);
  gltf.userData.rigged = true;
  return gltf;
}

export const RIG_BONES = JOINTS.map(([n]) => n);
