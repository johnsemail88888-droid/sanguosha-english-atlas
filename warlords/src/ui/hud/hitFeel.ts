// Combat feel on the HUD: which marker, number, word, arc and stamp an event brings up for
// you. Decisions only — the widgets are aim.ts (the X), damageNumbers.ts, combat.ts (arcs,
// words, 斩 stamp); streaks, first blood, revenge and assists: game/killMoments.ts.
//  - your own hand marks the crosshair; your soldiers, turrets and summons only leave a small
//    number over their target
//  - a hit the target's shield took is blue, the one that breaks it bursts (破盾)
//  - a shot at you that your dodge / armor stopped says so beside the crosshair (闪！ / 格挡！)
import type { EntityId, GameEvent, Vec3, ViewEntity } from '../../core/types';
import { KillMoments, momentTags, type KillMoment, type KillTag } from '../../game/killMoments';
import type { ViewSource } from '../../render/view';
import { getLang, heroName, roleName, t, tx } from '../i18n';
import { hitDamageKind, type HitKind } from './aim';
import type { ArcHit, WordKind } from './combat';
import type { DamageKind } from './damageNumbers';
import { entityLabel } from './logic';

type HitEvent = Extract<GameEvent, { t: 'hit' }>;
type DeathEvent = Extract<GameEvent, { t: 'death' }>;

/** Words over your squad's targets (格挡, 免疫 …) show at most this often (s): a volley is one word. */
const SQUAD_WORD_EVERY = 1.5;

const TAG_TEXT: Readonly<Record<KillTag, readonly [zh: string, en: string]>> = {
  double: ['双杀', 'Double Kill'],
  triple: ['三杀', 'Triple Kill'],
  quad: ['四杀', 'Quad Kill'],
  rampage: ['无双', 'Unstoppable'],
  first: ['首杀', 'First Blood'],
  revenge: ['复仇', 'Revenge'],
  ended: ['终结', 'Shutdown'],
  assist: ['助攻', 'Assist'],
};

/** 「双杀 · 复仇」: the line under the kill stamp ('' for a plain kill). */
export function momentLine(m: KillMoment | null): string {
  return m
    ? momentTags(m)
        .map((k) => tx(...TAG_TEXT[k]))
        .join(' · ')
    : '';
}

/** The crosshair marker of a hit by your own hand (null: nothing landed). */
export function markerOf(ev: Pick<HitEvent, 'amount' | 'blocked' | 'broke' | 'head'>): HitKind | null {
  if (!(ev.amount > 0)) return null;
  if (ev.broke) return 'break';
  if (ev.blocked === 'shield') return 'shield';
  if (ev.blocked) return null;
  return ev.head ? 'head' : 'hit';
}

/** The widgets a combat event can reach. */
export interface FeelWidgets {
  /** read through a getter: a disposed HUD must not keep the match alive */
  view(): ViewSource;
  mark: { hit(kind: HitKind): void };
  numbers: {
    hit(target: EntityId, amount: number, kind: DamageKind, world: Vec3 | null, now: number, mine?: boolean): void;
    spawn(text: string, kind: DamageKind, world: Vec3 | null, now: number): void;
  };
  arcs: { add(src: Vec3, now: number, hit?: ArcHit): void };
  words: { show(kind: WordKind, now: number): void };
  stamp: { show(victim: string, heroId: string | undefined, line: string, tier: number, now: number): void; note(text: string, now: number): void };
}

export class HitFeel {
  private readonly moments = new KillMoments();
  private seeded = false;
  private squadWordAt = -Infinity;

  constructor(private readonly w: FeelWidgets) {}

