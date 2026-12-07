// Shrinks the Tripo astronaut (1M verts / 2M tris / 58 MB) into a web-weight GLB.
//   node scripts/optimize-astronaut.mjs [cellsAlongHeight=220]
// Vertex clustering: vertices are merged per (position cell, UV cell) so texture seams
// never collapse; positions/uvs are averaged, normals re-averaged from the originals.
// The textures (≈2 MB of JPEG) are copied untouched; the detail lives in the normal map.
import fs from 'node:fs';

const SRC = 'backup/astronaut-original.glb';
const DST = 'src/assets/astronaut-web.glb';
const CELLS = +(process.argv[2] || 220);

const buf = fs.readFileSync(SRC);
const jsonLen = buf.readUInt32LE(12);
const json = JSON.parse(buf.subarray(20, 20 + jsonLen).toString());
const binStart = 20 + jsonLen + 8;
const bin = buf.subarray(binStart);

function view(accIndex, Ctor, comps) {
  const a = json.accessors[accIndex];
  const bv = json.bufferViews[a.bufferView];
  const off = (bv.byteOffset || 0) + (a.byteOffset || 0);
  const ab = bin.buffer.slice(bin.byteOffset + off, bin.byteOffset + off + a.count * comps * Ctor.BYTES_PER_ELEMENT);
  return new Ctor(ab);
}

const prim = json.meshes[0].primitives[0];
const P = view(prim.attributes.POSITION, Float32Array, 3);
const N = view(prim.attributes.NORMAL, Float32Array, 3);
const T = view(prim.attributes.TEXCOORD_0, Float32Array, 2);
const idxAcc = json.accessors[prim.indices];
const I = view(prim.indices, idxAcc.componentType === 5125 ? Uint32Array : Uint16Array, 1);
const nv = P.length / 3;

let min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
for (let i = 0; i < nv; i++) for (let k = 0; k < 3; k++) { min[k] = Math.min(min[k], P[i * 3 + k]); max[k] = Math.max(max[k], P[i * 3 + k]); }
const size = Math.max(max[0] - min[0], max[1] - min[1], max[2] - min[2]);
const cell = size / CELLS;
const UVC = 512; // uv grid: separates islands that share a position (seams)

// Two-level clustering. The position cell alone decides where a vertex goes
// (and its normal), so both sides of a UV seam weld to the exact same point.
// The UV cell only splits the vertex so each texture island keeps its own uv.
// (Averaging positions per (position, uv) cluster opened cracks along every seam.)
const posMap = new Map();
const pAcc = []; // [px,py,pz,nx,ny,nz,count] per position cell
const pid = new Uint32Array(nv);
for (let i = 0; i < nv; i++) {
  const cx = Math.floor((P[i * 3] - min[0]) / cell), cy = Math.floor((P[i * 3 + 1] - min[1]) / cell), cz = Math.floor((P[i * 3 + 2] - min[2]) / cell);
  const key = `${cx},${cy},${cz}`;
  let id = posMap.get(key);
  if (id === undefined) { id = pAcc.length / 7; posMap.set(key, id); pAcc.push(0, 0, 0, 0, 0, 0, 0); }
  const o = id * 7;
  pAcc[o] += P[i * 3]; pAcc[o + 1] += P[i * 3 + 1]; pAcc[o + 2] += P[i * 3 + 2];
  pAcc[o + 3] += N[i * 3]; pAcc[o + 4] += N[i * 3 + 1]; pAcc[o + 5] += N[i * 3 + 2];
  pAcc[o + 6]++;
  pid[i] = id;
}
const map = new Map();
const remap = new Uint32Array(nv);
const acc = []; // [positionCell, u, v, count]
for (let i = 0; i < nv; i++) {
  const cu = Math.floor(T[i * 2] * UVC / 8), cv = Math.floor(T[i * 2 + 1] * UVC / 8);
  const key = `${pid[i]},${cu},${cv}`;
  let id = map.get(key);
  if (id === undefined) { id = acc.length / 4; map.set(key, id); acc.push(pid[i], 0, 0, 0); }
  const o = id * 4;
  acc[o + 1] += T[i * 2]; acc[o + 2] += T[i * 2 + 1]; acc[o + 3]++;
  remap[i] = id;
}
const outV = acc.length / 4;
const pos = new Float32Array(outV * 3), nor = new Float32Array(outV * 3), uv = new Float32Array(outV * 2);
for (let v = 0; v < outV; v++) {
  const o = v * 4, q = acc[o] * 7, c = pAcc[q + 6];
  pos.set([pAcc[q] / c, pAcc[q + 1] / c, pAcc[q + 2] / c], v * 3);
  const l = Math.hypot(pAcc[q + 3], pAcc[q + 4], pAcc[q + 5]) || 1;
  nor.set([pAcc[q + 3] / l, pAcc[q + 4] / l, pAcc[q + 5] / l], v * 3);
  uv.set([acc[o + 1] / acc[o + 3], acc[o + 2] / acc[o + 3]], v * 2);
}
const tris = [];
const seen = new Set();
for (let t = 0; t < I.length; t += 3) {
  const a = remap[I[t]], b = remap[I[t + 1]], c = remap[I[t + 2]];
  // degenerate / duplicate tests use the welded position, not the uv-split vertex
  const pa = acc[a * 4], pb = acc[b * 4], pc = acc[c * 4];
  if (pa === pb || pb === pc || pa === pc) continue;
  const m = Math.min(pa, pb, pc); // rotate so the smallest comes first, keeping winding
  const s = m === pa ? `${pa},${pb},${pc}` : m === pb ? `${pb},${pc},${pa}` : `${pc},${pa},${pb}`;
  if (seen.has(s)) continue;
  seen.add(s);
  tris.push(a, b, c);
}
const idx = new Uint32Array(tris);

