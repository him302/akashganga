import * as THREE from 'three';
import gsap from 'gsap';
import { GalaxyIntro, S } from './GalaxyIntro.js';
import { createIntroTimeline, createGlareTimeline, cameraAt, T } from './introTimeline.js';
import { KIND } from './mergerSim.js';

/*
 * Runs the galaxy-collision opening. It plays by itself (no text, no
 * scrolling); when the merged nucleus has flooded the screen with white,
 * onEnterJourney() is called and the journey emerges from the light.
 * Esc skips ahead through a quick flare.
 *
 *   auto      the master timeline plays
 *   skipping  the skip flare is running
 *   leaving   full white: the journey takes over
 */
export class IntroController {
  constructor({ renderer, glare, bloom, distortion, onEnterJourney, quality = 1 }) {
    this.intro = new GalaxyIntro(renderer, { quality });
    this.scene = this.intro.scene;
    this.camera = this.intro.camera;
    this.glare = glare;
    this.bloom = bloom;
    this.distortion = distortion;
    this.onEnterJourney = onEnterJourney;

    this.state = {};
    this.tl = createIntroTimeline(this.state);
    this.glareTl = createGlareTimeline(glare);
    this.mode = 'idle';
    this.t = 0;
    this.cam = { pos: new THREE.Vector3(), look: new THREE.Vector3(), fov: 46, film: 0 };
    this._w = new THREE.Vector3();

    this._onKey = (e) => {
      if (e.key === 'Escape') this.skip();
    };
    addEventListener('keydown', this._onKey);
  }

  start() {
    this.mode = 'auto';
    this.t = 0;
  }

  skip() {
    if (this.mode !== 'auto' || this.t > T.glare) return;
    this.mode = 'skipping';
    const u = this.glare.uniforms;
    this.glare.enabled = true;
    this._centreUv(u.uCenter.value);
    gsap.timeline({ onComplete: () => this._leave() })
      .to(u.uPoint, { value: 1.6, duration: 0.35, ease: 'power2.in' }, 0)
      .to(u.uWhite, { value: 0.98, duration: 0.2 }, 0.2)
      .to(u.uRadius, { value: 1.12, duration: 0.6, ease: 'power3.in' }, 0.2)
      .to(u.uPoint, { value: 0, duration: 0.2 }, 0.7)
      .to(u.uRays, { value: 0, duration: 0.2 }, 0.7);
  }

  _leave() {
    if (this.mode === 'leaving') return;
    this.mode = 'leaving';
    this.onEnterJourney();
  }

  update(time, dt) {
    if (this.mode === 'leaving') return; // held at full white until the journey takes over
    const st = this.state;
    if (this.mode === 'auto') {
      this.t = Math.min(this.t + dt, T.white);
      this.tl.time(this.t, true);
      if (this.t >= T.glare) this.glareTl.time(this.t - T.glare, true);
      this.glare.enabled = this.t >= T.glare;
    }

    cameraAt(this.t, this.cam);
    this.intro.update(time, { ...st, cam: this.cam });

    this.bloom.strength = 0.38 + st.bloom;
    this.bloom.threshold = 0.62;
    this.bloom.radius = 0.7;
    this._lensing(st.lens * st.gal);
    if (this.mode === 'auto') this._centreUv(this.glare.uniforms.uCenter.value);

    if (this.mode === 'auto' && this.t >= T.white) this._leave();
  }

  _centreUv(out) {
    const s = this._w.copy(this.intro.centreGlow.position).project(this.camera);
    return out.set(THREE.MathUtils.clamp(s.x * 0.5 + 0.5, 0.05, 0.95), THREE.MathUtils.clamp(s.y * 0.5 + 0.5, 0.05, 0.95));
  }

  _lensing(k) {
    const u = this.distortion.uniforms;
    for (let i = 0; i < 2; i++) {
      const L = i ? u.uL2.value : u.uL1.value;
      const p = this.intro.coreWorld(i, this._w);
      const d = p.distanceTo(this.camera.position);
      p.project(this.camera);
      const vis = p.z < 1 ? 1 : 0;
      L.set(p.x * 0.5 + 0.5, p.y * 0.5 + 0.5, 0.0004 * k * vis * THREE.MathUtils.clamp(40 / d, 0, 1.2));
    }
  }

  resize(w, h) {
    this.intro.resize(w, h);
  }

  dispose() {
    removeEventListener('keydown', this._onKey);
    this.intro.dispose();
  }
}

export { S, KIND };
