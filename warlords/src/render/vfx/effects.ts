// High-level effect helpers on top of the pooled primitives. This is the API
// ability VFX (registerAbilityVfx) program against.
import * as THREE from 'three';
import type { EntityId, Kingdom } from '../../core/types';
import { PT, type ParticleTex } from '../core/textures';
import { ParticleSpawn, ParticleSystem } from './particles';
import { BeamSystem } from './beams';
import { FxPool, LightPool } from './fxpool';
import { KINGDOM_COLORS } from '../palette';
import type { Surface } from './surfaces';

export interface BurstOptions {
  count: number;
  tex?: ParticleTex;
  color: THREE.Color;
  color1?: THREE.Color;
  /** initial speed range */
  speed?: [number, number];
  /** 0 = isotropic, 1 = strictly upward hemisphere bias */
  up?: number;
  /** preferred direction (normalised) + cone spread (0..1) */
  dir?: THREE.Vector3;
  spread?: number;
  life?: [number, number];
  size?: [number, number];
  gravity?: number;
  drag?: number;
  additive?: boolean;
  alpha?: number;
  alphaEnd?: number;
  stretch?: number;
  /** spawn within this radius around pos */
  radius?: number;
  /** flatten the spawn disc to the ground plane */
  flat?: boolean;
  spin?: number;
  /** turn the particle along its flight (brush strokes, flame tongues, splinters) */
  align?: boolean;
}

export type ShotClass = 'pistol' | 'smg' | 'rifle' | 'shotgun' | 'dmr' | 'sniper' | 'lmg' | 'launcher' | 'flamer' | 'bow' | 'crossbow' | 'melee' | 'tesla' | 'ice' | 'fire';

const C = (r: number, g: number, b: number): THREE.Color => new THREE.Color(r, g, b);

export const FX_COLORS = {
  tracer: C(1.9, 1.15, 0.4),
  tracerSniper: C(2.2, 1.8, 1.1),
  tesla: C(0.6, 1.1, 2.6),
  ice: C(0.7, 1.4, 2.2),
  fire: C(1.9, 0.6, 0.08),
  /** what a flame cools down to: vermilion, then soot red */
  fireEnd: C(0.65, 0.06, 0.015),
  muzzle: C(4.6, 2.5, 0.8),
  spark: C(2.0, 1.05, 0.3),
  ink: C(0.42, 0.02, 0.02),
  inkDark: C(0.12, 0.01, 0.01),
  /** brush ink: blue-black, never pure black */
  sumi: C(0.035, 0.038, 0.055),
  soot: C(0.03, 0.024, 0.02),
  sumiWash: C(0.2, 0.21, 0.26),
  paper: C(0.95, 0.78, 0.36),
  smoke: C(0.32, 0.3, 0.28),
  smokeLight: C(0.62, 0.6, 0.56),
  dust: C(0.36, 0.28, 0.19),
  heal: C(0.5, 1.9, 0.7),
  gold: C(1.9, 1.25, 0.36),
  sealGold: C(1.05, 0.52, 0.07),
  holy: C(2.2, 1.9, 1.0),
  thunder: C(0.8, 1.2, 2.8),
  poison: C(0.45, 0.8, 0.25),
  white: C(1, 1, 1),
};

export class Effects {
  readonly add: ParticleSystem;
  readonly alpha: ParticleSystem;
  readonly beams: BeamSystem;
  readonly fx: FxPool;
  readonly lights: LightPool;
  readonly group = new THREE.Group();
  /** scratch spawn descriptor (reset before use) */
  readonly sp = new ParticleSpawn();
  time = 0;
  /** hooks provided by the renderer */
  entityPos: (id: EntityId | undefined, out: THREE.Vector3, heightFrac?: number) => boolean = () => false;
  entityKingdom: (id: EntityId | undefined) => Kingdom | undefined = () => undefined;
  groundY: (x: number, z: number) => number = () => 0;
  /** crops standing on the ground at (x, z) (m): marks lie on top of them, not under */
  cropY: (x: number, z: number) => number = () => 0;
  /** what stands at a bullet's impact point (chips, splinters or dust) */
  surfaceAt: (x: number, y: number, z: number) => Surface = () => 'earth';
  shakeAt: (pos: THREE.Vector3, intensity: number, radius: number) => void = () => undefined;
  private readonly _v = new THREE.Vector3();
  private readonly _d = new THREE.Vector3();
  private readonly _n = new THREE.Vector3();
  private cutSide = 1;

  constructor(scene: THREE.Scene, vfxLights: number) {
    this.add = new ParticleSystem(4096, true);
    this.alpha = new ParticleSystem(3072, false);
    this.beams = new BeamSystem(320);
    this.fx = new FxPool();
    this.lights = new LightPool(scene, vfxLights);
    this.group.name = 'vfx';
    this.group.add(this.alpha.mesh, this.add.mesh, this.beams.mesh, this.fx.group);
  }

