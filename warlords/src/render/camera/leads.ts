// What your own movement does to the picture (render only): a landing dips the camera 2–6 cm, a
// sprint opens the view by 5°, a dodge leans it 3° to the side you throw yourself to. The centre of
// the picture keeps looking along the aim ray (the dip is a parallel shift of a few centimetres,
// roll and FOV turn around the centre), so the crosshair stays where the host resolves your shots.
import { clamp } from '../../core/math';

/** a landing at this speed (m/s) dips the least / the most (m) */
export const LAND_SOFT = 3.5;
export const LAND_HARD = 13;
export const DIP_MIN = 0.02;
export const DIP_MAX = 0.06;
export const DIP_DOWN = 0.06;
export const DIP_BACK = 0.18;
/** degrees the view opens at a sprint, and how long it takes */
export const SPRINT_FOV = 5;
export const SPRINT_FOV_TIME = 0.2;
/** radians of lean in a dodge to the side; straight ahead or back only a share of it */
export const DODGE_ROLL = (3 * Math.PI) / 180;
export const DODGE_STRAIGHT = 0.35;
const ROLL_IN = 0.07;
const ROLL_BACK = 0.2;

/** Camera dip (m) for a landing at `v` m/s (0: a step down, no landing). */
export function landingDip(v: number): number {
  if (v < LAND_SOFT) return 0;
  return DIP_MIN + (DIP_MAX - DIP_MIN) * clamp((v - LAND_SOFT) / (LAND_HARD - LAND_SOFT), 0, 1);
}

/** 0..1 of the dip `t` seconds after touching down: 60 ms down, 180 ms back up. */
export function dipCurve(t: number): number {
  if (t <= 0 || t >= DIP_DOWN + DIP_BACK) return 0;
  if (t < DIP_DOWN) return Math.sin((Math.PI / 2) * (t / DIP_DOWN));
  const k = (t - DIP_DOWN) / DIP_BACK;
  return 1 - k * k * (3 - 2 * k);
}

export interface LeadInput {
  x: number;
  y: number;
  z: number;
  yaw: number;
  airborne: boolean;
  sprinting: boolean;
  dodging: boolean;
  /** the hero this is about: another one (respawn, 招魂) starts from rest */
  id: number;
}

export class CameraLeads {
  /** metres the camera sits lower */
  dip = 0;
  /** radians of roll (positive: the picture leans to the right) */
  roll = 0;
  /** degrees added to the FOV */
  fov = 0;
  private id = -1;
  private x = 0;
  private y = 0;
  private z = 0;
  private air = false;
  private fall = 0;
  private dipT = -1;
  private dipSize = 0;
  private dodging = false;
  private side = 0;
  private open = 0;

  /** Nothing to lead (dead, spectating): back to rest at once. */
  reset(): void {
    this.id = -1;
    this.dip = this.roll = this.fov = this.open = this.fall = this.side = 0;
    this.dipT = -1;
    this.air = this.dodging = false;
  }

  update(dt: number, e: LeadInput): void {
    if (e.id !== this.id) {
      this.reset();
      this.id = e.id;
      this.x = e.x;
      this.y = e.y;
      this.z = e.z;
    }
    if (dt <= 0) return;
    const dx = e.x - this.x;
    const dy = e.y - this.y;
    const dz = e.z - this.z;
    this.x = e.x;
    this.y = e.y;
    this.z = e.z;
    // (a teleport is no fall)
    const v = -dy / dt;
    if (e.airborne) {
      if (Math.abs(dy) < 3) this.fall = Math.max(v, this.fall * Math.exp(-dt * 10));
    } else if (this.air) {
      const size = landingDip(this.fall);
      if (size > 0) {
        this.dipT = 0;
        this.dipSize = size;
      }
      this.fall = 0;
    }
    this.air = e.airborne;
    if (this.dipT >= 0) {
      this.dipT += dt;
      if (this.dipT >= DIP_DOWN + DIP_BACK) this.dipT = -1;
    }
    this.dip = this.dipSize * dipCurve(this.dipT);

    const step = dt / SPRINT_FOV_TIME;
    this.open = clamp(this.open + (e.sprinting && !e.dodging ? step : -step), 0, 1);
    this.fov = SPRINT_FOV * this.open * this.open * (3 - 2 * this.open);

    // the lean picks its side from the first move of the dodge
    if (e.dodging) {
      const len = Math.hypot(dx, dz);
      if (!this.dodging) this.side = 0;
      if (this.side === 0 && len > 1e-3) {
        const right = (dx * Math.cos(e.yaw) - dz * Math.sin(e.yaw)) / len;
        this.side = Math.abs(right) > 0.35 ? Math.sign(right) : DODGE_STRAIGHT;
      }
    }
    this.dodging = e.dodging;
    const want = e.dodging ? this.side * DODGE_ROLL : 0;
    this.roll += (want - this.roll) * (1 - Math.exp((-dt * 3) / (e.dodging ? ROLL_IN : ROLL_BACK)));
  }
}
