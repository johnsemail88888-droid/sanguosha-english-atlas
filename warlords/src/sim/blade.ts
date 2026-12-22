// 白刃: every hero can strike with the blade of the gun in his hands (docs/GAME_SPEC.md, "Blade").
//
//  - the trigger does it by itself when the magazine is empty and somebody stands in reach: pulling it
//    at arm's length always does something. A reload under way goes on.
//  - the blade key ({ a: 'melee' }) does it at any time — and cuts ropes, chains and lantern strings
//    (sim/react: ThingRules.swing).
//
// The client runs the same two rules on what it sees (render/localBlade.ts), so your own swing starts on
// the frame you press; what it hits is the host's to say.
import type { Entity } from '../core/types';
import type { Vec3 } from '../core/math';
import { dirFromYawPitch } from '../core/math';
import { usesAmmo, weaponDef } from './defs';
import { meleeSwing } from './combat';
import type { HeroRuntime, World } from './world';

export const BLADE_ID = 'hero_blade';
/** seconds from one stroke to the next */
export const BLADE_TIME = 0.45;
/** the gun is back on the shoulder this long (s) after a stroke */
export const BLADE_RECOVER = 0.3;
/** metres from edge to edge: "at arm's length" for the trigger's own stroke */
export const BLADE_REACH = 2.2;
export const BLADE_ARC = 100;
const COS_ARC = Math.cos(((BLADE_ARC / 2) * Math.PI) / 180);

export interface BladeBody {
  x: number;
  y: number;
  z: number;
  /** body radius (m) */
  r: number;
}

/** Does a stroke along `yaw` reach this body? (shared with the client; the host's own hit test is queryCone) */
export function bladeReaches(from: Vec3, yaw: number, b: BladeBody): boolean {
  const dx = b.x - from.x;
  const dz = b.z - from.z;
  if (Math.abs(b.y - from.y) > 2) return false;
  const d = Math.hypot(dx, dz);
  if (d > BLADE_REACH + b.r) return false;
  return d < 0.3 || (-Math.sin(yaw) * dx - Math.cos(yaw) * dz) / d >= COS_ARC;
}

/** Is there anybody in front of the blade (not of his own squad, not dead)? */
function someoneInReach(w: World, e: Entity): boolean {
  for (const u of w.hittables()) {
    if (u === e || !u.alive || u.hero?.dead || w.creditOf(u.id) === e.id) continue;
    if (bladeReaches(e.pos, e.yaw, { x: u.pos.x, y: u.pos.y, z: u.pos.z, r: u.radius })) return true;
  }
  return false;
}

/** The trigger is held on an empty magazine: does it swing instead? */
export function triggerStrikes(w: World, e: Entity): boolean {
  const h = e.hero!;
  const inst = h.weapons[h.activeSlot];
  return !!inst && inst.mag <= 0 && usesAmmo(weaponDef(inst.id)) && someoneInReach(w, e);
}

/** One stroke, if the last one is over. */
export function strikeBlade(w: World, e: Entity, rt: HeroRuntime): boolean {
  const h = e.hero!;
  if (w.time + 1e-9 < rt.bladeUntil) return false;
  rt.bladeUntil = w.time + BLADE_TIME;
  h.nextFireAt = Math.max(h.nextFireAt, w.time + BLADE_RECOVER);
  h.sprinting = false;
  if (h.channel) w.cancelChannel(e.id);
  w.removeStatus(e.id, 'stealth');
  meleeSwing(w, e, weaponDef(BLADE_ID), dirFromYawPitch(e.yaw, 0), 1);
  return true;
}
