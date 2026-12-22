// What the fire is doing to the ground, one texel per 3 m cell of MapData.ground: the terrain, the meadow,
// the reeds and the flames all read the same small texture, so a patch of grass curls, burns and blackens
// everywhere at once. Written on the CPU from the 'kindle' / 'blaze' hazards of the view; the burnt earth
// stays for the match.
//
//   r  kindle: about to burn (0..1 over the 0.6 s of warning)
//   g  heat: burning now (0..1, eased in and out with the fuel)
//   b  char: burnt (0..1, goes back only where the ground renews)
//   a  glow: the heat of the cells around, for the light a fire throws on the ground beside it
import * as THREE from 'three';
import { GROUND, GROUND_CELL, type MapData } from '../../core/map';
import type { ViewEntity } from '../../core/types';

/** seconds the warning takes to darken the grass fully (the sim's KINDLE_TIME) */
const KINDLE_IN = 0.45;
/** seconds a fire takes to stand up / die down */
const HEAT_IN = 0.35;
const HEAT_OUT = 1.1;
/** seconds until burning ground is black */
const CHAR_IN = 1.5;
/** at most this often the texture goes to the GPU (s) */
const UPLOAD_EVERY = 1 / 30;

const EMPTY = new THREE.DataTexture(new Uint8Array(4), 1, 1);
EMPTY.needsUpdate = true;

export const groundFxUniforms = {
  uGroundFx: { value: EMPTY as THREE.Texture },
  /** x: 1 / width of the grid, y: height of the water (nothing glows under it) */
  uGroundFxS: { value: new THREE.Vector2(0, -1e3) },
  /** r dry grass / straw / crops, g reeds, b green grass, a bare or paved (what grows where, bilinear) */
  uGroundMat: { value: EMPTY as THREE.Texture },
};

let active = false;
/** Does the map on screen have a ground that burns? (part of the program key of what reads it) */
export const groundFxActive = (): boolean => active;
export const groundFxKey = (): string => (active ? '_gfx' : '');

/** GLSL `groundFx(xz)`: the state texel there (zero on maps without a ground grid). */
export const GROUND_FX_GLSL = /* glsl */ `
#ifdef GROUND_FX
uniform sampler2D uGroundFx;
uniform vec2 uGroundFxS;
vec4 groundFx(vec2 p) { return texture2D(uGroundFx, p * uGroundFxS.x + 0.5); }
#else
vec4 groundFx(vec2 p) { return vec4(0.0); }
#endif`;

export function bindGroundFx(shader: { uniforms: Record<string, THREE.IUniform>; vertexShader: string; fragmentShader: string }, fragment = false): void {
  if (!active) return;
  shader.uniforms.uGroundFx = groundFxUniforms.uGroundFx;
  shader.uniforms.uGroundFxS = groundFxUniforms.uGroundFxS;
  shader.vertexShader = `#define GROUND_FX\n${shader.vertexShader}`;
  if (!fragment) return;
  shader.uniforms.uGroundMat = groundFxUniforms.uGroundMat;
  shader.fragmentShader = `#define GROUND_FX\n${shader.fragmentShader}`;
}

/**
 * GLSL for the terrain's fragment shader. GROUND_FX_COLOR goes after the colour is known (it reads `n1`-style
 * noise from tNoise), GROUND_FX_EMISSIVE adds the glow of what burns. Needs vWorldPosT, tNoise and the uniforms.
 */
export const GROUND_FX_PARS_FRAGMENT = /* glsl */ `
#ifdef GROUND_FX
uniform sampler2D uGroundFx;
uniform sampler2D uGroundMat;
uniform vec2 uGroundFxS;
uniform float uFxTime;
vec3 gfxGlow = vec3(0.0);
#endif`;

