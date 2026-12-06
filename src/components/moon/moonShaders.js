import { glslNoise as baseNoise } from '../../utils/noise.js';

// Loop bounds come from uniforms so ANGLE/D3D (FXC) cannot fully unroll
// them; unrolled, these shaders take 10s+ to compile on Windows.
const glslNoise = 'uniform int uOct;\n' + baseNoise.replace('for(int i=0;i<5;i++)', 'for(int i=0;i<uOct;i++)');

/*
 * GLSL for the Moon.
 *
 * Height is stored in units of lunar radius (R = 1). Real relief is
 * ~±10 km on a 1737 km body; the material applies a modest exaggeration
 * (uHeightScale) so rims and peaks read at cinematic distances.
 */

export const hashGLSL = /* glsl */ `
vec3 hash33(vec3 p3){
  p3 = fract(p3 * vec3(.1031, .1030, .0973));
  p3 += dot(p3, p3.yxz + 33.33);
  return fract((p3.xxy + p3.yxx) * p3.zyx);
}
vec4 hash44(vec4 p4){
  p4 = fract(p4 * vec4(.1031, .1030, .0973, .1099));
  p4 += dot(p4, p4.wzxy + 33.33);
  return fract((p4.xxyz + p4.yzzw) * p4.zywx);
}
float hash13(vec3 p3){
  p3 = fract(p3 * .1031);
  p3 += dot(p3, p3.zyx + 31.32);
  return fract((p3.x + p3.y) * p3.z);
}
`;

/** Impact crater profile, d = distance / crater radius. Depth-normalised (floor ≈ -1). */
export const craterGLSL = /* glsl */ `
float smin(float a, float b, float k){
  float h = clamp(0.5 + 0.5 * (b - a) / k, 0.0, 1.0);
  return mix(b, a, h) - k * h * (1.0 - h);
}
float smax(float a, float b, float k){ return -smin(-a, -b, k); }

// cplx: 0 = simple bowl crater, 1 = complex crater (flat floor + central peak)
float craterProfile(float d, float cplx){
  float cavity = d * d - 1.0;
  float rimX = min(d - 1.0 - 0.55, 0.0);
  float rim = 0.9 * rimX * rimX;                 // raised rim
  float floorH = mix(-1.0, -0.42, cplx);         // complex craters have flat floors
  float s = smax(cavity, floorH, 0.22);
  s = smin(s, rim, 0.28);
  s += cplx * 0.38 * exp(-d * d / 0.035);        // central peak
  s += 0.05 * smoothstep(0.95, 1.15, d) * exp(-(d - 1.0) * 3.0); // ejecta blanket
  return s;
}
`;

/* ------------------------------------------------------------------ */
/*  BAKE: renders one cube face of (height, albedo, mare, freshness)  */
/* ------------------------------------------------------------------ */
export const bakeVertex = /* glsl */ `
void main(){ gl_Position = vec4(position.xy, 0.0, 1.0); }
`;

