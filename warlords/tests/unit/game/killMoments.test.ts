// Kill moments (src/game/killMoments.ts): streaks, first blood, revenge, 终结, assists — from your
// own hits and public events, by time and not by batch (online 'death' comes ~0.1 s after 'hit').
import { beforeEach, describe, expect, it } from 'vitest';
import type { GameEvent } from '../../../src/core/types';
import { ASSIST_DAMAGE, ASSIST_WINDOW, KillMoments, STREAK_WINDOW, momentTags, type KillMoment } from '../../../src/game/killMoments';

const ME = 1;
const pos = { x: 0, y: 0, z: 0 };
const hit = (target: number, amount: number, o: Partial<Extract<GameEvent, { t: 'hit' }>> = {}): GameEvent => ({ t: 'hit', target, src: ME, amount, dtype: 'normal', pos, ...o });
const down = (target: number, src?: number): GameEvent => ({ t: 'downed', target, src });
const death = (target: number, killer?: number, kind: 'hero' | 'troop' = 'hero'): GameEvent => ({ t: 'death', target, killer, kind });

let k: KillMoments;
const push = (ev: GameEvent, at: number, isHero?: (id: number) => boolean): KillMoment | null => k.push(ev, ME, at, isHero);
const tags = (ev: GameEvent, at: number): string[] => {
  const m = push(ev, at);
  return m ? momentTags(m) : [];
};

beforeEach(() => {
  k = new KillMoments();
});

describe('streaks', () => {
  it('双杀 / 三杀 / 四杀 / 无双, each kill within the window of the one before', () => {
    push(death(90, 91), 0); // (first blood is someone else's)
    const step = STREAK_WINDOW - 1;
    expect(tags(death(2, ME), 10)).toEqual([]);
    expect(tags(death(3, ME), 10 + step)).toEqual(['double']);
    expect(tags(death(4, ME), 10 + step * 2)).toEqual(['triple']);
    expect(tags(death(5, ME), 10 + step * 3)).toEqual(['quad']);
    expect(tags(death(6, ME), 10 + step * 4)).toEqual(['rampage']);
    expect(tags(death(7, ME), 10 + step * 5)).toEqual(['rampage']);
  });

  it('two in one batch are a double; a late kill, your own death, soldiers and other people’s kills are not', () => {
    push(death(90, 91), 0);
    push(death(2, ME), 5);
    expect(tags(death(3, ME), 5)).toEqual(['double']);
    expect(push(death(4, ME), 5 + STREAK_WINDOW + 0.1)).toMatchObject({ streak: 1 });
    push(death(ME, 50), 20);
    expect(push(death(5, ME), 21)).toMatchObject({ streak: 1 });
    expect(push(death(200, ME, 'troop'), 22)).toBeNull();
    expect(push(death(6, 70), 22)).toBeNull();
    expect(push(death(7, ME), 23)).toMatchObject({ streak: 2 });
  });
});

