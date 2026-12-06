import * as THREE from 'three';

// Procedurally generated canvas textures for the EVA gloves.
// Colours are sampled to match the provided astronaut GLB:
//   suit fabric  ~ #dcdde2 (cool off-white)
//   grip pads    ~ #24262c (charcoal rubber)
//   accent band  ~ #c8151b (suit red)

function canvas(size) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  return [c, c.getContext('2d')];
}

function rand(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/**
 * Woven Ortho-fabric: a fine basket weave rendered into a height map,
 * then converted to a tangent-space normal map.
 */
function weaveHeight(size, cells, seed = 1) {
  const r = rand(seed);
  const h = new Float32Array(size * size);
  const cell = size / cells;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const cx = Math.floor(x / cell), cy = Math.floor(y / cell);
      const fx = (x % cell) / cell, fy = (y % cell) / cell;
      const horizontal = (cx + cy) % 2 === 0;
      // each thread is a rounded bump across the cell
      const t = horizontal ? fy : fx;
      const along = horizontal ? fx : fy;
      let v = Math.sin(t * Math.PI) * (0.75 + 0.25 * Math.sin(along * Math.PI));
      v += (r() - 0.5) * 0.12; // fibre fuzz
      h[y * size + x] = v;
    }
  }
  return h;
}

function heightToNormal(h, size, strength = 2.0) {
  const [c, ctx] = canvas(size);
  const img = ctx.createImageData(size, size);
  const at = (x, y) => h[((y + size) % size) * size + ((x + size) % size)];
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = (at(x + 1, y) - at(x - 1, y)) * strength;
      const dy = (at(x, y + 1) - at(x, y - 1)) * strength;
      const nz = 1.0;
      const len = Math.hypot(dx, dy, nz);
      const i = (y * size + x) * 4;
      img.data[i] = ((-dx / len) * 0.5 + 0.5) * 255;
      img.data[i + 1] = ((dy / len) * 0.5 + 0.5) * 255;
      img.data[i + 2] = ((nz / len) * 0.5 + 0.5) * 255;
      img.data[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return c;
}

export function createFabricNormal() {
  const size = 256;
  const tex = new THREE.CanvasTexture(heightToNormal(weaveHeight(size, 32, 7), size, 1.6));
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = 8;
  return tex;
}

/** Fabric albedo: off-white with subtle mottling, quilting seams and stitch rows. */
export function createFabricColor({ seams = true } = {}) {
  const size = 512;
  const [c, ctx] = canvas(size);
  ctx.fillStyle = '#dfe0e5';
  ctx.fillRect(0, 0, size, size);

  const r = rand(42);
  // soft mottling (dirt / fabric variance)
  for (let i = 0; i < 900; i++) {
    const x = r() * size, y = r() * size, rad = 4 + r() * 28;
    const g = ctx.createRadialGradient(x, y, 0, x, y, rad);
    const shade = r() > 0.5 ? '255,255,255' : '150,152,162';
    g.addColorStop(0, `rgba(${shade},${0.05 + r() * 0.05})`);
    g.addColorStop(1, `rgba(${shade},0)`);
    ctx.fillStyle = g;
    ctx.fillRect(x - rad, y - rad, rad * 2, rad * 2);
  }

  if (seams) {
    // quilted panel seams running along the glove (V direction)
    ctx.strokeStyle = 'rgba(120,122,134,0.55)';
    ctx.lineWidth = 2;
    for (const u of [0.25, 0.75]) {
      ctx.beginPath();
      ctx.moveTo(u * size, 0);
      ctx.lineTo(u * size, size);
      ctx.stroke();
    }
    // stitching: dashed lines either side of each seam
    ctx.strokeStyle = 'rgba(95,98,110,0.8)';
    ctx.lineWidth = 1.2;
    ctx.setLineDash([5, 4]);
    for (const u of [0.25, 0.75]) {
      for (const off of [-6, 6]) {
        ctx.beginPath();
        ctx.moveTo(u * size + off, 0);
        ctx.lineTo(u * size + off, size);
        ctx.stroke();
      }
    }
    ctx.setLineDash([]);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = 8;
  return tex;
}

/** Charcoal rubber grip pad with raised ridge pattern (matches the GLB palm pads). */
export function createGripTextures() {
  const size = 256;
  const h = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      // horizontal ridges with slight chevron
      const v = y / size + Math.abs(x / size - 0.5) * 0.15;
      const ridge = Math.pow(Math.abs(Math.sin(v * Math.PI * 10)), 0.35);
      h[y * size + x] = ridge;
    }
  }
  const normal = new THREE.CanvasTexture(heightToNormal(h, size, 3.0));
  normal.wrapS = normal.wrapT = THREE.RepeatWrapping;

  const [c, ctx] = canvas(size);
  ctx.fillStyle = '#26282e';
  ctx.fillRect(0, 0, size, size);
  const r = rand(9);
  for (let i = 0; i < 2000; i++) {
    ctx.fillStyle = `rgba(${r() > 0.5 ? '70,72,80' : '10,10,14'},${r() * 0.25})`;
    ctx.fillRect(r() * size, r() * size, 2, 2);
  }
  const color = new THREE.CanvasTexture(c);
  color.colorSpace = THREE.SRGBColorSpace;
  color.wrapS = color.wrapT = THREE.RepeatWrapping;
  return { color, normal };
}

/** Brushed metal streaks for bearings / knuckle rings. */
export function createBrushedMetal() {
  const size = 256;
  const [c, ctx] = canvas(size);
  ctx.fillStyle = '#7d8088';
  ctx.fillRect(0, 0, size, size);
  const r = rand(3);
  for (let i = 0; i < 1400; i++) {
    const y = r() * size;
    ctx.strokeStyle = `rgba(${r() > 0.5 ? '255,255,255' : '0,0,0'},${r() * 0.08})`;
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(size, y + (r() - 0.5) * 2);
    ctx.stroke();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  return tex;
}

/** Craggy rock micro-detail normal map (for the planetary surface). */
export function createRockNormal(noiseFn) {
  const size = 256;
  const h = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      // tileable by sampling on a torus
      const a = (x / size) * Math.PI * 2, b = (y / size) * Math.PI * 2;
      const v = noiseFn(Math.cos(a) * 2 + 10, Math.sin(a) * 2, Math.cos(b) * 2 + Math.sin(b) * 2);
      h[y * size + x] = Math.abs(v) * 1.5;
    }
  }
  const tex = new THREE.CanvasTexture(heightToNormal(h, size, 6.0));
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  return tex;
}

/** Soft radial sprite used for particles and lens flare elements. */
export function createGlowSprite(inner = 'rgba(255,255,255,1)', outer = 'rgba(160,110,255,0)', size = 128) {
  const [c, ctx] = canvas(size);
  const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  g.addColorStop(0, inner);
  g.addColorStop(0.25, inner.replace(/[\d.]+\)$/, '0.6)'));
  g.addColorStop(1, outer);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function createRingSprite(size = 256) {
  const [c, ctx] = canvas(size);
  const g = ctx.createRadialGradient(size / 2, size / 2, size * 0.36, size / 2, size / 2, size / 2);
  g.addColorStop(0, 'rgba(200,170,255,0)');
  g.addColorStop(0.5, 'rgba(200,170,255,0.35)');
  g.addColorStop(1, 'rgba(200,170,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}
