import * as THREE from 'three';
import { CosmicHand } from './CosmicHand.js';
import { HandController } from './HandController.js';
import { EnergyTransition } from './EnergyTransition.js';
import { CosmicBackdrop } from './CosmicBackdrop.js';

/*
 * Opening sequence, composed after the reference image: two translucent
 * cosmic hands reach toward each other along the screen diagonal - one from
 * the bottom-left, one from the top-right - and their index fingertips touch
 * at the exact centre of the frame, igniting the energy that becomes a world.
 */
export class LoadingScene {
  constructor(renderer) {
    this.renderer = renderer;
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x000000);

    this.camera = new THREE.PerspectiveCamera(40, window.innerWidth / window.innerHeight, 0.01, 200);
    this.camera.position.set(0, 0, 0);
    this.camera.lookAt(0, 0, -1);
    this.baseFov = 40;
    this.resize(window.innerWidth, window.innerHeight);

    // exact screen-centre contact point
    this.contactPoint = new THREE.Vector3(0, 0, -0.55);

    this.backdrop = new CosmicBackdrop(this.camera, this.contactPoint);
    this.scene.add(this.backdrop.group);

    // not a scene light (the hand shader is self-lit); its intensity drives
    // how strongly the spark illuminates both hands
    this.contactLight = { intensity: 0 };

    this._buildHands();
    this.energy = new EnergyTransition(this.scene, this.camera, this.contactPoint);
  }

  _buildHands() {
    // diagonal follows the screen shape: steeper on portrait, like the 9:16 reference
    const aspect = window.innerWidth / window.innerHeight;
    const theta = THREE.MathUtils.clamp(Math.atan2(1, aspect) * 1.05, 0.55, 1.05);
    const d = new THREE.Vector3(Math.cos(theta), Math.sin(theta), 0);
    const perp = new THREE.Vector3(-d.y, d.x, 0); // left of the reach direction
    const gap = 0.0024; // fingertip skins almost kiss

    // bottom-left: back of the hand to the viewer, palm turned slightly down-right
    this.lowerHand = new CosmicHand('left');
    // top-right: palm turned toward the viewer, reaching down (as in the reference)
    this.upperHand = new CosmicHand('right');
    this.scene.add(this.lowerHand.root, this.upperHand.root, this.lowerHand.stars, this.upperHand.stars);

    const lowerReach = d.clone().setZ(-0.1);
    const upperReach = d.clone().negate().setZ(-0.1);
    this.lower = new HandController(this.lowerHand, {
      tipTarget: this.contactPoint.clone().addScaledVector(d, -gap / 2),
      reachDir: lowerReach,
      palmNormal: new THREE.Vector3(0, 0, -1).addScaledVector(perp, -0.55),
    });
    this.upper = new HandController(this.upperHand, {
      tipTarget: this.contactPoint.clone().addScaledVector(d, gap / 2),
      reachDir: upperReach,
      palmNormal: new THREE.Vector3(0, 0, 0.35).addScaledVector(perp, 0.9),
    });

    this.tipA = new THREE.Vector3();
    this.tipB = new THREE.Vector3();
  }

  // legacy names used by the animation modules
  get left() { return this.lower; }
  get right() { return this.upper; }

  resize(w, h) {
    const aspect = w / h;
    this.camera.aspect = aspect;
    // keep a minimum horizontal field so both hands fit on portrait screens
    const hFov = 2 * Math.atan(Math.tan(THREE.MathUtils.degToRad(this.baseFov / 2)) * (16 / 9));
    const vFovForWidth = THREE.MathUtils.radToDeg(2 * Math.atan(Math.tan(hFov / 2) / aspect));
    this.camera.fov = THREE.MathUtils.clamp(Math.max(this.baseFov, aspect < 1 ? vFovForWidth * 0.62 : this.baseFov), 40, 80);
    this.camera.updateProjectionMatrix();
  }

  update(time, dt) {
    this.lower.update(time);
    this.upper.update(time);
    this.backdrop.update(time);

    // spark light on the skin of both hands
    const e = this.energy.state;
    const spark = e.energy * 0.55 + this.contactLight.intensity * 0.5 + e.arcs * 0.35;
    this.lowerHand.setSpark(this.contactPoint, spark);
    this.upperHand.setSpark(this.contactPoint, spark);

    this.lowerHand.getIndexTipWorld(this.tipA);
    this.upperHand.getIndexTipWorld(this.tipB);
    this.energy.tipA.copy(this.tipA);
    this.energy.tipB.copy(this.tipB);
    this.energy.update(time, dt);
  }
}
