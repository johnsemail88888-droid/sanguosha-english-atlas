// Brazier fires and the life in the air, ONE instanced billboard mesh (one draw
// call): painted flames (hard-edged vermilion / orange / gold tongues, a soft glow),
// embers and a wisp of smoke over each basin, and — wrapped around the camera —
// drifting petals and motes of gold dust. Everything moves in the vertex shader from
// the clock alone: no per-frame CPU work, no allocations. The tier's particle budget
// sets how much of the air is drawn (极速: the flames only).
// Plus a small pool of real point lights that follow the braziers nearest to the
// camera (light count stays constant → no shader recompiles).
import * as THREE from 'three';
import { ATLAS_COLS, ATLAS_ROWS, brushTexture } from '../core/inkAtlas';
import { sharedUniforms } from '../core/materials';
import { makeRand } from '../core/noise';
import { PT, particleAtlas } from '../core/textures';
import { WIND_GLSL, windUniforms } from '../react/wind';

/** Instance kinds (aSeed.y). */
const FLAME = 0;
const EMBER = 1;
const SMOKE = 2;
const MOTE = 3;
const PETAL = 4;

/** Embers / smoke wisps per brazier, and motes / petals around the camera at a full particle budget. */
export const EMBERS_PER_FIRE = 5;
export const WISPS_PER_FIRE = 2;
export const AIR_MOTES = 84;
export const AIR_PETALS = 28;
/** Particle budgets up to this one draw no air at all (极速). */
export const AIR_MIN_BUDGET = 0.3;

