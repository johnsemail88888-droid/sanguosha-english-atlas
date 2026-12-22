// Pooled CPU-simulated particles drawn as ONE instanced quad mesh per blend
// mode. Fixed capacity (no allocations after construction); oldest particles
// are recycled when the pool is full. Quads can billboard (with rotation),
// stretch along their velocity (sparks, brush strokes, rain) or lie on the
// ground (decals: ink splashes, scorch marks, seals — no extra draw call).
// The atlas holds ink DENSITY (core/inkAtlas.ts): a particle dries up into
// streaks as it ages instead of fading like a soft blob. Alpha-blended puffs
// (smoke, dust) fade out within a couple of metres of the camera: a downed hero's
// eye sits 0.5 m off the ground, and musket smoke there must not wall off the fight.
import * as THREE from 'three';
import { ATLAS_COLS, ATLAS_ROWS } from '../core/inkAtlas';
import { particleAtlas, type ParticleTex } from '../core/textures';

/** Alpha-blended particles are invisible nearer than this to the camera (m)… */
export const NEAR_FADE0 = 0.8;
/** …and fully opaque from this distance (m). */
export const NEAR_FADE1 = 2.5;

/** Slots at the start of each pool kept for ground decals: drawn first, so smoke and sparks stay on top of them. */
export const DECAL_SLOTS = 40;

/**
 * How each atlas cell is painted: x erosion over the life (0 = only fades), y softness of the ink
 * edge, z how much a glowing particle covers what is behind it (flames are paint, not light: they
 * must not add up to a white ball), w pigment gathered at the rim.
 */
const CELLS: readonly (readonly [number, number, number, number])[] = [
  [0, 1, 0, 0], // glow
  [0.42, 0.95, 1, 0.12], // smoke
  [0.15, 0.5, 0.25, 0], // spark
  [0.6, 0.2, 1, 0.35], // ink
  [0.5, 0.2, 0.7, 0.25], // heart
  [0.3, 0.8, 0.12, 0], // star
  [0.6, 0.25, 0.5, 0], // ring
  [0.6, 0.22, 0.75, 0], // flame
  [0.5, 0.25, 0.35, 0], // snow
  [0.3, 0.22, 0.75, 0.35], // petal
  [0.45, 0.2, 0.55, 0.2], // chevron
  [0.25, 0.2, 0.55, 0.35], // shard
  [0.25, 0.2, 0.85, 0.35], // square
  [0.72, 0.8, 1, 0.12], // dust
  [0.7, 0.2, 0.5, 0], // bagua
  [0.45, 0.2, 0.6, 0.25], // note
  [0.62, 0.13, 0.75, 0.2], // stroke
  [0.7, 0.28, 1, 0.2], // splat
  [0.62, 0.2, 0.8, 0], // lick
  [0.4, 0.75, 0.15, 0], // flare
  [0.55, 0.15, 0.95, 0.3], // talisman
  [0.2, 0.2, 0.9, 0.35], // leaf
  [0.72, 0.42, 1, 0], // scorch
  [0.2, 0.2, 1, 0.35], // splinter
  ...Array.from({ length: 8 }, () => [0.8, 0.22, 0.45, 0] as const), // seals
];

