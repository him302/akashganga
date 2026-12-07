import * as THREE from 'three';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import mapUrl from '../assets/loader/celestial-map.webp?url';

/*
 * Background layer of the opening: the celestial star map, shown exactly as
 * supplied.
 *
 * It is composited as the very last pass - after bloom, the film lens and
 * tone mapping - so its pixels are never re-graded: wherever the hands'
 * render is black the map appears untouched. The rendered hands and the
 * energy are laid over it with a screen blend, so they read as light on the
 * map and the map stays visible through every transparent part of them.
 *
 * Sizing is object-fit: cover, centred. On landscape screens the portrait map
 * is turned 90 degrees so it fills the frame. The compass sits at the image centre,
 * which is where the fingertips meet.
 *
 * Reactions driven by the energy timeline (all 0 = the plain image):
 *   uCompass  glow around the central compass star
 *   uStars    stars and constellation lines brighten
 *   uPortal   luminous circular portal, radius uPortalR (screen heights)
 *   uZoom     the view pushes forward into the centre of the map
 */

const COMPASS = new THREE.Vector2(0.501, 0.501); // compass centre in image uv

export function createCelestialMapPass() {
  const tex = new THREE.TextureLoader().load(mapUrl, (t) => {
    pass.uniforms.uImgAspect.value = t.image.width / t.image.height;
    pass.uniforms.uReady.value = 1;
  });
  // raw sRGB values in, raw values out: no colour conversion anywhere
  tex.colorSpace = THREE.NoColorSpace;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.anisotropy = 8;

  const pass = new ShaderPass({
    uniforms: {
      tDiffuse: { value: null },
      uMap: { value: tex },
      uReady: { value: 0 },
      uImgAspect: { value: 736 / 1308 },
      uAspect: { value: window.innerWidth / window.innerHeight },
      uCenter: { value: COMPASS },
      uTime: { value: 0 },
      uCompass: { value: 0 },
      uStars: { value: 0 },
      uPortal: { value: 0 },
      uPortalR: { value: 0 },
      uZoom: { value: 1 },
    },
    vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: /* glsl */ `
      uniform sampler2D tDiffuse, uMap;
      uniform float uReady, uImgAspect, uAspect, uTime;
      uniform float uCompass, uStars, uPortal, uPortalR, uZoom;
      uniform vec2 uCenter;
      varying vec2 vUv;

      float hash(vec2 p){ return fract(sin(dot(p, vec2(41.3, 289.1))) * 43758.5453); }

      void main(){
        vec3 frame = texture2D(tDiffuse, vUv).rgb;

        // landscape screens show the portrait map turned a quarter turn, so a
        // 16:9 desktop is filled almost exactly instead of cropping most of it
        float rot = step(1.0, uAspect);
        float ea = mix(uImgAspect, 1.0 / uImgAspect, rot);
        // object-fit: cover, centred, with an optional push toward the centre
        vec2 s = uAspect > ea ? vec2(1.0, ea / uAspect) : vec2(uAspect / ea, 1.0);
        vec2 q = (vUv - 0.5) * s / uZoom;
        vec2 iuv = mix(q, vec2(-q.y, q.x), rot) + 0.5;
        vec3 map = texture2D(uMap, iuv).rgb * uReady;
        float L = dot(map, vec3(0.2126, 0.7152, 0.0722));

        // distances in image space (image-width units) and screen space (heights)
        vec2 di = (iuv - uCenter) * vec2(uImgAspect, 1.0);
        float dImg = length(di) / uImgAspect;
        vec2 ds = (vUv - 0.5) * vec2(uAspect, 1.0);
        float dScr = length(ds);

        vec3 violet = vec3(0.78, 0.68, 1.0);
        vec3 white = vec3(1.0, 0.98, 1.0);
        vec3 add = vec3(0.0);

        // the compass star answers the touch
        float cm = exp(-pow(dImg / 0.13, 2.0));
        add += L * cm * uCompass * mix(violet, white, 0.6) * 0.9;
        add += violet * exp(-pow(dImg / 0.07, 2.0)) * uCompass * 0.12;

        // stars and constellation lines light up (the contour edges stay calm)
        float inner = 1.0 - smoothstep(0.32, 0.5, dImg);
        float tw = 0.65 + 0.35 * sin(uTime * 3.0 + hash(floor(iuv * 260.0)) * 6.283);
        add += pow(L, 1.5) * inner * uStars * tw * mix(white, violet, 0.35) * 0.7;

        // a luminous circular portal
        float ring = exp(-pow((dScr - uPortalR) / (0.0028 + uPortalR * 0.012), 2.0)) * 0.8;
        float halo = exp(-pow((dScr - uPortalR) / (0.02 + uPortalR * 0.12), 2.0)) * 0.12;
        float fill = (1.0 - smoothstep(0.0, uPortalR + 1e-4, dScr)) * 0.08;
        add += (ring * white + halo * violet + fill * mix(violet, white, 0.5)) * uPortal;

        vec3 base = clamp(map + add, 0.0, 1.0);
        // screen blend: the light of the hands over the map
        gl_FragColor = vec4(1.0 - (1.0 - base) * (1.0 - clamp(frame, 0.0, 1.0)), 1.0);
      }`,
  });
  return pass;
}