export function bakeFragment(mariaCount, namedCount) {
  return /* glsl */ `
precision highp float;
uniform int uFace;
uniform float uSize;
uniform vec4 uMaria[${mariaCount}];   // xyz dir, w = angular radius (negative => no mountain ring)
uniform vec4 uNamedA[${namedCount}];  // xyz dir, w = angular radius
uniform vec4 uNamedB[${namedCount}];  // x rays, y dark flooded floor, z age, w freshness
uniform int uLayers;
uniform int uOne;
uniform int uMariaN;
uniform int uNamedN;
uniform int uZero;

${glslNoise}
${hashGLSL}
${craterGLSL}

// OpenGL cube-map face convention (matches samplerCube lookups)
vec3 faceDir(int f, vec2 uv){
  if (f == 0) return vec3( 1.0, -uv.y, -uv.x);
  if (f == 1) return vec3(-1.0, -uv.y,  uv.x);
  if (f == 2) return vec3( uv.x,  1.0,  uv.y);
  if (f == 3) return vec3( uv.x, -1.0, -uv.y);
  if (f == 4) return vec3( uv.x, -uv.y,  1.0);
  return vec3(-uv.x, -uv.y, -1.0);
}

// NOTE: every noise function below has exactly ONE call site, inside a loop.
// The Windows D3D compiler inlines each call site; keeping them to one each
// cuts first-load shader compile time from many seconds to well under one.

float ridged(vec3 p){
  float s = 0.0, a = 0.5;
  for (int i = 0; i < uOct; i++){
    float n = 1.0 - abs(snoise(p));
    s += a * n * n;
    p *= 2.03; a *= 0.5;
  }
  return s;
}

// mare mask from warped distance to the real maria centres
float mareField(vec3 dir, vec3 warp, float edgeNoise, out float ring){
  vec3 w = normalize(dir + warp);
  float m = 0.0, r = 0.0;
  for (int i = 0; i < uMariaN; i++){
    float R = abs(uMaria[i].w);
    float a = acos(clamp(dot(w, uMaria[i].xyz), -1.0, 1.0));
    m = max(m, smoothstep(R * 1.18, R * 0.45, a));
    if (uMaria[i].w > 0.0)
      r = max(r, exp(-pow((a - R * 1.12) / (R * 0.13 + 0.015), 2.0)));
  }
  m = smoothstep(0.18, 0.82, m + edgeNoise);
  ring = r * (1.0 - m);
  return m;
}

void craterLayer(vec3 dir, float f, float density, float seed, float strength, inout float h, inout float fresh){
  vec3 p = dir * f;
  // domain warp => irregular, non-circular crater outlines
  vec3 wv;
  for (int k = 0; k < 3 + uZero; k++) wv[k] = snoise(dir * f * 0.33 + seed + float(k) * 11.3);
  p += 0.14 * wv;
  vec3 ip = floor(p);
  for (int x = -1; x <= uOne; x++)
  for (int y = -1; y <= uOne; y++)
  for (int z = -1; z <= uOne; z++){
    vec3 c = ip + vec3(x, y, z);
    vec4 r = hash44(vec4(c, seed));
    if (r.w > density) continue;
    vec3 center = c + 0.15 + 0.7 * hash33(c + seed + 5.3);
    float rad = mix(0.16, 0.62, pow(r.x, 2.4));
    float d = length(p - center) / rad;
    if (d > 1.9) continue;
    float rw = rad / f;                                  // crater radius in R
    float cplx = smoothstep(0.004, 0.02, rw);
    float depth = min(rw * mix(0.22, 0.085, cplx), 0.0055);
    float age = r.y;
    float prof = craterProfile(d, cplx) * mix(1.0, 0.3, age * age);
    h += prof * depth * strength;
    float fr = (1.0 - age) * (1.0 - age);
    fresh += strength * fr * fr * exp(-pow(max(d - 0.85, 0.0) * 2.2, 2.0)) * smoothstep(0.2, 0.7, d) * (rw < 0.01 ? 1.0 : 0.4);
  }
}

float rays(vec3 dir, vec3 c, float rc, float seed){
  float a = acos(clamp(dot(dir, c), -1.0, 1.0));
  if (a > rc * 22.0) return 0.0;
  vec3 t1 = normalize(cross(abs(c.y) < 0.99 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0), c));
  vec3 t2 = cross(c, t1);
  vec3 pr = dir - c * dot(dir, c);
  float th = atan(dot(pr, t2), dot(pr, t1));
  vec2 cs = vec2(cos(th), sin(th));
  vec3 q[3];
  q[0] = vec3(cs * 7.0, seed);
  q[1] = vec3(cs * 23.0, seed + 3.0);
  q[2] = dir * 70.0 + seed;
  vec3 n;
  for (int k = 0; k < 3 + uZero; k++) n[k] = snoise(q[k]);
  float streak = pow(clamp((n.x * 0.5 + 0.5) * (n.y * 0.5 + 0.5) * 1.9, 0.0, 1.0), 3.0);
  float breakup = smoothstep(-0.3, 0.7, n.z);
  float fall = exp(-a / (rc * 6.0)) * smoothstep(rc * 0.9, rc * 1.8, a);
  float halo = exp(-pow((a - rc * 1.2) / (rc * 1.1), 2.0));
  return streak * fall * breakup + halo * 0.55;
}

void main(){
  vec2 uv = gl_FragCoord.xy / uSize * 2.0 - 1.0;
  vec3 dir = normalize(faceDir(uFace, uv));

  // ---- noise banks (single call site each) ----
  // fbm: 0 hl, 1-2 mare edge, 3-5 highland albedo, 6-8 mare albedo
  const vec4 FB[9] = vec4[](
    vec4(3.0, 0.0, 0.0, 0.0), vec4(13.0, 0.0, 0.0, 0.0), vec4(40.0, 0.0, 0.0, 0.0),
    vec4(6.0, 0.0, 0.0, 0.0), vec4(30.0, 0.0, 0.0, 0.0), vec4(120.0, 0.0, 0.0, 0.0),
    vec4(5.0, 3.0, 0.0, 0.0), vec4(26.0, 0.0, 0.0, 0.0), vec4(110.0, 0.0, 0.0, 0.0));
  float fb[9];
  for (int k = 0; k < 9 + uZero; k++) fb[k] = fbm(dir * FB[k].x + FB[k].y);
  // ridged: 0 highlands, 1 fine highlands, 2 mare wrinkles, 3 basin rings
  const vec4 RB[4] = vec4[](vec4(9.0), vec4(31.0), vec4(45.0), vec4(17.0));
  float rb[4];
  for (int k = 0; k < 4 + uZero; k++) rb[k] = ridged(dir * RB[k].x);
  // mare boundary warp (two scales)
  float wn[6];
  for (int k = 0; k < 6 + uZero; k++) wn[k] = snoise(dir * (k < 3 ? 2.2 : 7.0) + float(k) * 4.3);
  vec3 warp = 0.13 * vec3(wn[0], wn[1], wn[2]) + 0.045 * vec3(wn[3], wn[4], wn[5]);

  float ring;
  float mare = mareField(dir, warp, fb[1] * 0.42 + fb[2] * 0.14, ring);
  float h = 0.0, fresh = 0.0;

  // ---- highland relief: rolling terrain + jagged ridges ----
  float hl = fb[0] * 0.0035 + (rb[0] - 0.45) * 0.0032 + (rb[1] - 0.45) * 0.0009;
  h += hl * (1.0 - mare * 0.88);
  // ---- maria: low, smooth, with faint wrinkle ridges ----
  h += mare * (-0.0013 + (rb[2] - 0.42) * 0.00028);
  // ---- mountain rings around large impact basins (e.g. Montes Apenninus) ----
  h += ring * rb[3] * 0.0042;

  // ---- crater populations (largest → smallest) ----
  // frequencies 2.2 → ~170 (×1.72 per layer), density rising for small craters
  float freq = 2.2;
  for (int i = 0; i < uLayers; i++){
    float dens = min(0.16 + 0.055 * float(i), 0.6);
    // maria are younger: lava buried the older, larger craters
    float flood = mare * (i < 5 ? 0.93 : (i < 7 ? 0.5 : 0.15));
    craterLayer(dir, freq, dens, float(i) * 17.31 + 1.7, 1.0 - flood, h, fresh);
    freq *= 1.72;
  }

  // ---- named craters (real selenographic positions) ----
  float raySum = 0.0, darkFloor = 0.0;
  float rimNoise = snoise(dir * 90.0);
  for (int i = 0; i < uNamedN; i++){
    vec3 c = uNamedA[i].xyz; float ar = uNamedA[i].w;
    vec4 B = uNamedB[i];
    float a = acos(clamp(dot(dir, c), -1.0, 1.0));
    if (B.x > 0.0) raySum += B.x * rays(dir, c, ar, float(i) * 9.1);
    float d = a / ar;
    if (d > 2.0) continue;
    float prof = craterProfile(d * (1.0 + 0.05 * rimNoise), 1.0);
    if (B.y > 0.0) prof = max(prof, -0.38);             // lava-flooded flat floor
    prof *= mix(1.0, 0.45, B.z);
    h += prof * min(ar * 0.1, 0.0055);
    darkFloor = max(darkFloor, B.y * smoothstep(0.92, 0.7, d));
    fresh += B.w * exp(-pow(max(d - 0.8, 0.0) * 1.6, 2.0));
  }

  // ---- albedo ----
  float hiA = 0.5 + 0.11 * fb[3] + 0.07 * fb[4] + 0.035 * fb[5];
  float maA = 0.15 + 0.07 * fb[6] + 0.035 * fb[7] + 0.018 * fb[8];
  float alb = mix(hiA, maA, mare);
  alb += min(fresh, 1.6) * 0.15;
  alb += raySum * 0.3;
  alb = mix(alb, 0.16, darkFloor);
  alb = clamp(alb, 0.06, 0.95);

  gl_FragColor = vec4(h, alb, mare, clamp(fresh, 0.0, 2.0));
}
`;
}

