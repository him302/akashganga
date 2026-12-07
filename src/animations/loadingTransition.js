import gsap from 'gsap';

/*
 * The cosmic transformation, starting at the exact moment the fingertips touch:
 *   0.00  SPARK   a sharp white-violet pulse at the contact point, thin
 *                 filaments bridge the fingertips, arcs crawl outward, the
 *                 spark lights both hands, motes shoot out, a small shockwave
 *   0.05  BURST   concentric rings expand, particles spread, chromatic
 *                 distortion, the star map reacts, controlled bloom
 *   1.30  GLARE   A  the centre concentrates into a tiny, blinding point
 *   1.80          B-C  a circular front of light races out across the screen
 *   2.60          D  the viewport is (almost) pure white  -> onWhiteout
 * The white is held and then dissolved by createRevealTimeline (main.js
 * starts it once the next world has rendered underneath).
 *
 * The celestial map answers: the compass glows, its stars and constellation
 * lines light up, a circular portal opens and the view pushes into it.
 */
export function createEnergyTimeline({ energy, contactLight, glare, bloomPass, celestial, distortion, onWhiteout }) {
  const s = energy.state;
  const tl = gsap.timeline({ paused: true });

  tl.call(() => energy.burst(), null, 0)
    // ignition
    .to(s, { core: 0.005, energy: 1.4, duration: 0.18, ease: 'power3.out' }, 0) // from the primed glow
    .to(contactLight, { intensity: 1, duration: 0.12, ease: 'power2.out' }, 0)
    .to(contactLight, { intensity: 0.55, duration: 0.8, ease: 'sine.out' }, 0.15)
    // plasma filaments: snap on, crackle, fade
    .fromTo(s, { arcs: 0 }, { arcs: 1, duration: 0.06, ease: 'power4.out' }, 0)
    .to(s, { arcs: 0.55, duration: 0.6, ease: 'sine.inOut' }, 0.2)
    .to(s, { arcs: 0, duration: 0.9, ease: 'power2.in' }, 0.9)
    // bloom spike with the spark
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
    .to(bloomPass, { strength: 1.6, duration: 1.7, ease: 'power2.in' }, 0.9)
    .call(onWhiteout, null, 2.62);

  if (glare) {
    const u = glare.uniforms;
    tl.call(() => (glare.enabled = true), null, 0)
      // SPARK: an extremely short, sharp pulse of light at the contact point
      .fromTo(u.uPoint, { value: 0.15 }, { value: 1.6, duration: 0.04, ease: 'power4.out' }, 0)
      .to(u.uPoint, { value: 0.3, duration: 0.45, ease: 'expo.out' }, 0.04)
      .fromTo(u.uRays, { value: 0 }, { value: 0.9, duration: 0.05, ease: 'power3.out' }, 0)
      .to(u.uRays, { value: 0.15, duration: 0.9, ease: 'power2.out' }, 0.06)
      // A: the energy concentrates into a tiny, intensely bright centre
      .to(u.uPoint, { value: 2.6, duration: 0.55, ease: 'power3.in' }, 1.3)
      .to(u.uRays, { value: 1.0, duration: 0.55, ease: 'power2.in' }, 1.3)
      // B-C: a circular front of light races across the screen, accelerating
      .fromTo(u.uWhite, { value: 0 }, { value: 0.98, duration: 0.25, ease: 'power2.out' }, 1.78)
      .fromTo(u.uRadius, { value: 0 }, { value: 1.12, duration: 0.82, ease: 'power3.in' }, 1.78)
      // D: the whole viewport is light; the point and rays dissolve into it
      .to(u.uPoint, { value: 0, duration: 0.3, ease: 'power1.out' }, 2.4)
      .to(u.uRays, { value: 0, duration: 0.3, ease: 'power1.out' }, 2.4);
  }

  if (celestial) {
    const u = celestial.uniforms;
    // the compass star reacts first, then settles to an afterglow
    tl.fromTo(u.uCompass, { value: 0 }, { value: 1, duration: 0.35, ease: 'power2.out' }, 0.04)
      .to(u.uCompass, { value: 0.45, duration: 1.1, ease: 'sine.inOut' }, 0.45)
      .to(u.uCompass, { value: 1.2, duration: 1.4, ease: 'power2.in' }, 1.7)
      // stars and constellation lines brighten briefly with the ripples
      .fromTo(u.uStars, { value: 0 }, { value: 1, duration: 0.55, ease: 'power2.out' }, 0.12)
      .to(u.uStars, { value: 0.15, duration: 1.3, ease: 'sine.inOut' }, 0.75)
      // a luminous circular portal forms around the contact
      .fromTo(u.uPortal, { value: 0 }, { value: 1, duration: 0.6, ease: 'power2.out' }, 0.85)
      .fromTo(u.uPortalR, { value: 0.015 }, { value: 0.2, duration: 1.5, ease: 'power3.out' }, 0.85)
      // and the view moves forward into it
      .fromTo(u.uZoom, { value: 1 }, { value: 2.4, duration: 2.0, ease: 'expo.in' }, 1.25)
      .to(u.uPortalR, { value: 0.75, duration: 1.6, ease: 'expo.in' }, 1.65);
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

/**
 * E-F: hold the white briefly, then dissolve it from the centre outward to
 * reveal the next world (already rendering underneath), pushing gently into
 * it, with a residual glow around the screen edges that fades last.
 */
export function createRevealTimeline({ glare, onDone }) {
  const u = glare.uniforms;
  const tl = gsap.timeline({ paused: true, onComplete: onDone });
  tl.call(() => (glare.enabled = true), null, 0)
    .set(u.uEdge, { value: 1 }, 0)
    .set(u.uPush, { value: 0.9 }, 0)
    // E: a brief luminous hold (the caller has already waited for the world)
    .to(u.uWhite, { value: 1, duration: 0.25, ease: 'sine.inOut' }, 0)
    // F: the light thins from the centre outward - strong start, long, soft landing
    .fromTo(u.uReveal, { value: 0 }, { value: 1, duration: 2.6, ease: 'power2.out' }, 0.3)
    .to(u.uPush, { value: 1, duration: 3.2, ease: 'power3.out' }, 0.3)
    .to(u.uEdge, { value: 0, duration: 3.6, ease: 'sine.inOut' }, 0.9)
    // clean up: everything back to rest, the pass switches itself off
    .call(() => {
      u.uRadius.value = 0;
      u.uWhite.value = 0;
      u.uReveal.value = 0;
      u.uPoint.value = 0;
      u.uRays.value = 0;
      glare.enabled = false;
    }, null, 4.6);
  return tl;
}

/** The light that gathers in the tiny gap just before the fingertips touch. */
export function primeContact(energy, contactLight) {
  const s = energy.state;
  energy.prime();
  const tl = gsap.timeline();
  tl.fromTo(s, { energy: 0, core: 0.0001 }, { energy: 0.22, core: 0.0009, duration: 0.9, ease: 'sine.inOut' }, 0)
    .to(contactLight, { intensity: 0.18, duration: 0.9, ease: 'sine.inOut' }, 0);
  return tl;
}
