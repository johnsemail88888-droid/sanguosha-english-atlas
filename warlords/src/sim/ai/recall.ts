// 鸣金收兵: when a gong rings, every soldier within 40 m, whoever's he is, falls back to his commander (a camp
// goes home) and holds his fire for five seconds (sim/react/thingRules.ts recall).
import type { Entity } from '../../core/types';
import { GONG_RANGE } from '../react/thingRules';
import type { World } from '../world';
import { steerTo } from './steer';
import type { UnitIntent } from './types';

/** True when `u` obeys the gong now: `out` is then its whole intent (the brain is not asked). */
export function fallBack(w: World, u: Entity, out: UnitIntent): boolean {
  const ai = u.troop?.ai ?? u.npc?.ai;
  const gong = w.react?.things.recall;
  if (!ai || !gong) return false;
  // whoever heard it goes, however far he gets meanwhile
  if (ai.recallTo !== gong.until) {
    if (Math.hypot(u.pos.x - gong.pos.x, u.pos.z - gong.pos.z) > GONG_RANGE) return false;
    ai.recallTo = gong.until;
  }
  const cmd = u.troop ? w.get(u.troop.commanderId) : u.npc?.summonerId !== undefined ? w.get(u.npc.summonerId) : undefined;
  const to = cmd && cmd.alive && !cmd.hero?.dead ? cmd.pos : u.npc ? u.npc.home : null;
  if (to) steerTo(w, u, to, ai, out, 3);
  out.speedMul = 1.25;
  return true;
}