  /** Every event, before the HUD's own handling of it. `now`: HUD time (s). */
  onEvent(ev: GameEvent, myId: EntityId | null, now: number): void {
    const view = this.w.view();
    if (!this.seeded) {
      // (at the very first event of any kind: before a first kill can be on the scoreboard)
      this.seeded = true;
      this.moments.seed(view.players());
    }
    if (ev.t !== 'hit' && ev.t !== 'downed' && ev.t !== 'revived' && ev.t !== 'death') return;
    const clock = view.elapsed();
    const bySquad = ev.t !== 'hit' && this.moments.bySquad(ev.target, clock);
    const moment = this.moments.push(ev, myId, clock, (id) => entityLabel(view, id, 'zh')?.kind === 'hero');
    if (myId === null) return;
    if (ev.t === 'hit') this.onHit(ev, view, myId, now);
    // (the X is about your own aim: a soldier's knock has the 击倒 stamp only)
    else if (ev.t === 'downed') {
      if (ev.src === myId && ev.target !== myId && !bySquad) this.w.mark.hit('down');
    } else if (ev.t === 'death') this.onDeath(ev, view, myId, moment, bySquad, now);
  }

  private onHit(ev: HitEvent, view: ViewSource, myId: EntityId, now: number): void {
    if (ev.target === myId) this.onHitMe(ev, view, myId, now);
    else if (ev.src === myId) this.onMyHit(ev, view.get(ev.target), now);
  }

  private onMyHit(ev: HitEvent, target: ViewEntity | undefined, now: number): void {
    // numbers float over the target's head (damageNumbers.ts puts them to its right), never on the aim point
    const at = target ? { x: target.x, y: target.y + 2.2, z: target.z } : ev.pos;
    const n = this.w.numbers;
    const own = !ev.squad;
    // (a knock / kill shows the whole shot, not just the HP that was left: ev.full)
    if (ev.amount > 0) n.hit(ev.target, ev.full ?? ev.amount, hitDamageKind(ev, own), at, now, own);
    else if (ev.blocked && own) {
      // a dodge / 八卦: grey 「闪」 (merged numbers per target: ./damageNumbers.ts)
      if (ev.blocked === 'dodge') n.hit(ev.target, 0, 'dodge', at, now, true);
      else n.spawn(t(`hud.blocked.${ev.blocked}`), 'blocked', at, now);
    } else if (ev.blocked && ev.blocked !== 'dodge' && now - this.squadWordAt >= SQUAD_WORD_EVERY) {
      // your volley does nothing to him (藤甲 …): worth one small word, not one per round
      this.squadWordAt = now;
      n.spawn(t(`hud.blocked.${ev.blocked}`), 'squad', at, now);
    }
    if (!own) return;
    const kind = markerOf(ev);
    if (kind) this.w.mark.hit(kind);
    if (kind === 'break') this.w.words.show('break', now);
  }

  private onHitMe(ev: HitEvent, view: ViewSource, myId: EntityId, now: number): void {
    if (ev.src === undefined || ev.src === myId) return;
    if (ev.amount > 0) {
      const src = view.get(ev.src);
      const maxHp = view.get(myId)?.maxHp ?? 0;
      if (src) this.w.arcs.add({ x: src.x, y: src.y, z: src.z }, now, { from: ev.src, amount: ev.amount, maxHp, head: !!ev.head });
    } else if (ev.blocked === 'dodge') this.w.words.show('dodge', now);
    else if (ev.blocked === 'armor') this.w.words.show('armor', now);
  }

  private onDeath(ev: DeathEvent, view: ViewSource, myId: EntityId, m: KillMoment | null, bySquad: boolean, now: number): void {
    if (ev.kind !== 'hero') {
      // a soldier / wild unit you felled yourself: a small red X
      if (ev.killer === myId && (ev.kind === 'troop' || ev.kind === 'npc' || ev.kind === 'turret') && !bySquad) this.w.mark.hit('unit');
      return;
    }
    if (!m) return;
    const heroId = ev.heroId ?? entityLabel(view, ev.target, getLang())?.heroId;
    const name = heroName(heroId);
    if (m.kind === 'assist') {
      this.w.stamp.note(`${momentLine(m)} ${name}`, now);
      return;
    }
    // 击杀 (a kill for good) — the amber 击倒 stamp only said he was down
    const label = `${tx('击杀 ', 'Eliminated ')}${name}${ev.role ? tx(`（${roleName(ev.role)}）`, ` (${roleName(ev.role)})`) : ''}`;
    this.w.stamp.show(label, heroId, momentLine(m), Math.min(5, m.streak), now);
    if (!bySquad) this.w.mark.hit('kill');
  }
}
