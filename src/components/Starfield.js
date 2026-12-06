import * as THREE from 'three';

/*
 * A starfield "at infinity": points on a large shell that follows the camera,
 * so stars never parallax or clip. Star colours follow a rough black-body
 * palette, sizes are heavily skewed (a few bright stars, many faint ones) and
 * each star twinkles at its own rate.
 */
const PALETTE = [
  [0.62, 0.72, 1.0], // hot blue-white
  [0.85, 0.89, 1.0],
  [1.0, 1.0, 1.0],
  [1.0, 0.94, 0.82], // sun-like
  [1.0, 0.8, 0.58], // orange
];

export class Starfield {
  constructor({ count = 8000, radius = 4000, brightness = 1, sizeScale = 1, band = null } = {}) {
    const pos = new Float32Array(count * 3);
    const col = new Float32Array(count * 3);
    const size = new Float32Array(count);
    const v = new THREE.Vector3();
    for (let i = 0; i < count; i++) {
      v.randomDirection();
      // optional concentration along a galactic band (normal = band)
      if (band && Math.random() < 0.45) {
        v.addScaledVector(band, -v.dot(band) * (0.75 + Math.random() * 0.25)).normalize();
      }
      pos.set([v.x * radius, v.y * radius, v.z * radius], i * 3);
      const c = PALETTE[Math.min(PALETTE.length - 1, Math.floor(Math.pow(Math.random(), 0.8) * PALETTE.length))];
      col.set(c, i * 3);
      size[i] = (0.6 + Math.pow(Math.random(), 9) * 4.2) * sizeScale;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    g.setAttribute('aSize', new THREE.BufferAttribute(size, 1));

    this.uniforms = {
      uTime: { value: 0 },
      uPR: { value: Math.min(window.devicePixelRatio, 2) },
      uOpacity: { value: brightness },
    };
    this.points = new THREE.Points(
      g,
      new THREE.ShaderMaterial({
        uniforms: this.uniforms,
        vertexShader: /* glsl */ `
          attribute float aSize;
          attribute vec3 color;
          uniform float uTime, uPR;
          varying vec3 vCol;
          varying float vTw;
          void main(){
            vCol = color;
            float ph = fract(sin(dot(position.xy, vec2(12.9898, 78.233))) * 43758.5453);
            vTw = 0.72 + 0.28 * sin(uTime * (0.6 + ph * 2.8) + ph * 60.0);
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
            gl_PointSize = aSize * uPR;
          }`,
        fragmentShader: /* glsl */ `
          uniform float uOpacity;
          varying vec3 vCol;
          varying float vTw;
          void main(){
            float d = length(gl_PointCoord - 0.5) * 2.0;
            float a = exp(-d * d * 4.5);
            gl_FragColor = vec4(vCol * a * vTw * uOpacity, a);
          }`,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      })
    );
    this.points.frustumCulled = false;
    this.points.renderOrder = -50;
  }

  update(time, camera) {
    this.uniforms.uTime.value = time;
    if (camera) this.points.position.copy(camera.position);
  }
}