const VERT = /* glsl */ `
attribute vec4 aFire; // flame, ember, smoke: xyz = basin, w = size; mote, petal: a point in the air box, w = size
attribute vec4 aSeed; // phase, kind, two random numbers
uniform float uTime;
uniform vec2 uWindRun;
${WIND_GLSL}
varying vec2 vUv;
varying vec2 vCell;
varying vec4 vTint;   // rgb, alpha
varying float vKind;
varying float vPhase;
varying float vAge;
const vec3 BOX = vec3(26.0, 9.0, 26.0);
void main() {
  vUv = uv;
  vKind = aSeed.y;
  vPhase = aSeed.x;
  vAge = 0.0;
  vCell = vec2(0.0);
  vTint = vec4(1.0);
  vec3 camRight = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
  vec3 camUp = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
  vec3 p;
  if (vKind < 0.5) {
    float flick = 0.92 + 0.08 * sin(uTime * 9.0 + aSeed.x * 7.0) + 0.05 * sin(uTime * 17.0 + aSeed.x);
    float s = aFire.w;
    vec4 w = windAt(aFire.xz);
    float up = max(position.y + 0.42, 0.0);
    p = aFire.xyz + camRight * position.x * s * 1.05 + vec3(0.0, 1.0, 0.0) * (position.y + 0.42) * s * 1.7 * flick * (1.0 - 0.16 * min(w.z, 1.5) * uWindB.w);
    p.xz += w.xy * w.z * (0.35 + 0.75 * w.w) * up * up * s * 1.1 * uWindB.w;
  } else if (vKind < 2.5) {
    // embers and smoke: a looping climb out of the basin, nothing beyond 45 m
    float ember = step(vKind, 1.5);
    float life = mix(2.6, 1.5, ember) * (0.8 + 0.5 * aSeed.z);
    float f = fract(uTime / life + aSeed.z * 7.0 + aSeed.x);
    vAge = f;
    float a = aSeed.w * 6.283;
    vec3 c = aFire.xyz + vec3(cos(a), 0.0, sin(a)) * aFire.w * 0.16;
    c.y += aFire.w * (0.25 + f * mix(2.1, 2.5, ember));
    vec4 w = windAt(aFire.xz);
    c.xz += w.xy * w.z * 0.87 * f * f * mix(0.75, 0.6, ember) * aFire.w * (1.0 + 1.6 * uWindB.w);
    c.x += sin(f * 9.0 + a * 3.0) * 0.12 * ember * f;
    c.z += cos(f * 7.0 + a * 5.0) * 0.12 * ember * f;
    float near = 1.0 - smoothstep(30.0, 45.0, distance(c, cameraPosition));
    float s = mix(aFire.w * (0.35 + 0.75 * f), 0.05 * (1.0 - 0.6 * f), ember) * step(0.001, near);
    float r = mix(a + f * 1.2, 0.0, ember);
    vec2 q = mat2(cos(r), sin(r), -sin(r), cos(r)) * position.xy;
    p = c + (camRight * q.x + camUp * q.y) * s;
    vTint = mix(vec4(0.14, 0.13, 0.14, 0.34 * sin(f * 3.1416)), vec4(mix(vec3(1.7, 0.7, 0.14), vec3(0.8, 0.1, 0.02), f), 1.0 - f * f), ember) * vec4(1.0, 1.0, 1.0, near);
    vCell = mix(vec2(${PT.smoke % ATLAS_COLS}.0, ${Math.floor(PT.smoke / ATLAS_COLS)}.0), vec2(${PT.glow}.0, 0.0), ember);
  } else {
    // the air: a box of drifting things wrapped around the camera
    float petal = step(3.5, vKind);
    float t = uTime * (0.8 + 0.5 * aSeed.z);
    vec2 run = uWindRun * mix(0.22, 0.62, petal) * (0.8 + 0.5 * aSeed.z);
    vec3 c = aFire.xyz + vec3(run.x, -0.34 * mix(0.12, 1.0, petal) * t, run.y);
    c += vec3(sin(t * 1.1 + aSeed.x), 0.35 * sin(t * 0.9 + aSeed.x * 3.0), cos(t * 0.8 + aSeed.x * 2.0)) * mix(0.35, 0.5, petal);
    c = mod(c - cameraPosition + BOX * 0.5, BOX) - BOX * 0.5;
    float d = length(c);
    // out of thin air at the edge of the box, never right in front of the lens
    float seen = (1.0 - smoothstep(9.0, 12.5, d)) * smoothstep(mix(1.2, 2.4, petal), mix(2.2, 4.0, petal), d) * (1.0 - smoothstep(3.6, 4.5, abs(c.y)));
    float s = aFire.w * step(0.001, seen);
    // petals tumble: the quad narrows as it turns edge-on
    float turn = t * (1.6 + aSeed.w * 2.0) + aSeed.x;
    vec2 q = position.xy * vec2(mix(1.0, 0.25 + 0.75 * abs(cos(turn)), petal), 1.0);
    float r = petal * (aSeed.w * 6.283 + t * 0.9);
    q = mat2(cos(r), sin(r), -sin(r), cos(r)) * q;
    p = cameraPosition + c + (camRight * q.x + camUp * q.y) * s;
    float tw = 0.35 + 0.65 * pow(0.5 + 0.5 * sin(t * 2.2 + aSeed.x * 9.0), 2.0);
    vec3 blossom = mix(vec3(0.86, 0.36, 0.36), vec3(0.92, 0.72, 0.62), aSeed.z) * (0.72 + 0.28 * cos(turn));
    vTint = mix(vec4(vec3(1.15, 0.78, 0.3) * tw, 0.75), vec4(blossom, 0.9), petal) * vec4(1.0, 1.0, 1.0, seen);
    vCell = mix(vec2(${PT.glow}.0, 0.0), vec2(${PT.petal % ATLAS_COLS}.0, ${Math.floor(PT.petal / ATLAS_COLS)}.0), petal);
  }
  gl_Position = projectionMatrix * (viewMatrix * vec4(p, 1.0));
}`;