  setBudget(particles: number, lights: number): void {
    this.add.budget = particles;
    this.alpha.budget = particles;
    this.lights.setCount(lights);
  }

  update(dt: number): void {
    this.time += dt;
    this.add.update(dt);
    this.alpha.update(dt);
    this.beams.update(dt);
    this.fx.update(dt);
    this.lights.update(dt);
  }

  kingdomColor(k: Kingdom | undefined, boost = 1.6): THREE.Color {
    return new THREE.Color(k ? KINGDOM_COLORS[k] : '#d8ac4c').multiplyScalar(boost);
  }

  /** Generic particle burst. */
  burst(pos: THREE.Vector3, o: BurstOptions): void {
    const sys = o.additive === false ? this.alpha : this.add;
    const s = this.sp;
    const [v0, v1] = o.speed ?? [1, 3];
    const [l0, l1] = o.life ?? [0.4, 0.8];
    const [s0, s1] = o.size ?? [0.2, 0.6];
    const c1 = o.color1 ?? o.color;
    for (let i = 0; i < o.count; i++) {
      s.reset();
      // spawn offset
      const rr = (o.radius ?? 0) * Math.sqrt(Math.random());
      const ang = Math.random() * Math.PI * 2;
      s.x = pos.x + Math.cos(ang) * rr;
      s.z = pos.z + Math.sin(ang) * rr;
      s.y = pos.y + (o.flat ? 0 : (Math.random() - 0.5) * (o.radius ?? 0) * 0.5);
      // velocity
      const d = this._d;
      if (o.dir) {
        const sp = o.spread ?? 0.3;
        d.set(o.dir.x + (Math.random() - 0.5) * 2 * sp, o.dir.y + (Math.random() - 0.5) * 2 * sp, o.dir.z + (Math.random() - 0.5) * 2 * sp).normalize();
      } else {
        d.set(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).normalize();
        const up = o.up ?? 0;
        d.y = d.y * (1 - up) + Math.abs(d.y) * up + up * 0.6;
        d.normalize();
      }
      const speed = v0 + Math.random() * (v1 - v0);
      s.vx = d.x * speed;
      s.vy = d.y * speed;
      s.vz = d.z * speed;
      s.life = l0 + Math.random() * (l1 - l0);
      s.size0 = s0 * (0.7 + Math.random() * 0.6);
      s.size1 = s1 * (0.7 + Math.random() * 0.6);
      s.color(o.color, c1);
      s.a0 = o.alpha ?? 1;
      s.a1 = o.alphaEnd ?? 0;
      s.gravity = o.gravity ?? 0;
      s.drag = o.drag ?? 0;
      s.tex = o.tex ?? PT.glow;
      if (o.tex === PT.flame) {
        // tongues burn upwards: they lean, they do not tumble
        s.rot = (Math.random() - 0.5) * 0.8;
        s.spin = (Math.random() - 0.5) * 1.2;
      } else {
        s.rot = Math.random() * Math.PI * 2;
        s.spin = (Math.random() - 0.5) * (o.spin ?? 2);
      }
      s.stretch = o.stretch ?? (o.align ? 1e-4 : 0);
      sys.spawn(s);
    }
  }

  /**
   * A mark lying on the ground (scorch, thrown ink, a seal): one pooled particle hugging the
   * slope at `pos`. `glow` draws it as light (seals) instead of ink.
   */
  decal(pos: THREE.Vector3, tex: ParticleTex, color: THREE.Color, size: number, life: number, alpha = 0.8, glow = false, rot = Math.random() * 6.283, size1 = size): void {
    const e = 0.4;
    const gy = this.groundY(pos.x, pos.z);
    const onFloor = pos.y - gy > 0.7; // a deck, a wall walk: level
    const n = this._n.set(0, 1, 0);
    if (!onFloor) n.set(this.groundY(pos.x - e, pos.z) - this.groundY(pos.x + e, pos.z), 2 * e, this.groundY(pos.x, pos.z - e) - this.groundY(pos.x, pos.z + e)).normalize();
    const s = this.sp.reset();
    s.x = pos.x;
    s.y = (onFloor ? pos.y : gy) + 0.05;
    s.z = pos.z;
    s.vx = n.x;
    s.vy = n.y;
    s.vz = n.z;
    s.stretch = -1;
    s.life = life;
    s.size0 = size;
    s.size1 = size1;
    s.color(color);
    s.a0 = alpha;
    s.a1 = alpha;
    s.tex = tex;
    s.rot = rot;
    (glow ? this.add : this.alpha).spawn(s);
  }

