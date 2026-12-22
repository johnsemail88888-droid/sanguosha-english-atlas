// The touch pickup list: what lies in reach, one row each (weapons, armor, mounts, cards), so a thumb
// takes the very thing it wants instead of whatever 「拾取」 would pick. Pure logic; ui/touch.ts draws it.
import type { EntityId, PrivateHeroView, ViewEntity } from '../../core/types';
import { VF_AIRBORNE, VF_DEAD, VF_DOWNED, VF_OPENED, VF_SOUL } from '../../core/types';
import { ARMOR_BY_ID, ITEM_BY_ID, MOUNT_BY_ID, WEAPON_BY_ID } from '../../data';
import { AIRDROP_RANGE, CRATE_RANGE, INTERACT_FACING_WEIGHT, LOOT_RANGE, REVIVE_RANGE, deriveInteract } from './logic';

export interface LootRow {
  id: EntityId;
  itemId: string;
  /** take it / swap what you hold for it / take its rounds */
  verb: 'take' | 'swap' | 'ammo';
  /** swapping a card on a full bar: the card that is dropped for it */
  drops?: string;
}

/** The sim's bonus for the thing under the crosshair (sim/inventory.ts interact()) — what a tapped row is sent as. */
export const AIMED_BONUS = 2;
/** The view lags the sim a little: a row must win by this much to be offered. */
const MARGIN = 0.15;

/**
 * Rows best first (the order `interact` itself prefers). Only what a tap would really take: the sim
 * picks by distance and facing and favours the named target by AIMED_BONUS, so a thing far behind
 * you with something at your feet waits until you turn or step.
 */
export function nearbyLoot(me: PrivateHeroView | null, pos: { x: number; y: number; z: number; yaw?: number } | undefined, ents: readonly ViewEntity[], max = 4): LootRow[] {
  if (!me || me.dead || me.downed || me.channel || !pos) return [];
  const yaw = pos.yaw;
  const facing = typeof yaw === 'number' && Number.isFinite(yaw);
  const fx = facing ? -Math.sin(yaw) : 0;
  const fz = facing ? -Math.cos(yaw) : 0;
  /** everything `interact` could pick instead (other kinds too) */
  const rivals: { id: EntityId; score: number }[] = [];
  const rows: { row: LootRow; score: number }[] = [];
  for (const e of ents) {
    if (e.id === me.entityId || Math.abs(e.y - pos.y) > 2.5) continue;
    const dx = e.x - pos.x;
    const dz = e.z - pos.z;
    const d = Math.hypot(dx, dz);
    const reach = e.kind === 'loot' ? LOOT_RANGE : e.kind === 'crate' ? CRATE_RANGE : e.kind === 'airdrop' ? AIRDROP_RANGE : e.kind === 'hero' ? REVIVE_RANGE : 0;
    if (reach === 0 || d > reach) continue;
    if (e.kind === 'hero' && !(e.flags & VF_DOWNED) && !(e.flags & VF_SOUL && e.flags & VF_DEAD)) continue;
    if ((e.kind === 'crate' || e.kind === 'airdrop') && e.flags & (VF_OPENED | VF_AIRBORNE)) continue;
    const cos = facing && d > 1e-3 ? (dx * fx + dz * fz) / d : 1;
    const score = d + (1 - cos) * INTERACT_FACING_WEIGHT;
    rivals.push({ id: e.id, score });
    if (e.kind !== 'loot') continue;
    const row = rowFor(me, e, pos);
    if (row) rows.push({ row, score });
  }
  rows.sort((a, b) => a.score - b.score);
  return rows
    .filter((r) => rivals.every((o) => o.id === r.row.id || r.score - AIMED_BONUS + MARGIN < o.score))
    .slice(0, max)
    .map((r) => r.row);
}

/** One thing on the ground as a row (null: `interact` would do nothing with it). Asks deriveInteract, so the words agree. */
function rowFor(me: PrivateHeroView, e: ViewEntity, pos: { x: number; y: number; z: number }): LootRow | null {
  const id = e.sub;
  if (!WEAPON_BY_ID[id] && !ARMOR_BY_ID[id] && !MOUNT_BY_ID[id] && !ITEM_BY_ID[id]) return null;
  const p = deriveInteract(me, pos, [e]);
  // a card with room for it: no prompt (walking over it is enough), still a row
  if (!p) return ITEM_BY_ID[id] ? { id: e.id, itemId: id, verb: 'take' } : null;
  if (p.kind === 'pickup') return p.ammo === 'full' ? null : { id: e.id, itemId: id, verb: p.ammo === 'take' ? 'ammo' : p.swap ? 'swap' : 'take' };
  if (p.kind === 'full') return p.swapSlot < 0 ? null : { id: e.id, itemId: id, verb: 'swap', drops: p.swapId };
  return null;
}
