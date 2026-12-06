import gsap from 'gsap';

/*
 * The cosmic transformation, starting at the exact moment the fingertips touch:
 *   0.00  white-violet flash, delicate filaments bridge the fingertips,
 *         fine arcs crawl outward, the spark lights both hands
 *   0.05  two circular energy ripples expand, thousands of motes burst,
 *         small lens flare, the tunnel behind flares up, space distorts
 *   0.80  the spark swells into a sphere of light
 *   ~3.0  screen fully illuminated  -> onWhiteout (swap to the landing world)
 */
export function createEnergyTimeline({ energy, contactLight, flashEl, bloomPass, backdrop, distortion, onWhiteout }) {
  const s = energy.state;
  const tl = gsap.timeline({ paused: true });

  tl.call(() => energy.burst(), null, 0)
    // ignition
    .fromTo(s, { core: 0.0001, energy: 0 }, { core: 0.005, energy: 1.4, duration: 0.18, ease: 'power3.out' }, 0)
    .to(contactLight, { intensity: 1, duration: 0.12, ease: 'power2.out' }, 0)
    .to(contactLight, { intensity: 0.55, duration: 0.8, ease: 'sine.out' }, 0.15)
    // plasma filaments: snap on, crackle, fade
    .fromTo(s, { arcs: 0 }, { arcs: 1, duration: 0.06, ease: 'power4.out' }, 0)
    .to(s, { arcs: 0.55, duration: 0.6, ease: 'sine.inOut' }, 0.2)
    .to(s, { arcs: 0, duration: 0.9, ease: 'power2.in' }, 0.9)
    // bright flash (DOM overlay + bloom spike)
    .fromTo(flashEl, { opacity: 0 }, { opacity: 0.16, duration: 0.05, ease: 'power4.out' }, 0.02)
    .to(flashEl, { opacity: 0, duration: 0.5, ease: 'power2.out' }, 0.07)
    .to(bloomPass, { strength: 1.05, duration: 0.1, ease: 'power2.out' }, 0)
    .to(bloomPass, { strength: 0.8, duration: 0.9, ease: 'power2.out' }, 0.12)
    // energy ripples
    .fromTo(s, { wave: 0, waveAlpha: 1 }, { wave: 1, duration: 1.8, ease: 'power2.out' }, 0.05)
    .to(s, { waveAlpha: 0, duration: 1.2, ease: 'power1.in' }, 0.65)
    .fromTo(s, { wave2: 0, wave2Alpha: 0.8 }, { wave2: 1, duration: 2.2, ease: 'power2.out' }, 0.22)
    .to(s, { wave2Alpha: 0, duration: 1.3, ease: 'power1.in' }, 0.9)
    // small lens flare
    .fromTo(s, { flare: 0 }, { flare: 1, duration: 0.5, ease: 'power2.out' }, 0.05)
    // the sphere breathes, then grows into a world
    .to(s, { core: 0.01, duration: 0.6, ease: 'sine.inOut' }, 0.18)
    .to(s, { core: 0.42, energy: 2.2, duration: 2.4, ease: 'expo.in' }, 0.8)
    .to(contactLight, { intensity: 2.2, duration: 2.2, ease: 'power2.in' }, 1.0)
    .to(bloomPass, { strength: 2.0, duration: 2.2, ease: 'power2.in' }, 0.9)
    // gradual illumination of the whole screen
    .to(flashEl, { opacity: 1, duration: 1.6, ease: 'power2.in' }, 1.6)
    .call(onWhiteout, null, 3.25);

  if (backdrop) {
    tl.to(backdrop.uniforms.uIntensity, { value: 0.45, duration: 0.25, ease: 'power2.out' }, 0)
      .to(backdrop.uniforms.uIntensity, { value: 0.38, duration: 1.0, ease: 'sine.out' }, 0.3)
      .to(backdrop.uniforms.uIntensity, { value: 2.2, duration: 2.0, ease: 'power2.in' }, 1.3);
  }
  if (distortion) {
    // a ring of refracted space travelling outward, plus a lensing pinch
    tl.fromTo(distortion.uniforms.uRadius, { value: 0 }, { value: 1.1, duration: 1.6, ease: 'power2.out' }, 0.03)
      .fromTo(distortion.uniforms.uStrength, { value: 0 }, { value: 1, duration: 0.08, ease: 'power3.out' }, 0.03)
      .to(distortion.uniforms.uStrength, { value: 0, duration: 1.4, ease: 'power2.in' }, 0.3)
      .fromTo(distortion.uniforms.uPinch, { value: 0 }, { value: 1, duration: 0.25, ease: 'power2.out' }, 0)
      .to(distortion.uniforms.uPinch, { value: 0.35, duration: 1.0, ease: 'sine.inOut' }, 0.3);
  }

  return tl;
}