export const GROUND_FX_COLOR = /* glsl */ `
#ifdef GROUND_FX
{
  vec2 fp = vWorldPosT.xz;
  // the 3 m cells never show: their borders wander and fray
  float fa = tNoise(fp * 0.9);
  float fb = tNoise(fp * 0.9 + 37.0);
  float fc = tNoise(fp * 4.7);
  vec2 fuv = (fp + (vec2(fa, fb) - 0.5) * 3.4 + (fc - 0.5) * 0.7) * uGroundFxS.x + 0.5;
  vec4 gm4 = texture2D(uGroundMat, fuv);
  vec4 fx = texture2D(uGroundFx, fuv);
  // (beyond the grid lie the hills: their own grass)
  vec2 rim = abs(fuv - 0.5);
  float inside = smoothstep(0.5, 0.455, max(rim.x, rim.y) + (fb - 0.5) * 0.03);
  gm4 *= inside;
  fx *= inside;
  float lum = dot(diffuseColor.rgb, vec3(0.3, 0.59, 0.11));
  // dry grass is straw gold, trampled paler in patches; a reed bed stands on dark wet silt
  vec3 straw = mix(vec3(0.62, 0.41, 0.15), vec3(0.80, 0.60, 0.27), fb) * (0.30 + 1.9 * lum);
  diffuseColor.rgb = mix(diffuseColor.rgb, straw, gm4.r * 0.78);
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.15, 0.155, 0.075) * (0.5 + 1.6 * lum), gm4.g * 0.7);
  // about to burn: the grass goes brown from the middle outwards and a red thread eats along its edge
  float kin = fx.r;
  float eat = smoothstep(0.0, 0.25, kin - fc * 0.75);
  diffuseColor.rgb *= mix(vec3(1.0), vec3(0.24, 0.17, 0.12), eat);
  float thread = kin * smoothstep(0.075, 0.0, abs(kin - fc * 0.75 - 0.05));
  // burnt: soot with pale ash lying in it, ragged at the rim
  float ch = smoothstep(0.30, 0.62, fx.b + (fc - 0.5) * 0.38 + (fa - 0.5) * 0.25);
  vec3 soot = vec3(0.020, 0.018, 0.018) + vec3(0.11, 0.105, 0.10) * smoothstep(0.62, 0.95, fc) * (0.4 + 0.6 * fb);
  diffuseColor.rgb = mix(diffuseColor.rgb, soot, ch * 0.93);
  // glowing: embers breathing in the soot, the fire's own light on the ground around it
  float breath = 0.55 + 0.45 * sin(uFxTime * 3.1 + fa * 19.0 + fb * 11.0);
  // (thin veins in patches, not blobs)
  float cracks = smoothstep(0.07, 0.0, abs(tNoise(fp * 5.3 + fa * 2.0) - 0.5)) * smoothstep(0.45, 0.75, tNoise(fp * 2.1 + 11.0));
  float hot = clamp(fx.g * 1.3, 0.0, 1.0);
  float dying = clamp(fx.b * 4.0 * (1.0 - fx.b), 0.0, 1.0) * 0.35;
  gfxGlow = vec3(1.7, 0.38, 0.035) * cracks * breath * (hot + dying)
    + vec3(1.9, 0.42, 0.035) * thread
    + vec3(0.70, 0.13, 0.012) * hot * hot * (0.10 + 0.75 * smoothstep(0.35, 0.8, tNoise(fp * 1.9 + uFxTime * 0.25)))
    + diffuseColor.rgb * vec3(0.95, 0.30, 0.045) * fx.a * (0.85 + 0.15 * sin(uFxTime * 11.0 + fa * 6.0));
  gfxGlow *= smoothstep(-0.12, 0.10, vWorldPosT.y - uGroundFxS.y);
}
#endif`;

export const GROUND_FX_EMISSIVE = /* glsl */ `
#ifdef GROUND_FX
totalEmissiveRadiance += gfxGlow;
#endif`;

