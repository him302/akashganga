import * as THREE from 'three';
import gsap from 'gsap';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';

import { LoadingScene } from './components/LoadingScene.js';
import { loadAstronautGLTF } from './components/Astronaut.js';
import { WorldManager } from './components/WorldManager.js';
import { TransitionPass, TRANSITION } from './components/TransitionPass.js';
import { AudioEngine } from './components/AudioEngine.js';
import { createApproachTimeline, createContactTimeline, createReleaseTimeline } from './animations/handAnimation.js';
import { createEnergyTimeline, createRevealTimeline, primeContact } from './animations/loadingTransition.js';
import { setupScroll } from './animations/scrollAnimation.js';
import { createCinemaPass, applyCinema } from './components/CinemaPass.js';
import { createCelestialMapPass } from './components/CelestialMapPass.js';
import { createGlarePass } from './components/GlarePass.js';
import { IntroController } from './intro/introController.js';
import { events } from './utils/events.js';
import { INTRO_SEC, P_INTRO } from './worlds/escapeTiming.js';

/*
 * COSMIC ODYSSEY
 *   intro   two spiral galaxies collide and merge, the nucleus floods the
 *           screen with light and the journey emerges        (intro/)
 *           (?hands: the earlier intro, two cosmic hands touch  (LoadingScene))
 *   opening the astronaut's escape plays by itself; the page cannot scroll
 *           until he floats in zero gravity                         (playOpening)
 *   journey one continuous, scroll-driven film through the worlds (WorldManager)
 */

history.scrollRestoration = 'manual';
window.scrollTo(0, 0);

/* ---------------- renderer & post ---------------- */
const canvas = document.getElementById('webgl');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
const PR = Math.min(window.devicePixelRatio, 2);
renderer.setPixelRatio(PR);
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.0;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;

const modelReady = loadAstronautGLTF();
modelReady.catch((err) => console.error('Failed to load astronaut model', err));

const params = new URLSearchParams(location.search);
const USE_HANDS = params.has('hands');
const loading = USE_HANDS ? new LoadingScene(renderer) : null;

const composerTarget = new THREE.WebGLRenderTarget(window.innerWidth * PR, window.innerHeight * PR, {
  type: THREE.HalfFloatType,
  samples: 4,
});
const composer = new EffectComposer(renderer, composerTarget);
const renderPass = new RenderPass(new THREE.Scene(), new THREE.PerspectiveCamera()); // scene set below
const bloom = new UnrealBloomPass(new THREE.Vector2(window.innerWidth, window.innerHeight), 0.55, 0.65, 0.82);

const journey = new WorldManager(renderer, { astronaut: modelReady, bloom });
const journeyPass = new TransitionPass(journey);
journeyPass.enabled = false;

// energy distortion at contact: a refracting ripple ring + gravitational pinch
const distortion = new ShaderPass({
  uniforms: {
    tDiffuse: { value: null },
    uRadius: { value: 0 },
    uStrength: { value: 0 },
    uPinch: { value: 0 },
    uAspect: { value: window.innerWidth / window.innerHeight },
    // gravitational lensing around up to two masses: (screen u, v, strength)
    uL1: { value: new THREE.Vector3() },
    uL2: { value: new THREE.Vector3() },
  },
  vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
  fragmentShader: `
    uniform sampler2D tDiffuse;
    uniform float uRadius, uStrength, uPinch, uAspect;
    uniform vec3 uL1, uL2;
    varying vec2 vUv;
    // light passing a mass is bent toward it: the image is pulled in around it
    vec2 lens(vec3 L){
      if (L.z <= 0.0) return vec2(0.0);
      vec2 d = vUv - L.xy; d.x *= uAspect;
      float r = length(d);
      vec2 o = -(d / max(r, 1e-4)) * L.z / (r + 0.03) * smoothstep(0.0, 0.05, r);
      o.x /= uAspect;
      return o;
    }
    void main(){
      vec2 d = vUv - 0.5;
      d.x *= uAspect;
      float r = length(d);
      vec2 dir = r > 1e-4 ? d / r : vec2(0.0);
      float ring = exp(-pow((r - uRadius * 0.75) / 0.035, 2.0));
      float off = ring * 0.012 * uStrength;
      off -= uPinch * 0.006 * exp(-r * r * 30.0) * smoothstep(0.0, 0.05, r);
      vec2 o = dir * off;
      o.x /= uAspect;
      o += lens(uL1) + lens(uL2);
      vec3 c;
      c.r = texture2D(tDiffuse, vUv + o * 1.15).r;
      c.g = texture2D(tDiffuse, vUv + o).g;
      c.b = texture2D(tDiffuse, vUv + o * 0.85).b;
      gl_FragColor = vec4(c, 1.0);
    }`,
});

