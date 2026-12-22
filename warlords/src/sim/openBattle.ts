// 明阵营 (MatchSettings.open): two open sides, no hidden roles. The lord's side against the rebels; everybody's
// role is public from the start, the fallen come back at their own bank with a full squad, and after
// OPEN_TIME seconds the side with more knock-outs wins.
import type { Vec3 } from '../core/math';
import type { Entity, GameResult, RoleId } from '../core/types';
import { OPEN_GOAL, OPEN_INVULN, OPEN_RESPAWN, OPEN_TIME } from './openTimes';
import { CHAR_HEIGHT, CHAR_RADIUS, findFreeSpot } from './physics';
import { buildResult, factionOf } from './rules';
import { spawnSquad } from './troops';
import type { World } from './world';

export type OpenSide = 'lord' | 'rebel';
export const openSide = (role: RoleId): OpenSide => (factionOf(role) === 'lord' ? 'lord' : 'rebel');

/** Where the next hero of this side stands at the start (null: the map has no sides, spawn as ever). */
export function openSpawn(w: World, role: RoleId, before: readonly Entity[]): Vec3 | null {
  const spots = w.map.sides?.[openSide(role)];
  if (!spots?.length) return null;
  const n = before.filter((e) => openSide(e.hero!.role) === openSide(role)).length;
  return spots[n % spots.length];
}

/** Knock-outs of each side: the other side's falls, whoever or whatever did it. */
export function openScore(w: World): Record<OpenSide, number> {
  return w.openFalls;
}

export function tickOpen(w: World, heroes: readonly Entity[]): void {
  for (const e of heroes) {
    const h = e.hero!;
    const rt = w.heroRt(e.id);
    if (!h.dead || !rt || rt.deathAt === undefined) continue;
    if (!rt.fallCounted) {
      rt.fallCounted = true;
      w.openFalls[openSide(h.role) === 'lord' ? 'rebel' : 'lord']++;
    }
    if (w.time < rt.deathAt + OPEN_RESPAWN ) continue;
    comeBack(w, e, heroes);
  }
}

/** Of his side's places the one farthest from any enemy. */
function comeBack(w: World, e: Entity, heroes: readonly Entity[]): void {
  const h = e.hero!;
  const rt = w.heroRt(e.id)!;
  const side = openSide(h.role);
  const spots = w.map.sides?.[side] ?? w.map.spawns;
  let best = spots[0];
  let bd = -1;
  for (const s of spots) {
    let d = 1e9;
    for (const o of heroes) {
      if (o === e || o.hero!.dead) continue;
      const m = Math.hypot(o.pos.x - s.x, o.pos.z - s.z);
      d = Math.min(d, openSide(o.hero!.role) === side ? m * 4 + 6 : m);
    }
    if (d > bd) {
      bd = d;
      best = s;
    }
  }
  const pos = findFreeSpot(w.cw, best, CHAR_RADIUS, CHAR_HEIGHT, 12);
  rt.deathAt = undefined;
  rt.fallCounted = false;
  rt.knocks = 0;
  rt.willSpent = undefined;
  rt.downedBy = undefined;
  rt.downedBySource = undefined;
  h.dead = false;
  h.downed = false;
  h.downedUntil = 0;
  h.downedTotal = undefined;
  h.rescue = undefined;
  h.soul = undefined;
  h.killerId = undefined;
  h.channel = null;
  h.order = { kind: 'follow' };
  e.alive = true;
  e.hp = e.maxHp;
  e.shield = 0;
  e.vel.x = e.vel.y = e.vel.z = 0;
  w.teleport(e.id, pos);
  e.yaw = Math.atan2(pos.x, pos.z);
  w.refillAmmo(e.id, 1);
  if (!h.items.some((i) => i?.id === 'tao')) w.giveItem(e.id, 'tao', 1);
  w.applyStatus(e.id, 'invuln', OPEN_INVULN, { sourceId: e.id });
  w.markKindsDirty();
  if (!(w.settings.passive && w.isBotHero(e))) spawnSquad(w, e, rt.def.troopType, w.squadCap(e.id));
  w.emit({ t: 'revived', target: e.id, recall: true });
}

export function checkOpenWin(w: World): GameResult | null {
  const s = w.openFalls;
  if (w.settings.passive) return null;
  if (w.time < OPEN_TIME && s.lord < OPEN_GOAL && s.rebel < OPEN_GOAL) return null;
  const heroes = w.heroList();
  const of = (side: OpenSide): number[] => heroes.filter((e) => openSide(e.hero!.role) === side).map((e) => e.id);
  const zh = `吴军 ${s.lord} : ${s.rebel} 魏军`;
  const en = `Wu ${s.lord} : ${s.rebel} Wei`;
  if (s.lord === s.rebel) return buildResult(w, { winner: 'draw', winners: [], reasonZh: `${zh}，不分胜负。`, reasonEn: `${en} — even.` });
  const winner: OpenSide = s.lord > s.rebel ? 'lord' : 'rebel';
  return buildResult(w, { winner, winners: of(winner), reasonZh: `${zh}，${winner === 'lord' ? '吴' : '魏'}军拿下水战！`, reasonEn: `${en} — ${winner === 'lord' ? 'Wu' : 'Wei'} takes the river!` });
}