const FRAG = /* glsl */ `
uniform float uTime;
uniform sampler2D uBrush;
uniform sampler2D uAtlas;
varying vec2 vUv;
varying vec2 vCell;
varying vec4 vTint;
varying float vKind;
varying float vPhase;
varying float vAge;
// one tongue: 1 on its axis, 0 on its edge; h = height, c = foot, w = half width
float tongue(vec2 p, float c, float h, float w, float sway) {
  float t = p.y / h;
  if (t >= 1.0) return -1.0;
  return 1.0 - abs(p.x - c * (1.0 - 0.35 * t) - sway * t) / (w * pow(1.0 - t, 0.75) * (0.55 + 0.45 * smoothstep(0.0, 0.22, t)) + 1e-3);
}
void main() {
  if (vKind > 0.5) {
    vec4 t = texture2D(uAtlas, (vCell + vUv) * vec2(${(1 / ATLAS_COLS).toFixed(5)}, ${(1 / ATLAS_ROWS).toFixed(5)}));
    bool paint = vKind > 1.5 && vKind < 2.5 || vKind > 3.5;
    float a = (paint ? clamp((t.a - 0.6 * vAge * vAge) * 2.6, 0.0, 1.0) : t.a) * vTint.a;
    if (a < 0.004) discard;
    gl_FragColor = vec4(vTint.rgb * (paint ? t.r * 1.25 : 1.0 + t.g) * a, paint ? a : a * 0.2);
    return;
  }
  vec2 p = vec2((vUv.x - 0.5) * 2.0, vUv.y);
  float T = uTime * 0.55 + vPhase;
  vec4 slow = texture2D(uBrush, vec2(p.y * 0.35 - T * 0.8, 0.5 + p.x * 0.2));
  vec4 fast = texture2D(uBrush, vec2(p.y * 0.8 - T * 1.7, 0.5 + p.x * 0.35));
  float sway = (slow.g - 0.5) * 1.1;
  float q = tongue(p, 0.0, 0.94, 0.5, sway);
  q = max(q, tongue(p, -0.42, 0.52 + 0.3 * (slow.r - 0.5), 0.26, sway * 0.8 - 0.1) * 0.85);
  q = max(q, tongue(p, 0.42, 0.6 + 0.34 * (fast.g - 0.5), 0.26, sway * 0.8 + 0.12) * 0.85);
  q += (fast.g - 0.5) * 0.55 * (0.3 + p.y) + (fast.r - 0.5) * 0.12;
  float a = smoothstep(0.0, 0.08, q) * smoothstep(0.0, 0.1, p.y - p.x * p.x * 0.12);
  // three flat paints, hottest low in the middle
  float heat = q * (1.18 - p.y * 0.8);
  vec3 col = mix(vec3(0.62, 0.05, 0.012), vec3(1.0, 0.2, 0.02), smoothstep(0.16, 0.22, heat));
  col = mix(col, vec3(1.25, 0.52, 0.06), smoothstep(0.4, 0.46, heat));
  col = mix(col, vec3(1.45, 1.0, 0.36), smoothstep(0.7, 0.78, heat));
  float halo = max(0.0, 1.0 - length(vec2(p.x, (p.y - 0.36) * 1.65)));
  halo *= halo * 0.22;
  gl_FragColor = vec4(col * a + vec3(1.0, 0.42, 0.1) * halo * (1.0 - a), a * 0.8);
}`;

export interface FireSource {
  pos: THREE.Vector3;
  size: number;
}

export class FireSystem {
  readonly mesh: THREE.Mesh | null;
  private readonly sources: FireSource[];
  private lights: THREE.PointLight[] = [];
  private readonly scene: THREE.Scene;
  private assignTimer = 0;
  private readonly assigned: number[] = [];
  private readonly geo: THREE.InstancedBufferGeometry | null;
  private readonly mat: THREE.ShaderMaterial | null;
  /** instances up to and including the braziers' embers and smoke, and the air behind them */
  private readonly risers: number = 0;
  private readonly air: number = 0;