composer.addPass(renderPass);
composer.addPass(journeyPass);
composer.addPass(bloom);
// film lens: motion blur, focus, light shafts, flare, grain
const cinemaPass = createCinemaPass();
composer.addPass(cinemaPass);
composer.addPass(distortion);
composer.addPass(new OutputPass());
// the opening's star-map background, laid in after tone mapping (exact pixels)
const celestial = createCelestialMapPass();
composer.addPass(celestial);
// the full-screen glare: born at the fingertips, last in the chain (true white)
const glare = createGlarePass();
composer.addPass(glare);
const _contactNdc = new THREE.Vector3();

/* ---------------- DOM / audio ---------------- */
const flash = document.getElementById('flash');
const audio = new AudioEngine();
const soundBtn = document.getElementById('sound');
soundBtn.addEventListener('click', async () => {
  const on = await audio.toggle();
  audio.setWorld(journey.index);
  soundBtn.setAttribute('aria-pressed', String(on));
});
journey.on('world', (i) => {
  audio.setWorld(i);
});
events.on('impact', (s) => audio.impact(s));
events.on('step', () => audio.step());
journey.on('transition', (mode) => (mode === TRANSITION.HYPERSPACE ? audio.whoosh() : audio.shimmer()));

/* ---------------- sequence ---------------- */
const SKIP_INTRO = params.has('skip');
const NO_OPENING = params.has('nointro'); // dev: straight to the scroll-driven part
let inJourney = false;

/* ---------------- the automatic opening ----------------
 * Time-based: run -> jump -> slow motion -> thrust -> ascent -> zero-g. It
 * plays on its own clock (paused while the tab is hidden) and the page is
 * locked: wheel, touch and keys are swallowed so nothing can advance the
 * journey. When he floats, the lock lifts and ScrollTrigger takes over from
 * exactly where the opening ended. */
const opening = { t: 0, playing: false, done: false };
const swallow = (e) => e.preventDefault();
const SCROLL_KEYS = new Set([' ', 'Spacebar', 'PageDown', 'PageUp', 'ArrowDown', 'ArrowUp', 'Home', 'End']);
const swallowKeys = (e) => {
  if (SCROLL_KEYS.has(e.key)) e.preventDefault();
};
function lockScroll(on) {
  document.documentElement.classList.toggle('is-locked', on);
  const fn = on ? addEventListener : removeEventListener;
  fn('wheel', swallow, { passive: false });
  fn('touchmove', swallow, { passive: false });
  fn('keydown', swallowKeys);
  if (on) window.scrollTo(0, 0);
}

async function playOpening(world) {
  lockScroll(true);
  // nothing starts before the astronaut is in and every effect is compiled
  await modelReady;
  await new Promise((r) => requestAnimationFrame(r));
  if (renderer.compileAsync) {
    const restore = world.prewarm();
    try {
      await renderer.compileAsync(world.scene, world.camera);
    } finally {
      restore();
    }
  }
  if (NO_OPENING) return finishOpening();
  opening.t = 0;
  opening.playing = true;
}

function stepOpening(dt) {
  if (!opening.playing || document.hidden) return;
  opening.t += dt;
  journey.setAuto(Math.min(1, opening.t / INTRO_SEC) * P_INTRO);
  if (opening.t >= INTRO_SEC) finishOpening();
}

function finishOpening() {
  opening.playing = false;
  opening.done = true;
  journey.setAuto(P_INTRO);
  journey.endAuto();
  const world = journey.instances[0];
  if (world) world.introDone = Math.max(1e-3, clock.elapsedTime);
  lockScroll(false);
  window.scrollTo(0, 0); // the scroll starts where the opening ended
  setupScroll(journey);
  document.documentElement.classList.add('is-free');
  const cue = () => {
    document.documentElement.classList.add('has-scrolled');
    removeEventListener('scroll', cue);
  };
  addEventListener('scroll', cue, { passive: true });
}

// the first world is built while the hands reach for each other
const firstWorld = journey.build(0);