const VERT = /* glsl */ `
attribute vec4 iPos;    // xyz, size
attribute vec4 iColor;  // rgb, alpha
attribute vec4 iVel;    // xyz velocity, stretch factor (< 0: flat on the ground, xyz = its normal)
attribute vec2 iMisc;   // atlas cell + age 0..1 (fraction), rotation
uniform float uAdditive;
varying vec2 vUv;
varying vec4 vColor;
varying vec4 vPaint;    // density threshold, 1 / softness, occlusion, rim pigment
varying float vDepth;
varying float vHeat;
#include <fog_pars_vertex>
const vec4 CELLS[${CELLS.length}] = vec4[${CELLS.length}](${CELLS.map((c) => `vec4(${c.map((v) => v.toFixed(2)).join(',')})`).join(',')});
void main() {
  vColor = iColor;
  // light painted, not beamed: strong colours are held where the grade still shows their hue
  // (and unlit smoke, dust and chips sit in the scene's light, not in front of it)
  if (uAdditive > 0.5) vColor.rgb /= 1.0 + 0.42 * max(vColor.r, max(vColor.g, vColor.b));
  else vColor.rgb *= 0.74;
  float cell = floor(iMisc.x);
  float age = iMisc.x - cell;
  vec4 k = CELLS[int(cell)];
  vPaint = vec4(k.x * age * age, 1.0 / k.y, uAdditive > 0.5 ? k.z : 1.0, k.w);
  vHeat = 1.0 - age;
  vUv = (vec2(mod(cell, ${ATLAS_COLS}.0), floor(cell / ${ATLAS_COLS}.0)) + uv) * vec2(${(1 / ATLAS_COLS).toFixed(5)}, ${(1 / ATLAS_ROWS).toFixed(5)});
  vec4 mv = viewMatrix * vec4(iPos.xyz, 1.0);
  float size = iPos.w;
  // a flash or flame right at the lens (first-person muzzle) never grows into a wall of light
  if (uAdditive > 0.5) size *= mix(0.8, 1.0, smoothstep(0.5, 2.2, -mv.z));
  vec2 corner = position.xy;
  float c = cos(iMisc.y);
  float s = sin(iMisc.y);
  vec2 spun = vec2(corner.x * c - corner.y * s, corner.x * s + corner.y * c) * size;
  if (iVel.w < 0.0) {
    vec3 tx = normalize(vec3(iVel.y, -iVel.x, 0.0));
    vec3 tz = cross(iVel.xyz, tx); // rotation 0: the cell's top points to −Z
    mv = viewMatrix * vec4(iPos.xyz + tx * spun.x + tz * spun.y, 1.0);
    mv.xyz -= normalize(mv.xyz) * 0.12; // clear of the ground it lies on
  } else if (iVel.w > 0.0) {
    vec3 vv = (viewMatrix * vec4(iVel.xyz, 0.0)).xyz;
    float speed = length(vv.xy);
    vec2 d = speed > 1e-4 ? vv.xy / speed : vec2(1.0, 0.0);
    vec2 n = vec2(-d.y, d.x);
    mv.xy += d * corner.x * (size + speed * iVel.w) + n * corner.y * size;
  } else {
    mv.xy += spun;
  }
  vDepth = -mv.z;
  vec4 mvPosition = mv;
  gl_Position = projectionMatrix * mv;
  #include <fog_vertex>
}`;

const FRAG = /* glsl */ `
uniform sampler2D uAtlas;
uniform float uAdditive;
varying vec2 vUv;
varying vec4 vColor;
varying vec4 vPaint;
varying float vDepth;
varying float vHeat;
#include <fog_pars_fragment>
void main() {
  vec4 t = texture2D(uAtlas, vUv); // shade, heat, rim, density
  float a = clamp((t.a - vPaint.x) * vPaint.y, 0.0, 1.0) * vColor.a;
  // smoke / dust right in front of the lens fades away (alpha-blended puffs only)
  if (uAdditive < 0.5) a *= smoothstep(${NEAR_FADE0.toFixed(2)}, ${NEAR_FADE1.toFixed(2)}, vDepth);
  if (a < 0.004) discard;
  vec3 c = vColor.rgb * (t.r * 1.25 * (1.0 - t.b * vPaint.w));
  // the hot core runs towards white gold
  c += t.g * vHeat * uAdditive * (max(vColor.r, max(vColor.g, vColor.b)) * vec3(0.38, 0.48, 0.2));
  #ifdef USE_FOG
    float fogFactor = smoothstep(fogNear, fogFar, vFogDepth);
    if (uAdditive > 0.5) { a *= 1.0 - fogFactor; }
    else { c = mix(c, fogSkyColor(), fogFactor); }
  #endif
  gl_FragColor = vec4(c * a, a * vPaint.z); // premultiplied: light and paint in one blend
}`;

/** Mutable spawn descriptor (reuse one instance to avoid garbage). */
export class ParticleSpawn {
  x = 0;
  y = 0;
  z = 0;
  vx = 0;
  vy = 0;
  vz = 0;
  life = 1;
  size0 = 0.3;
  size1 = 0.6;
  r0 = 1;
  g0 = 1;
  b0 = 1;
  r1 = 1;
  g1 = 1;
  b1 = 1;
  a0 = 1;
  a1 = 0;
  gravity = 0;
  drag = 0;
  tex: ParticleTex = 0;
  rot = 0;
  spin = 0;
  /** > 0: stretched along the velocity (s); < 0: lies flat on the ground, vx/vy/vz = the surface normal */
  stretch = 0;

  color(c: THREE.Color, c1: THREE.Color = c): this {
    this.r0 = c.r;
    this.g0 = c.g;
    this.b0 = c.b;
    this.r1 = c1.r;
    this.g1 = c1.g;
    this.b1 = c1.b;
    return this;
  }

  reset(): this {
    this.vx = this.vy = this.vz = 0;
    this.life = 1;
    this.size0 = 0.3;
    this.size1 = 0.6;
    this.r0 = this.g0 = this.b0 = this.r1 = this.g1 = this.b1 = 1;
    this.a0 = 1;
    this.a1 = 0;
    this.gravity = 0;
    this.drag = 0;
    this.tex = 0;
    this.rot = 0;
    this.spin = 0;
    this.stretch = 0;
    return this;
  }
}

