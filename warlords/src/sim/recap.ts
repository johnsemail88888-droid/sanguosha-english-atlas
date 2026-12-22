// 战报: the story of a match for the end screen (GameResult.recap). The world hands every public
// event to MatchLog.note(); buildRecap() turns the log into moments, per-hero lines and 称号. Every
// role is known by then, so lies are marked here once and the UI only has to word them.
import type { Entity, EntityId, GameEvent, MatchRecap, RecapAward, RecapHero, RecapMoment, RoleId } from '../core/types';
import { ACCUSE_CHAT, VOUCH_CHAT } from '../core/types';
import { factionOf } from './rules';
import type { World } from './world';

/** moments sent to the end screen at most (kills, claims and 指认 of a long match fit) */
export const MAX_MOMENTS = 60;
/** claims, 指认 and 担保 kept per hero (nobody floods the story) */
const MAX_TALK = 40;
/** a lie told less than this many seconds before the end / the reveal is no 影帝 */
const LIAR_MIN = 45;

const pair = (a: EntityId, b: EntityId): number => a * 65536 + b;

/** Would `role` be telling the truth about itself with this claim? (the crowns' claims are never lies to anyone) */
export function claimIsLie(role: RoleId, claimed: RoleId): boolean {
  if (role === claimed || role === 'lord') return false;
  return !(role === 'double' && (claimed === 'loyalist' || claimed === 'lord'));
}

export class MatchLog {
  readonly moments: RecapMoment[] = [];
  private readonly dmg = new Map<number, number>();
  private readonly downs = new Map<EntityId, number>();
  private readonly talk = new Map<EntityId, number>();

  private speaks(m: RecapMoment): void {
    const n = this.talk.get(m.who) ?? 0;
    if (n >= MAX_TALK) return;
    this.talk.set(m.who, n + 1);
    this.moments.push(m);
  }

  note(w: World, ev: GameEvent): void {
    if (ev.privateTo !== undefined) return;
    const t = Math.round(w.time);
    switch (ev.t) {
      case 'hit': {
        if (ev.src === undefined || ev.src === ev.target || !(ev.amount > 0) || !w.get(ev.target)?.hero) return;
        const k = pair(ev.src, ev.target);
        this.dmg.set(k, (this.dmg.get(k) ?? 0) + ev.amount);
        return;
      }
      case 'claim':
        this.speaks({ t, k: 'claim', who: ev.who, role: ev.role });
        return;
      case 'quickchat':
        if ((ev.id === ACCUSE_CHAT || ev.id === VOUCH_CHAT) && ev.target !== undefined) {
          this.speaks({ t, k: ev.id === ACCUSE_CHAT ? 'accuse' : 'vouch', who: ev.who, on: ev.target, why: ev.why });
        }
        return;
      case 'edict':
        this.moments.push({ t, k: 'edict', who: ev.who, on: ev.target });
        return;
      case 'downed':
        this.downs.set(ev.target, (this.downs.get(ev.target) ?? 0) + 1);
        if (ev.src !== undefined && ev.src !== ev.target) this.moments.push({ t, k: 'down', who: ev.src, on: ev.target });
        return;
      case 'death':
        if (ev.kind !== 'hero') return;
        // (killed by the circle / the wild camps: `who` is the victim himself)
        this.moments.push({ t, k: 'kill', who: ev.killer !== undefined && w.get(ev.killer)?.hero ? ev.killer : ev.target, on: ev.target });
        return;
      case 'revived':
        if (ev.recall && ev.by !== undefined) this.moments.push({ t, k: 'recall', who: ev.by, on: ev.target });
        return;
      case 'reward':
        if (ev.kind === 'lordPenalty') this.moments.push({ t, k: 'misfire', who: ev.who });
        return;
      default:
        return;
    }
  }

  dealt(from: EntityId, to: EntityId): number {
    return this.dmg.get(pair(from, to)) ?? 0;
  }

  downsOf(id: EntityId): number {
    return this.downs.get(id) ?? 0;
  }
}

