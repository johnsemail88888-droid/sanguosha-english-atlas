// Which known roles are public, and which only this player knows (密诏: ViewEntity.role /
// PublicPlayerView.role set without VF_REVEALED; the 影武者 as his 主公 — or the reader of his
// card — sees him). Every place that shows a role asks here first: a secret must never look like
// something the whole table knows. Pure (no DOM): the renderer's nameplates use it too.
import type { EntityId, PublicPlayerView, RoleId, ViewEntity } from '../core/types';
import { VF_DEAD, VF_LORD, VF_REVEALED } from '../core/types';

/** `e` shows a role only this viewer knows (never his own, nor the crown everybody sees). */
export function isSecretRole(e: Pick<ViewEntity, 'id' | 'flags' | 'role'> | undefined, myId: EntityId | null | undefined): boolean {
  if (!e || e.role === undefined || e.id === myId || e.flags & VF_DEAD) return false;
  // two crowns look alike to the table: 'double' on one of them is this viewer's own knowledge
  // (without the crown his card was turned over: sim/snapshot.ts)
  if (e.role === 'double') return (e.flags & VF_LORD) !== 0;
  return !(e.flags & (VF_REVEALED | VF_LORD));
}

/** The role of `e` as everybody knows it (undefined: hidden, or this viewer's secret / own role). */
export function publicRole(e: Pick<ViewEntity, 'id' | 'flags' | 'role'> | undefined): RoleId | undefined {
  if (!e || e.role === undefined) return undefined;
  if (isSecretRole(e, null)) return e.role === 'double' && e.flags & VF_LORD ? 'lord' : undefined;
  return e.role;
}

/** A player row's role is this viewer's secret (`ent`: his entity, for the flags; without it a living non-crown is). */
export function isSecretPlayer(p: Pick<PublicPlayerView, 'entityId' | 'role' | 'alive'>, ent: Pick<ViewEntity, 'id' | 'flags' | 'role'> | undefined, myId: EntityId | null | undefined): boolean {
  if (p.role === undefined || !p.alive || p.entityId === myId) return false;
  if (p.role === 'double') return ent ? (ent.flags & VF_LORD) !== 0 : true;
  if (p.role === 'lord') return false;
  return ent ? !(ent.flags & (VF_REVEALED | VF_LORD | VF_DEAD)) : true;
}