  /** Contact shadow under someone standing at `pos` this frame (characters the shadow map does not cover). */
  contactShadow(x: number, y: number, z: number, size: number, alpha: number, airborne = false): void {
    const gy = this.groundY(x, z);
    const h = y - gy;
    if (!airborne && h > 0.12) {
      this.alpha.stamp(x, y + 0.03, z, 0, 1, 0, size, alpha); // on a floor, a stair, a wall walk
      return;
    }
    const e = 0.45;
    const nx = this.groundY(x - e, z) - this.groundY(x + e, z);
    const nz = this.groundY(x, z - e) - this.groundY(x, z + e);
    const l = 1 / Math.hypot(nx, 2 * e, nz);
    const crop = this.cropY(x, z);
    // (among crops a fainter one: half of it lies in front of the feet)
    this.alpha.stamp(x, gy + 0.03 + crop, z, nx * l, 2 * e * l, nz * l, size, (crop > 0 ? 0.6 : 1) * alpha * Math.max(0, 1 - Math.max(0, h) * 0.55));
  }

  /** The caster's seal struck in gold on the ground at their feet (never in the air: it hides nobody). */
  seal(pos: THREE.Vector3, tex: ParticleTex, color: THREE.Color, yaw: number, size = 1.3, life = 0.75): void {
    this.decal(pos, tex, color, size * 1.25, life, 0.85, true, yaw, size);
  }

  /** Brush strokes thrown out of a point: ink for the shadow of a blow, colour for its light. */
  strokes(pos: THREE.Vector3, o: { count: number; color: THREE.Color; size: number; speed: [number, number]; life?: [number, number]; dir?: THREE.Vector3; spread?: number; up?: number; additive?: boolean; alpha?: number }): void {
    this.burst(pos, { count: o.count, tex: PT.stroke, color: o.color, dir: o.dir, spread: o.spread, up: o.up, speed: o.speed, life: o.life ?? [0.16, 0.3], size: [o.size * 1.1, o.size * 1.3], drag: 4, stretch: 0.07, additive: o.additive ?? false, alpha: o.alpha ?? 0.92, alphaEnd: 0.75 });
  }

  // ── weapons ────────────────────────────────────────────────────────────────
  muzzleFlash(pos: THREE.Vector3, dir: THREE.Vector3, cls: ShotClass, withLight: boolean): void {
    if (cls === 'melee' || cls === 'bow' || cls === 'crossbow') return;
    const big = cls === 'shotgun' || cls === 'sniper' || cls === 'launcher' || cls === 'lmg';
    const col = cls === 'tesla' ? FX_COLORS.tesla : cls === 'ice' ? FX_COLORS.ice : FX_COLORS.muzzle;
    if (cls === 'flamer' || cls === 'fire') {
      this.burst(pos, { count: 6, tex: PT.lick, align: true, color: FX_COLORS.fire, color1: FX_COLORS.fireEnd, dir, spread: 0.12, speed: [10, 16], life: [0.25, 0.45], size: [0.25, 1.2], drag: 2 });
      this.burst(pos, { count: 2, tex: PT.smoke, color: FX_COLORS.sumiWash, dir, spread: 0.2, speed: [4, 7], life: [0.5, 0.9], size: [0.4, 1.3], additive: false, alpha: 0.35, drag: 1.5, gravity: -1 });
      if (withLight) this.lights.flash(pos, C(1, 0.5, 0.15), 5, 10, 0.12);
      return;
    }
    // a star of gold blades for a frame or two, one long blade down the barrel's line
    const s = this.sp.reset();
    s.x = pos.x;
    s.y = pos.y;
    s.z = pos.z;
    s.life = 0.05;
    s.size0 = big ? 0.85 : 0.55;
    s.size1 = big ? 0.6 : 0.38;
    s.color(col);
    s.a0 = 1;
    s.a1 = 0.6;
    s.tex = PT.flare;
    s.rot = Math.random() * 6.283;
    this.add.spawn(s);
    this.burst(pos, { count: 1, tex: PT.lick, color: col, color1: FX_COLORS.fireEnd, dir, spread: 0.02, speed: [6, 8], life: [0.045, 0.06], size: [big ? 0.34 : 0.2, big ? 0.26 : 0.15], stretch: big ? 0.09 : 0.06 });
    this.burst(pos, { count: big ? 4 : 2, tex: PT.spark, color: FX_COLORS.spark, dir, spread: 0.22, speed: [7, 14], life: [0.06, 0.14], size: [0.025, 0.012], stretch: 0.02, gravity: 6 });
    this.burst(pos, { count: 1, tex: PT.smoke, color: FX_COLORS.smokeLight, dir, spread: 0.3, speed: [0.5, 1.5], life: [0.35, 0.6], size: [0.12, 0.42], additive: false, alpha: 0.28, gravity: -0.6 });
    if (withLight) this.lights.flash(pos, cls === 'tesla' ? C(0.4, 0.6, 1) : C(1, 0.7, 0.35), big ? 5 : 3, 9, 0.06);
  }

