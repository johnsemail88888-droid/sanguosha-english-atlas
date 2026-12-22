// What a fallen player can still do: 遗言 — name one living hero (指认 / 担保) within WILL_SECS of
// his death, once — then a small 押宝 (who wins?). One panel, moved between the death card and the
// spectate panel (whichever is on screen). WillState is the pure part (unit-tested).
import type { EntityId, PublicPlayerView } from '../../core/types';
import { h, setClass, setText } from '../dom';
import { heroName, tx } from '../i18n';
import type { PortraitCache } from '../widgets';
import { BET_LABEL, BET_SIDES, betOf, placeBet, type BetSide } from './bet';

/** sim/world.ts WILL_TIME (a test keeps them equal; the host adds a moment for the trip) */
export const WILL_SECS = 40;

export type WillAct = 'accuse' | 'vouch';
/** 'open': he may speak; 'said': he did; 'late': the time ran out unused; 'none': not dead / not known when he died */
export type WillPhase = 'none' | 'open' | 'said' | 'late';

export class WillState {
  /** match clock of the death (null: alive, or it was not seen — a rejoin) */
  private diedAt: number | null = null;
  private saidAt: number | null = null;
  act: WillAct | null = null;
  target: EntityId | null = null;

  died(elapsed: number): void {
    this.diedAt = elapsed;
    this.saidAt = null;
    this.act = null;
    this.target = null;
  }

  /** back in the fight (招魂) */
  reset(): void {
    this.diedAt = null;
    this.saidAt = null;
    this.act = null;
    this.target = null;
  }

  say(act: WillAct, target: EntityId, elapsed: number): boolean {
    if (this.phase(elapsed) !== 'open') return false;
    this.saidAt = elapsed;
    this.act = act;
    this.target = target;
    return true;
  }

  /** the host refused it (the hero he named fell meanwhile): he may try again */
  refused(elapsed: number): void {
    if (this.saidAt !== null && elapsed - this.saidAt < 3) {
      this.saidAt = null;
      this.act = null;
      this.target = null;
    }
  }

  phase(elapsed: number): WillPhase {
    if (this.diedAt === null) return 'none';
    if (this.saidAt !== null) return 'said';
    return elapsed - this.diedAt < WILL_SECS ? 'open' : 'late';
  }

  /** whole seconds left to speak */
  left(elapsed: number): number {
    return this.diedAt === null ? 0 : Math.max(0, Math.ceil(WILL_SECS - (elapsed - this.diedAt)));
  }
}

/** Heroes a last word can name: alive, not you, not a crown (everybody knows the lord — unless there are two). */
export function willTargets(players: readonly PublicPlayerView[], me: EntityId | null): PublicPlayerView[] {
  const crowns = players.filter((p) => p.role === 'lord' || p.role === 'double').length;
  return players.filter((p) => p.alive && p.entityId !== me && !(crowns < 2 && p.role === 'lord')).sort((a, b) => a.seat - b.seat);
}

export interface WillDeps {
  /** the match (keys the 押宝) */
  match(): object;
  /** `accuse:SEAT` / `vouch:SEAT` to the host */
  send(id: string): void;
  sfx(name: 'click' | 'confirm'): void;
}

export class WillPanel {
  readonly el: HTMLElement;
  readonly state = new WillState();
  private readonly willBox: HTMLElement;
  private readonly betBox: HTMLElement;
  private readonly secs: HTMLElement;
  private pick: EntityId | null = null;
  private key = '';
  private elapsed = 0;

  constructor(
    private readonly deps: WillDeps,
    private readonly portraits: PortraitCache | null,
  ) {
    this.willBox = h('div', { class: 'wl-will' });
    this.betBox = h('div', { class: 'wl-bet' });
    this.secs = h('span', { class: 'wl-secs' });
    this.el = h('div', { class: 'hud-will sg-hidden' }, this.willBox, this.betBox);
  }

