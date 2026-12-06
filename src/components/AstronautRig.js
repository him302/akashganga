import * as THREE from 'three';

/*
 * Auto-rig for the user's astronaut.
 *
 * The Tripo GLB is one rigid mesh with no skeleton, so nothing can bend.
 * This builds a skinned copy at load time: a 16-bone humanoid skeleton is
 * placed from the measured proportions of the mesh, and every vertex gets
 * smooth skin weights from body-region rules (legs separate below the crotch;
 * the arms are fused to the torso in this mesh, so they are claimed by
 * lateral distance with a soft seam - keep arm swings moderate).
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

function weightsFor(x, y, z) {
  const w = {};
  const add = (n, v) => { if (v > 1e-4) w[n] = (w[n] || 0) + v; };
  const s = z < 0 ? 'L' : 'R';
  const az = Math.abs(z);

  // arms: lateral, from the shoulder down to the hands (fused to the torso)
  const arm = ss(0.172, 0.198, az) * (1 - ss(0.2, 0.27, y)) * ss(-0.17, -0.13, y);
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
  const si = new Uint16Array(P.count * 4);
  const sw = new Float32Array(P.count * 4);
  for (let i = 0; i < P.count; i++) {
    const w = Object.entries(weightsFor(P.getX(i), P.getY(i), P.getZ(i)))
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
