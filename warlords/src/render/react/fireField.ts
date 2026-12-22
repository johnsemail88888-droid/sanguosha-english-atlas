// Fire and smoke as two instanced meshes: everything that burns in the reactions — the front in the grass,
// boats, tents, hay — writes its tongues and embers into one buffer and its smoke into another, every
// frame, from the state of the view. The painting is the braziers' (hard-edged vermilion, orange and gold),
// on wide low sheets that join up from cell to cell and tall tongues standing in them, so a burning field
// is one body of fire. All of it leans and gusts with the wind (react/wind.ts); the loops run in the vertex
// shader from the clock alone.
//
// Fixed buffers: what does not fit is not drawn, and nothing is allocated after construction.
import * as THREE from 'three';
import { sharedUniforms } from '../core/materials';
import { WIND_GLSL, windUniforms } from './wind';

/** Most tongues, sheets and embers drawn at once, and most puffs of smoke. */
export const MAX_FLAMES = 1200;
export const MAX_PUFFS = 360;

let noiseTex: THREE.DataTexture | null = null;
/** A small tiling noise for the fire: r and g two unrelated soft fields, b a finer one. Made once, shared. */
export function fireNoise(): THREE.DataTexture {
  if (noiseTex) return noiseTex;
  const N = 128;
  const px = new Uint8Array(N * N * 4);
  const lattice = (x: number, y: number, k: number): number => {
    const v = Math.sin(x * 127.1 + y * 311.7 + k * 74.7) * 43758.5453;
    return v - Math.floor(v);
  };
  const value = (x: number, y: number, cells: number, k: number): number => {
    const fx = (x / N) * cells;
    const fy = (y / N) * cells;
    const x0 = Math.floor(fx);
    const y0 = Math.floor(fy);
    const u = fx - x0;
    const v = fy - y0;
    const su = u * u * (3 - 2 * u);
    const sv = v * v * (3 - 2 * v);
    const at = (a: number, b: number): number => lattice(a % cells, b % cells, k);
    return (at(x0, y0) * (1 - su) + at(x0 + 1, y0) * su) * (1 - sv) + (at(x0, y0 + 1) * (1 - su) + at(x0 + 1, y0 + 1) * su) * sv;
  };
  const fbm = (x: number, y: number, cells: number, k: number): number => value(x, y, cells, k) * 0.56 + value(x, y, cells * 2, k + 1) * 0.29 + value(x, y, cells * 4, k + 2) * 0.15;
  const spread = (v: number): number => Math.max(0, Math.min(255, ((v - 0.5) * 1.55 + 0.5) * 255));
  for (let y = 0; y < N; y++)
    for (let x = 0; x < N; x++) {
      const o = (y * N + x) * 4;
      px[o] = spread(fbm(x, y, 4, 1));
      px[o + 1] = spread(fbm(x, y, 5, 11));
      px[o + 2] = spread(fbm(x, y, 12, 23));
      px[o + 3] = 255;
    }
  noiseTex = new THREE.DataTexture(px, N, N, THREE.RGBAFormat, THREE.UnsignedByteType);
  noiseTex.wrapS = noiseTex.wrapT = THREE.RepeatWrapping;
  noiseTex.magFilter = THREE.LinearFilter;
  noiseTex.minFilter = THREE.LinearMipmapLinearFilter;
  noiseTex.generateMipmaps = true;
  noiseTex.needsUpdate = true;
  return noiseTex;
}

/** iB.y of a flame instance. */
const TONGUE = 0;
const SHEET = 1;
const EMBER = 2;
/** iB.y of a puff. */
const COLUMN = 0;
const CLOUD = 1;
const WISP = 2;

