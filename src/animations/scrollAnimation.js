import gsap from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';

gsap.registerPlugin(ScrollTrigger);

/*
 * Scroll = time. One ScrollTrigger maps the whole page to the journey's
 * global progress; each world scrubs its own master timeline from it, so
 * scrolling down plays the film and scrolling up plays it backwards. The
 * WorldManager eases the progress a little so the camera never jumps.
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