async function startJourney({ instant = false } = {}) {
  inJourney = true;
  renderPass.enabled = false;
  journeyPass.enabled = true;
  distortion.enabled = false;
  celestial.enabled = false;
  if (loading) loading.scene.visible = false;
  if (intro) {
    intro.dispose();
    intro = null;
  }
  document.documentElement.classList.add('is-journey');
  flash.style.opacity = 0;
  const opened = firstWorld.then(playOpening);
  if (instant) {
    setTimeout(() => journey.buildAll(), 0);
    return;
  }
  // E: hold the white while the next world compiles and renders underneath
  // (at least briefly, at most a few seconds), so no loading gap ever shows
  const hold = (ms) => new Promise((r) => setTimeout(r, ms));
  await Promise.all([hold(420), Promise.race([opened, hold(4000)])]);
  await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))); // two real frames of it
  // F: the light dissolves and the world emerges from it; everything else
  // is built progressively afterwards, so its hitch never lands on the reveal
  createRevealTimeline({ glare, onDone: () => journey.buildAll() }).play();
}

async function runIntro() {
  const approach = createApproachTimeline(loading.left, loading.right);
  const approachDone = new Promise((r) => approach.eventCallback('onComplete', r));
  approach.play();

  await Promise.all([approachDone, modelReady, firstWorld]);
  await new Promise((resolve) =>
    createContactTimeline(loading.left, loading.right, resolve, {
      onNear: () => primeContact(loading.energy, loading.contactLight),
    }).play()
  );

  // ---- the moment of contact ----
  audio.pulse();
  createReleaseTimeline(loading.left, loading.right).play();
  createEnergyTimeline({
    energy: loading.energy,
    contactLight: loading.contactLight,
    glare,
    bloomPass: bloom,
    celestial,
    distortion,
    onWhiteout: () => startJourney(),
  }).play();
}

/* ---------------- the galaxy collision ---------------- */
let intro = null;
if (!USE_HANDS && !SKIP_INTRO) {
  const phone = Math.min(window.innerWidth, window.innerHeight) < 600 || (navigator.deviceMemory && navigator.deviceMemory < 4);
  intro = new IntroController({
    renderer,
    glare,
    bloom,
    distortion,
    quality: phone ? 0.5 : 1,
    // at full white the journey takes over (startJourney reveals it)
    onEnterJourney: () => Promise.all([firstWorld, modelReady]).then(() => startJourney()),
  });
  renderPass.scene = intro.scene;
  renderPass.camera = intro.camera;
  celestial.enabled = false;
  intro.start();
} else if (loading) {
  renderPass.scene = loading.scene;
  renderPass.camera = loading.camera;
}

if (SKIP_INTRO) Promise.all([firstWorld, modelReady]).then(() => startJourney({ instant: true }));
else if (USE_HANDS) runIntro();

/* ---------------- loop ---------------- */
const clock = new THREE.Clock();
function frame() {
  const dt = Math.min(clock.getDelta(), 0.05);
  const t = clock.elapsedTime;
  if (inJourney) {
    stepOpening(dt);
    journey.update(t, dt);
  }
  else if (intro) intro.update(t, dt);
  else if (loading) {
    loading.update(t, dt);
    celestial.uniforms.uTime.value = t;
    // the glare is centred on the contact point exactly as it lands on screen
    _contactNdc.copy(loading.contactPoint).project(loading.camera);
    glare.uniforms.uCenter.value.set(_contactNdc.x * 0.5 + 0.5, _contactNdc.y * 0.5 + 0.5);
  }
  glare.uniforms.uTime.value = t;
  applyCinema(cinemaPass, inJourney ? journey.current?.cinema : null, t, window.innerWidth / window.innerHeight);
  composer.render();
  requestAnimationFrame(frame);
}
frame();

window.addEventListener('resize', () => {
  const w = window.innerWidth, h = window.innerHeight;
  renderer.setSize(w, h);
  composer.setSize(w, h);
  loading?.resize(w, h);
  intro?.resize(w, h);
  journey.resize(w, h);
  distortion.uniforms.uAspect.value = w / h;
  celestial.uniforms.uAspect.value = w / h;
  glare.uniforms.uAspect.value = w / h;
});

// expose for debugging in the console
window.__space = { loading, get intro() { return intro; }, journey, renderer, composer, bloom, cinemaPass, celestial, glare, distortion, gsap, opening };