  tracer(from: THREE.Vector3, to: THREE.Vector3, cls: ShotClass): void {
    switch (cls) {
      case 'melee':
      case 'launcher':
      case 'flamer':
      case 'fire':
        if (cls === 'fire' || cls === 'flamer') {
          const d = this._d.subVectors(to, from);
          const len = d.length();
          d.normalize();
          const dir = d.clone();
          const n = Math.min(10, Math.ceil(len / 1.5));
          for (let i = 0; i < n; i++) {
            const p = this._v.copy(from).addScaledVector(dir, (i / n) * len);
            this.burst(p, { count: 1, tex: PT.lick, align: true, color: FX_COLORS.fire, color1: FX_COLORS.fireEnd, dir, spread: 0.2, speed: [6, 10], life: [0.25, 0.4], size: [0.4, 1.1], drag: 3 });
          }
        }
        return;
      case 'tesla': {
        // jagged arc along the shot
        const d = this._d.subVectors(to, from);
        const len = d.length();
        const segs = Math.max(3, Math.min(10, Math.round(len / 3)));
        let prev = from.clone();
        for (let i = 1; i <= segs; i++) {
          const p = from.clone().addScaledVector(d, i / segs);
          if (i < segs) p.add(new THREE.Vector3((Math.random() - 0.5) * 0.8, (Math.random() - 0.5) * 0.8, (Math.random() - 0.5) * 0.8));
          this.beams.beam(prev, p, FX_COLORS.tesla, 0.12, 0.12);
          prev = p;
        }
        return;
      }
      case 'bow':
      case 'crossbow':
        this.beams.tracer(from, to, C(0.9, 0.85, 0.7), 0.03, 160, 2.5, 0.6);
        return;
      case 'sniper':
        this.beams.tracer(from, to, FX_COLORS.tracerSniper, 0.09, 520, 14);
        this.beams.beam(from, to, C(0.7, 0.62, 0.48), 0.045, 0.35, 0.4);
        return;
      case 'ice':
        this.beams.tracer(from, to, FX_COLORS.ice, 0.07, 300, 6);
        return;
      case 'shotgun':
        this.beams.tracer(from, to, FX_COLORS.tracer, 0.03, 300, 3, 0.8);
        return;
      default:
        this.beams.tracer(from, to, FX_COLORS.tracer, cls === 'lmg' ? 0.07 : 0.055, 380, 7);
    }
  }

  /** Bullet impact on world geometry: chips of what it hit, a puff of its dust, a few sparks. */
  impact(pos: THREE.Vector3, normal: THREE.Vector3 | null, cls: ShotClass, surface?: Surface): void {
    const n = normal ?? this._d.set(0, 1, 0);
    if (cls === 'tesla') {
      this.burst(pos, { count: 6, tex: PT.spark, color: FX_COLORS.tesla, dir: n, spread: 0.8, speed: [3, 8], life: [0.1, 0.25], size: [0.04, 0.02], stretch: 0.03 });
      return;
    }
    if (cls === 'ice') {
      this.burst(pos, { count: 5, tex: PT.shard, color: FX_COLORS.ice, dir: n, spread: 0.7, speed: [2, 5], life: [0.3, 0.6], size: [0.12, 0.05], gravity: 9 });
      return;
    }
    const at = surface ?? this.surfaceAt(pos.x, pos.y, pos.z);
    // (n may be this._d, which burst() reuses)
    const d = this._n.copy(n);
    d.y += 0.35;
    d.normalize();
    const dir = d;
    switch (at) {
      case 'stone':
        this.burst(pos, { count: 2, tex: PT.spark, color: FX_COLORS.spark, dir, spread: 0.7, speed: [5, 11], life: [0.08, 0.18], size: [0.035, 0.015], gravity: 12, stretch: 0.025 });
        this.burst(pos, { count: 3, tex: PT.shard, color: C(0.5, 0.48, 0.45), dir, spread: 0.7, speed: [2, 5], life: [0.35, 0.6], size: [0.075, 0.05], additive: false, gravity: 13, spin: 14 });
        this.burst(pos, { count: 2, tex: PT.dust, color: C(0.42, 0.4, 0.37), dir, spread: 0.4, speed: [0.6, 1.8], life: [0.35, 0.6], size: [0.16, 0.6], additive: false, alpha: 0.6, drag: 3 });
        return;
      case 'wood':
        this.burst(pos, { count: 5, tex: PT.splinter, align: true, color: C(0.62, 0.38, 0.17), color1: C(0.4, 0.24, 0.12), dir, spread: 0.75, speed: [2.5, 6], life: [0.3, 0.55], size: [0.16, 0.13], additive: false, gravity: 11 });
        this.burst(pos, { count: 2, tex: PT.dust, color: C(0.42, 0.3, 0.18), dir, spread: 0.4, speed: [0.5, 1.5], life: [0.35, 0.6], size: [0.14, 0.5], additive: false, alpha: 0.5, drag: 3 });
        return;
      case 'leaf':
        this.burst(pos, { count: 4, tex: PT.leaf, color: C(0.24, 0.4, 0.12), color1: C(0.4, 0.42, 0.12), dir, spread: 0.9, speed: [1, 3], life: [0.6, 1.1], size: [0.16, 0.14], additive: false, gravity: 2.5, drag: 1.5, spin: 9 });
        this.burst(pos, { count: 3, tex: PT.splinter, align: true, color: C(0.45, 0.3, 0.16), dir, spread: 0.7, speed: [2, 5], life: [0.25, 0.5], size: [0.13, 0.1], additive: false, gravity: 11 });
        return;
      default:
        // earth: a clod kicked up in one brush stroke, crumbs, dust
        this.burst(pos, { count: 2, tex: PT.stroke, color: C(0.3, 0.2, 0.11), dir, spread: 0.3, speed: [2.5, 5], life: [0.18, 0.3], size: [0.3, 0.42], stretch: 0.06, additive: false, alpha: 0.9, drag: 4 });
        this.burst(pos, { count: 3, tex: PT.square, color: C(0.3, 0.21, 0.13), dir, spread: 0.6, speed: [2, 4.5], life: [0.3, 0.55], size: [0.06, 0.05], additive: false, gravity: 13, spin: 10 });
        this.burst(pos, { count: 2, tex: PT.dust, color: FX_COLORS.dust, dir, spread: 0.4, speed: [0.6, 1.6], life: [0.4, 0.7], size: [0.18, 0.62], additive: false, alpha: 0.6, drag: 2.5 });
    }
  }

