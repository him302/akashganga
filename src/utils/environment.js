import * as THREE from 'three';

/**
 * Bake a cheap but convincing image-based-lighting environment for PBR
 * materials (mainly the astronaut's suit and visor): a sky/horizon/ground
 * gradient plus a bright sun lobe, prefiltered with PMREM.
 */
export function gradientEnvironment(
  renderer,
  {
    zenith = 0x000000,
    horizon = 0x101018,
    ground = 0x000000,
    sunDir = new THREE.Vector3(1, 0.4, 0.3),
    sunColor = 0xffffff,
    sunIntensity = 30,
    sunSharpness = 600,
    extra = null, // optional second lobe {dir, color, intensity, sharpness}
  } = {}
) {
  const scene = new THREE.Scene();
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: {
      uZen: { value: new THREE.Color(zenith) },
      uHor: { value: new THREE.Color(horizon) },
      uGnd: { value: new THREE.Color(ground) },
      uSun: { value: sunDir.clone().normalize() },
      uSunCol: { value: new THREE.Color(sunColor).multiplyScalar(sunIntensity) },
      uSharp: { value: sunSharpness },
      uX: { value: extra ? extra.dir.clone().normalize() : new THREE.Vector3(0, 1, 0) },
      uXCol: { value: extra ? new THREE.Color(extra.color).multiplyScalar(extra.intensity) : new THREE.Color(0) },
      uXSharp: { value: extra ? extra.sharpness : 1 },
    },
    vertexShader: `varying vec3 vD; void main(){ vD = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
    fragmentShader: /* glsl */ `
      uniform vec3 uZen, uHor, uGnd, uSun, uSunCol, uX, uXCol;
      uniform float uSharp, uXSharp;
      varying vec3 vD;
      void main(){
        vec3 d = normalize(vD);
        vec3 c = d.y > 0.0 ? mix(uHor, uZen, pow(d.y, 0.6)) : mix(uHor, uGnd, pow(-d.y, 0.5));
        c += uSunCol * pow(max(dot(d, uSun), 0.0), uSharp);
        c += uSunCol * 0.02 * pow(max(dot(d, uSun), 0.0), 8.0);
        c += uXCol * pow(max(dot(d, uX), 0.0), uXSharp);
        gl_FragColor = vec4(c, 1.0);
      }`,
  });
  scene.add(new THREE.Mesh(new THREE.SphereGeometry(10, 48, 24), mat));
  const pmrem = new THREE.PMREMGenerator(renderer);
  const rt = pmrem.fromScene(scene, 0, 0.1, 100);
  pmrem.dispose();
  mat.dispose();
  return rt.texture;
}

/** Quality tier: halve particle/instance counts on phones and small screens. */
export const QUALITY =
  window.matchMedia('(pointer: coarse)').matches || window.innerWidth < 800 ? 0.5 : 1;
