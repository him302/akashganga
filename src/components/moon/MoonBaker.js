import * as THREE from 'three';
import { bakeVertex, bakeFragment } from './moonShaders.js';
import { MARIA, NAMED_CRATERS, mariaUniform, namedUniforms } from './lunarData.js';

/*
 * Bakes the lunar surface into a cube map on the GPU, once, at start-up:
 *   R = height (lunar radii)   G = albedo   B = mare mask   A = crater freshness
 *
 * The crater shader is heavy, so each face is rendered in horizontal strips,
 * one strip per animation frame. This keeps the page responsive and avoids
 * GPU driver timeouts on weaker hardware.
 */
export function bakeMoon(renderer, { size = 1024, strips = 4, onProgress } = {}) {
  const target = new THREE.WebGLCubeRenderTarget(size, {
    type: THREE.HalfFloatType,
    format: THREE.RGBAFormat,
    generateMipmaps: false,
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    depthBuffer: false,
  });

  const named = namedUniforms();
  const material = new THREE.ShaderMaterial({
    vertexShader: bakeVertex,
    fragmentShader: bakeFragment(MARIA.length, NAMED_CRATERS.length),
    uniforms: {
      uFace: { value: 0 },
      uSize: { value: size },
      uMaria: { value: mariaUniform() },
      uNamedA: { value: named.A },
      uNamedB: { value: named.B },
      uOct: { value: 5 },
      uLayers: { value: 9 },
      uOne: { value: 1 },
      uMariaN: { value: MARIA.length },
      uNamedN: { value: NAMED_CRATERS.length },
      uZero: { value: 0 },
    },
    depthTest: false,
    depthWrite: false,
  });
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), material);
  quad.frustumCulled = false;
  const scene = new THREE.Scene();
  scene.add(quad);
  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

  const jobs = [];
  for (let f = 0; f < 6; f++) for (let s = 0; s < strips; s++) jobs.push([f, s]);

  return new Promise((resolve) => {
    const prevTarget = renderer.getRenderTarget();
    const prevAutoClear = renderer.autoClear;
    let i = 0;
    const t0 = performance.now();

    const step = () => {
      const [face, strip] = jobs[i];
      const h = size / strips;
      renderer.autoClear = false;
      renderer.setRenderTarget(target, face);
      renderer.setScissorTest(true);
      // scissor/viewport are in render-target pixels
      target.scissor.set(0, strip * h, size, h);
      target.scissorTest = true;
      material.uniforms.uFace.value = face;
      renderer.render(scene, camera);
      target.scissorTest = false;
      renderer.setScissorTest(false);
      renderer.setRenderTarget(prevTarget);
      renderer.autoClear = prevAutoClear;

      i++;
      onProgress && onProgress(i / jobs.length);
      if (i < jobs.length) {
        requestAnimationFrame(step);
      } else {
        // mip chain for clean minification and for the shadow ray-march LODs
        target.texture.generateMipmaps = true;
        target.texture.minFilter = THREE.LinearMipmapLinearFilter;
        target.texture.needsUpdate = false;
        const gl = renderer.getContext();
        const props = renderer.properties.get(target.texture);
        gl.bindTexture(gl.TEXTURE_CUBE_MAP, props.__webglTexture);
        gl.generateMipmap(gl.TEXTURE_CUBE_MAP);
        gl.texParameteri(gl.TEXTURE_CUBE_MAP, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
        gl.bindTexture(gl.TEXTURE_CUBE_MAP, null);
        renderer.resetState();

        material.dispose();
        quad.geometry.dispose();
        console.info(`[moon] surface baked: ${size}² × 6 in ${Math.round(performance.now() - t0)} ms`);
        resolve(target);
      }
    };
    requestAnimationFrame(step);
  });
}