const FLAME_VERT = /* glsl */ `
attribute vec4 iA; // foot xyz, size (m)
attribute vec4 iB; // seed, kind, heat 0..1, random (ember) / how much steam and smoke stands before it
uniform float uTime;
${WIND_GLSL}
varying vec2 vUv;
varying vec4 vF;   // kind, seed, heat, ember age
varying float vSeen;
void main() {
  vUv = uv;
  float kind = iB.y;
  float heat = iB.z;
  vec3 right = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
  right = normalize(vec3(right.x, 0.0, right.z) + 1e-5);
  vec3 up = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
  vec4 w = windAt(iA.xz);
  float s = iA.w;
  float blow = w.z * (0.55 + 0.75 * w.w);
  vec3 p;
  vF = vec4(kind, iB.x, heat, 0.0);
  float dist = distance(iA.xyz, cameraPosition);
  // nothing burns on the lens
  vSeen = smoothstep(0.7, 2.2, dist) * (kind < 1.5 ? 1.0 - iB.w : 1.0);
  if (kind < 1.5) {
    float sheet = step(0.5, kind);
    float flick = 0.90 + 0.10 * sin(uTime * 8.0 + iB.x * 41.0) + 0.07 * sin(uTime * 15.0 + iB.x * 17.0);
    // a strong wind lays the flames down and stretches them
    float tall = s * mix(1.95, 1.15, sheet) * flick * (0.35 + 0.65 * heat) * (1.0 - 0.24 * min(blow, 1.6));
    float wide = s * mix(1.25, 2.9, sheet);
    // beside you it stays below the chest: the crosshair is never behind a wall of fire
    float low = max(0.22, cameraPosition.y - 0.62 - iA.y);
    tall = mix(min(tall, low), tall, smoothstep(3.0, 4.6, dist));
    vSeen *= mix(step(iA.y, cameraPosition.y - 0.5), 1.0, smoothstep(2.4, 3.6, dist));
    float y = position.y + 0.5;
    p = iA.xyz + right * position.x * wide + vec3(0.0, y * tall, 0.0);
    p.xz += w.xy * blow * y * (0.35 + 0.65 * y) * s * mix(1.25, 0.85, sheet);
    p.y -= 0.06 * s;
  } else {
    float life = 0.9 + 1.2 * iB.w;
    float f = fract(uTime / life + iB.x * 13.0);
    vF.w = f;
    float a = iB.w * 40.0 + iB.x * 6.283;
    vec3 c = iA.xyz + vec3(cos(a), 0.0, sin(a)) * s * 0.4;
    c.y += s * (0.3 + f * (1.6 + 1.9 * iB.w));
    c.xz += w.xy * w.z * f * (1.0 + 2.2 * f) * (1.0 + iB.w) * s;
    c += vec3(sin(f * 11.0 + a * 3.0), 0.0, cos(f * 9.0 + a * 5.0)) * 0.16 * f * s;
    float q = 0.055 * (1.0 - 0.65 * f) * (1.0 + dist * 0.035);
    // a spark is a dash along its flight
    vec3 dir = normalize(vec3(w.x * w.z, 0.9, w.y * w.z));
    p = c + right * position.x * q + dir * position.y * q * 2.6 + up * 0.0;
    vSeen *= heat * (1.0 - f * f) * (1.0 - smoothstep(45.0, 70.0, dist));
  }
  gl_Position = vSeen < 0.004 ? vec4(2.0, 2.0, 2.0, 1.0) : projectionMatrix * (viewMatrix * vec4(p, 1.0));
}`;