  /** Stylised red-ink hit splash (on characters): a blot, brush flicks along the shot, a few drops on the ground. */
  inkSplash(pos: THREE.Vector3, amount = 1, dir?: THREE.Vector3): void {
    const n = Math.round(2 + amount * 3);
    this.burst(pos, { count: 1, tex: PT.ink, color: FX_COLORS.ink, color1: FX_COLORS.inkDark, speed: [0, 0.2], life: [0.22, 0.32], size: [0.3 * (0.75 + amount * 0.28), 0.62 * (0.75 + amount * 0.28)], additive: false, alpha: 0.95, alphaEnd: 0.5, spin: 1 });
    this.strokes(pos, { count: Math.round(1 + amount), color: FX_COLORS.ink, size: 0.2 + amount * 0.05, speed: [3, 6.5], dir, spread: 0.5, up: 0.3, life: [0.16, 0.28] });
    this.burst(pos, { count: n, tex: PT.ink, color: FX_COLORS.ink, color1: FX_COLORS.inkDark, dir: dir ?? undefined, spread: 0.6, up: 0.4, speed: [1.5, 4.5], life: [0.3, 0.55], size: [0.08, 0.05], gravity: 9, additive: false, alpha: 0.95, alphaEnd: 0.6 });
    if (amount > 0.9) this.decal(this._v.set(pos.x + (Math.random() - 0.5) * 0.7, pos.y - 1.2, pos.z + (Math.random() - 0.5) * 0.7), PT.splat, FX_COLORS.inkDark, 0.45 + amount * 0.22, 3.5, 0.7);
  }