  update(dead: boolean, players: readonly PublicPlayerView[], me: EntityId | null, elapsed: number, lang: string): void {
    this.elapsed = elapsed;
    setClass(this.el, 'sg-hidden', !dead);
    if (!dead) return;
    const phase = this.state.phase(elapsed);
    const targets = phase === 'open' ? willTargets(players, me) : [];
    if (this.pick !== null && !targets.some((p) => p.entityId === this.pick)) this.pick = null;
    if (phase === 'open') setText(this.secs, tx('{s} 秒', '{s} s', { s: this.state.left(elapsed) }));
    const bet = betOf(this.deps.match());
    const key = `${lang}|${phase}|${targets.map((p) => p.entityId).join(',')}|${this.pick ?? ''}|${bet ?? ''}`;
    if (key === this.key) return;
    this.key = key;
    this.renderWill(phase, targets, players);
    this.renderBet(phase, bet);
  }

  relabel(): void {
    this.key = '';
  }

  private renderWill(phase: WillPhase, targets: readonly PublicPlayerView[], players: readonly PublicPlayerView[]): void {
    setClass(this.willBox, 'sg-hidden', phase === 'none' || (phase === 'open' && !targets.length));
    if (phase === 'said') {
      const t = players.find((p) => p.entityId === this.state.target);
      const name = heroName(t?.heroId);
      this.willBox.replaceChildren(
        h('div', { class: 'wl-done' }, this.state.act === 'vouch' ? tx('遗言已出：你担保 {name} 是忠臣', 'Last words: you vouched for {name}', { name }) : tx('遗言已出：你指认 {name} 是反贼', 'Last words: you accused {name}', { name })),
      );
      return;
    }
    if (phase === 'late') {
      this.willBox.replaceChildren(h('div', { class: 'wl-done dim' }, tx('遗言时间已过', 'Too late for last words')));
      return;
    }
    if (phase !== 'open') return;
    const chips = targets.map((p) => {
      const face = this.portraits?.hasArt(p.heroId) ? this.portraits.avatar(p.heroId, 'wl-ava') : null;
      const on = p.entityId === this.pick;
      const b = h('button', { class: `wl-hero${on ? ' on' : ''}`, type: 'button', data: { seat: p.seat }, aria: { pressed: on } }, face, h('span', null, heroName(p.heroId)));
      b.addEventListener('click', (ev) => {
        ev.stopPropagation();
        this.pick = p.entityId;
        this.deps.sfx('click');
        this.key = '';
      });
      return b;
    });
    const target = targets.find((p) => p.entityId === this.pick);
    const act = (kind: WillAct, label: string): HTMLButtonElement => {
      const b = h('button', { class: `wl-act ${kind}`, type: 'button', disabled: !target }, label);
      b.addEventListener('click', (ev) => {
        ev.stopPropagation();
        if (!target || !this.state.say(kind, target.entityId, this.elapsed)) return;
        this.deps.send(`${kind}:${target.seat}`);
        this.deps.sfx('confirm');
        this.key = '';
      });
      return b;
    };
    this.willBox.replaceChildren(
      h('div', { class: 'wl-head' }, h('b', null, tx('遗言', 'Last words')), h('span', { class: 'wl-hint' }, tx('选一个人，还能说一句', 'Pick a hero: one line left')), this.secs),
      h('div', { class: 'wl-heroes' }, chips),
      h('div', { class: 'wl-acts' }, act('accuse', tx('指认是反贼', 'Accuse: a Rebel')), act('vouch', tx('担保是忠臣', 'Vouch: loyal'))),
    );
  }

  /** 押宝: after the last words (they come first while the clock runs). */
  private renderBet(phase: WillPhase, bet: BetSide | null): void {
    setClass(this.betBox, 'sg-hidden', phase === 'open');
    if (phase === 'open') return;
    if (bet) {
      this.betBox.replaceChildren(h('div', { class: 'wl-done' }, tx('押宝：你押{side}赢，终局见分晓', 'Your bet: {side}. Settled at the end', { side: tx(...BET_LABEL[bet]) })));
      return;
    }
    this.betBox.replaceChildren(
      h('b', null, tx('押宝：谁会赢？', 'Place a bet: who wins?')),
      h('div', { class: 'wl-sides' }, BET_SIDES.map((side) => {
        const b = h('button', { class: `wl-side ${side}`, type: 'button', data: { side } }, tx(...BET_LABEL[side]));
        b.addEventListener('click', (ev) => {
          ev.stopPropagation();
          placeBet(this.deps.match(), side);
          this.deps.sfx('confirm');
          this.key = '';
        });
        return b;
      })),
    );
  }
}
