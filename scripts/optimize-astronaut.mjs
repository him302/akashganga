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

const map = new Map();
const remap = new Uint32Array(nv);
const acc = []; // [px,py,pz,nx,ny,nz,u,v,count]
for (let i = 0; i < nv; i++) {
  const cx = Math.floor((P[i * 3] - min[0]) / cell), cy = Math.floor((P[i * 3 + 1] - min[1]) / cell), cz = Math.floor((P[i * 3 + 2] - min[2]) / cell);
  const cu = Math.floor(T[i * 2] * UVC / 8), cv = Math.floor(T[i * 2 + 1] * UVC / 8);
  const key = `${cx},${cy},${cz},${cu},${cv}`;
  let id = map.get(key);
  if (id === undefined) { id = acc.length / 9; map.set(key, id); acc.push(0, 0, 0, 0, 0, 0, 0, 0, 0); }
  const o = id * 9;
  acc[o] += P[i * 3]; acc[o + 1] += P[i * 3 + 1]; acc[o + 2] += P[i * 3 + 2];
  acc[o + 3] += N[i * 3]; acc[o + 4] += N[i * 3 + 1]; acc[o + 5] += N[i * 3 + 2];
  acc[o + 6] += T[i * 2]; acc[o + 7] += T[i * 2 + 1]; acc[o + 8]++;
  remap[i] = id;
}
const outV = acc.length / 9;
const pos = new Float32Array(outV * 3), nor = new Float32Array(outV * 3), uv = new Float32Array(outV * 2);
for (let v = 0; v < outV; v++) {
  const o = v * 9, c = acc[o + 8];
  pos.set([acc[o] / c, acc[o + 1] / c, acc[o + 2] / c], v * 3);
  const l = Math.hypot(acc[o + 3], acc[o + 4], acc[o + 5]) || 1;
  nor.set([acc[o + 3] / l, acc[o + 4] / l, acc[o + 5] / l], v * 3);
  uv.set([acc[o + 6] / c, acc[o + 7] / c], v * 2);
}
const tris = [];
const seen = new Set();
for (let t = 0; t < I.length; t += 3) {
  const a = remap[I[t]], b = remap[I[t + 1]], c = remap[I[t + 2]];
  if (a === b || b === c || a === c) continue;
  const s = [a, b, c].sort((x, y) => x - y).join(',');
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