  // ── explosions ─────────────────────────────────────────────────────────────
  explosion(pos: THREE.Vector3, radius: number, kind: string): void {
    const r = Math.max(0.8, radius);
    const k = Math.min(3, r / 3);
    const ground = this._v.set(pos.x, Math.max(pos.y, this.groundY(pos.x, pos.z)) + 0.1, pos.z).clone();
    switch (kind) {
      case 'thunder':
      case 'lightning': {
        const top = pos.clone().add(new THREE.Vector3((Math.random() - 0.5) * 3, 28, (Math.random() - 0.5) * 3));
        this.beams.lightning(top, pos, FX_COLORS.thunder, 0.6, 0.4);
        this.burst(pos, { count: 1, tex: PT.flare, color: C(0.9, 1.2, 2.4), speed: [0, 0], life: [0.09, 0.12], size: [r * 1.1, r * 1.5] });
        this.burst(pos, { count: Math.round(16 * k), tex: PT.spark, color: FX_COLORS.thunder, color1: C(1, 1, 2), speed: [6, 16], up: 0.4, life: [0.15, 0.4], size: [0.06, 0.02], stretch: 0.04, gravity: 6 });
        this.strokes(ground, { count: Math.round(6 * k), color: FX_COLORS.sumi, size: 0.35 * k + 0.25, speed: [8, 15], up: 0.35 });
        this.fx.ring(ground, { color: FX_COLORS.thunder, radius0: 0.3, radius1: r * 1.2, life: 0.45, inner: 0.72, alpha: 0.95 });
        this.burst(ground, { count: Math.round(5 * k), tex: PT.smoke, color: C(0.12, 0.13, 0.19), color1: C(0.34, 0.36, 0.44), speed: [0.5, 2], up: 0.7, life: [0.6, 1.1], size: [0.6, 1.8], additive: false, alpha: 0.6, gravity: -0.4, drag: 1 });
        // charred talismans flutter down where the sky answered
        this.burst(pos, { count: 2, tex: PT.talisman, color: FX_COLORS.paper, color1: C(0.3, 0.16, 0.08), speed: [2, 5], up: 0.9, life: [0.8, 1.3], size: [0.34, 0.3], additive: false, gravity: 3, drag: 1.8, spin: 7 });
        this.decal(ground, PT.scorch, FX_COLORS.soot, r * 1.3, 4.5, 0.75);
        this.lights.flash(pos.clone().setY(pos.y + 2), C(0.6, 0.75, 1), 22, 30, 0.22);
        this.shakeAt(pos, 0.35 * k + 0.2, r);
        return;
      }
      case 'ice':
      case 'frost': {
        this.burst(pos, { count: Math.round(16 * k), tex: PT.shard, color: C(0.42, 0.95, 1.5), color1: C(0.7, 0.95, 1.2), speed: [4, 11], up: 0.3, life: [0.4, 0.9], size: [0.26, 0.12], gravity: 10, spin: 8 });
        this.strokes(ground, { count: Math.round(6 * k), color: C(0.35, 0.8, 1.35), size: 0.4 * k + 0.2, speed: [7, 13], up: 0.25, additive: true, life: [0.25, 0.45] });
        this.burst(pos, { count: Math.round(8 * k), tex: PT.snow, color: C(0.9, 1.2, 1.5), speed: [1, 3], life: [0.8, 1.6], size: [0.17, 0.12], gravity: 0.6, drag: 1.5 });
        this.burst(pos, { count: Math.round(5 * k), tex: PT.smoke, color: C(0.6, 0.76, 0.86), color1: C(0.8, 0.9, 0.95), speed: [1, 3], life: [0.6, 1.1], size: [0.7, 1.9], additive: false, alpha: 0.5, drag: 2 });
        this.fx.ring(ground, { color: FX_COLORS.ice, radius0: 0.3, radius1: r, life: 0.6, inner: 0.62, alpha: 0.9 });
        this.fx.sphere(pos, C(0.5, 0.9, 1.4), 0.3, r, 0.35, 0.8);
        this.decal(ground, PT.splat, C(0.62, 0.82, 0.95), r * 1.5, 3, 0.55);
        this.lights.flash(pos, C(0.5, 0.8, 1), 10, 18, 0.25);
        this.shakeAt(pos, 0.2 * k, r);
        return;
      }
      case 'holy':
      case 'heal': {
        this.fx.pillar(ground, FX_COLORS.holy, r * 0.5, 10, 0.8, 0.8);
        this.fx.ring(ground, { color: FX_COLORS.gold, radius0: 0.3, radius1: r, life: 0.7, inner: 0.72 });
        this.burst(pos, { count: Math.round(12 * k), tex: PT.petal, color: C(1.5, 1.05, 0.4), color1: C(1.4, 0.7, 0.5), speed: [1, 4], up: 0.7, life: [0.8, 1.4], size: [0.16, 0.12], gravity: -0.5, drag: 1, spin: 4 });
        this.burst(pos, { count: Math.round(8 * k), tex: PT.star, color: FX_COLORS.gold, speed: [1, 3], up: 0.8, life: [0.5, 1], size: [0.2, 0.06], gravity: -1, drag: 1, spin: 1 });
        this.lights.flash(pos, C(1, 0.85, 0.5), 10, 16, 0.4);
        return;
      }
      case 'poison':
      case 'gas':
      case 'smoke': {
        const col = kind === 'smoke' ? FX_COLORS.smokeLight : FX_COLORS.poison;
        this.burst(pos, { count: Math.round(16 * k), tex: PT.smoke, color: col, speed: [1, 3.5], up: 0.3, life: [1.5, 2.8], size: [0.8, 3.2], additive: false, alpha: 0.6, drag: 1.2, gravity: -0.2, radius: r * 0.3 });
        return;
      }
      case 'emp': {
        // 过河拆桥: electric pulse that strips gear — no fire, blue-white arcs
        const col = C(0.8, 1.3, 2.6);
        this.fx.ring(ground, { color: col, radius0: 0.3, radius1: r * 1.3, life: 0.5, inner: 0.8, alpha: 1.1 });
        this.fx.ring(ground, { color: C(1.6, 1.7, 2.2), radius0: 0.2, radius1: r * 0.8, life: 0.35, inner: 0.88, alpha: 0.9 });
        this.fx.sphere(pos, col, 0.3, r, 0.3, 0.7);
        this.burst(pos, { count: Math.round(20 * k + 6), tex: PT.spark, color: col, color1: C(2, 2, 2.4), speed: [5, 13], up: 0.3, life: [0.15, 0.4], size: [0.05, 0.02], stretch: 0.05, gravity: 4 });
        this.strokes(ground, { count: Math.round(5 * k), color: FX_COLORS.sumi, size: 0.35, speed: [7, 13], up: 0.3 });
        for (let i = 0; i < 3; i++) {
          const a = Math.random() * Math.PI * 2;
          const tip = pos.clone().add(new THREE.Vector3(Math.cos(a) * r, 0.4 + Math.random(), Math.sin(a) * r));
          this.beams.lightning(pos.clone().setY(pos.y + 0.6), tip, col, 0.14, 0.22);
        }
        this.lights.flash(pos, C(0.55, 0.75, 1.2), 12, r * 5 + 6, 0.2);
        this.shakeAt(pos, 0.15, r);
        return;
      }
      case 'shockwave': {
        // shouts / slams without fire: dust ring + air ripple
        this.fx.ring(ground, { color: C(1.5, 1.15, 0.6), radius0: 0.4, radius1: r * 1.2, life: 0.45, inner: 0.7, alpha: 0.9 });
        this.fx.sphere(pos, C(1.1, 0.95, 0.7), 0.3, r, 0.3, 0.45);
        this.strokes(ground, { count: Math.round(5 * k + 1), color: C(0.2, 0.15, 0.1), size: 0.4 * k + 0.2, speed: [8, 14], up: 0.2 });
        this.burst(ground, { count: Math.round(8 * k + 3), tex: PT.dust, color: FX_COLORS.dust, speed: [4, 10], life: [0.45, 0.9], size: [0.5, 1.8], additive: false, alpha: 0.6, drag: 3, flat: true, radius: r * 0.3 });
        this.shakeAt(pos, 0.25 * k + 0.1, r);
        return;
      }
      case 'ink': {
        this.inkSplash(pos, 3);
        this.fx.ring(ground, { color: C(0.15, 0.02, 0.02), radius0: 0.3, radius1: r, life: 0.6, inner: 0.6, additive: false, alpha: 0.8 });
        return;
      }
      default: {
        // fire / frag / rocket / grenade: gold blades for a frame, tongues of flame thrown out of
        // black ink, then a small dark cloud that tears apart
        const frag = kind === 'frag' || kind === 'grenade';
        const up = pos.clone();
        up.y += 0.25 * k;
        this.burst(up, { count: 1, tex: PT.flare, color: C(1.9, 0.85, 0.2), speed: [0, 0], life: [0.08, 0.1], size: [r * 1.25, r * 1.7], alphaEnd: 0.4 });
        this.burst(up, { count: Math.round(9 * k + 3), tex: PT.smoke, color: C(0.05, 0.045, 0.05), color1: C(0.27, 0.25, 0.24), speed: [1.2, 4], up: 0.5, life: [0.8, 1.7], size: [0.6 * k + 0.3, 1.9 * k + 0.7], additive: false, alpha: 0.8, alphaEnd: 0.15, drag: 1.8, gravity: -1.1, radius: r * 0.22, spin: 0.8 });
        this.burst(up, { count: Math.round((frag ? 7 : 13) * k + 3), tex: PT.lick, align: true, color: C(1.8, 0.4, 0.035), color1: C(0.7, 0.04, 0.01), speed: [4, 9 * Math.sqrt(k)], up: 0.4, life: [0.22, 0.5], size: [0.7 * k + 0.3, 1.5 * k + 0.5], drag: 5, gravity: -2, radius: r * 0.12 });
        this.strokes(up, { count: Math.round(6 * k + 1), color: FX_COLORS.sumi, size: 0.6 * k + 0.35, speed: [9, 18], up: 0.45, life: [0.15, 0.28] });
        this.burst(up, { count: Math.round((frag ? 22 : 14) * k + 5), tex: PT.spark, color: FX_COLORS.spark, color1: C(1.6, 0.4, 0.1), speed: [8, 20], up: 0.4, life: [0.25, 0.7], size: [0.07, 0.035], gravity: 12, stretch: 0.03 });
        this.burst(pos, { count: Math.round(6 * k), tex: PT.square, color: C(0.18, 0.14, 0.11), speed: [5, 12], up: 0.7, life: [0.6, 1.1], size: [0.14, 0.12], gravity: 18, additive: false, spin: 10 });
        this.fx.ring(ground, { color: C(1.7, 0.7, 0.18), radius0: 0.4, radius1: r * 1.4, life: 0.45, inner: 0.7, alpha: 0.95 });
        this.burst(ground, { count: Math.round(6 * k), tex: PT.dust, color: FX_COLORS.dust, speed: [4, 9], life: [0.45, 0.9], size: [0.5, 1.7], additive: false, alpha: 0.55, drag: 3, flat: true, radius: r * 0.3 });
        this.decal(ground, PT.scorch, FX_COLORS.soot, r * 1.7, 4.5, 0.85);
        this.lights.flash(pos.clone().setY(pos.y + 0.8), C(1, 0.55, 0.2), 16 * k + 6, r * 6 + 8, 0.3);
        this.shakeAt(pos, 0.3 * k + 0.25, r);
      }
    }
  }