/** The state of the burning ground; one per renderer. */
export class GroundState {
  readonly cols: number;
  readonly rows: number;
  readonly mat: Uint8Array;
  readonly kindle: Float32Array;
  readonly heat: Float32Array;
  readonly char: Float32Array;
  /** target of `heat` / `kindle` this frame, and how high the fire stands (m) */
  private readonly want: Float32Array;
  private readonly wantKindle: Float32Array;
  /** cells that are not at rest, as a list and a set */
  private readonly live: Int32Array;
  private readonly isLive: Uint8Array;
  private liveN = 0;
  private readonly px: Uint8Array;
  private readonly tex: THREE.DataTexture;
  private readonly matTex: THREE.DataTexture;
  private dirty = false;
  private since = 1;
  private readonly size: number;
  /** practice grounds: burnt grass grows back after so many seconds (MapData.renews) */
  private readonly renews: number;
  private readonly burntFor: Float32Array | null;
  private slow = 0;

  constructor(map: MapData) {
    const g = map.ground;
    this.size = map.size;
    this.renews = map.renews ?? 0;
    this.cols = g ? g.cols : Math.ceil(map.size / GROUND_CELL);
    this.rows = g ? g.rows : this.cols;
    const n = this.cols * this.rows;
    this.mat = g ? g.mat : new Uint8Array(n);
    this.kindle = new Float32Array(n);
    this.heat = new Float32Array(n);
    this.char = new Float32Array(n);
    this.burntFor = this.renews > 0 ? new Float32Array(n) : null;
    this.want = new Float32Array(n);
    this.wantKindle = new Float32Array(n);
    this.live = new Int32Array(n);
    this.isLive = new Uint8Array(n);
    this.px = new Uint8Array(n * 4);
    const make = (px: Uint8Array): THREE.DataTexture => {
      const t = new THREE.DataTexture(px, this.cols, this.rows, THREE.RGBAFormat, THREE.UnsignedByteType);
      t.magFilter = t.minFilter = THREE.LinearFilter;
      t.generateMipmaps = false;
      t.needsUpdate = true;
      return t;
    };
    this.tex = make(this.px);
    const m = new Uint8Array(n * 4);
    for (let i = 0; i < n; i++) {
      const k = GROUND[this.mat[i]];
      m[i * 4] = k === 'dryGrass' ? 235 : k === 'straw' ? 255 : k === 'crop' ? 150 : 0;
      m[i * 4 + 1] = k === 'reed' ? 255 : 0;
      m[i * 4 + 2] = k === 'grass' ? 255 : 0;
      m[i * 4 + 3] = k === 'none' || k === 'wood' ? 255 : 0;
    }
    this.matTex = make(m);
    active = true;
    groundFxUniforms.uGroundFx.value = this.tex;
    groundFxUniforms.uGroundMat.value = this.matTex;
    // (cells are GROUND_CELL wide from −size/2: the grid may reach past the map's edge)
    groundFxUniforms.uGroundFxS.value.set(1 / (this.cols * GROUND_CELL), map.waterLevel);
  }

  /** Cells burning, kindling or cooling right now. */
  get liveCount(): number {
    return this.liveN;
  }

  /** The k-th of them (0 ≤ k < liveCount). */
  liveCell(k: number): number {
    return this.live[k];
  }

  cellAt(x: number, z: number): number {
    const c = Math.floor((x + this.size / 2) / GROUND_CELL);
    const r = Math.floor((z + this.size / 2) / GROUND_CELL);
    return c < 0 || r < 0 || c >= this.cols || r >= this.rows ? -1 : r * this.cols + c;
  }

  private touch(i: number): void {
    if (this.isLive[i]) return;
    this.isLive[i] = 1;
    this.live[this.liveN++] = i;
  }

  /** One hazard of this frame ('kindle' | 'blaze'); call between begin() and end(). */
  mark(e: ViewEntity): void {
    const i = this.cellAt(e.x, e.z);
    if (i < 0) return;
    this.touch(i);
    if (e.sub === 'kindle') this.wantKindle[i] = 1;
    else this.want[i] = blazeHeat(e.hp, e.maxHp);
  }