/** Two heroes on the same side at the end (the 内奸 and the neutrals stand alone). */
function sameSide(a: RoleId, b: RoleId): boolean {
  const f = factionOf(a);
  return (f === 'lord' || f === 'rebel') && f === factionOf(b);
}

export function buildRecap(w: World, log: MatchLog, winners: readonly EntityId[]): MatchRecap {
  const heroes = w.heroList().filter((e) => !!e.hero);
  const roleOf = (id: EntityId | undefined): RoleId | undefined => (id !== undefined ? w.get(id)?.hero?.role : undefined);
  const end = w.time;
  // the lies
  const moments: RecapMoment[] = log.moments.map((m) => {
    const mine = roleOf(m.who);
    const theirs = roleOf(m.on);
    let lie = false;
    if (m.k === 'claim' && mine && m.role) lie = claimIsLie(mine, m.role);
    // 「他是反贼」 about the lord's own side is false, and so is 「他是忠臣」 about anyone who is not
    else if (m.k === 'accuse' && theirs) lie = factionOf(theirs) === 'lord';
    else if (m.k === 'vouch' && theirs) lie = factionOf(theirs) !== 'lord';
    const out: RecapMoment = { ...m };
    if (m.k === 'edict' && theirs) out.role = theirs;
    if (lie) out.lie = true;
    if (out.why === undefined) delete out.why;
    return out;
  });
  const deathOf = new Map<EntityId, { t: number; by?: EntityId }>();
  for (const m of moments) {
    if (m.k === 'kill' && m.on !== undefined) deathOf.set(m.on, { t: m.t, by: m.who !== m.on ? m.who : undefined });
  }
  const lines: RecapHero[] = heroes.map((e) => {
    const h = e.hero!;
    let friendly = 0;
    for (const o of heroes) if (o !== e && sameSide(h.role, o.hero!.role)) friendly += log.dealt(e.id, o.id);
    const d = h.dead ? deathOf.get(e.id) : undefined;
    return {
      id: e.id,
      damage: Math.round(h.stats.damage),
      healing: Math.round(h.stats.healing),
      rescues: h.stats.rescues,
      kills: h.stats.kills,
      downs: log.downsOf(e.id),
      friendly: Math.round(friendly),
      ...(d ? { diedAt: d.t, ...(d.by !== undefined ? { killedBy: d.by } : null) } : null),
    };
  });
  return { moments: trim(moments), heroes: lines, awards: awardsFor(heroes, moments, lines, log, winners, end) };
}

/** Keep every kill / 密诏 / misfire; drop the least telling lines first when a match talked too much. */
function trim(all: RecapMoment[]): RecapMoment[] {
  if (all.length <= MAX_MOMENTS) return all;
  const weight = (m: RecapMoment): number => (m.k === 'kill' || m.k === 'misfire' || m.k === 'edict' || m.k === 'recall' ? 3 : m.k === 'claim' ? 2 : m.lie ? 1.5 : m.k === 'down' ? 0.5 : 1);
  const keep = new Set(
    all
      .map((m, i) => ({ i, s: weight(m) }))
      .sort((a, b) => b.s - a.s || a.i - b.i)
      .slice(0, MAX_MOMENTS)
      .map((x) => x.i),
  );
  return all.filter((_, i) => keep.has(i));
}

