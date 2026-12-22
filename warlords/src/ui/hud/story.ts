// The hidden-role talk of a match in the HUD, kept in one place so hud.ts only forwards to it:
//  - 指认 / 担保 / 喊冤 (quickchat accuse / vouch / deny): the chat line, and a feed row when it
//    names you, concerns the Lord, or comes with a 密诏 / 遗言 behind it;
//  - 密诏 ('edict'): the public line, and the reader's private card (edict.ts);
//  - what a turned-over role card means (deathNews: 「还剩 2 名反贼」);
//  - 「眼下该做什么」 under the role chip (objective.ts);
//  - the fallen player's 遗言 and 押宝 (will.ts);
//  - what the T wheel names: the hero under the crosshair, who accused you.
import type { EntityId, GameEvent, GameMode, PublicPlayerView, RoleId } from '../../core/types';
import { VF_OPENED } from '../../core/types';
import { HERO_BY_ID, ROLE_BY_ID } from '../../data';
import type { ViewSource } from '../../render/view';
import { displayName } from '../../game/names';
import { h } from '../dom';
import { getLang, heroName, tx } from '../i18n';
import type { PortraitCache } from '../widgets';
import { speechOf, speechText, whyTag, type Speech } from '../speech';
import { isSecretPlayer } from '../secret';
import { deathNews } from './roleTable';
import { objectiveFor, objectiveInput, objectiveMuted, type Objective } from './objective';
import { EdictCard } from './edict';
import { WillPanel, willTargets } from './will';
import type { Announcer, ChatBox, KillFeed } from './feed';
import type { HudFrame } from './types';

/** an accusation against you matters this long (s): the objective line, 喊冤 on the wheel */
export const ACCUSED_SECS = 12;
export const DENY_SECS = 25;
const RALLY_SECS = 14;
/** a dropped crate is worth a line this long after its call */
const DROP_SECS = 60;
/** …and still falling (not in the snapshot yet) this long */
const DROP_FALL_SECS = 14;
/** the hero under the crosshair a moment ago still counts (the thumb left the aim to open the wheel) */
const AIM_MEMORY = 1.2;

export interface StoryDeps {
  view(): ViewSource;
  mode(): GameMode | undefined;
  isTouch(): boolean;
  /** the unit under the crosshair right now */
  aimTarget(): EntityId | null;
  /** a quickchat id to the host */
  send(id: string): void;
  sfx(name: 'click' | 'confirm' | 'reveal' | 'flip'): void;
  portraits: PortraitCache | null;
  feed: KillFeed;
  chat: ChatBox;
  announcer: Announcer;
}

/** A hero the T wheel can name. */
export interface WheelHero {
  seat: number;
  entityId: EntityId;
  heroId: string;
}

export interface WheelContext {
  /** the living hero under the crosshair (null: nobody — the wheel lists everyone instead) */
  aim: WheelHero | null;
  /** who called you a rebel a moment ago */
  accuser: WheelHero | null;
  /** everybody a line can name, by seat */
  heroes: readonly WheelHero[];
}

export const EMPTY_WHEEL: WheelContext = { aim: null, accuser: null, heroes: [] };

/** Does this line deserve a feed row (beyond chat and the bubble)? 'me': it accuses / vouches for you. */
export function speechWeight(s: Speech, me: EntityId | null, crown: (id: EntityId) => boolean): 'me' | 'lord' | 'big' | null {
  if (s.target !== undefined && s.target === me) return s.kind === 'deny' ? null : 'me';
  if (s.kind === 'deny') return null;
  if (crown(s.who) || (s.target !== undefined && crown(s.target))) return 'lord';
  // (a claim of proof, a dying man's word)
  return s.why === 'edict' || s.why === 'will' ? 'big' : null;
}

export class StoryHud {
  readonly edict: EdictCard;
  readonly will: WillPanel;
  private readonly drops = new Map<EntityId, number>();
  private accusedAt = -1e9;
  private accuser: EntityId | null = null;
  private rallyAt = -1e9;
  private aim: { id: EntityId; at: number } | null = null;
  private lastObjective = -1;
  objective: Objective | null = null;

  constructor(private readonly deps: StoryDeps) {
    this.edict = new EdictCard(deps.portraits);
    this.will = new WillPanel({ match: () => deps.view(), send: (id) => deps.send(id), sfx: (n) => deps.sfx(n) }, deps.portraits);
  }

  // ── events ────────────────────────────────────────────────────────────────