  /** Blacken the ground at a point (a hay stack or a tent burnt down there). */
  scorch(x: number, z: number, v = 1): void {
    const i = this.cellAt(x, z);
    if (i < 0 || this.char[i] >= v) return;
    this.char[i] = v;
    this.write(i);
    this.dirty = true;
  }

  begin(): void {
    for (let k = 0; k < this.liveN; k++) {
      const i = this.live[k];
      this.want[i] = 0;
      this.wantKindle[i] = 0;
    }
  }

  /** The green comes back over a few seconds (looked at twice a second). */
  private grow(age: Float32Array, dt: number): void {
    this.slow += dt;
    if (this.slow < 0.5) return;
    const step = this.slow;
    this.slow = 0;
    for (let i = 0; i < age.length; i++) {
      if (this.char[i] <= 0 || this.isLive[i]) {
        age[i] = 0;
        continue;
      }
      age[i] += step;
      if (age[i] < this.renews) continue;
      this.char[i] = Math.max(0, this.char[i] - step / 4);
      this.write(i);
      this.dirty = true;
    }
  }

  end(dt: number): void {
    let n = 0;
    for (let k = 0; k < this.liveN; k++) {
      const i = this.live[k];
      const wh = this.want[i];
      // once it burns there is nothing left to warn of
      const wk = wh > 0 ? 0 : this.wantKindle[i];
      this.kindle[i] = ease(this.kindle[i], wk, dt / (wk ? KINDLE_IN : 0.5));
      this.heat[i] = ease(this.heat[i], wh, dt / (wh > this.heat[i] ? HEAT_IN : HEAT_OUT));
      if (this.heat[i] > 0.2) this.char[i] = Math.min(1, this.char[i] + (dt / CHAR_IN) * this.heat[i]);
      if (this.kindle[i] > 0 || this.heat[i] > 0 || wh > 0 || wk > 0) this.live[n++] = i;
      else this.isLive[i] = 0;
      this.write(i);
      this.dirty = true;
    }
    this.liveN = n;
    if (this.burntFor) this.grow(this.burntFor, dt);
    this.since += dt;
    if (this.dirty && this.since >= UPLOAD_EVERY) {
      this.since = 0;
      this.dirty = false;
      this.spreadGlow();
      this.tex.needsUpdate = true;
    }
  }

  private write(i: number): void {
    const o = i * 4;
    this.px[o] = this.kindle[i] * 255;
    this.px[o + 1] = this.heat[i] * 255;
    this.px[o + 2] = this.char[i] * 255;
  }

  /** The light on the ground around a fire: its neighbours' heat, in the free channel. */
  private spreadGlow(): void {
    const { cols, rows, px, heat } = this;
    for (let k = 3; k < px.length; k += 4) px[k] = 0;
    for (let k = 0; k < this.liveN; k++) {
      const i = this.live[k];
      const h = heat[i];
      if (h <= 0) continue;
      const c = i % cols;
      const r = (i / cols) | 0;
      for (let dz = -2; dz <= 2; dz++)
        for (let dx = -2; dx <= 2; dx++) {
          const cc = c + dx;
          const rr = r + dz;
          if (cc < 0 || rr < 0 || cc >= cols || rr >= rows) continue;
          const o = (rr * cols + cc) * 4 + 3;
          px[o] = Math.min(255, px[o] + (h * 88) / (1 + dx * dx + dz * dz));
        }
    }
  }

  dispose(): void {
    this.tex.dispose();
    this.matTex.dispose();
    active = false;
    groundFxUniforms.uGroundFx.value = EMPTY;
    groundFxUniforms.uGroundMat.value = EMPTY;
    groundFxUniforms.uGroundFxS.value.set(0, -1e3);
  }
}

/** How strongly a blaze burns with this much fuel left: full at once, sinking over its last quarter. */
export function blazeHeat(hp: number, maxHp: number): number {
  const f = maxHp > 0 ? hp / maxHp : 1;
  return Math.max(0.25, Math.min(1, f * 4));
}

const ease = (v: number, to: number, step: number): number => (v < to ? Math.min(to, v + step) : Math.max(to, v - step));
