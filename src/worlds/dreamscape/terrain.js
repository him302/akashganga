import * as THREE from 'three';
import { fbm2 } from '../../utils/noise.js';
import { ss } from './common.js';

/*
 * The Dreamscape ground: the meadow ridge we walk on, the valley below it,
 * forested mountains beyond, and a horseshoe gorge where a river drops off a
 * plateau as a waterfall into a plunge pool, then winds away along the valley.
 */

export const FALLS = { x: -100, z: -470, drop: 70, half: 80 };

/** The cliff line: a horseshoe opening toward the meadow. */
export const cliffZ = (x) => FALLS.z + 0.011 * (x - FALLS.x) ** 2;
const plateauMask = (x) => 1 - ss(Math.abs(x - FALLS.x), FALLS.half, FALLS.half + 110);
export const POOL = { x: FALLS.x, z: FALLS.z + 26, r: 22 };

function baseHeight(x, z) {
  const r = Math.hypot(x, z);
  let h = fbm2(x * 0.0035 + 3.1, z * 0.0035 - 7.3, 5) * 18;
  // the ridge we walk on, falling away into the valley ahead
  h += 40 * Math.exp(-Math.pow(z / 60, 2)) * (0.85 + 0.15 * Math.cos(x * 0.004));
  h -= 26 * ss(-z, 60, 420) * (1 - ss(r, 600, 1200));
  // soft rolling mounds in the meadow
  h += fbm2(x * 0.035, z * 0.035, 3) * 1.3;
  // steep forested mountains all around
  const ridged = 1 - Math.abs(fbm2(x * 0.0017 + 11.0, z * 0.0017 + 5.0, 4) * 1.6);
  // ...that sink again before the edge of the terrain sheet (the far ranges take over there)
  const edge = 1 - ss(Math.max(Math.abs(x), Math.abs(z)), 1250, 1750);
  h += ss(r, 420, 1500) * Math.pow(Math.max(ridged, 0), 2.2) * 520 * edge;
  h -= (1 - edge) * 60;
  // the plateau the river falls from: it rises just behind the cliff wall
  // (the ground behind the cliff keeps climbing toward the mountains)
  if (z < -200 && Math.abs(x - FALLS.x) < 240) {
    const cz = cliffZ(x);
    const behind = cz - z;
    h += plateauMask(x) * ss(behind, 2, 14) * (FALLS.drop + Math.max(0, behind - 14) * 0.3);
  }
  return h;
}

// ---- river paths (sampled once): water levels only ever fall downstream ----
function samplePath(pts, step) {
  const curve = new THREE.CatmullRomCurve3(pts.map(([x, z]) => new THREE.Vector3(x, 0, z)));
  const n = Math.ceil(curve.getLength() / step);
  return curve.getSpacedPoints(n).map((p) => ({ x: p.x, z: p.z }));
}
function levels(path, dropBelow) {
  let level = Infinity;
  for (const p of path) {
    p.ground = baseHeight(p.x, p.z);
    level = Math.min(level, p.ground - dropBelow);
    p.level = level;
  }
  return path;
}

// on the plateau, down to the lip of the falls
export const UPSTREAM = levels(
  samplePath(
    [[FALLS.x - 30, FALLS.z - 260], [FALLS.x + 20, FALLS.z - 170], [FALLS.x - 15, FALLS.z - 80], [FALLS.x, FALLS.z - 35], [FALLS.x, FALLS.z - 16]],
    6
  ),
  2.2
);
// the last stretch runs out over the lip of the cliff at the same level
UPSTREAM.push({ x: FALLS.x, z: FALLS.z + 1, level: UPSTREAM[UPSTREAM.length - 1].level, ground: -Infinity });
// from the plunge pool, out between the arms of the horseshoe and away along the valley
export const DOWNSTREAM = levels(
  samplePath(
    [[POOL.x, POOL.z], [POOL.x + 5, POOL.z + 45], [POOL.x + 20, POOL.z + 115], [POOL.x + 80, POOL.z + 152], [POOL.x + 200, POOL.z + 145], [POOL.x + 350, POOL.z + 115], [POOL.x + 520, POOL.z + 60]],
    8
  ),
  2.6
);
export const LIP_Y = UPSTREAM[UPSTREAM.length - 1].level;
export const POOL_Y = Math.min(DOWNSTREAM[0].level, baseHeight(POOL.x, POOL.z) - 2.6);

function nearest(path, x, z) {
  let best = Infinity, bi = 0;
  for (let i = 0; i < path.length; i++) {
    const d = (path[i].x - x) ** 2 + (path[i].z - z) ** 2;
    if (d < best) { best = d; bi = i; }
  }
  return [Math.sqrt(best), path[bi]];
}

export function heightAt(x, z) {
  let h = baseHeight(x, z);
  if (z < -240 && z > -800 && x > FALLS.x - 300 && x < FALLS.x + 700) {
    // river beds, cut so the water always sits a little below the banks
    for (const path of [UPSTREAM, DOWNSTREAM]) {
      const [d, p] = nearest(path, x, z);
      if (d < 40) {
        const bed = p.level - 2.2;
        const k = Math.exp(-((d / 12) ** 2));
        if (h > bed) h = h + (bed - h) * k;
      }
    }
    // the plunge pool
    const pd = Math.hypot(x - POOL.x, z - POOL.z);
    if (pd < 60) {
      const bed = POOL_Y - 4;
      const k = Math.exp(-((pd / 24) ** 2.5));
      if (h > bed) h = h + (bed - h) * k;
    }
  }
  return h;
}