/** Marks that can be stamped in one frame, and their floats: x y z, normal x y z, size, alpha. */
const STAMPS = 64;
const STAMP_F = 8;

const F = 20; // floats per particle in the CPU state
// layout: 0 x 1 y 2 z 3 vx 4 vy 5 vz 6 age 7 life 8 s0 9 s1 10 r0 11 g0 12 b0 13 r1 14 g1 15 b1 16 a0 17 a1 18 grav 19 drag
// extra arrays: tex, rot, spin, stretch

export class ParticleSystem {
  readonly mesh: THREE.Mesh;
  readonly capacity: number;
  private readonly st: Float32Array;
  private readonly tex: Float32Array;
  private readonly rot: Float32Array;
  private readonly spin: Float32Array;
  private readonly stretch: Float32Array;
  private readonly alive: Uint8Array;
  private next = DECAL_SLOTS;
  private nextDecal = 0;
  private count = 0;
  private readonly aPos: THREE.InstancedBufferAttribute;
  private readonly aCol: THREE.InstancedBufferAttribute;
  private readonly aVel: THREE.InstancedBufferAttribute;
  private readonly aMisc: THREE.InstancedBufferAttribute;
  private readonly geo: THREE.InstancedBufferGeometry;
  private readonly mat: THREE.ShaderMaterial;
  /** one-frame marks (contact shadows): 9 floats each, see stamp() */
  private readonly stamps = new Float32Array(STAMPS * STAMP_F);
  private stampN = 0;
  /** 0..1 budget multiplier (quality) */
  budget = 1;

