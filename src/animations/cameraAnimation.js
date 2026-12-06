import * as THREE from 'three';
import gsap from 'gsap';

/*
 * Cinematic reveal: the camera starts skimming the surface of the glowing
 * planet (which is what the energy sphere "became"), then pulls back through
 * space, over the cliff edge, until the astronaut stands framed on the rim.
 * Distance is interpolated logarithmically so the 400m+ journey feels smooth
 * from planetary scale down to human scale.
 */
export function createRevealTimeline({ camera, planetPos, planetRadius, endPos, endTarget, onUpdate }) {
  const dirFromPlanet = endPos.clone().sub(planetPos).normalize();
  const startDist = planetRadius * 1.08;
  const endDist = endPos.distanceTo(planetPos);
  const startPos = planetPos.clone().addScaledVector(dirFromPlanet, startDist);

  // during the pull-back we drift slightly sideways/up for parallax depth
  const side = new THREE.Vector3().crossVectors(dirFromPlanet, new THREE.Vector3(0, 1, 0)).normalize();

  const p = { t: 0, look: 0 };
  const pos = new THREE.Vector3();
  const look = new THREE.Vector3();
  const logA = Math.log(startDist), logB = Math.log(endDist);

  const apply = () => {
    const d = Math.exp(THREE.MathUtils.lerp(logA, logB, p.t));
    pos.copy(planetPos).addScaledVector(dirFromPlanet, d);
    // arc: bulge sideways/up mid-flight, zero at both ends
    const arc = Math.sin(Math.PI * p.t) * (1 - p.t) * 14;
    pos.addScaledVector(side, arc).y += arc * 0.4;
    camera.position.copy(pos);
    look.lerpVectors(planetPos, endTarget, p.look);
    camera.lookAt(look);
    onUpdate && onUpdate(p);
  };

  const tl = gsap.timeline({ paused: true, onUpdate: apply });
  tl.to(p, { t: 1, duration: 5.2, ease: 'power3.inOut' }, 0);
  tl.to(p, { look: 1, duration: 4.4, ease: 'power2.inOut' }, 0.6);
  apply();
  return { timeline: tl, startPos };
}

/** Subtle mouse parallax + floating "handheld" drift around a resting pose. */
export class CameraRig {
  constructor(camera, basePos, target) {
    this.camera = camera;
    this.basePos = basePos.clone();
    this.target = target.clone();
    this.mouse = new THREE.Vector2();
    this.smooth = new THREE.Vector2();
    this.enabled = false;
    this.weight = { value: 0 };
    window.addEventListener('pointermove', (e) => {
      this.mouse.set((e.clientX / window.innerWidth) * 2 - 1, (e.clientY / window.innerHeight) * 2 - 1);
    });
  }

  enable() {
    this.enabled = true;
    gsap.to(this.weight, { value: 1, duration: 2, ease: 'sine.inOut' });
  }

  update(time, dt) {
    if (!this.enabled) return;
    const k = 1 - Math.exp(-dt * 2.5);
    this.smooth.lerp(this.mouse, k);
    const w = this.weight.value;
    this.camera.position.set(
      this.basePos.x + (this.smooth.x * 0.35 + Math.sin(time * 0.3) * 0.04) * w,
      this.basePos.y + (-this.smooth.y * 0.18 + Math.sin(time * 0.4 + 1) * 0.03) * w,
      this.basePos.z
    );
    this.camera.lookAt(this.target);
  }
}
