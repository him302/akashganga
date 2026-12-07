import gsap from 'gsap';

/*
 * Hand choreography.
 *
 * Human reaching movements follow a "minimum-jerk" velocity profile
 * (bell-shaped speed, no abrupt starts/stops). Using it as the GSAP ease for
 * the reach makes the gloves move like real arms instead of robots.
 * Left and right are slightly desynchronised for the same reason.
 */
export const minimumJerk = (t) => t * t * t * (10 - 15 * t + 6 * t * t);

const HOVER = 0.955; // approach value where the fingertips hover ~1cm apart

/**
 * Phase 1: both hands enter and come to hover with index fingers extended.
 * @returns {gsap.core.Timeline}
 */
export function createApproachTimeline(left, right) {
  const tl = gsap.timeline({ paused: true });

  const hand = (ctrl, delay) => {
    const s = ctrl.state;
    tl.to(s, { approach: HOVER, duration: 4.4, ease: minimumJerk }, delay)
      .to(s, { grip: 1, duration: 3.0, ease: 'power1.inOut' }, delay + 0.9)
      .to(s, { point: 1, duration: 2.4, ease: minimumJerk }, delay + 2.0)
      // calm the micro-motion while concentrating on the target
      .to(s, { alive: 0.45, duration: 2.0, ease: 'sine.inOut' }, delay + 2.6);
  };
  hand(left, 0.4);
  hand(right, 0.65);
  return tl;
}

/**
 * Phase 2: the final, deliberate centimetre — fingertips touch.
 * @returns {gsap.core.Timeline}
 */
export function createContactTimeline(left, right, onContact, { onNear } = {}) {
  const tl = gsap.timeline({ paused: true });
  for (const ctrl of [left, right]) {
    // the last centimetre, slowing right down...
    tl.to(ctrl.state, { approach: 0.996, duration: 1.15, ease: 'sine.inOut' }, 0);
    tl.to(ctrl.state, { alive: 0, duration: 1.0, ease: 'sine.out' }, 0);
  }
  // ...a held breath with the gap almost closed and light gathering in it
  if (onNear) tl.call(onNear, null, 0.75);
  for (const ctrl of [left, right]) {
    tl.to(ctrl.state, { approach: 1, duration: 0.42, ease: 'power2.in' }, 1.5);
    // contact: the fingertip pads press together, just slightly
    tl.to(ctrl.state, { press: 1, duration: 0.14, ease: 'power2.out' }, 1.9);
  }
  tl.call(onContact, null, 1.92);
  return tl;
}

/** Aftermath: the light pushes the hands gently apart and out of view. */
export function createReleaseTimeline(left, right) {
  const tl = gsap.timeline({ paused: true });
  for (const ctrl of [left, right]) {
    tl.to(ctrl.state, { press: 0, duration: 0.3, ease: 'sine.out' }, 0.12);
    tl.to(ctrl.state, { approach: 0.82, duration: 2.4, ease: 'power2.out' }, 0.15);
    tl.to(ctrl.state, { point: 0.55, grip: 0.6, duration: 1.8, ease: 'sine.out' }, 0.25);
  }
  return tl;
}
