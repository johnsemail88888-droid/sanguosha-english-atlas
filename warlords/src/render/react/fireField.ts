// Fire and smoke as two instanced meshes: everything that burns in the reactions — the front in the grass,
// boats, tents, hay — writes its tongues and embers into one buffer and its smoke into another, every
// frame, from the state of the view. The painting is the braziers' (hard-edged vermilion, orange and gold),
// on wide low sheets that join up from cell to cell and tall tongues standing in them, so a burning field
// is one body of fire. All of it leans and gusts with the wind (react/wind.ts); the loops run in the vertex
// shader from the clock alone.
//
// Fixed buffers: what does not fit is not drawn, and nothing is allocated after construction.
import * as THREE from 'three';
import { ATLAS_COLS, ATLAS_ROWS, brushTexture } from '../core/inkAtlas';
import { sharedUniforms } from '../core/materials';
import { PT, particleAtlas } from '../core/textures';
import { WIND_GLSL, windUniforms } from './wind';

/** Most tongues, sheets and embers drawn at once, and most puffs of smoke. */
export const MAX_FLAMES = 1024;
export const MAX_PUFFS = 320;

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
attribute vec4 iB; // seed, kind, heat 0..1, random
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
  vSeen = smoothstep(0.7, 2.2, dist);
  if (kind < 1.5) {
    float sheet = step(0.5, kind);
    float flick = 0.90 + 0.10 * sin(uTime * 8.0 + iB.x * 41.0) + 0.07 * sin(uTime * 15.0 + iB.x * 17.0);
    // a strong wind lays the flames down and stretches them
    float tall = s * mix(1.75, 0.92, sheet) * flick * (0.35 + 0.65 * heat) * (1.0 - 0.24 * min(blow, 1.6));
    float wide = s * mix(1.02, 2.65, sheet);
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
  float T = uTime * 0.62 + vF.y * 11.0;
  float x = (vUv.x - 0.5) * 2.0;
  float y = vUv.y;
  float ax = x * mix(0.62, 1.9, sheet);
  vec4 slow = texture2D(uBrush, vec2(ax * 0.21 + seed, y * 0.26 - T * 0.75));
  vec4 fast = texture2D(uBrush, vec2(ax * 0.52 + seed * 1.7 + slow.g * 0.12, y * 0.55 - T * 1.55));
  float q;
  if (sheet < 0.5) {
    // one tall tongue with a smaller one licking off each side
    float sway = (slow.g - 0.5) * 1.3 * y;
    float w = 0.62 * pow(max(1.0 - y, 0.0), 0.72) * (0.55 + 0.45 * smoothstep(0.0, 0.25, y)) + 1e-3;
    q = 1.0 - abs(x - sway) / w;
    float y2 = y / (0.50 + 0.30 * slow.r);
    float w2 = 0.32 * pow(max(1.0 - y2, 0.0), 0.8) + 1e-3;
    q = max(q, (1.0 - abs(abs(x - sway * 0.6) - 0.46 * (1.0 - 0.3 * y)) / w2) * 0.85 * step(y2, 1.0));
  } else {
    // a low wall: many tongues side by side, their heights running along it
    float h1 = texture2D(uBrush, vec2(ax * 0.33 + seed * 0.7 + T * 0.05, T * 0.17 + seed)).g;
    float h2 = texture2D(uBrush, vec2(ax * 0.95 + seed * 2.1 - T * 0.07, T * 0.31)).r;
    float top = 0.24 + 0.86 * h1 * (0.45 + 0.75 * h2);
    q = (top - y) / max(top, 0.05) * 1.05;
    q -= smoothstep(0.45, 1.0, abs(x) + 0.35 * (slow.r - 0.5)) * 1.6;
  }
  q += (fast.g - 0.5) * 0.75 * (0.25 + y) + (fast.r - 0.5) * 0.16;
  q -= (1.0 - vF.z) * 0.55;
  float a = smoothstep(0.0, 0.09, q) * smoothstep(0.0, 0.10, y);
  // three flat paints, hottest low in the middle
  float heat = q * (1.24 - y * 0.78);
  vec3 col = mix(vec3(0.60, 0.045, 0.010), vec3(1.02, 0.19, 0.018), smoothstep(0.14, 0.22, heat));
  col = mix(col, vec3(1.30, 0.52, 0.06), smoothstep(0.36, 0.44, heat));
  col = mix(col, vec3(1.55, 1.06, 0.38), smoothstep(0.66, 0.76, heat));
  float halo = max(0.0, 1.0 - length(vec2(x, (y - 0.30) * 1.7)));
  halo *= halo * mix(0.20, 0.13, sheet) * vF.z;
  gl_FragColor = vec4(col * a + vec3(1.0, 0.40, 0.09) * halo * (1.0 - a), a * 0.86) * vSeen;
}`;

const SMOKE_VERT = /* glsl */ `
attribute vec4 iA; // xyz, size (m)
attribute vec4 iB; // seed, kind, density 0..1, paleness 0 soot .. 1 steam
uniform float uTime;
${WIND_GLSL}
varying vec2 vUv;
varying vec4 vS;  // density, paleness, erosion, glow from the fire below
varying vec3 vUp; // the sun's side of the puff in its own plane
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
    float life = 4.2 + 1.6 * fract(seed * 7.7);
    f = fract(uTime / life + seed * 9.13);
    float t = f * life;
    c.y += size * 0.35 + t * (1.75 - 0.10 * t) * (1.0 - 0.25 * min(w.z, 1.6));
    c.xz += w.xy * w.z * t * (1.0 + 0.55 * f) * 1.75;
    c.x += sin(seed * 40.0 + f * 5.0) * size * 0.35 * f;
    c.z += cos(seed * 57.0 + f * 4.0) * size * 0.35 * f;
    glow = (1.0 - smoothstep(0.0, 0.30, f)) * (1.0 - iB.w);
    size *= 0.55 + 2.2 * f;
    a *= smoothstep(0.0, 0.10, f) * pow(1.0 - f, 1.25);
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
  a *= mix(0.35, 1.0, smoothstep(0.6, 3.0, -mvPosition.z)) * step(0.15, -mvPosition.z);
  vec3 sun = (viewMatrix * vec4(S_SUN, 0.0)).xyz;
  vUp = vec3(sun.xy * R, sun.z);
  vS = vec4(a, iB.w, f, glow);
  mvPosition.xy += q * size;
  gl_Position = a < 0.004 ? vec4(2.0, 2.0, 2.0, 1.0) : projectionMatrix * mvPosition;
  #include <fog_vertex>
}`;

const SMOKE_FRAG = /* glsl */ `
uniform sampler2D uAtlas;
varying vec2 vUv;
varying vec4 vS;
varying vec3 vUp;
#include <fog_pars_fragment>
void main() {
  vec4 t = texture2D(uAtlas, (vec2(${(PT.smoke % ATLAS_COLS).toFixed(1)}, ${Math.floor(PT.smoke / ATLAS_COLS).toFixed(1)}) + vUv) * vec2(${(1 / ATLAS_COLS).toFixed(5)}, ${(1 / ATLAS_ROWS).toFixed(5)}));
  vec2 q = vUv * 2.0 - 1.0;
  float body = clamp((t.a - 0.34 * vS.z) * 1.5, 0.0, 1.0) * smoothstep(1.0, 0.55, dot(q, q));
  float a = body * vS.x;
  if (a < 0.004) discard;
  // a ball of smoke lit by the low sun: pale on its side, blue in the shade, red underneath where the fire is
  vec3 n = vec3(q, sqrt(max(0.05, 1.0 - dot(q, q))));
  float lit = clamp(dot(normalize(n + vec3((t.r - 0.6) * 0.8)), vUp) * 0.5 + 0.5, 0.0, 1.0);
  vec3 dark = mix(vec3(0.045, 0.040, 0.042), vec3(0.50, 0.55, 0.60), vS.y);
  vec3 pale = mix(vec3(0.30, 0.255, 0.215), vec3(1.05, 1.02, 0.95), vS.y);
  vec3 c = mix(dark, pale, lit * lit) * (0.72 + 0.45 * t.r);
  c += vec3(1.15, 0.34, 0.06) * vS.w * (0.35 + 0.65 * (1.0 - vUv.y));
  #ifdef USE_FOG
    float fogFactor = smoothstep(fogNear, fogFar, vFogDepth);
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
        uniforms: { uTime: sharedUniforms.uTime, uWindA: windUniforms.uWindA, uWindB: windUniforms.uWindB, uBrush: { value: brushTexture() } },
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
  tongue(x: number, y: number, z: number, size: number, seed: number, heat: number): boolean {
    return this.put(x, y, z, size, seed, TONGUE, heat, 0);
  }
  /** A low wall of fire, about 2.6 × size wide. */
  sheet(x: number, y: number, z: number, size: number, seed: number, heat: number): boolean {
    return this.put(x, y, z, size, seed, SHEET, heat, 0);
  }
  ember(x: number, y: number, z: number, size: number, seed: number, heat: number, rnd: number): boolean {
    return this.put(x, y, z, size, seed, EMBER, heat, rnd);
  }
}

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
          uAtlas: { value: particleAtlas() },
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
  /** One puff of a column rising from (x, y, z); several with different seeds make the column. */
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