  /** `air`: draw what drifts in the air even without a brazier on the map. */
  constructor(scene: THREE.Scene, sources: FireSource[], air = false) {
    this.scene = scene;
    this.sources = sources;
    if (!sources.length && !air) {
      this.mesh = null;
      this.geo = null;
      this.mat = null;
      return;
    }
    const quad = new THREE.PlaneGeometry(1, 1);
    const g = new THREE.InstancedBufferGeometry();
    g.index = quad.index;
    g.setAttribute('position', quad.getAttribute('position'));
    g.setAttribute('uv', quad.getAttribute('uv'));
    const n = sources.length;
    const total = n * (1 + EMBERS_PER_FIRE + WISPS_PER_FIRE) + AIR_MOTES + AIR_PETALS;
    const fire = new Float32Array(total * 4);
    const seed = new Float32Array(total * 4);
    const rand = makeRand(4177);
    let k = 0;
    const put = (x: number, y: number, z: number, size: number, phase: number, kind: number): void => {
      fire.set([x, y, z, size], k * 4);
      seed.set([phase, kind, rand(), rand()], k * 4);
      k++;
    };
    // flames first, then what rises from them, then the air (setAmbient draws a prefix)
    sources.forEach((s, i) => put(s.pos.x, s.pos.y, s.pos.z, s.size, (i * 1.618) % 6.28, FLAME));
    for (const s of sources) for (let i = 0; i < WISPS_PER_FIRE; i++) put(s.pos.x, s.pos.y, s.pos.z, s.size, rand() * 6.28, SMOKE);
    for (const s of sources) for (let i = 0; i < EMBERS_PER_FIRE; i++) put(s.pos.x, s.pos.y, s.pos.z, s.size, rand() * 6.28, EMBER);
    const every = Math.round(AIR_MOTES / AIR_PETALS) + 1;
    for (let i = 0; i < AIR_MOTES + AIR_PETALS; i++) {
      const petal = i % every === 0;
      put(rand() * 26, rand() * 9, rand() * 26, petal ? 0.085 + rand() * 0.05 : 0.03 + rand() * 0.03, rand() * 6.28, petal ? PETAL : MOTE);
    }
    this.risers = n * (1 + EMBERS_PER_FIRE + WISPS_PER_FIRE);
    this.air = AIR_MOTES + AIR_PETALS;
    g.setAttribute('aFire', new THREE.InstancedBufferAttribute(fire, 4));
    g.setAttribute('aSeed', new THREE.InstancedBufferAttribute(seed, 4));
    g.instanceCount = n;
    const box = new THREE.Box3();
    for (const s of sources) box.expandByPoint(s.pos);
    box.expandByScalar(3);
    g.boundingBox = box;
    g.boundingSphere = box.getBoundingSphere(new THREE.Sphere());
    this.geo = g;
    this.mat = new THREE.ShaderMaterial({
      vertexShader: VERT,
      fragmentShader: FRAG,
      uniforms: { uTime: sharedUniforms.uTime, uWindRun: windUniforms.uWindRun, uWindA: windUniforms.uWindA, uWindB: windUniforms.uWindB, uBrush: { value: brushTexture() }, uAtlas: { value: particleAtlas() } },
      transparent: true,
      depthWrite: false,
      blending: THREE.NormalBlending,
      premultipliedAlpha: true,
    });
    this.mesh = new THREE.Mesh(g, this.mat);
    this.mesh.name = 'fires';
    this.mesh.renderOrder = 5;
    this.mesh.frustumCulled = true;
    scene.add(this.mesh);
  }

  /**
   * How much of the air is drawn at a tier's particle budget (quality.ts `particles`): embers and
   * smoke over the braziers, petals and gold dust around the camera; nothing extra on 极速.
   */
  setAmbient(budget: number): void {
    if (!this.geo || !this.mesh) return;
    const on = budget > AIR_MIN_BUDGET;
    this.geo.instanceCount = on ? this.risers + Math.round(this.air * Math.min(1, budget)) : this.sources.length;
    // (the air is always in view)
    this.mesh.frustumCulled = !on;
  }

  /** Number of real point lights used for the nearest fires. */
  setLightCount(n: number): void {
    for (const l of this.lights) this.scene.remove(l);
    this.lights = [];
    this.assigned.length = 0;
    const count = Math.min(n, this.sources.length);
    for (let i = 0; i < count; i++) {
      const l = new THREE.PointLight('#ff8a3a', 0, 14, 1.6);
      l.castShadow = false;
      this.scene.add(l);
      this.lights.push(l);
      this.assigned.push(-1);
    }
    this.assignTimer = 0;
  }

  update(dt: number, camPos: THREE.Vector3, time: number): void {
    if (!this.lights.length) return;
    this.assignTimer -= dt;
    if (this.assignTimer <= 0) {
      this.assignTimer = 0.5;
      // pick the N nearest fires (N is tiny: partial selection)
      const best: { i: number; d: number }[] = [];
      this.sources.forEach((s, i) => {
        const d = s.pos.distanceToSquared(camPos);
        if (best.length < this.lights.length) best.push({ i, d });
        else {
          let worst = 0;
          for (let k = 1; k < best.length; k++) if (best[k].d > best[worst].d) worst = k;
          if (d < best[worst].d) best[worst] = { i, d };
        }
      });
      best.forEach((b, k) => {
        this.assigned[k] = b.i;
        this.lights[k].position.copy(this.sources[b.i].pos).add(new THREE.Vector3(0, 0.6, 0));
      });
    }
    this.lights.forEach((l, k) => {
      if (this.assigned[k] < 0) return;
      const ph = this.assigned[k] * 1.618;
      l.intensity = (6 + Math.sin(time * 11 + ph) * 1.2 + Math.sin(time * 17.3 + ph * 2) * 0.8) * this.sources[this.assigned[k]].size;
    });
  }

  dispose(): void {
    for (const l of this.lights) this.scene.remove(l);
    if (this.mesh) this.scene.remove(this.mesh);
    this.geo?.dispose();
    this.mat?.dispose();
  }
}