  /** true: the event is fully handled here (hud.ts goes on to the next one). */
  onEvent(ev: GameEvent, now: number): boolean {
    switch (ev.t) {
      case 'quickchat': {
        if (ev.id === 'followMe' && ev.who !== this.deps.view().localId() && !this.lordSideCaller(ev.who)) this.rallyAt = now;
        const s = speechOf(ev, (id) => this.heroOf(id));
        // (a host of another build echoes `accuse:3` without a name: nothing anyone could read)
        if (!s) return /^(accuse|vouch|deny)\b/.test(ev.id);
        this.onSpeech(s, now);
        return true;
      }
      case 'edict':
        this.onEdict(ev, now);
        return true;
      case 'death':
        this.onDeath(ev, now);
        return false;
      case 'revived':
        if (ev.recall && ev.target === this.deps.view().localId()) this.will.state.reset();
        return false;
      case 'airdrop':
        this.drops.set(ev.id, now);
        return false;
      case 'sfx':
        if (ev.name === 'abilityDenied' && ev.ability === undefined && this.deps.view().local()?.dead) this.will.state.refused(this.deps.view().elapsed());
        return false;
      default:
        return false;
    }
  }

  private onSpeech(s: Speech, now: number): void {
    const lang = getLang();
    const me = this.deps.view().localId();
    this.deps.chat.add({ from: this.speaker(s.who), text: speechText(s, lang), kind: s.kind }, now);
    if (s.kind === 'accuse' && s.target === me && s.who !== me) {
      this.accusedAt = now;
      this.accuser = s.who;
      this.lastObjective = -1;
      this.deps.sfx('flip');
    }
    // answered: the alarm is off
    if (s.kind === 'deny' && s.who === me) {
      this.accusedAt = -1e9;
      this.accuser = null;
      this.lastObjective = -1;
    }
    const weight = speechWeight(s, me, (id) => this.isCrown(id));
    if (weight) this.deps.feed.pushRow(this.speechRow(s, me, weight), now + (weight === 'me' ? 11 : 8));
  }

  /** 「关羽 指认 你 是反贼 · 打主公」 */
  private speechRow(s: Speech, me: EntityId | null, weight: string): HTMLElement {
    const lang = getLang();
    const you = s.target === me;
    const name = heroName(s.targetHero) || '?';
    const target = you ? tx('你', 'you') : name;
    const bad = s.kind === 'accuse';
    const why = whyTag(s.why, lang);
    return h('div', { class: `kf say ${s.kind} w-${weight}` },
      h('span', { class: 'who k' }, s.who === me ? tx('你', 'You') : heroName(this.heroOf(s.who)) || '?'),
      h('span', { class: 'verb word' }, bad ? tx('指认', s.who === me ? 'accuse' : 'accuses') : tx('担保', s.who === me ? 'vouch for' : 'vouches for')),
      h('span', { class: `who v${you ? ' you' : ''}` }, target),
      h('span', { class: 'say-as' }, bad ? tx('是反贼', 'of being a Rebel') : tx('是忠臣', 'as loyal')),
      why ? h('span', { class: 'say-why' }, why) : null,
    );
  }

  private onEdict(ev: Extract<GameEvent, { t: 'edict' }>, now: number): void {
    const me = this.deps.view().localId();
    if (ev.who === me) {
      // (the reader's own copy says it all; the public one is for the others)
      if (ev.role === undefined) return;
      this.edict.show(this.heroOf(ev.target), ev.role, now, this.deps.isTouch());
      this.deps.sfx('reveal');
      this.lastObjective = -1;
      return;
    }
    const you = ev.target === me;
    const who = heroName(this.heroOf(ev.who)) || '?';
    const target = heroName(this.heroOf(ev.target)) || '?';
    const text = you
      ? tx('{who} 用密诏查了你的身份！', '{who} read your role with an edict!', { who })
      : tx('{who} 用密诏查了 {target} 的身份', '{who} read the role of {target} with an edict', { who, target });
    this.deps.chat.add({ from: '', text, kind: 'edict' }, now);
    this.deps.feed.pushRow(h('div', { class: `kf say edict${you ? ' w-me' : ''}` }, h('span', { class: 'verb mi' }, '诏'), h('span', { class: 'say-as' }, text)), now + (you ? 11 : 8));
  }