describe('首杀 / 复仇 / 终结', () => {
  it('first blood goes to the first hero killed by a hero, once', () => {
    push(death(80), 1); // the circle
    push(death(81, 500), 2, (id) => id < 100); // a wild camp
    expect(tags(death(2, ME), 3)).toEqual(['first']);
    expect(tags(death(3, ME), 40)).toEqual([]);
  });

  it('a match already running: the public scoreboard says blood was drawn, and who is on a run', () => {
    k.seed([{ entityId: 2, alive: true, kills: 3 }, { entityId: 3, alive: true, kills: 0 }]);
    expect(tags(death(2, ME), 3)).toEqual(['ended']);
    k = new KillMoments();
    k.seed([{ entityId: 2, alive: true, kills: 0 }]);
    expect(tags(death(2, ME), 3)).toEqual(['first']);
  });

  it('revenge: whoever last downed or killed you, once; not a wild or self-inflicted knock', () => {
    push(death(90, 91), 0);
    push(down(ME, 2), 1);
    push(down(ME, 3), 5);
    expect(push(death(2, ME), 30)).toMatchObject({ revenge: false });
    expect(push(death(3, ME), 60)).toMatchObject({ revenge: true });
    push(death(ME, 4), 70); // killed, then called back (招魂)
    expect(push(death(4, ME), 90)).toMatchObject({ revenge: true });
    push(down(ME, ME), 100);
    push(down(ME), 101);
    expect(push(death(5, ME), 120)).toMatchObject({ revenge: false });
  });

  it('终结: the victim had two kills in this life; his run is public and dies with him', () => {
    push(death(10, 2), 0);
    push(death(11, 2), 5);
    expect(push(death(2, ME), 10)).toMatchObject({ ended: true });
    // called back and killed again: the run is over
    expect(push(death(2, ME), 60)).toMatchObject({ ended: false });
    push(death(12, 3), 70);
    expect(push(death(3, ME), 90)).toMatchObject({ ended: false });
  });

  it('at most two names on the line, the streak first', () => {
    const m: KillMoment = { kind: 'kill', victim: 2, streak: 3, first: true, revenge: true, ended: true, squad: false };
    expect(momentTags(m)).toEqual(['triple', 'first']);
  });
});

describe('助攻', () => {
  it('real damage by your own hand in the last seconds, and someone else’s kill', () => {
    push(hit(2, ASSIST_DAMAGE / 2), 10);
    push(hit(2, ASSIST_DAMAGE / 2), 11);
    expect(push(death(2, 7), 12)).toEqual({ kind: 'assist', victim: 2 });
    // a scratch, an old wound, your squad's work, the circle: none
    push(hit(3, ASSIST_DAMAGE - 1), 20);
    expect(push(death(3, 7), 20.1)).toBeNull();
    push(hit(4, 200), 20);
    expect(push(death(4, 7), 20 + ASSIST_WINDOW + 0.1)).toBeNull();
    push(hit(5, 200, { squad: true }), 40);
    expect(push(death(5, 7), 40.1)).toBeNull();
    push(hit(6, 200), 40);
    expect(push(death(6), 40.1)).toBeNull();
  });

  it('a long bleed-out does not cost you the assist; a revive does', () => {
    push(hit(2, 90), 10);
    push(down(2, 7), 11);
    expect(push(death(2, 7), 38)).toMatchObject({ kind: 'assist' });
    push(down(3, ME), 40); // you knocked him, someone else finished him
    expect(push(death(3, 7), 60)).toMatchObject({ kind: 'assist' });
    push(hit(4, 90), 70);
    push(down(4, 7), 71);
    push({ t: 'revived', target: 4 }, 75);
    expect(push(death(4, 7), 100)).toBeNull();
  });
});

describe('your hand or your squad’s', () => {
  it('goes by the last hit, also when the death arrives later (online)', () => {
    push(hit(2, 30), 10);
    push(hit(2, 30, { squad: true }), 10.2);
    expect(k.bySquad(2, 10.3)).toBe(true);
    expect(push(death(2, ME), 10.3)).toMatchObject({ kind: 'kill', squad: true });
    push(hit(3, 30, { squad: true }), 11);
    push(hit(3, 30), 11.1);
    expect(push(death(3, ME), 11.2)).toMatchObject({ squad: false });
    // he bled out long after the soldier's hit
    push(hit(4, 30, { squad: true }), 12);
    expect(push(death(4, ME), 30)).toMatchObject({ squad: false });
  });

  it('private events and a spectator without a hero tell nothing', () => {
    expect(k.push({ ...death(2, ME), privateTo: ME } as GameEvent, ME, 1)).toBeNull();
    expect(k.push(death(2, 3), null, 1)).toBeNull();
  });

  it('remembers a bounded number of targets', () => {
    for (let i = 0; i < 500; i++) push(hit(1000 + i, 50), i * 0.01);
    push(hit(2, 50), 6);
    expect(push(death(2, 7), 6.1)).toMatchObject({ kind: 'assist' });
    expect(push(death(1000, 7), 6.1)).toBeNull();
  });
});