const FLAME_FRAG = /* glsl */ `
uniform float uTime;
uniform sampler2D uBrush;
varying vec2 vUv;
varying vec4 vF;
varying float vSeen;
void main() {
  if (vF.x > 1.5) {
    vec2 q = vUv * 2.0 - 1.0;
    float a = max(0.0, 1.0 - dot(q, q));
    vec3 c = mix(vec3(2.4, 1.15, 0.26), vec3(1.1, 0.16, 0.02), vF.w);
    gl_FragColor = vec4(c * a * vSeen, a * vSeen * 0.25);
    return;
  }
  float sheet = vF.x;
  float seed = vF.y * 7.31;
  float T = uTime * 0.55 + vF.y * 11.0;
  float x = (vUv.x - 0.5) * 2.0;
  float y = vUv.y;
  float ax = x * mix(0.52, 1.55, sheet);
  // two fields climb at different speeds: the slow one bends the body, the fast one tears licks off its tip
  vec3 slow = texture2D(uBrush, vec2(ax * 0.20 + seed, y * 0.24 - T * 0.62)).rgb;
  vec3 fast = texture2D(uBrush, vec2(ax * 0.46 + seed * 1.7 + (slow.g - 0.5) * 0.22, y * 0.42 - T * 1.25)).rgb;
  float q;
  if (sheet < 0.5) {
    float sway = (slow.r - 0.5) * 1.15 * y * (1.15 - y);
    float w = 0.60 * pow(max(1.0 - y * 0.96, 0.0), 0.85) * (0.62 + 0.38 * smoothstep(0.0, 0.22, y));
    q = 1.0 - abs(x - sway) / max(w, 0.02);
    q = max(q, -1.2);
    q += (fast.r - 0.5) * (0.55 + 1.9 * y) + (fast.b - 0.5) * 0.35;
    q -= smoothstep(0.70, 1.0, y) * 1.1;
  } else {
    // a low wall: tongues side by side, their heights running along it
    float h1 = texture2D(uBrush, vec2(ax * 0.31 + seed * 0.7 + T * 0.05, T * 0.21 + seed)).r;
    float h2 = texture2D(uBrush, vec2(ax * 0.80 + seed * 2.1 - T * 0.07, T * 0.42)).g;
    float top = 0.16 + 0.70 * smoothstep(0.12, 0.92, h1 * 0.55 + h2 * 0.55);
    top *= 1.0 - smoothstep(0.35, 1.0, abs(x));
    q = (top - y) / max(top, 0.10);
    q += (fast.r - 0.5) * (0.35 + 1.5 * y) + (fast.b - 0.5) * 0.30;
    q -= smoothstep(0.72, 1.0, y) * 1.5;
  }
  q -= smoothstep(0.72, 1.0, abs(x)) * 1.6 + (1.0 - vF.z) * 0.55;
  // no straight foot: it lifts and frays off what it stands on, more toward the sides
  float foot = y - 0.16 * x * x - 0.10 * fast.g;
  float a = smoothstep(0.02, 0.17, q) * smoothstep(-0.05, 0.13, foot);
  // painted in three tones, hottest low in the middle, thin and red at the tips
  float heat = q * (1.30 - y * 0.95) + (fast.g - 0.5) * 0.42 * (0.4 + y) - 0.25 * smoothstep(0.10, 0.0, foot);
  vec3 col = mix(vec3(0.62, 0.050, 0.010), vec3(1.05, 0.20, 0.018), smoothstep(0.06, 0.26, heat));
  col = mix(col, vec3(1.28, 0.44, 0.040), smoothstep(0.30, 0.50, heat));
  col = mix(col, vec3(1.50, 0.82, 0.17), smoothstep(0.62, 0.95, heat));
  float halo = max(0.0, 1.0 - length(vec2(x, (y - 0.30) * 1.7)));
  halo *= halo * mix(0.12, 0.06, sheet) * vF.z;
  gl_FragColor = vec4(col * a + vec3(1.0, 0.40, 0.09) * halo * (1.0 - a), a * mix(0.62, 0.88, smoothstep(0.1, 0.5, heat))) * vSeen;
}`;

