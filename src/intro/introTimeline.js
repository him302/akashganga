import * as THREE from 'three';
import gsap from 'gsap';

/*
 * The master timeline of the opening (seconds). A paused GSAP timeline that
 * is scrubbed (tl.time(t)).
 * A simple collision: the two galaxies appear, fall together, pass, swing
 * back and merge, while the camera slowly closes in and circles once; then
 * the merged nucleus floods the screen with white.
 */
export const T = {
  glare: 32.2, //   the nucleus starts to flare
  white: 34.3, //   screen fully white: the journey takes over underneath
};

// camera keys: t, distance, azimuth (deg), elevation (deg), fov, look offset (world)
const CAM = [
  [0, 240, 10, 34, 46, [0, 0, 0]],
  [8, 150, 24, 34, 46, [0, 0, 0]],
  [16, 112, 44, 32, 46, [0, 0, 0]],
  [24, 98, 64, 30, 46, [0, 0, 0]],
  [30, 74, 78, 26, 46, [0, 0, 0]],
  [32.4, 28, 84, 20, 52, [0, 0, 0]],
  [34.3, 7, 86, 14, 60, [0, 0, 0]],
];

// Catmull-Rom through the keys, per parameter
function spline(keys, t, idx) {
  if (t <= keys[0][0]) return keys[0][idx];
  const n = keys.length;
  if (t >= keys[n - 1][0]) return keys[n - 1][idx];
  let i = 0;
  while (i < n - 2 && t > keys[i + 1][0]) i++;
  const k0 = keys[Math.max(0, i - 1)], k1 = keys[i], k2 = keys[i + 1], k3 = keys[Math.min(n - 1, i + 2)];
  const u = (t - k1[0]) / (k2[0] - k1[0]);
  // non-uniform keys: scale tangents by the neighbouring spans
  const m1 = ((k2[idx] - k0[idx]) / (k2[0] - k0[0] || 1)) * (k2[0] - k1[0]);
  const m2 = ((k3[idx] - k1[idx]) / (k3[0] - k1[0] || 1)) * (k2[0] - k1[0]);
  const u2 = u * u, u3 = u2 * u;
  return (2 * u3 - 3 * u2 + 1) * k1[idx] + (u3 - 2 * u2 + u) * m1 + (-2 * u3 + 3 * u2) * k2[idx] + (u3 - u2) * m2;
}

const DEG = Math.PI / 180;
export function orbitPos(dist, az, el, out) {
  return out.set(Math.cos(el * DEG) * Math.sin(az * DEG) * dist, Math.sin(el * DEG) * dist, Math.cos(el * DEG) * Math.cos(az * DEG) * dist);
}

/** Camera pose at intro time t (orbiting the common centre of mass). */
export function cameraAt(t, out) {
  orbitPos(spline(CAM, t, 1), spline(CAM, t, 2), spline(CAM, t, 3), out.pos);
  out.fov = spline(CAM, t, 4);
  out.look.set(0, 0, 0);
  out.film = 0;
  return out;
}

/**
 * The state animated by the master timeline: simulated time (slowed around
 * the dramatic moments), visibility of galaxies and background, core glows,
 * star-formation strength, bloom and the glare.
 */
export function createIntroTimeline(state) {
  const tl = gsap.timeline({ paused: true });
  const s = state;
  tl.set(s, { simT: 0, gal: 0, bg: 0, glow: 0, centre: 0, burst: 1, bloom: 0, lens: 0 }, 0)
    .to(s, { bg: 1, duration: 2.5, ease: 'sine.inOut' }, 0)
    .to(s, { gal: 1, duration: 3, ease: 'sine.inOut' }, 0.8)
    .to(s, { glow: 1, duration: 3, ease: 'sine.inOut' }, 1.2)
    // simulated time: approach, first passage, swing out, fall back, merge
    .to(s, { simT: 1.5, duration: 4, ease: 'power1.in' }, 1)
    .to(s, { simT: 8, duration: 6, ease: 'none' }, 5)
    .to(s, { simT: 12.5, duration: 5, ease: 'sine.inOut' }, 11)
    .to(s, { simT: 24, duration: 9, ease: 'none' }, 16)
    .to(s, { simT: 34, duration: 7, ease: 'sine.out' }, 25)
    .to(s, { simT: 35, duration: 2.5, ease: 'none' }, 32)
    .to(s, { lens: 1, duration: 6, ease: 'sine.inOut' }, 6)
    // the merged nucleus brightens, then flares toward the camera
    .to(s, { centre: 0.35, duration: 4, ease: 'sine.inOut' }, 26)
    .to(s, { centre: 2.2, bloom: 0.9, duration: 2.6, ease: 'power3.in' }, 31.4)
    .set({}, {}, T.white + 0.1);

  // record start values so scrubbing works both ways
  tl.time(tl.duration(), true);
  tl.time(0, true);
  return tl;
}

/**
 * The glare at the end of the collision, as its own scrubbed timeline
 * (time 0 = T.glare).
 */
export function createGlareTimeline(glare) {
  const u = glare.uniforms;
  const W = T.white - T.glare;
  const tl = gsap.timeline({ paused: true });
  tl.set(u.uPoint, { value: 0 }, 0)
    .set(u.uRays, { value: 0 }, 0)
    .set(u.uRadius, { value: 0 }, 0)
    .set(u.uWhite, { value: 0 }, 0)
    .set(u.uReveal, { value: 0 }, 0)
    // A: a tiny, intensely bright centre
    .to(u.uPoint, { value: 2.4, duration: 1.2, ease: 'power3.in' }, 0)
    .to(u.uRays, { value: 0.9, duration: 1.2, ease: 'power2.in' }, 0)
    // B-D: the light floods out from it and fills the screen
    .to(u.uWhite, { value: 0.98, duration: 0.3, ease: 'power2.out' }, 1.15)
    .to(u.uRadius, { value: 1.12, duration: 0.95, ease: 'power3.in' }, 1.15)
    .to(u.uPoint, { value: 0, duration: 0.25 }, W - 0.25)
    .to(u.uRays, { value: 0, duration: 0.25 }, W - 0.25);
  tl.time(tl.duration(), true);
  tl.time(0, true);
  return tl;
}

export const smooth = (a, b, x) => THREE.MathUtils.smoothstep(x, a, b);
