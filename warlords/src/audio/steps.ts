// Whose footsteps you hear. There are only so many; they go to danger first, not to whoever is nearest —
// your own soldiers always are. Pure (tests/unit/audio/steps.test.ts).
//
// Nothing here knows a role: every hero who is not you counts the same, friend or not. A step can tell
// you that somebody is there, never what he is.
import type { EntityId, ViewEntity } from '../core/types';
import { VF_ADS, VF_DEAD, VF_DOWNED, VF_FIRING } from '../core/types';
import type { Vec3 } from '../core/math';

/** footsteps of others at once */
export const STEP_SLOTS = 6;
/** …of which your own squad gets at most this many, */
export const SQUAD_SLOTS = 2;
/** at this share of the volume */
export const SQUAD_GAIN = 1 / 3;
/** metres: a hero's steps carry this far; a soldier's; a hero's who is aiming at you */
export const HERO_STEPS = 28;
export const TROOP_STEPS = 16;
export const AIMED_STEPS = 40;
/** somebody aiming at you is 6 dB louder */
export const AIMED_GAIN = 2;
/** "at you": the gun points within this angle of you (cos 8°) */
const AIM_COS = Math.cos((8 * Math.PI) / 180);

export interface Walker {
  e: ViewEntity;
  d: number;
  gain: number;
  /** 0 = his gun is on you, 1 a hero, 2 anybody's soldier, 3 your own squad */
  rank: number;
}

/** He holds the gun on the listener: sights up or firing, the barrel within a few degrees. */
export function aimsAt(e: Pick<ViewEntity, 'x' | 'y' | 'z' | 'yaw' | 'pitch' | 'flags'>, at: Vec3): boolean {
  if (!(e.flags & (VF_ADS | VF_FIRING)) || e.flags & (VF_DEAD | VF_DOWNED)) return false;
  const dx = at.x - e.x;
  const dy = at.y - (e.y + 1.5);
  const dz = at.z - e.z;
  const l = Math.hypot(dx, dy, dz);
  if (l < 1e-3) return true;
  const cp = Math.cos(e.pitch);
  return (-Math.sin(e.yaw) * cp * dx + Math.sin(e.pitch) * dy - Math.cos(e.yaw) * cp * dz) / l >= AIM_COS;
}

/** What this walker is to you, or null when he is too far to be heard. */
export function rankWalker(e: ViewEntity, d: number, listener: Vec3, squad: ReadonlySet<EntityId>): Walker | null {
  if (e.kind === 'hero') {
    if (d < AIMED_STEPS && aimsAt(e, listener)) return { e, d, gain: AIMED_GAIN, rank: 0 };
    return d < HERO_STEPS ? { e, d, gain: 1, rank: 1 } : null;
  }
  if (d >= TROOP_STEPS) return null;
  const own = squad.has(e.id);
  return { e, d, gain: own ? 0.6 * SQUAD_GAIN : 0.6, rank: own ? 3 : 2 };
}

/** The walkers that get a sound this frame, the most dangerous first (sorts `list` in place). */
export function pickSteps(list: Walker[]): Walker[] {
  list.sort((a, b) => a.rank - b.rank || a.d - b.d);
  let own = 0;
  const out: Walker[] = [];
  for (const w of list) {
    if (out.length >= STEP_SLOTS) break;
    if (w.rank === 3 && own++ >= SQUAD_SLOTS) continue;
    out.push(w);
  }
  return out;
}
