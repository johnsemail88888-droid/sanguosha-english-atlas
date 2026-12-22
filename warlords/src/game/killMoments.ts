// Kill moments for the local player: kill streaks (双杀 / 三杀 / 四杀 / 无双), first blood
// (首杀), revenge (复仇), ending someone's run (终结) and assists (助攻). Pure bookkeeping over
// the event stream, shared by the HUD (the kill stamp) and the audio (the kill sound), each
// with its own instance on the match clock. It reads only your own hits and public events:
// nothing it says can hint at a hidden role or a bounty.
//
// Online your own 'hit' events arrive at once while 'downed' / 'death' follow ~0.1 s later in
// another batch (net/clientView.ts): everything here goes by time, never by batch.
import type { EntityId, GameEvent } from '../core/types';

/** Kills of yours this close together (each to the one before) make a streak (s). */
export const STREAK_WINDOW = 12;
/** Damage of yours this recent makes a kill of someone else's your assist (s) … */
export const ASSIST_WINDOW = 10;
/** … when it adds up to at least this much (a stray pellet does not). */
export const ASSIST_DAMAGE = 40;
/** Ending a hero who made at least this many kills in this life is a 终结. */
export const ENDED_KILLS = 2;
/** Your last hit on a unit counts as the one that felled it this long (s). */
const FELLING_WINDOW = 1.5;
/** Units you hit lately that are remembered at most (soldiers come and go). */
const MAX_TRACKED = 64;

export type KillMoment =
  | {
      kind: 'kill';
      victim: EntityId;
      /** kills of yours in a row within STREAK_WINDOW, this one included (1 = a single kill) */
      streak: number;
      /** the first hero of the match killed by a hero */
      first: boolean;
      /** he was the last to knock you down or kill you */
      revenge: boolean;
      /** he had ENDED_KILLS or more kills in this life */
      ended: boolean;
      /** the felling hit came from your soldier / turret / summon, not your own hand */
      squad: boolean;
    }
  | { kind: 'assist'; victim: EntityId };

export type KillTag = 'double' | 'triple' | 'quad' | 'rampage' | 'first' | 'revenge' | 'ended' | 'assist';

const streakTag = (n: number): KillTag | null => (n >= 5 ? 'rampage' : n === 4 ? 'quad' : n === 3 ? 'triple' : n === 2 ? 'double' : null);

/** What a moment is called, the strongest first: two names at most, one line stays one line. */
export function momentTags(m: KillMoment): KillTag[] {
  if (m.kind === 'assist') return ['assist'];
  const out: KillTag[] = [];
  const s = streakTag(m.streak);
  if (s) out.push(s);
  if (m.first) out.push('first');
  if (m.revenge) out.push('revenge');
  if (m.ended) out.push('ended');
  return out.slice(0, 2);
}

export class KillMoments {
  private streak = 0;
  private lastKill = -Infinity;
  private blood = false;
  private nemesis: EntityId | undefined;
  /** kills per hero in his current life (public 'death' events) */
  private readonly kills = new Map<EntityId, number>();
  /** damage by your own hand, per target */
  private readonly dealt = new Map<EntityId, { at: number; amount: number }[]>();
  /** downed heroes whose death will be your assist whoever finishes them, however long they bleed */
  private readonly owed = new Set<EntityId>();
  /** your side's last hit per target: was it your own hand? */
  private readonly lastHit = new Map<EntityId, { at: number; squad: boolean }>();

  /** A match already running (a rejoin): what the public scoreboard says happened before. */
  seed(players: readonly { entityId: EntityId; alive: boolean; kills: number }[]): void {
    for (const p of players) {
      if (p.kills <= 0) continue;
      this.blood = true;
      if (p.alive) this.kills.set(p.entityId, p.kills);
    }
  }

  /** Did your soldier / turret / summon land your side's last hit on `target`? */
  bySquad(target: EntityId, clock: number): boolean {
    const l = this.lastHit.get(target);
    return !!l && l.squad && clock - l.at <= FELLING_WINDOW;
  }

  /**
   * One event at match time `clock` (s). `isHero`: whether an entity is a hero (wild camps kill
   * too, that is no first blood). Returns the moment a hero's death is for `me`, else null.
   */
  push(ev: GameEvent, me: EntityId | null, clock: number, isHero: (id: EntityId) => boolean = () => true): KillMoment | null {
    if (ev.privateTo !== undefined) return null;
    switch (ev.t) {
      case 'hit':
        if (me !== null && ev.src === me && ev.target !== me && ev.amount > 0) this.noteHit(ev.target, ev.amount, !!ev.squad, clock);
        return null;
      case 'downed':
        if (me === null) return null;
        if (ev.target === me) {
          if (ev.src !== undefined && ev.src !== me) this.nemesis = ev.src;
        } else if (ev.src === me || this.recentDamage(ev.target, clock) >= ASSIST_DAMAGE) this.owed.add(ev.target);
        return null;
      case 'revived':
        this.owed.delete(ev.target);
        return null;
      case 'death':
        return this.onDeath(ev, me, clock, isHero);
      default:
        return null;
    }
  }

  private noteHit(target: EntityId, amount: number, squad: boolean, clock: number): void {
    this.lastHit.delete(target);
    this.lastHit.set(target, { at: clock, squad });
    if (!squad) {
      const list = (this.dealt.get(target) ?? []).filter((d) => clock - d.at <= ASSIST_WINDOW);
      list.push({ at: clock, amount });
      this.dealt.delete(target);
      this.dealt.set(target, list);
    }
    // (maps keep insertion order: the oldest target goes first)
    for (const m of [this.lastHit, this.dealt]) if (m.size > MAX_TRACKED) for (const k of m.keys()) if (m.size > MAX_TRACKED) m.delete(k);
  }

  private recentDamage(target: EntityId, clock: number): number {
    let sum = 0;
    for (const d of this.dealt.get(target) ?? []) if (clock - d.at <= ASSIST_WINDOW) sum += d.amount;
    return sum;
  }

  private onDeath(ev: Extract<GameEvent, { t: 'death' }>, me: EntityId | null, clock: number, isHero: (id: EntityId) => boolean): KillMoment | null {
    const v = ev.target;
    const squad = this.bySquad(v, clock);
    const assisted = this.owed.has(v) || this.recentDamage(v, clock) >= ASSIST_DAMAGE;
    this.dealt.delete(v);
    this.lastHit.delete(v);
    this.owed.delete(v);
    if (ev.kind !== 'hero') return null;
    const killer = ev.killer !== v ? ev.killer : undefined;
    const run = this.kills.get(v) ?? 0;
    this.kills.delete(v);
    const mine = killer !== undefined && killer === me;
    let first = false;
    if (killer !== undefined) {
      this.kills.set(killer, (this.kills.get(killer) ?? 0) + 1);
      if (!this.blood && (mine || isHero(killer))) {
        this.blood = true;
        first = true;
      }
    }
    const revenge = this.nemesis === v;
    if (revenge) this.nemesis = undefined;
    if (v === me) {
      this.streak = 0;
      this.lastKill = -Infinity;
      if (killer !== undefined) this.nemesis = killer;
      return null;
    }
    if (mine) {
      this.streak = clock - this.lastKill <= STREAK_WINDOW ? this.streak + 1 : 1;
      this.lastKill = clock;
      return { kind: 'kill', victim: v, streak: this.streak, first, revenge, ended: run >= ENDED_KILLS, squad };
    }
    return me !== null && killer !== undefined && assisted ? { kind: 'assist', victim: v } : null;
  }
}