const SMOKE_VERT = /* glsl */ `
attribute vec4 iA; // xyz, size (m)
attribute vec4 iB; // seed, kind, density 0..1, paleness 0 soot .. 1 steam
uniform float uTime;
${WIND_GLSL}
varying vec2 vUv;
varying vec4 vS;  // density, paleness, erosion, glow from the fire below
varying vec3 vUp; // the sun's side of the puff in its own plane
varying float vSeed;
#include <fog_pars_vertex>
const vec3 S_SUN = vec3(0.42, 0.72, 0.55);
void main() {
  float kind = iB.y;
  float seed = iB.x;
  vec4 w = windAt(iA.xz);
  vec3 c = iA.xyz;
  float size = iA.w;
  float f = 0.0;
  float a = iB.z;
  float glow = 0.0;
  if (kind < 0.5) {
    // a column: puffs climbing, swelling and leaning away with the wind
    // (the bigger the fire, the higher and longer it stands: a boat's pillar is seen across the map)
    float life = 3.6 + 1.7 * size;
    f = fract(uTime / life + seed * 9.13);
    float t = f * life;
    c.y += size * 0.35 + t * (1.0 + 0.95 * size) * (1.0 - 0.32 * f) * (1.0 - 0.22 * min(w.z, 1.6));
    c.xz += w.xy * w.z * t * (0.6 + 0.8 * f) * 1.9;
    c.x += sin(seed * 40.0 + f * 5.0) * size * 0.35 * f;
    c.z += cos(seed * 57.0 + f * 4.0) * size * 0.35 * f;
    glow = (1.0 - smoothstep(0.02, 0.16, f)) * (1.0 - iB.w);
    size *= 0.85 + 3.7 * f;
    a *= smoothstep(0.0, 0.07, f) * (1.0 - f) * (1.0 - 0.35 * f);
  } else if (kind < 1.5) {
    // a cloud: it stands as one mass and boils slowly
    f = 0.25 + 0.2 * sin(uTime * 0.5 + seed * 30.0);
    c.y += sin(uTime * 0.7 + seed * 21.0) * size * 0.06;
    size *= 0.94 + 0.06 * sin(uTime * 0.9 + seed * 13.0);
  } else {
    // a thread of smoke out of grass that is about to burn
    float life = 0.9 + 0.4 * fract(seed * 5.1);
    f = fract(uTime / life + seed * 9.13);
    c.y += 0.12 + f * 1.35;
    c.xz += w.xy * w.z * f * f * 1.1;
    size *= 0.35 + 1.1 * f;
    a *= smoothstep(0.0, 0.15, f) * (1.0 - f);
  }
  vUv = uv;
  float r = seed * 40.0 + uTime * (fract(seed * 3.3) - 0.5) * 0.35;
  mat2 R = mat2(cos(r), sin(r), -sin(r), cos(r));
  vec2 q = R * position.xy;
  vec4 mvPosition = viewMatrix * vec4(c, 1.0);
  // (standing in it you see grey, not one puff's brush strokes)
  // — and a small puff right at the eye is only a smudge on the picture
  a *= mix(kind > 0.5 && kind < 1.5 ? 0.35 : 0.0, 1.0, smoothstep(0.8, 2.5 + size, -mvPosition.z)) * step(0.15, -mvPosition.z);
  vec3 sun = (viewMatrix * vec4(S_SUN, 0.0)).xyz;
  vUp = vec3(sun.xy * R, sun.z);
  vS = vec4(a, iB.w, f, glow);
  vSeed = seed * 9.13;
  mvPosition.xy += q * size;
  gl_Position = a < 0.004 ? vec4(2.0, 2.0, 2.0, 1.0) : projectionMatrix * mvPosition;
  #include <fog_vertex>
}`;