function awardsFor(heroes: Entity[], moments: RecapMoment[], lines: RecapHero[], log: MatchLog, winners: readonly EntityId[], end: number): RecapAward[] {
  const out: RecapAward[] = [];
  const top = <T>(list: T[], score: (x: T) => number, min: number): T | undefined => {
    let best: T | undefined;
    let bs = min;
    for (const x of list) {
      const s = score(x);
      if (s > bs) {
        bs = s;
        best = x;
      }
    }
    return best;
  };
  const line = (id: EntityId): RecapHero | undefined => lines.find((l) => l.id === id);
  // 影帝: the false claim that stood longest (until the liar's death reveal, his own later claim, or the end)
  let liar: { who: EntityId; n: number } | undefined;
  for (const m of moments) {
    if (m.k !== 'claim' || !m.lie) continue;
    const next = moments.find((x) => x.k === 'claim' && x.who === m.who && x.t > m.t);
    const n = Math.min(line(m.who)?.diedAt ?? end, next?.t ?? end) - m.t;
    if (n >= LIAR_MIN && (!liar || n > liar.n)) liar = { who: m.who, n: Math.round(n) };
  }
  if (liar) out.push({ id: 'bestLiar', who: liar.who, n: liar.n });
  // 神探: the most true 指认 of different heroes, before they were revealed
  // (the 内奸 counts as caught; a bystander of 乱世 is neither caught nor wronged)
  const caught = new Map<EntityId, Set<EntityId>>();
  const blamed = new Map<EntityId, Set<EntityId>>();
  for (const m of moments) {
    if (m.k !== 'accuse' || m.on === undefined) continue;
    const f = factionOf(heroes.find((e) => e.id === m.on)!.hero!.role);
    if (!m.lie && f !== 'rebel' && f !== 'traitor') continue;
    const map = m.lie ? blamed : caught;
    const key = m.lie ? m.on : m.who;
    const val = m.lie ? m.who : m.on;
    if (!map.has(key)) map.set(key, new Set());
    map.get(key)!.add(val);
  }
  // (a rebel who names his own side is no detective)
  const det = top(heroes.filter((e) => e.hero!.role !== 'rebel'), (e) => caught.get(e.id)?.size ?? 0, 0);
  if (det) out.push({ id: 'detective', who: det.id, n: caught.get(det.id)!.size });
  // 最冤: a lord-side hero blamed by the most others
  const framed = top(heroes, (e) => blamed.get(e.id)?.size ?? 0, 0);
  if (framed) out.push({ id: 'framed', who: framed.id, n: blamed.get(framed.id)!.size });
  const lord = heroes.find((e) => e.hero!.role === 'lord');
  if (lord) {
    const fell = line(lord.id);
    if (fell?.killedBy !== undefined) out.push({ id: 'lordSlayer', who: fell.killedBy, on: lord.id });
    // 护主有功: the loyal side's most damage on heroes who had hurt the lord
    const guard = top(
      heroes.filter((e) => e.hero!.role === 'loyalist' || e.hero!.role === 'double'),
      (e) => heroes.reduce((s, x) => s + (x !== e && log.dealt(x.id, lord.id) >= 40 ? log.dealt(e.id, x.id) : 0), 0),
      150,
    );
    if (guard) {
      const n = heroes.reduce((s, x) => s + (x !== guard && log.dealt(x.id, lord.id) >= 40 ? log.dealt(guard.id, x.id) : 0), 0);
      out.push({ id: 'bodyguard', who: guard.id, n: Math.round(n) });
    }
  }
  const dmg = top(lines, (l) => l.damage, 200);
  if (dmg) out.push({ id: 'topDamage', who: dmg.id, n: dmg.damage });
  const medic = top(lines, (l) => l.rescues * 150 + l.healing, 200);
  if (medic) out.push({ id: 'medic', who: medic.id, n: medic.rescues });
  // 冤家: who hurt one single other hero the most, both ways
  let nem: { a: EntityId; b: EntityId; n: number } | undefined;
  for (let i = 0; i < heroes.length; i++) {
    for (let j = i + 1; j < heroes.length; j++) {
      const n = Math.min(log.dealt(heroes[i].id, heroes[j].id), log.dealt(heroes[j].id, heroes[i].id));
      if (n >= 200 && (!nem || n > nem.n)) nem = { a: heroes[i].id, b: heroes[j].id, n: Math.round(n) };
    }
  }
  if (nem) out.push({ id: 'nemesis', who: nem.a, on: nem.b, n: nem.n });
  // 误伤王: the most damage to his own side
  const oops = top(lines, (l) => l.friendly, 180);
  if (oops) out.push({ id: 'misfire', who: oops.id, n: oops.friendly });
  // 绝处逢生: a winner who went down the most and still stood at the end
  const back = top(lines.filter((l) => winners.includes(l.id) && l.diedAt === undefined), (l) => l.downs, 1);
  if (back) out.push({ id: 'comeback', who: back.id, n: back.downs });
  return out;
}
