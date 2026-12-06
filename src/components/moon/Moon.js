import * as THREE from 'three';
import { moonVertex, moonFragment } from './moonShaders.js';

/*
 * The Moon: a cube-sphere (no pole pinching) displaced by the baked height
 * cube, with three geometry LODs. All shading detail is per-pixel, so the
 * lower-poly levels only differ at the silhouette.
 */

function cubeSphere(segments) {
  const g = new THREE.BoxGeometry(2, 2, 2, segments, segments, segments);
  const p = g.attributes.position;
  const v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    // equal-area-ish spherified cube mapping (more uniform vertex spacing)
    const x2 = v.x * v.x, y2 = v.y * v.y, z2 = v.z * v.z;
    p.setXYZ(
      i,
      v.x * Math.sqrt(1 - y2 / 2 - z2 / 2 + (y2 * z2) / 3),
      v.y * Math.sqrt(1 - x2 / 2 - z2 / 2 + (x2 * z2) / 3),
      v.z * Math.sqrt(1 - x2 / 2 - y2 / 2 + (x2 * y2) / 3)
    );
  }
  g.deleteAttribute('normal');
  g.deleteAttribute('uv');
  g.computeBoundingSphere();
  g.boundingSphere.radius = 1.03;
  return g;
}

export class Moon {
  /**
   * @param {THREE.WebGLCubeRenderTarget} surface baked lunar surface
   */
  constructor(surface, { heightScale = 2.6 } = {}) {
    const size = surface.width;
    this.group = new THREE.Group();

    this.uniforms = {
      uMap: { value: surface.texture },
      uHeightScale: { value: heightScale },
      uTexel: { value: Math.PI / 2 / size },
      uLightObj: { value: new THREE.Vector3(1, 0, 0) },
      uCamObj: { value: new THREE.Vector3() },
      uSun: { value: 1.75 },
      uAmbient: { value: 0.012 },
      uMaxH: { value: 0.0075 * heightScale },
      uMicro: { value: 1 },
      uOct: { value: 5 },
      uSteps: { value: 30 },
      uMicroN: { value: 6 },
    };

    // [segments per cube edge, switch distance]
    const levels = [
      [384, 0],
      [192, 1.9],
      [96, 3.6],
    ];
    this.lod = new THREE.LOD();
    for (const [seg, dist] of levels) {
      const mat = new THREE.ShaderMaterial({
        vertexShader: moonVertex,
        fragmentShader: moonFragment,
        uniforms: {
          ...this.uniforms,
          // sample heights at a mip that matches the vertex spacing (no aliasing)
          uVertexLod: { value: Math.max(0, Math.log2(size / seg)) },
        },
      });
      this.lod.addLevel(new THREE.Mesh(cubeSphere(seg), mat), dist);
    }
    this.group.add(this.lod);

    this._inv = new THREE.Matrix4();
  }

  /** Call each frame: transforms the sun direction & camera into moon space. */
  update(camera, sunDirWorld) {
    this.group.updateMatrixWorld();
    this._inv.copy(this.group.matrixWorld).invert();
    this.uniforms.uLightObj.value.copy(sunDirWorld).transformDirection(this._inv);
    this.uniforms.uCamObj.value.copy(camera.position).applyMatrix4(this._inv);
    this.lod.update(camera);
  }
}