const SMOKE_FRAG = /* glsl */ `
uniform sampler2D uBrush;
uniform float uTime;
varying vec2 vUv;
varying vec4 vS;
varying vec3 vUp;
varying float vSeed;
#include <fog_pars_fragment>
void main() {
  vec2 q = vUv * 2.0 - 1.0;
  float r2 = dot(q, q);
  if (r2 > 1.0) discard;
  // billows: a round body whose rim is pushed out and eaten in by two sizes of curl, never the same twice
  vec2 o = vec2(vSeed * 7.13, vSeed * 3.71);
  vec3 big = texture2D(uBrush, q * 0.17 + o + vec2(0.0, uTime * 0.012)).rgb;
  vec3 fine = texture2D(uBrush, q * 0.41 + o.yx + (big.rg - 0.5) * 0.10 - vec2(0.0, uTime * 0.02)).rgb;
  float r = sqrt(r2);
  float puff = big.r * 0.62 + fine.g * 0.38;
  float d = 1.0 - r + (puff - 0.5) * 1.05 - 0.22 * vS.z;
  float body = smoothstep(0.10, mix(0.42, 0.75, vS.y), d) * smoothstep(1.0, 0.80, r);
  float a = body * vS.x;
  if (a < 0.004) discard;
  // each curl is a ball of its own: pale on the sun's side, blue in the shade, red underneath where the fire is
  vec3 n = vec3(q * 0.8 + (vec2(big.g, fine.r) - 0.5) * 1.5, 0.75);
  float lit = clamp(dot(normalize(n), vUp) * 0.55 + 0.5, 0.0, 1.0);
  lit = mix(lit, smoothstep(0.25, 0.8, lit), 0.6) * (0.72 + 0.56 * smoothstep(0.3, 0.75, puff));
  vec3 dark = mix(vec3(0.012, 0.011, 0.014), vec3(0.30, 0.36, 0.41), vS.y);
  vec3 pale = mix(vec3(0.115, 0.095, 0.080), vec3(0.74, 0.72, 0.66), vS.y);
  vec3 c = mix(dark, pale, clamp(lit, 0.0, 1.0));
  c += vec3(0.46, 0.11, 0.016) * vS.w * (0.25 + 0.75 * (1.0 - vUv.y)) * (0.5 + fine.b);
  #ifdef USE_FOG
    float fogFactor = smoothstep(fogNear, fogFar, vFogDepth) * 0.6;
    c = mix(c, fogSkyColor(), fogFactor);
  #endif
  gl_FragColor = vec4(c * a, a);
}`;

class Field {
  readonly mesh: THREE.Mesh;
  protected readonly a: Float32Array;
  protected readonly b: Float32Array;
  protected n = 0;
  private readonly aA: THREE.InstancedBufferAttribute;
  private readonly aB: THREE.InstancedBufferAttribute;
  protected readonly geo = new THREE.InstancedBufferGeometry();

  constructor(
    readonly capacity: number,
    protected readonly mat: THREE.ShaderMaterial,
    name: string,
    order: number,
  ) {
    const quad = new THREE.PlaneGeometry(1, 1);
    this.geo.index = quad.index;
    this.geo.setAttribute('position', quad.getAttribute('position'));
    this.geo.setAttribute('uv', quad.getAttribute('uv'));
    this.a = new Float32Array(capacity * 4);
    this.b = new Float32Array(capacity * 4);
    this.aA = new THREE.InstancedBufferAttribute(this.a, 4);
    this.aB = new THREE.InstancedBufferAttribute(this.b, 4);
    this.aA.setUsage(THREE.DynamicDrawUsage);
    this.aB.setUsage(THREE.DynamicDrawUsage);
    this.geo.setAttribute('iA', this.aA);
    this.geo.setAttribute('iB', this.aB);
    this.geo.instanceCount = 0;
    this.mesh = new THREE.Mesh(this.geo, mat);
    this.mesh.name = name;
    this.mesh.frustumCulled = false;
    this.mesh.matrixAutoUpdate = false;
    this.mesh.renderOrder = order;
    this.mesh.visible = false;
  }

  get count(): number {
    return this.n;
  }

  begin(): void {
    this.n = 0;
  }

  protected put(x: number, y: number, z: number, size: number, seed: number, kind: number, v: number, w: number): boolean {
    if (this.n >= this.capacity) return false;
    const o = this.n++ * 4;
    const { a, b } = this;
    a[o] = x;
    a[o + 1] = y;
    a[o + 2] = z;
    a[o + 3] = size;
    b[o] = seed;
    b[o + 1] = kind;
    b[o + 2] = v;
    b[o + 3] = w;
    return true;
  }

  end(): void {
    this.geo.instanceCount = this.n;
    this.mesh.visible = this.n > 0;
    if (!this.n) return;
    for (const t of [this.aA, this.aB]) {
      t.clearUpdateRanges();
      t.addUpdateRange(0, this.n * 4);
      t.needsUpdate = true;
    }
  }

  dispose(): void {
    this.mesh.removeFromParent();
    this.geo.dispose();
    this.mat.dispose();
  }
}

