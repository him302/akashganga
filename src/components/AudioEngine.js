/*
 * Optional immersive sound, synthesised live with the Web Audio API (no
 * audio files to download). Muted by default; nothing is created until the
 * visitor switches it on (browsers require a user gesture anyway).
 *
 *   drone   - detuned low oscillators through a slowly breathing low-pass
 *   air     - filtered noise bed ("the hiss of space")
 *   whoosh  - hyperspace acceleration: a rising noise sweep + sub drop
 *   shimmer - particle transitions: glassy high partials
 *   pulse   - energy pulse at the moment of contact
 *
 * Each world retunes the drone so every destination has its own atmosphere.
 */
const WORLD_TONES = [
  { root: 46.25, cutoff: 220, air: 0.04 }, // escape - dark road, low hum
  { root: 41.2, cutoff: 170, air: 0.025 }, // zero gravity - deep and empty
  { root: 55.0, cutoff: 420, air: 0.06 }, //  dreamscape - open, airy
];

export class AudioEngine {
  constructor() {
    this.ctx = null;
    this.enabled = false;
  }

  _init() {
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    this.ctx = ctx;
    this.master = ctx.createGain();
    this.master.gain.value = 0;
    const comp = ctx.createDynamicsCompressor();
    this.master.connect(comp).connect(ctx.destination);

    // reverb-ish space: a long filtered noise impulse response
    this.verb = ctx.createConvolver();
    this.verb.buffer = this._impulse(4.5);
    const verbGain = ctx.createGain();
    verbGain.gain.value = 0.35;
    this.verb.connect(verbGain).connect(this.master);

    // drone
    this.filter = ctx.createBiquadFilter();
    this.filter.type = 'lowpass';
    this.filter.frequency.value = 260;
    this.filter.Q.value = 0.8;
    const droneGain = ctx.createGain();
    droneGain.gain.value = 0.22;
    this.filter.connect(droneGain);
    droneGain.connect(this.master);
    droneGain.connect(this.verb);
    this.oscs = [1, 1.004, 1.5, 2.002].map((ratio, i) => {
      const o = ctx.createOscillator();
      o.type = i < 2 ? 'sawtooth' : 'sine';
      o.frequency.value = 49 * ratio;
      const g = ctx.createGain();
      g.gain.value = i < 2 ? 0.35 : 0.18;
      o.connect(g).connect(this.filter);
      o.start();
      return { o, ratio };
    });
    const lfo = ctx.createOscillator();
    lfo.frequency.value = 0.05;
    const lfoGain = ctx.createGain();
    lfoGain.gain.value = 90;
    lfo.connect(lfoGain).connect(this.filter.frequency);
    lfo.start();

    // air
    const noise = ctx.createBufferSource();
    noise.buffer = this._noise(4);
    noise.loop = true;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 600;
    bp.Q.value = 0.6;
    this.airGain = ctx.createGain();
    this.airGain.gain.value = 0.05;
    noise.connect(bp).connect(this.airGain).connect(this.master);
    noise.start();
  }

  _noise(seconds) {
    const b = this.ctx.createBuffer(1, this.ctx.sampleRate * seconds, this.ctx.sampleRate);
    const d = b.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    return b;
  }

  _impulse(seconds) {
    const rate = this.ctx.sampleRate;
    const b = this.ctx.createBuffer(2, rate * seconds, rate);
    for (let c = 0; c < 2; c++) {
      const d = b.getChannelData(c);
      for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / d.length, 3);
    }
    return b;
  }

  async toggle() {
    if (!this.ctx) this._init();
    this.enabled = !this.enabled;
    const t = this.ctx.currentTime;
    if (this.enabled) await this.ctx.resume();
    this.master.gain.cancelScheduledValues(t);
    this.master.gain.setTargetAtTime(this.enabled ? 0.8 : 0, t, 0.6);
    return this.enabled;
  }

  setWorld(i) {
    if (!this.ctx) return;
    const tone = WORLD_TONES[Math.min(i, WORLD_TONES.length - 1)];
    const t = this.ctx.currentTime;
    this.oscs.forEach(({ o, ratio }) => o.frequency.setTargetAtTime(tone.root * ratio, t, 2.5));
    this.filter.frequency.setTargetAtTime(tone.cutoff, t, 2.0);
    this.airGain.gain.setTargetAtTime(tone.air, t, 2.0);
  }

  whoosh() {
    if (!this.enabled) return;
    const ctx = this.ctx, t = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = this._noise(4);
    const f = ctx.createBiquadFilter();
    f.type = 'bandpass';
    f.Q.value = 1.4;
    f.frequency.setValueAtTime(180, t);
    f.frequency.exponentialRampToValueAtTime(4200, t + 1.6);
    f.frequency.exponentialRampToValueAtTime(220, t + 3.4);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.5, t + 1.4);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 3.6);
    src.connect(f).connect(g);
    g.connect(this.master);
    g.connect(this.verb);
    src.start(t);
    src.stop(t + 3.8);
    this._sub(t + 1.5, 70, 28, 2.2, 0.5);
  }

  shimmer() {
    if (!this.enabled) return;
    const ctx = this.ctx, t = ctx.currentTime;
    [1318.5, 1760, 2349.3, 2637, 3520].forEach((fq, i) => {
      const o = ctx.createOscillator();
      o.type = 'sine';
      o.frequency.value = fq * (1 + (Math.random() - 0.5) * 0.004);
      const g = ctx.createGain();
      const s = t + i * 0.09;
      g.gain.setValueAtTime(0.0001, s);
      g.gain.exponentialRampToValueAtTime(0.05, s + 0.08);
      g.gain.exponentialRampToValueAtTime(0.0001, s + 2.8);
      o.connect(g).connect(this.verb);
      o.start(s);
      o.stop(s + 3);
    });
  }

  pulse() {
    if (!this.enabled) return;
    this._sub(this.ctx.currentTime, 140, 38, 1.6, 0.7);
    this.shimmer();
  }

  /** A heavy footfall: sub-bass hit, a dull body thump and a spray of grit. */
  impact(strength = 1) {
    if (!this.enabled) return;
    const ctx = this.ctx, t = ctx.currentTime;
    this._sub(t, 95, 30, 1.4 * strength + 0.3, 0.9 * strength);
    this._sub(t, 210, 70, 0.18, 0.35 * strength);
    const src = ctx.createBufferSource();
    src.buffer = this._noise(1.2);
    const f = ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.setValueAtTime(2400, t);
    f.frequency.exponentialRampToValueAtTime(200, t + 0.9);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.32 * strength, t + 0.015);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 1.0);
    src.connect(f).connect(g);
    g.connect(this.master);
    g.connect(this.verb);
    src.start(t);
    src.stop(t + 1.2);
  }

  /** A light running step. */
  step() {
    if (!this.enabled) return;
    this._sub(this.ctx.currentTime, 120, 55, 0.16, 0.12);
  }

  _sub(t, from, to, dur, vol) {
    const ctx = this.ctx;
    const o = ctx.createOscillator();
    o.frequency.setValueAtTime(from, t);
    o.frequency.exponentialRampToValueAtTime(to, t + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + 0.04);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(this.master);
    o.start(t);
    o.stop(t + dur + 0.1);
  }
}
