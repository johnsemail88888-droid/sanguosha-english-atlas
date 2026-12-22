// What the public role table says: how many rebels were dealt, how many are left. Certain
// numbers only — 乱世 deals one of several tables, so a count is given when every table that
// fits the crowns and the revealed roles agrees on it. Pure (unit-tested).
import type { EntityId, GameMode, PublicPlayerView, RoleId } from '../../core/types';
import { ROLE_DISTRIBUTION } from '../../data';

type Row = Pick<PublicPlayerView, 'entityId' | 'role' | 'alive'>;

export interface TableFacts {
  players: readonly Row[];
  /** undefined: not known (a late joiner before the lobby state) — both modes count */
  mode?: GameMode;
  /** roles to leave out of the evidence (this viewer's 密诏 secrets: public counts must not use them) */
  secret?: ReadonlySet<EntityId>;
}

const CROWNS: ReadonlySet<RoleId> = new Set<RoleId>(['lord', 'double']);

/** Every table that could have been dealt, from what is public. */
export function possibleTables(f: TableFacts): RoleId[][] {
  const n = f.players.length;
  if (n < 5 || n > 8) return [];
  const count = n as 5 | 6 | 7 | 8;
  const modes: GameMode[] = f.mode ? [f.mode] : ['standard', 'chaos'];
  const crowns = f.players.filter((p) => p.role !== undefined && CROWNS.has(p.role)).length;
  const seen = new Map<RoleId, number>();
  for (const p of f.players) if (p.role && !CROWNS.has(p.role) && !f.secret?.has(p.entityId)) seen.set(p.role, (seen.get(p.role) ?? 0) + 1);
  return modes
    .flatMap((m) => ROLE_DISTRIBUTION[m][count])
    .filter((table) => {
      if (crowns > 0 && table.filter((r) => CROWNS.has(r)).length !== crowns) return false;
      for (const [r, k] of seen) if (table.filter((x) => x === r).length < k) return false;
      return true;
    });
}

/** How many of `role` were dealt, or null when that is not certain. */
export function dealt(role: RoleId, f: TableFacts): number | null {
  const counts = new Set(possibleTables(f).map((t) => t.filter((r) => r === role).length));
  return counts.size === 1 ? [...counts][0] : null;
}

/** How many of `role` still live, or null when that is not certain. `dead`: also counted as dead (his death event is ahead of the snapshot). */
export function leftOf(role: RoleId, f: TableFacts, dead?: { id: EntityId; role: RoleId }): number | null {
  const players = dead ? f.players.map((p) => (p.entityId === dead.id ? { ...p, alive: false, role: dead.role } : p)) : f.players;
  // (his card is open now, even if this viewer had read it in secret before)
  const secret = dead && f.secret?.has(dead.id) ? new Set([...f.secret].filter((x) => x !== dead.id)) : f.secret;
  const all = dealt(role, { ...f, players, secret });
  if (all === null) return null;
  return Math.max(0, all - players.filter((p) => !p.alive && p.role === role).length);
}

export interface DeathNews {
  zh: string;
  en: string;
  /** a second, smaller line: what it means for the match */
  subZh: string;
  subEn: string;
  /** the balance tipped (the last rebel, the 内奸): a banner instead of a line */
  big: boolean;
}

/** 「张飞 是反贼！」 「还剩 2 名反贼」 — a fallen hero's card is turned over: what the table learns from it. */
export function deathNews(role: RoleId, name: { zh: string; en: string }, roleName: { zh: string; en: string }, f: TableFacts, id: EntityId): DeathNews | null {
  // the crown was public (and the HUD has its own banner for the lord)
  if (role === 'lord') return null;
  const rebels = leftOf('rebel', f, { id, role });
  const traitor = leftOf('traitor', f, { id, role });
  const an = /^[aeiou]/i.test(roleName.en) ? 'an' : 'a';
  const article = role === 'traitor' ? 'the' : an;
  const head = { zh: `${name.zh} 是${roleName.zh}！`, en: `${name.en} was ${article} ${roleName.en}!` };
  let subZh = '';
  let subEn = '';
  let big = false;
  if (role === 'rebel' && rebels === 0) {
    big = true;
    subZh = traitor ? '反贼全灭，内奸还藏在活人里' : '反贼全灭';
    subEn = traitor ? 'No Rebels left. The Traitor is still among the living' : 'No Rebels left';
  } else if (rebels !== null && rebels > 0) {
    subZh = `还剩 ${rebels} 名反贼`;
    subEn = rebels === 1 ? '1 Rebel left' : `${rebels} Rebels left`;
    if (role === 'traitor') big = true;
  } else if (role === 'loyalist' || role === 'double') {
    subZh = '主公少了一个自己人';
    subEn = 'One ally less for the Lord';
  }
  return { ...head, subZh, subEn, big };
}