// ---- write the GLB: new geometry + original images ----
const chunks = [];
let offset = 0;
const views = [];
function addView(u8, target) {
  const pad = (4 - (offset % 4)) % 4;
  if (pad) { chunks.push(Buffer.alloc(pad)); offset += pad; }
  views.push({ buffer: 0, byteOffset: offset, byteLength: u8.byteLength, ...(target ? { target } : {}) });
  chunks.push(Buffer.from(u8.buffer, u8.byteOffset, u8.byteLength));
  offset += u8.byteLength;
  return views.length - 1;
}
const pmin = [0, 1, 2].map((k) => Math.min(...Array.from({ length: outV }, (_, v) => pos[v * 3 + k]).slice(0, 1)));
let bmin = [Infinity, Infinity, Infinity], bmax = [-Infinity, -Infinity, -Infinity];
for (let v = 0; v < outV; v++) for (let k = 0; k < 3; k++) { bmin[k] = Math.min(bmin[k], pos[v * 3 + k]); bmax[k] = Math.max(bmax[k], pos[v * 3 + k]); }
void pmin;
const accessors = [
  { bufferView: addView(new Uint8Array(pos.buffer), 34962), componentType: 5126, count: outV, type: 'VEC3', min: bmin, max: bmax },
  { bufferView: addView(new Uint8Array(nor.buffer), 34962), componentType: 5126, count: outV, type: 'VEC3' },
  { bufferView: addView(new Uint8Array(uv.buffer), 34962), componentType: 5126, count: outV, type: 'VEC2' },
  { bufferView: addView(new Uint8Array(idx.buffer), 34963), componentType: 5125, count: idx.length, type: 'SCALAR' },
];
const images = json.images.map((im) => {
  const bv = json.bufferViews[im.bufferView];
  const data = bin.subarray(bv.byteOffset || 0, (bv.byteOffset || 0) + bv.byteLength);
  return { ...im, bufferView: addView(new Uint8Array(data)) };
});
const binBuf = Buffer.concat(chunks);
const out = {
  ...json,
  extensionsUsed: (json.extensionsUsed || []).filter((e) => e !== 'FB_ngon_encoding'),
  meshes: [{ ...json.meshes[0], primitives: [{ ...prim, attributes: { POSITION: 0, NORMAL: 1, TEXCOORD_0: 2 }, indices: 3, extensions: undefined }] }],
  accessors,
  bufferViews: views,
  buffers: [{ byteLength: binBuf.length }],
  images,
};
let jsonBuf = Buffer.from(JSON.stringify(out));
jsonBuf = Buffer.concat([jsonBuf, Buffer.alloc((4 - (jsonBuf.length % 4)) % 4, 0x20)]);
const binPadded = Buffer.concat([binBuf, Buffer.alloc((4 - (binBuf.length % 4)) % 4)]);
const header = Buffer.alloc(12);
header.writeUInt32LE(0x46546c67, 0); header.writeUInt32LE(2, 4);
header.writeUInt32LE(12 + 8 + jsonBuf.length + 8 + binPadded.length, 8);
const jh = Buffer.alloc(8); jh.writeUInt32LE(jsonBuf.length, 0); jh.writeUInt32LE(0x4e4f534a, 4);
const bh = Buffer.alloc(8); bh.writeUInt32LE(binPadded.length, 0); bh.writeUInt32LE(0x004e4942, 4);
fs.writeFileSync(DST, Buffer.concat([header, jh, jsonBuf, bh, binPadded]));
console.log(`verts ${nv} -> ${outV}, tris ${I.length / 3} -> ${idx.length / 3}, ${(fs.statSync(DST).size / 1048576).toFixed(1)} MB`);
