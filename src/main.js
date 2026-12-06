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
import { createEnergyTimeline } from './animations/loadingTransition.js';
import { setupScroll } from './animations/scrollAnimation.js';
import { createCinemaPass, applyCinema } from './components/CinemaPass.js';
import { events } from './utils/events.js';

/*
 * COSMIC ODYSSEY
 *   intro   two cosmic hands touch; the spark becomes light   (LoadingScene)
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

const loading = new LoadingScene(renderer);

const composerTarget = new THREE.WebGLRenderTarget(window.innerWidth * PR, window.innerHeight * PR, {
  type: THREE.HalfFloatType,
  samples: 4,
});
const composer = new EffectComposer(renderer, composerTarget);
const renderPass = new RenderPass(loading.scene, loading.camera);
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
  },
  vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
  fragmentShader: `
    uniform sampler2D tDiffuse;
    uniform float uRadius, uStrength, uPinch, uAspect;
    varying vec2 vUv;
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
const params = new URLSearchParams(location.search);
const SKIP_INTRO = params.has('skip');
let inJourney = false;

// the first world is built while the hands reach for each other
const firstWorld = journey.build(0);

function startJourney({ instant = false } = {}) {
  inJourney = true;
  renderPass.enabled = false;
  journeyPass.enabled = true;
  distortion.enabled = false;
  loading.scene.visible = false;
  document.documentElement.classList.add('is-journey');
  setupScroll(journey);
  if (instant) flash.style.opacity = 0;
  else gsap.to(flash, { opacity: 0, duration: 2.6, ease: 'power2.out', delay: 0.1 });
  // everything else is built progressively in the background - after the
  // reveal, so the (brief) generation hitch never lands on the flash fade
  setTimeout(() => journey.buildAll(), instant ? 0 : 3200);
}

async function runIntro() {
  const approach = createApproachTimeline(loading.left, loading.right);
  const approachDone = new Promise((r) => approach.eventCallback('onComplete', r));
  approach.play();

  await Promise.all([approachDone, modelReady, firstWorld]);
  await new Promise((resolve) => createContactTimeline(loading.left, loading.right, resolve).play());

  // ---- the moment of contact ----
  audio.pulse();
  createReleaseTimeline(loading.left, loading.right).play();
  createEnergyTimeline({
    energy: loading.energy,
    contactLight: loading.contactLight,
    flashEl: flash,
    bloomPass: bloom,
    backdrop: loading.backdrop,
    distortion,
    onWhiteout: () => startJourney(),
  }).play();
}

if (SKIP_INTRO) firstWorld.then(() => startJourney({ instant: true }));
else runIntro();

/* ---------------- loop ---------------- */
const clock = new THREE.Clock();
function frame() {
  const dt = Math.min(clock.getDelta(), 0.05);
  const t = clock.elapsedTime;
  if (inJourney) journey.update(t, dt);
  else loading.update(t, dt);
  applyCinema(cinemaPass, inJourney ? journey.current?.cinema : null, t, window.innerWidth / window.innerHeight);
  composer.render();
  requestAnimationFrame(frame);
}
frame();

window.addEventListener('resize', () => {
  const w = window.innerWidth, h = window.innerHeight;
  renderer.setSize(w, h);
  composer.setSize(w, h);
  loading.resize(w, h);
  journey.resize(w, h);
  distortion.uniforms.uAspect.value = w / h;
});

// expose for debugging in the console
window.__space = { loading, journey, renderer, composer, bloom, cinemaPass, gsap };
