import * as THREE from 'three';
import { bakeMoon } from './components/moon/MoonBaker.js';
import { Moon } from './components/moon/Moon.js';
import { MoonCamera } from './animations/moonCamera.js';

/* ---------------- renderer ---------------- */
const canvas = document.getElementById('moon-gl');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
const maxDPR = Math.min(window.devicePixelRatio, 1.75);
let dpr = Math.min(maxDPR, 1.5);
renderer.setPixelRatio(dpr);
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;
renderer.setClearColor(0x000000, 1);

// pure black space: no stars, no nebula
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x000000);
const camera = new THREE.PerspectiveCamera(30, window.innerWidth / window.innerHeight, 0.0005, 50);

// one strong directional sun, from the right, ~65° from the line of sight
const SUN_DIR = new THREE.Vector3(0.9, 0.12, 0.42).normalize();

const rig = new MoonCamera(camera, SUN_DIR);

/* ---------------- quality ---------------- */
const params = new URLSearchParams(location.search);
const isMobile = /Android|iPhone|iPad|Mobile/i.test(navigator.userAgent);
const bakeSize = params.get('q') === 'ultra' ? 2048 : isMobile ? 768 : 1536;

/* ---------------- DOM ---------------- */
const loader = document.getElementById('moon-loader');
const progressEl = document.getElementById('moon-progress');
const barEl = document.getElementById('moon-bar');
const altEl = document.getElementById('moon-alt');

const sections = document.querySelectorAll('.moon-sec');
const io = new IntersectionObserver(
  (entries) => entries.forEach((e) => e.target.classList.toggle('is-in', e.isIntersecting)),
  { threshold: 0.35 }
);
sections.forEach((s) => io.observe(s));

function scrollProgress() {
  const max = document.documentElement.scrollHeight - window.innerHeight;
  return max > 0 ? window.scrollY / max : 0;
}
window.addEventListener('scroll', () => rig.setScroll(scrollProgress()), { passive: true });

/* ---------------- moon rotation: slow spin + drag with inertia ---------------- */
const spin = { yaw: 0, pitch: 0, vYaw: 0, vPitch: 0, dragging: false, lx: 0, ly: 0 };
canvas.addEventListener('pointerdown', (e) => {
  spin.dragging = true;
  spin.lx = e.clientX;
  spin.ly = e.clientY;
  canvas.classList.add('is-dragging');
  canvas.setPointerCapture(e.pointerId);
});
canvas.addEventListener('pointermove', (e) => {
  if (!spin.dragging) return;
  const dx = e.clientX - spin.lx, dy = e.clientY - spin.ly;
  spin.lx = e.clientX;
  spin.ly = e.clientY;
  // closer to the surface => finer control
  const alt = Math.max(camera.position.length() - 1, 0.04);
  const k = 0.0035 * Math.min(1, alt * 0.6);
  spin.vYaw = dx * k * 60;
  spin.vPitch = dy * k * 60;
});
const endDrag = () => {
  spin.dragging = false;
  canvas.classList.remove('is-dragging');
};
canvas.addEventListener('pointerup', endDrag);
canvas.addEventListener('pointercancel', endDrag);

/* ---------------- build ---------------- */
let moon = null;

bakeMoon(renderer, {
  size: bakeSize,
  strips: isMobile ? 8 : 4,
  onProgress: (p) => {
    const v = Math.round(p * 100);
    progressEl.textContent = `${v}%`;
    barEl.style.width = `${v}%`;
  },
}).then((surface) => {
  moon = new Moon(surface, { heightScale: 1.6 });
  scene.add(moon.group);
  rig.setScroll(scrollProgress());
  rig.progress = rig.target;
  // compile before revealing to avoid a first-frame hitch
  renderer.compile(scene, camera);
  requestAnimationFrame(() => loader.classList.add('is-done'));
  // expose for debugging
  window.__moon = { moon, rig, renderer, camera, SUN_DIR };
});

/* ---------------- adaptive resolution (keeps FPS smooth) ---------------- */
let acc = 0, frames = 0;
function adaptResolution(dt) {
  acc += dt;
  frames++;
  if (acc < 1.5) return;
  const ms = (acc / frames) * 1000;
  acc = 0;
  frames = 0;
  let next = dpr;
  if (ms > 24) next = Math.max(0.7, dpr - 0.15);
  else if (ms < 13) next = Math.min(maxDPR, dpr + 0.1);
  if (Math.abs(next - dpr) > 0.01) {
    dpr = next;
    renderer.setPixelRatio(dpr);
  }
}

/* ---------------- loop ---------------- */
const clock = new THREE.Clock();
const KM_PER_UNIT = 1737.4;
function frame() {
  const dt = Math.min(clock.getDelta(), 0.05);
  if (moon) {
    // slow sidereal-like spin, faded out near the surface so flying stays calm
    const alt = camera.position.length() - 1;
    const autoSpin = 0.012 * THREE.MathUtils.smoothstep(alt, 0.1, 1.5);
    if (!spin.dragging) {
      spin.vYaw *= Math.exp(-dt * 2.0);
      spin.vPitch *= Math.exp(-dt * 2.0);
    }
    spin.yaw += (spin.vYaw + autoSpin) * dt;
    spin.pitch = THREE.MathUtils.clamp(spin.pitch + spin.vPitch * dt, -0.9, 0.9);
    moon.group.rotation.set(spin.pitch, spin.yaw, 0, 'XYZ');

    rig.update(dt);
    moon.update(camera, SUN_DIR);
    // camera-like exposure: the full disc is exposed brighter than a close pass
    renderer.toneMappingExposure = THREE.MathUtils.lerp(0.8, 1.05, THREE.MathUtils.smoothstep(alt, 0.05, 1.2));

    const km = Math.max(0, (camera.position.length() - 1) * KM_PER_UNIT);
    altEl.textContent = `ALT ${Math.round(km).toLocaleString('en-US')} km`;
    adaptResolution(dt);
  }
  renderer.render(scene, camera);
  requestAnimationFrame(frame);
}
frame();

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  renderer.setSize(window.innerWidth, window.innerHeight);
});