export class FlameField extends Field {
  constructor() {
    super(
      MAX_FLAMES,
      new THREE.ShaderMaterial({
        vertexShader: FLAME_VERT,
        fragmentShader: FLAME_FRAG,
        uniforms: { uTime: sharedUniforms.uTime, uWindA: windUniforms.uWindA, uWindB: windUniforms.uWindB, uBrush: { value: fireNoise() } },
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
        blending: THREE.NormalBlending,
        premultipliedAlpha: true,
      }),
      'react_flames',
      18,
    );
  }
  /** A tall flame standing on (x, y, z). */
  tongue(x: number, y: number, z: number, size: number, seed: number, heat: number, veil = 0): boolean {
    return this.put(x, y, z, size, seed, TONGUE, heat, veil);
  }
  /** A low wall of fire, about 2.6 × size wide. */
  sheet(x: number, y: number, z: number, size: number, seed: number, heat: number, veil = 0): boolean {
    return this.put(x, y, z, size, seed, SHEET, heat, veil);
  }
  ember(x: number, y: number, z: number, size: number, seed: number, heat: number, rnd: number): boolean {
    return this.put(x, y, z, size, seed, EMBER, heat, rnd);
  }
}

/** Seed of puff k of n in one column: they leave one after the other, evenly, and never in step with another column (`own` 0..1). */
export const columnSeed = (k: number, n: number, jitter: number, own: number): number => ((k + 0.35 * jitter) / n + own) / 9.13;

export class SmokeField extends Field {
  private readonly key: Float32Array;
  private readonly order: Uint16Array;
  private readonly ta: Float32Array;
  private readonly tb: Float32Array;

  constructor() {
    super(
      MAX_PUFFS,
      new THREE.ShaderMaterial({
        vertexShader: SMOKE_VERT,
        fragmentShader: SMOKE_FRAG,
        uniforms: {
          ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog),
          uTime: sharedUniforms.uTime,
          uWindA: windUniforms.uWindA,
          uWindB: windUniforms.uWindB,
          uBrush: { value: fireNoise() },
        },
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
        blending: THREE.NormalBlending,
        premultipliedAlpha: true,
        fog: true,
      }),
      'react_smoke',
      17,
    );
    this.key = new Float32Array(MAX_PUFFS);
    this.order = new Uint16Array(MAX_PUFFS);
    this.ta = new Float32Array(MAX_PUFFS * 4);
    this.tb = new Float32Array(MAX_PUFFS * 4);
  }
  /** One puff of a column rising from (x, y, z); several with evenly spread seeds (columnSeed) make the column. */
  column(x: number, y: number, z: number, size: number, seed: number, density: number, pale: number): boolean {
    return this.put(x, y, z, size, seed, COLUMN, density, pale);
  }
  cloud(x: number, y: number, z: number, size: number, seed: number, density: number, pale: number): boolean {
    return this.put(x, y, z, size, seed, CLOUD, density, pale);
  }
  wisp(x: number, y: number, z: number, size: number, seed: number, density: number, pale: number): boolean {
    return this.put(x, y, z, size, seed, WISP, density, pale);
  }

  /** Puffs cover each other: far ones first (by their source; a shell sort on fixed arrays). */
  sort(cam: THREE.Vector3): void {
    const { a, b, key, order, ta, tb, n } = this;
    for (let i = 0; i < n; i++) {
      const o = i * 4;
      const dx = a[o] - cam.x;
      const dy = a[o + 1] - cam.y;
      const dz = a[o + 2] - cam.z;
      key[i] = dx * dx + dy * dy + dz * dz;
      order[i] = i;
    }
    for (let gap = n >> 1; gap > 0; gap >>= 1)
      for (let i = gap; i < n; i++) {
        const v = order[i];
        const k = key[v];
        let j = i;
        while (j >= gap && key[order[j - gap]] < k) {
          order[j] = order[j - gap];
          j -= gap;
        }
        order[j] = v;
      }
    ta.set(a);
    tb.set(b);
    for (let i = 0; i < n; i++) {
      const s = order[i] * 4;
      const o = i * 4;
      for (let c = 0; c < 4; c++) {
        a[o + c] = ta[s + c];
        b[o + c] = tb[s + c];
      }
    }
  }
}
