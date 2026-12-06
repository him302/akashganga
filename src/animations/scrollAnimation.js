import gsap from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';

gsap.registerPlugin(ScrollTrigger);

/*
 * Scroll = time. One ScrollTrigger maps the whole page to the journey's
 * global progress (the WorldManager adds inertia so the camera glides).
 * Each chapter's typography is its own scrubbed timeline, placed on the same
 * timeline in world-local progress: data-in / data-out on the <article>.
 *
 *   mask reveal  - every line rises out of a clipping mask
 *   wipe         - technical labels are uncovered left -> right
 *   exit         - lines continue upward and fade before the transition
 */
const VH_PER_WORLD = 380;

export function setupScroll(journey) {
  const track = document.getElementById('journey');
  track.style.height = `${journey.totalSpan * VH_PER_WORLD + 100}vh`;

  ScrollTrigger.create({
    trigger: track,
    start: 'top top',
    end: 'bottom bottom',
    onUpdate: (self) => journey.setTarget(self.progress),
  });

  return { refresh: () => ScrollTrigger.refresh() };
}