  /** Green rising heal motes + soft ring. */
  heal(pos: THREE.Vector3, amount: number): void {
    const k = Math.min(2, 0.5 + amount / 100);
    this.burst(pos, { count: Math.round(6 * k), tex: PT.glow, color: FX_COLORS.heal, speed: [0.4, 1.4], up: 1, life: [0.8, 1.4], size: [0.12, 0.05], gravity: -1.5, radius: 0.4 });
    this.burst(pos, { count: Math.round(4 * k), tex: PT.leaf, color: C(0.3, 1.0, 0.42), color1: C(0.7, 0.95, 0.3), speed: [0.4, 1.4], up: 1, life: [0.8, 1.4], size: [0.24, 0.16], gravity: -1.3, spin: 4, radius: 0.45 });
    this.burst(pos, { count: Math.round(3 * k), tex: PT.petal, color: C(1.4, 0.7, 0.8), speed: [0.4, 1.2], up: 1, life: [1, 1.6], size: [0.1, 0.07], gravity: -0.8, spin: 5, radius: 0.4 });
    const g = pos.clone();
    g.y = this.groundY(pos.x, pos.z) + 0.08;
    this.fx.ring(g, { color: FX_COLORS.heal, radius0: 0.4, radius1: 1.3, life: 0.6, inner: 0.7, alpha: 0.8 });
  }