  constructor(capacity: number, additive: boolean) {
    this.capacity = capacity;
    this.st = new Float32Array(capacity * F);
    this.tex = new Float32Array(capacity);
    this.rot = new Float32Array(capacity);
    this.spin = new Float32Array(capacity);
    this.stretch = new Float32Array(capacity);
    this.alive = new Uint8Array(capacity);
    const quad = new THREE.PlaneGeometry(1, 1);
    const g = new THREE.InstancedBufferGeometry();
    g.index = quad.index;
    g.setAttribute('position', quad.getAttribute('position'));
    g.setAttribute('uv', quad.getAttribute('uv'));
    this.aPos = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 4), 4);
    this.aCol = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 4), 4);
    this.aVel = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 4), 4);
    this.aMisc = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 2), 2);
    for (const a of [this.aPos, this.aCol, this.aVel, this.aMisc]) a.setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('iPos', this.aPos);
    g.setAttribute('iColor', this.aCol);
    g.setAttribute('iVel', this.aVel);
    g.setAttribute('iMisc', this.aMisc);
    g.instanceCount = 0;
    this.geo = g;
    this.mat = new THREE.ShaderMaterial({
      vertexShader: VERT,
      fragmentShader: FRAG,
      uniforms: THREE.UniformsUtils.merge([
        THREE.UniformsLib.fog,
        { uAtlas: { value: null }, uAdditive: { value: additive ? 1 : 0 } },
      ]),
      transparent: true,
      depthWrite: false,
      blending: THREE.NormalBlending,
      premultipliedAlpha: true,
      fog: true,
    });
    this.mat.uniforms.uAtlas.value = particleAtlas();
    this.mesh = new THREE.Mesh(g, this.mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = additive ? 20 : 15;
    this.mesh.name = additive ? 'particles_add' : 'particles_alpha';
  }

  get liveCount(): number {
    return this.count;
  }

  /** Spawn one particle (recycles the oldest slot when full). Returns false when dropped by budget. */
  spawn(s: ParticleSpawn): boolean {
    if (this.budget < 1 && Math.random() > this.budget) return false;
    let i: number;
    if (s.stretch < 0) {
      // ground decals: their own small ring (the oldest mark gives way)
      i = this.nextDecal;
      this.nextDecal = (i + 1) % DECAL_SLOTS;
    } else {
      i = this.next;
      // find a free slot quickly (ring buffer; overwrite if the ring is full)
      for (let k = 0; k < 8 && this.alive[i]; k++) i = i + 1 < this.capacity ? i + 1 : DECAL_SLOTS;
      this.next = i + 1 < this.capacity ? i + 1 : DECAL_SLOTS;
    }
    const o = i * F;
    const st = this.st;
    st[o] = s.x;
    st[o + 1] = s.y;
    st[o + 2] = s.z;
    st[o + 3] = s.vx;
    st[o + 4] = s.vy;
    st[o + 5] = s.vz;
    st[o + 6] = 0;
    st[o + 7] = Math.max(0.01, s.life);
    st[o + 8] = s.size0;
    st[o + 9] = s.size1;
    st[o + 10] = s.r0;
    st[o + 11] = s.g0;
    st[o + 12] = s.b0;
    st[o + 13] = s.r1;
    st[o + 14] = s.g1;
    st[o + 15] = s.b1;
    st[o + 16] = s.a0;
    st[o + 17] = s.a1;
    st[o + 18] = s.gravity;
    st[o + 19] = s.drag;
    this.tex[i] = s.tex;
    this.rot[i] = s.rot;
    this.spin[i] = s.spin;
    this.stretch[i] = s.stretch;
    this.alive[i] = 1;
    return true;
  }

  /**
   * A soft dark mark lying on the ground for THIS frame only (contact shadow of a character without
   * a shadow map): drawn with the particles, below them — no mesh, material or draw call of its own.
   */
  stamp(x: number, y: number, z: number, nx: number, ny: number, nz: number, size: number, alpha: number): void {
    if (this.stampN >= STAMPS) return;
    const q = this.stamps;
    const o = this.stampN++ * STAMP_F;
    q[o] = x;
    q[o + 1] = y;
    q[o + 2] = z;
    q[o + 3] = nx;
    q[o + 4] = ny;
    q[o + 5] = nz;
    q[o + 6] = size;
    q[o + 7] = alpha;
  }

  update(dt: number): void {
    const st = this.st;
    const P = this.aPos.array as Float32Array;
    const C = this.aCol.array as Float32Array;
    const Vv = this.aVel.array as Float32Array;
    const M = this.aMisc.array as Float32Array;
    let n = 0;
    const K = this.stamps;
    for (let i = 0; i < this.stampN; i++) {
      const o = i * STAMP_F;
      const q = n * 4;
      P[q] = K[o];
      P[q + 1] = K[o + 1];
      P[q + 2] = K[o + 2];
      P[q + 3] = K[o + 6];
      C[q] = 0.02;
      C[q + 1] = 0.022;
      C[q + 2] = 0.035;
      C[q + 3] = K[o + 7];
      Vv[q] = K[o + 3];
      Vv[q + 1] = K[o + 4];
      Vv[q + 2] = K[o + 5];
      Vv[q + 3] = -1;
      M[n * 2] = 0;
      M[n * 2 + 1] = 0;
      n++;
    }
    const stamped = n;
    this.stampN = 0;
    for (let i = 0; i < this.capacity && n < this.capacity; i++) {
      if (!this.alive[i]) continue;
      const o = i * F;
      const age = st[o + 6] + dt;
      const life = st[o + 7];
      if (age >= life) {
        this.alive[i] = 0;
        continue;
      }
      st[o + 6] = age;
      if (this.stretch[i] >= 0) {
        const drag = st[o + 19];
        if (drag > 0) {
          const k = Math.max(0, 1 - drag * dt);
          st[o + 3] *= k;
          st[o + 4] *= k;
          st[o + 5] *= k;
        }
        st[o + 4] -= st[o + 18] * dt;
        st[o] += st[o + 3] * dt;
        st[o + 1] += st[o + 4] * dt;
        st[o + 2] += st[o + 5] * dt;
      }
      this.rot[i] += this.spin[i] * dt;
      const t = age / life;
      const q = n * 4;
      P[q] = st[o];
      P[q + 1] = st[o + 1];
      P[q + 2] = st[o + 2];
      P[q + 3] = st[o + 8] + (st[o + 9] - st[o + 8]) * t;
      C[q] = st[o + 10] + (st[o + 13] - st[o + 10]) * t;
      C[q + 1] = st[o + 11] + (st[o + 14] - st[o + 11]) * t;
      C[q + 2] = st[o + 12] + (st[o + 15] - st[o + 12]) * t;
      // alpha: quick fade-in, interpolate, no pop at the end
      const fadeIn = Math.min(1, t * 12, (1 - t) * 9);
      C[q + 3] = (st[o + 16] + (st[o + 17] - st[o + 16]) * t) * fadeIn;
      Vv[q] = st[o + 3];
      Vv[q + 1] = st[o + 4];
      Vv[q + 2] = st[o + 5];
      Vv[q + 3] = this.stretch[i];
      M[n * 2] = this.tex[i] + Math.min(t, 0.99);
      M[n * 2 + 1] = this.rot[i];
      n++;
    }
    this.count = n - stamped;
    this.geo.instanceCount = n;
    if (n > 0) {
      for (const a of [this.aPos, this.aCol, this.aVel]) {
        a.clearUpdateRanges();
        a.addUpdateRange(0, n * 4);
        a.needsUpdate = true;
      }
      this.aMisc.clearUpdateRanges();
      this.aMisc.addUpdateRange(0, n * 2);
      this.aMisc.needsUpdate = true;
    }
    this.mesh.visible = n > 0;
  }

  clear(): void {
    this.alive.fill(0);
    this.stampN = 0;
    this.count = 0;
    this.geo.instanceCount = 0;
  }

  dispose(): void {
    this.geo.dispose();
    this.mat.dispose();
  }
}
