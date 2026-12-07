import * as THREE from 'three';
import { TRANSITION } from './TransitionPass.js';
import { P_INTRO } from '../worlds/escapeTiming.js';

/*
 * The journey: one continuous timeline across all destinations.
 *
 *   global progress g ∈ [0, N]   (driven by ScrollTrigger, smoothed here)
 *   world i plays its own shot list over local progress p = g - i
 *
 * Around every boundary b the two neighbouring worlds are both simulated and
 * rendered, and TransitionPass composites them with the transition type of
 * the outgoing world. Worlds are code-split and built progressively: only
 * the first is built before the intro ends; the rest are built in the
 * background, in order, and the journey cannot be scrolled past a world
 * that is not ready yet.
 */
export const WORLDS = [
  // span: how much scroll the world gets. intro: the part of the world that
  // plays automatically before the scroll takes over (it is never scrolled)
  { key: 'escape', load: () => import('../worlds/EscapeWorld.js').then((m) => m.EscapeWorld), out: TRANSITION.HYPERSPACE, span: 1.5, intro: P_INTRO },
  { key: 'zero-gravity', load: () => import('../worlds/ZeroGravityWorld.js').then((m) => m.ZeroGravityWorld), out: TRANSITION.DISSOLVE },
  { key: 'dreamscape', load: () => import('../worlds/DreamscapeWorld.js').then((m) => m.DreamscapeWorld), out: null },
];

const BEFORE = 0.09; // transition window before a boundary (in g units)
const AFTER = 0.07; //  ...and after it

export class WorldManager {
  constructor(renderer, { astronaut, bloom }) {
    this.renderer = renderer;
    this.astronautReady = astronaut; // Promise<gltf>
    this.bloomPass = bloom;
    this.instances = WORLDS.map(() => null);
    this.building = WORLDS.map(() => null);
    this.count = WORLDS.length;
    this.spans = WORLDS.map((w) => w.span || 1);
    this.totalSpan = this.spans.reduce((a, b) => a + b, 0);
    this.target = 0;
    this.g = 0;
    this.time = 0;
    this.index = 0;
    this.current = null;
    this.transition = null;
    this.listeners = { world: [], transition: [] };
  }

  on(evt, fn) {
    this.listeners[evt].push(fn);
  }
  _emit(evt, ...a) {
    this.listeners[evt].forEach((f) => f(...a));
  }

  /** Build world i (once). Resolves when its shaders are compiled. */
  build(i) {
    if (this.building[i]) return this.building[i];
    this.building[i] = (async () => {
      const W = await WORLDS[i].load();
      const world = new W({ renderer: this.renderer });
      this.astronautReady.then((gltf) => world.setAstronaut && world.setAstronaut(gltf));
      world.update(0, 0, 0);
      if (this.renderer.compileAsync) await this.renderer.compileAsync(world.scene, world.camera);
      this.instances[i] = world;
      return world;
    })();
    return this.building[i];
  }

  /** Build the remaining worlds one after another, in idle time. */
  async buildAll() {
    for (let i = 0; i < this.count; i++) {
      await this.build(i);
      await new Promise((r) => (window.requestIdleCallback ? requestIdleCallback(r, { timeout: 600 }) : setTimeout(r, 60)));
    }
  }

  /** Scroll target in [0, 1]. */
  setTarget(t) {
    // scroll is distributed by span; g stays one unit per world
    let s = THREE.MathUtils.clamp(t, 0, 1) * this.totalSpan;
    let i = 0;
    while (i < this.count - 1 && s > this.spans[i]) s -= this.spans[i++];
    const lo = WORLDS[i].intro || 0;
    this.target = i + lo + (1 - lo) * Math.min(1, s / this.spans[i]);
  }

  /** The automatic opening drives the progress directly: no scroll, no easing. */
  setAuto(g) {
    this.auto = true;
    this.target = this.g = g;
  }

  endAuto() {
    this.auto = false;
  }

  _limit() {
    // never scroll into a world that is not built yet
    let n = 0;
    while (n < this.count && this.instances[n]) n++;
    return n >= this.count ? this.count : Math.max(0, n - BEFORE - 0.001);
  }

  update(time, dt) {
    this.time = time;
    const goal = Math.min(this.target, this._limit());
    // cinematic inertia: the camera never jumps with the scroll wheel
    if (!this.auto) this.g += (goal - this.g) * (1 - Math.exp(-dt * 4.5)); // eased: smooth, no jumps, settles quickly
    const g = this.g;

    let i = Math.min(this.count - 1, Math.floor(g));
    // transition window around the nearest upcoming/previous boundary
    let tr = null;
    for (let b = 1; b < this.count; b++) {
      if (g > b - BEFORE && g < b + AFTER && this.instances[b - 1] && this.instances[b]) {
        const k = THREE.MathUtils.smoothstep(g, b - BEFORE, b + AFTER);
        tr = { from: this.instances[b - 1], to: this.instances[b], k, mode: WORLDS[b - 1].out, b };
        break;
      }
    }

    if (tr) {
      tr.from.update(g - (tr.b - 1), time, dt);
      tr.to.update(g - tr.b, time, dt);
      i = tr.k < 0.5 ? tr.b - 1 : tr.b;
      if (!this.transition || this.transition.b !== tr.b) this._emit('transition', tr.mode, tr.b);
    } else {
      const w = this.instances[i];
      if (w) w.update(g - i, time, dt);
    }
    this.transition = tr;
    if (i !== this.index || !this.current) {
      this.index = i;
      this._emit('world', i);
    }
    this.current = this.instances[i];

    // exposure and bloom follow the worlds (blended across transitions)
    const A = tr ? tr.from : this.current;
    const B = tr ? tr.to : this.current;
    if (A && B) {
      const k = tr ? tr.k : 0;
      this.renderer.toneMappingExposure = THREE.MathUtils.lerp(A.exposure, B.exposure, k);
      const ba = A.bloom, bb = B.bloom;
      this.bloomPass.strength = THREE.MathUtils.lerp(ba.strength, bb.strength, k) + (tr && tr.mode === 0 ? Math.sin(Math.PI * k) * 0.6 : 0);
      this.bloomPass.threshold = THREE.MathUtils.lerp(ba.threshold, bb.threshold, k);
      this.bloomPass.radius = THREE.MathUtils.lerp(ba.radius, bb.radius, k);
    }
  }

  resize(w, h) {
    this.instances.forEach((wd) => wd && wd.resize(w, h));
  }
}