  private onDeath(ev: Extract<GameEvent, { t: 'death' }>, now: number): void {
    if (ev.kind !== 'hero') return;
    const view = this.deps.view();
    const me = view.localId();
    if (ev.target === me) {
      this.will.state.died(view.elapsed());
      this.edict.hide();
      return;
    }
    const def = HERO_BY_ID[ev.heroId ?? this.heroOf(ev.target) ?? ''];
    const role = ev.role ? ROLE_BY_ID[ev.role] : undefined;
    if (!ev.role || !def || !role) return;
    const players = view.players();
    const n = deathNews(ev.role, { zh: def.nameZh, en: def.nameEn }, { zh: role.nameZh, en: role.nameEn }, { players, mode: this.deps.mode(), secret: this.secrets(players, me) }, ev.target);
    if (n) this.deps.announcer.push(tx(n.zh, n.en), n.big ? 'big' : 'info', tx(n.subZh, n.subEn) || undefined, now);
  }

  /** Roles only this player knows (his own included): a public count must not use them. */
  private secrets(players: readonly PublicPlayerView[], me: EntityId | null): Set<EntityId> {
    const view = this.deps.view();
    const s = new Set<EntityId>();
    for (const p of players) if ((p.entityId === me && p.alive && p.role !== 'lord') || isSecretPlayer(p, view.get(p.entityId), me)) s.add(p.entityId);
    return s;
  }

  // ── per frame ─────────────────────────────────────────────────────────────

  update(f: HudFrame): void {
    this.edict.update(f.now);
    const id = f.me && !f.me.dead ? this.deps.aimTarget() : null;
    if (id !== null && f.players.some((p) => p.entityId === id)) this.aim = { id, at: f.now };
    this.will.update(!!f.me?.dead, f.players, f.me?.entityId ?? null, f.elapsed, f.lang);
    // twice a second is plenty (an accusation / a 密诏 asks again at once)
    if (f.now - this.lastObjective < 0.5 && this.lastObjective >= 0) return;
    this.lastObjective = f.now;
    const inp = objectiveMuted(f)
      ? null
      : objectiveInput(f, {
          mode: this.deps.mode(),
          drop: this.dropOpen(f),
          accused: f.now - this.accusedAt < ACCUSED_SECS,
          rally: f.now - this.rallyAt < RALLY_SECS,
          bountyName: (t) => {
            const d = HERO_BY_ID[this.heroOf(t) ?? ''];
            return d ? { zh: d.nameZh, en: d.nameEn } : undefined;
          },
        });
    this.objective = inp ? objectiveFor(inp) : null;
  }

  /** An announced airdrop nobody has opened yet, as far as this player's snapshot shows. */
  private dropOpen(f: HudFrame): boolean {
    for (const [id, at] of this.drops) {
      const age = f.now - at;
      const e = age < DROP_SECS ? f.ents.find((x) => x.id === id) : undefined;
      if (age >= DROP_SECS || (e ? (e.flags & VF_OPENED) !== 0 : age > DROP_FALL_SECS)) this.drops.delete(id);
    }
    return this.drops.size > 0;
  }

  // ── the wheel ─────────────────────────────────────────────────────────────

  /** Who the T wheel names right now (asked when it opens). */
  wheelContext(now: number): WheelContext {
    const view = this.deps.view();
    const me = view.localId();
    const row = (p: PublicPlayerView): WheelHero => ({ seat: p.seat, entityId: p.entityId, heroId: p.heroId });
    // (nobody needs to be told who the Lord is)
    const heroes = willTargets(view.players(), me).map(row);
    const accuser = now - this.accusedAt < DENY_SECS && this.accuser !== null ? this.player(this.accuser) : undefined;
    return {
      heroes,
      aim: (this.aim && now - this.aim.at < AIM_MEMORY && heroes.find((x) => x.entityId === this.aim?.id)) || null,
      accuser: accuser?.alive ? row(accuser) : null,
    };
  }

  relabel(): void {
    this.will.relabel();
    this.lastObjective = -1;
  }

  // ── names ─────────────────────────────────────────────────────────────────

  private player(id: EntityId): PublicPlayerView | undefined {
    return this.deps.view().players().find((p) => p.entityId === id);
  }

  private heroOf(id: EntityId): string | undefined {
    return this.player(id)?.heroId;
  }

  /** 「跟我来」 from the Lord, or from someone who passes for (or is known as) his man, is no push. */
  private lordSideCaller(id: EntityId): boolean {
    const p = this.player(id);
    return this.isCrown(id) || p?.role === 'loyalist' || (p?.role === undefined && p?.claim === 'loyalist');
  }

  /** The crown everybody sees. */
  private isCrown(id: EntityId): boolean {
    const r: RoleId | undefined = this.player(id)?.role;
    return r === 'lord' || r === 'double';
  }

  /** "hero·player" like every chat line. */
  private speaker(id: EntityId): string {
    const p = this.player(id);
    return p ? `${heroName(p.heroId)}·${displayName(p.name, getLang())}` : '?';
  }
}
