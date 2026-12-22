// How a body takes a hit: the chest is thrown the way the shot went, the head snaps, and it comes back.
// One small spring per character, shared by the procedural rig (animator.ts) and the AI-art bodies
// (glbAnimator.ts); it sits on top of the finished pose, so the legs keep running and the aim comes back
// to where it was. Pure (tests/unit/render/flinch.test.ts).
import { VF_DEAD, VF_DOWNED } from '../../core/types';

const DEG = Math.PI / 180;
/** seconds out, seconds back */
export const FLINCH_OUT = 0.04;
export const FLINCH_BACK = 0.2;
/** however fast the rounds come in, the chest never leans further than this (rad) */
export const FLINCH_MAX = 24 * DEG;
/** a headshot throws the head this far (rad); a body hit takes it along a little */
export const HEAD_SNAP = 25 * DEG;
/** a new hit adds to what is left of the last one */
const STACK = 0.55;
/** the last shot that hit still says which way he falls for this long (s) */
export const FALL_MEMORY = 0.6;

/** Chest lean (rad) of one hit: 6° under 25 damage, 12° from 40, 20° from 80, in between in between. */
export function flinchLean(damage: number): number {
  const d = Number.isFinite(damage) ? damage : 0;
  if (d < 25) return 6 * DEG;
  if (d < 40) return (6 + (6 * (d - 25)) / 15) * DEG;
  if (d < 80) return (12 + (8 * (d - 40)) / 40) * DEG;
  return 20 * DEG;
}

/**
 * 0..1 of a hit `t` seconds after it landed: out in FLINCH_OUT, back in FLINCH_BACK. Never 0 on the
 * frame it lands (a frame of 16 ms is already a good part of the way).
 */
export function flinchCurve(t: number): number {
  if (t < 0) return 0;
  if (t < FLINCH_OUT) {
    const k = t / FLINCH_OUT;
    return k * (2 - k);
  }
  const k = (t - FLINCH_OUT) / FLINCH_BACK;
  if (k >= 1) return 0;
  return (1 - k) * (1 - k) * (1 + 2 * k);
}

/** Four ways to fall, seen from the falling man: the way the shot pushed him. */
export type FallSide = 'back' | 'front' | 'left' | 'right';

export class Flinch {
  /** chest lean this frame (rad): x + = to his right, z + = forward */
  x = 0;
  z = 0;
  /** head on top of it, same axes */
  headX = 0;
  headZ = 0;
  /** direction of the last shot in his own frame (unit), and how long ago */
  dirX = 0;
  dirZ = -1;
  age = Infinity;
  damage = 0;
  /** where the lean started from and goes to */
  private fromX = 0;
  private fromZ = 0;
  private toX = 0;
  private toZ = 0;
  private headTo = 0;
  private t = Infinity;

  /**
   * `dx, dz`: the way the shot flew, in his own frame (x = his right, z = his front; any length).
   * `scale`: your own body flinches less (it is in the middle of your picture).
   */
  hit(dx: number, dz: number, damage: number, head: boolean, scale = 1): void {
    const l = Math.hypot(dx, dz);
    const ux = l > 1e-4 ? dx / l : 0;
    const uz = l > 1e-4 ? dz / l : -1;
    this.dirX = ux;
    this.dirZ = uz;
    this.age = 0;
    this.damage = damage;
    const a = flinchLean(damage) * scale;
    // what is left of the last one, and this one on top
    this.fromX = this.x;
    this.fromZ = this.z;
    let tx = this.x * STACK + ux * a;
    let tz = this.z * STACK + uz * a;
    const tl = Math.hypot(tx, tz);
    const max = FLINCH_MAX * scale;
    if (tl > max) {
      tx *= max / tl;
      tz *= max / tl;
    }
    this.toX = tx;
    this.toZ = tz;
    // (a hit in the chest right after one in the head does not cut the head's own snap short)
    this.headTo = head ? HEAD_SNAP * scale : Math.max(a * 0.45, this.t < FLINCH_OUT ? this.headTo : 0);
    this.t = 0;
  }

  update(dt: number): void {
    this.age += dt;
    if (this.t === Infinity) return;
    this.t += dt;
    const k = flinchCurve(this.t);
    if (this.t >= FLINCH_OUT + FLINCH_BACK) {
      this.t = Infinity;
      this.x = this.z = this.headX = this.headZ = 0;
      return;
    }
    const out = this.t < FLINCH_OUT;
    this.x = out ? this.fromX + (this.toX - this.fromX) * k : this.toX * k;
    this.z = out ? this.fromZ + (this.toZ - this.fromZ) * k : this.toZ * k;
    this.headX = this.dirX * this.headTo * k;
    this.headZ = this.dirZ * this.headTo * k;
  }

  get active(): boolean {
    return this.t !== Infinity;
  }

  /** The side the last shot pushes him to, or null when nothing hit him lately. */
  fall(): FallSide | null {
    if (this.age > FALL_MEMORY) return null;
    if (Math.abs(this.dirX) > Math.abs(this.dirZ)) return this.dirX > 0 ? 'right' : 'left';
    return this.dirZ > 0 ? 'front' : 'back';
  }
}

/** Yaw of a fall in his own frame (rad, + = toward his right): 0 forward, π back. */
export const FALL_YAW: Readonly<Record<FallSide, number>> = { front: 0, right: Math.PI / 2, back: Math.PI, left: -Math.PI / 2 };

export const isDown = (flags: number): boolean => (flags & (VF_DEAD | VF_DOWNED)) !== 0;
