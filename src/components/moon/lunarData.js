import * as THREE from 'three';

/*
 * Real near-side features, so the procedural Moon reads as *the* Moon.
 * Selenographic latitude / longitude in degrees (east positive).
 * Object space: +Z = sub-Earth point (near-side centre), +Y = north, +X = east.
 */
const R_KM = 1737.4;

export function selenoDir(latDeg, lonDeg) {
  const lat = THREE.MathUtils.degToRad(latDeg);
  const lon = THREE.MathUtils.degToRad(lonDeg);
  return new THREE.Vector3(Math.cos(lat) * Math.sin(lon), Math.sin(lat), Math.cos(lat) * Math.cos(lon));
}

// [name, lat, lon, angular radius (deg), mountain ring?]
export const MARIA = [
  ['Imbrium', 33, -16, 18.5, true],
  ['Serenitatis', 28, 17.5, 10, true],
  ['Crisium', 17, 59, 8.5, true],
  ['Tranquillitatis', 8.5, 31.4, 12.5, false],
  ['Fecunditatis', -7.8, 51.3, 10, false],
  ['Nectaris', -15.2, 35.5, 5.5, true],
  ['Nubium', -21.3, -16.6, 10.5, false],
  ['Humorum', -24.4, -38.6, 6.5, true],
  ['Cognitum', -10, -23, 5, false],
  ['Insularum', 7.5, -30.9, 8, false],
  ['Vaporum', 13.3, 3.6, 4, false],
  ['Frigoris W', 55, -35, 4, false],
  ['Frigoris C', 56, -12, 5, false],
  ['Frigoris E', 57, 8, 5, false],
  ['Frigoris FE', 56, 26, 4.2, false],
  ['Procellarum N', 30, -48, 10, false],
  ['Procellarum C', 18, -56, 14, false],
  ['Procellarum S', 3, -52, 12, false],
  ['Procellarum SE', -6, -43, 8, false],
  ['Marginis', 13, 86, 3.5, false],
  ['Smythii', -1.7, 87, 4.5, true],
  ['Australe', -38.9, 93, 5.5, false],
  ['Orientale', -19, -95, 3.2, true],
  ['Moscoviense', 27.3, 147.9, 3.2, true],
];

// [name, lat, lon, radius km, rays, darkFloor, age(0 fresh..1 old), freshness]
export const NAMED_CRATERS = [
  ['Tycho', -43.3, -11.2, 43, 1.0, 0, 0.0, 1.0],
  ['Copernicus', 9.6, -20.1, 47, 0.75, 0, 0.1, 0.8],
  ['Kepler', 8.1, -38.0, 16, 0.55, 0, 0.0, 0.9],
  ['Aristarchus', 23.7, -47.4, 20, 0.45, 0, 0.0, 1.4],
  ['Plato', 51.6, -9.4, 50, 0, 1.0, 0.5, 0],
  ['Clavius', -58.4, -14.4, 113, 0, 0, 0.75, 0],
  ['Grimaldi', -5.2, -68.6, 86, 0, 0.9, 0.7, 0],
  ['Ptolemaeus', -9.3, -1.9, 77, 0, 0.35, 0.8, 0],
  ['Theophilus', -11.4, 26.4, 50, 0, 0, 0.25, 0.25],
  ['Langrenus', -8.9, 61.1, 66, 0.2, 0, 0.3, 0.3],
  ['Petavius', -25.3, 60.4, 88, 0, 0, 0.5, 0],
  ['Archimedes', 29.7, -4.0, 41, 0, 0.6, 0.4, 0],
  ['Eratosthenes', 14.5, -11.3, 29, 0, 0, 0.35, 0.1],
  ['Proclus', 16.1, 46.8, 14, 0.4, 0, 0.0, 0.9],
];

export function mariaUniform() {
  return MARIA.map(([, lat, lon, r, ring]) => {
    const d = selenoDir(lat, lon);
    const a = THREE.MathUtils.degToRad(r);
    return new THREE.Vector4(d.x, d.y, d.z, ring ? a : -a);
  });
}

export function namedUniforms() {
  const A = [], B = [];
  for (const [, lat, lon, km, rays, dark, age, fresh] of NAMED_CRATERS) {
    const d = selenoDir(lat, lon);
    A.push(new THREE.Vector4(d.x, d.y, d.z, km / R_KM));
    B.push(new THREE.Vector4(rays, dark, age, fresh));
  }
  return { A, B };
}