/* ------------------------------------------------------------------ */
/*  RENDER material                                                    */
/* ------------------------------------------------------------------ */
export const moonVertex = /* glsl */ `
uniform samplerCube uMap;
uniform float uHeightScale;
uniform float uVertexLod;
varying vec3 vDir;
varying vec3 vPosObj;
void main(){
  vec3 dir = normalize(position);
  float h = textureLod(uMap, dir, uVertexLod).r;
  vec3 p = dir * (1.0 + h * uHeightScale);
  vDir = dir;
  vPosObj = p;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
}
`;

export const moonFragment = /* glsl */ `
precision highp float;
uniform samplerCube uMap;
uniform float uHeightScale;
uniform float uTexel;        // angular size of one cube texel (radians)
uniform vec3 uLightObj;      // sun direction, moon-object space
uniform vec3 uCamObj;        // camera position, moon-object space
uniform float uSun;
uniform float uAmbient;
uniform float uMaxH;
uniform float uMicro;        // 0..1 global micro-detail enable
uniform int uSteps;
uniform int uMicroN;

varying vec3 vDir;
varying vec3 vPosObj;

${glslNoise}
${hashGLSL}
${craterGLSL}

// one jittered crater per cell, fully contained => single lookup per layer
float microLayer(vec3 p, float seed, out float fr){
  vec3 ip = floor(p);
  vec4 r = hash44(vec4(ip, seed));
  fr = 0.0;
  if (r.w > 0.6) return 0.0;
  vec3 center = ip + 0.32 + 0.36 * r.xyz;
  float rad = mix(0.06, 0.17, pow(hash13(ip + seed * 3.1), 2.0));
  float d = length(p - center) / rad;
  if (d > 1.75) return 0.0;
  float age = hash13(ip.zxy + seed);
  fr = (1.0 - age) * (1.0 - age) * exp(-pow(max(d - 0.85, 0.0) * 2.5, 2.0)) * smoothstep(0.3, 0.8, d);
  return craterProfile(d, 0.0) * mix(1.0, 0.35, age) * rad * 0.42;
}

// procedural detail below the baked resolution; layers fade in only when
// they are large enough on screen (pixel-footprint LOD => no shimmering)
float microHeight(vec3 dir, float fp, out float mAlb){
  float h = 0.0, fr = 0.0;
  float f = 150.0;
  for (int i = 0; i < uMicroN; i++){
    float px = (0.12 / f) / fp;
    float w = smoothstep(1.2, 3.5, px) * uMicro;
    if (w <= 0.0) break;
    float fr1, fr2;
    float a = microLayer(dir * f, float(i) * 7.13, fr1);
    float b = microLayer(dir * f * 1.41 + 17.0, float(i) * 3.71 + 1.0, fr2);
    h += w * (a + b / 1.41) / f;
    fr += w * (fr1 + fr2 * 0.7);
    f *= 2.0;
  }
  float dustW = smoothstep(1.0, 3.0, (1.0 / 3000.0) / fp) * uMicro;
  float rock = snoise(dir * 3000.0) * 0.6 + snoise(dir * 7000.0) * 0.4;
  h += dustW * rock * 0.000028;
  mAlb = fr * 0.07 + dustW * snoise(dir * 1100.0) * 0.025;
  return h;
}

// soft self-shadowing: march toward the sun through the height field
float sunShadow(vec3 P, vec3 L){
  float res = 1.0;
  float t = uTexel * 1.2;
  for (int i = 0; i < uSteps; i++){
    vec3 q = P + L * t;
    float rq = length(q);
    float rayH = rq - 1.0;
    if (rayH > uMaxH) break;
    float lod = clamp(log2(t / uTexel) - 1.5, 0.0, 7.0);
    float terr = textureLod(uMap, q / rq, lod).r * uHeightScale;
    // sun disc ~0.53° => penumbra width grows with distance
    res = min(res, (rayH - terr) / (t * 0.0093 + uTexel * 0.06));
    if (res < -1.0) break;
    t *= 1.21;
  }
  return smoothstep(-1.0, 1.0, res);
}

void main(){
  vec3 n0 = normalize(vDir);
  vec4 tex = texture(uMap, n0);
  float h = tex.r;
  float albedo = tex.g;

  // tangent frame
  vec3 t1 = normalize(cross(abs(n0.y) < 0.99 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0), n0));
  vec3 t2 = cross(n0, t1);

  // normal from the baked height cube (central differences)
  float e = uTexel;
  float hx1 = texture(uMap, normalize(n0 + t1 * e)).r;
  float hx0 = texture(uMap, normalize(n0 - t1 * e)).r;
  float hy1 = texture(uMap, normalize(n0 + t2 * e)).r;
  float hy0 = texture(uMap, normalize(n0 - t2 * e)).r;
  vec2 g = vec2(hx1 - hx0, hy1 - hy0) / (2.0 * e) * uHeightScale;
  vec3 N = normalize(n0 - t1 * g.x - t2 * g.y);
  // steep crater walls & rims expose fresher, brighter regolith
  albedo *= 1.0 + 0.3 * smoothstep(0.08, 0.6, length(g));

  // micro-craters & regolith via derivative bump mapping
  float fp = length(fwidth(vPosObj));
  float mAlb;
  float hm = microHeight(n0, fp, mAlb) * uHeightScale;
  vec3 sx = dFdx(vPosObj), sy = dFdy(vPosObj);
  vec2 dh = vec2(dFdx(hm), dFdy(hm));
  vec3 R1 = cross(sy, N), R2 = cross(N, sx);
  float det = dot(sx, R1);
  vec3 grad = sign(det) * (dh.x * R1 + dh.y * R2);
  N = normalize(abs(det) * N - grad);
  albedo = clamp(albedo + mAlb * (1.0 - tex.b * 0.4), 0.03, 1.0);

  vec3 L = normalize(uLightObj);
  vec3 V = normalize(uCamObj - vPosObj);

  // ---- lunar photometry: Lommel-Seeliger / Lambert blend (Hapke-like) ----
  // regolith back-scatters: the full Moon looks like a flat disc, no limb darkening
  float mu0 = max(dot(N, L), 0.0);
  // view term from the smoother macro normal: keeps relief contrast at grazing views
  float mu = max(dot(normalize(mix(n0, N, 0.25)), V), 0.0);
  float ls = mu0 / (mu0 + max(mu, 0.04));
  float phaseG = dot(L, V);                            // mild opposition brightening
  float brdf = (2.0 * ls * 0.5 + mu0 * 0.5) * (1.0 + 0.08 * max(phaseG, 0.0));

  float sh = (mu0 > 0.0) ? sunShadow(n0 * (1.0 + h * uHeightScale), L) : 0.0;
  // the macro terminator: geometry itself turns away from the sun
  sh *= smoothstep(-0.02, 0.03, dot(n0, L) + h * uHeightScale * 4.0);

  float radiance = albedo * brdf * sh * uSun;
  // faint earthshine/ambient keeps the night side barely legible
  radiance += albedo * uAmbient * (0.55 + 0.45 * max(dot(N, -L), 0.0));

  // near-neutral lunar grey (very slight warmth, as in calibrated photos)
  vec3 col = radiance * vec3(1.0, 0.985, 0.96);
  gl_FragColor = vec4(col, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;