  /** Generic kingdom-coloured ability flourish (ring + motes). */
  genericAbility(pos: THREE.Vector3, color: THREE.Color, radius = 3): void {
    const g = pos.clone();
    g.y = this.groundY(pos.x, pos.z) + 0.08;
    this.fx.ring(g, { color, radius0: 0.3, radius1: radius, life: 0.6, inner: 0.8, alpha: 1.1 });
    this.fx.ring(g, { color: C(2, 1.6, 0.8), radius0: 0.2, radius1: radius * 0.6, life: 0.45, inner: 0.9, alpha: 0.7 });
    this.burst(pos, { count: 12, tex: PT.glow, color, color1: C(2, 1.7, 1), speed: [1, 4], up: 0.8, life: [0.5, 1.0], size: [0.15, 0.04], gravity: -1, radius: radius * 0.4 });
    this.strokes(g, { count: 4, color: FX_COLORS.sumi, size: 0.4, speed: [6, 11], up: 0.35 });
  }

  /** Coloured sparkle (pickups, item use). */
  sparkle(pos: THREE.Vector3, color: THREE.Color, n = 10): void {
    this.burst(pos, { count: n, tex: PT.star, color, speed: [0.5, 2], up: 0.6, life: [0.4, 0.8], size: [0.24, 0.06], gravity: -0.5, spin: 6, radius: 0.3 });
  }

  /**
   * Melee slash at chest height: one cut of a loaded brush, swept across the arc and tilted a
   * little (left and right in turn). The blade's edge is the colour, ink trails inside it.
   */
  slash(pos: THREE.Vector3, yaw: number, range: number, arcDeg: number, color: THREE.Color): void {
    this.cutSide = -this.cutSide;
    // a white blade is steel, not a lamp
    const pale = Math.min(color.r, color.g, color.b) / Math.max(color.r, color.g, color.b, 1e-3);
    const alpha = 1.15 - 0.45 * pale;
    const arc = (arcDeg * Math.PI) / 360;
    const at = this._v.set(pos.x, pos.y - Math.min(0.75, range * 0.22), pos.z);
    this.fx.ring(at, { color, radius0: range * 0.85, radius1: range, life: 0.3, inner: 0.42, innerEnd: 0.66, arc: Math.min(arc, 3), yaw, alpha, alphaEnd: alpha * 0.5, soft: 0.1, cut: this.cutSide, tilt: this.cutSide * 0.16, lift: 0.34 });
  }

  dispose(): void {
    this.add.dispose();
    this.alpha.dispose();
    this.beams.dispose();
    this.fx.dispose();
    this.lights.dispose();
  }
}
