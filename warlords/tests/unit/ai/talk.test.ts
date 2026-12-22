// What the bots make of 指认 / 担保, and what they say themselves — on real rules, small test map.
import { describe, expect, it } from 'vitest';
import type { AccuseWhy, GameEvent, RoleId } from '../../../src/core/types';
import { ACCUSE_CHAT, DENY_CHAT, VOUCH_CHAT, emptyInput } from '../../../src/core/types';
import { HeroBot } from '../../../src/sim/ai/heroBot';
import type { World } from '../../../src/sim/world';
import { hero, makeWorld, place, stepN } from '../sim/helpers';

const ROLES: RoleId[] = ['lord', 'loyalist', 'loyalist', 'rebel', 'rebel', 'rebel', 'rebel', 'traitor'];

function setup(spySeat: number): { w: World; bot: HeroBot } {
  let bot: HeroBot | undefined;
  const w = makeWorld(ROLES, {
    heroes: ['caocao', 'guanyu', 'zhaoyun', 'lubu', 'machao', 'xuchu', 'ganning', 'huangzhong'],
    humans: ROLES.map((_, i) => i).filter((i) => i !== spySeat),
    botFactory: (seat, d, seed) => {
      const b = new HeroBot(seat, d, seed);
      if (seat === spySeat) bot = b;
      return b;
    },
  });
  ROLES.forEach((_, i) => place(w, hero(w, i), (i - 4) * 6, 40));
  w.step();
  return { w, bot: bot! };
}

let seq = 500;
/** a real spoken line (`why` as the sim would attach it) */
function line(w: World, from: number, id: string, seat: number, why?: AccuseWhy): void {
  if (why) w.emit({ t: 'quickchat', who: hero(w, from).id, id, target: hero(w, seat).id, why });
  else w.setInput(`p${from}`, { ...emptyInput(seq++), actions: [{ a: 'quickchat', id: `${id}:${seat}` }] });
  stepN(w, 20);
}

describe('hearsay', () => {
  it('the lord’s word against a stranger counts; a reason counts for more', () => {
    const plain = setup(1);
    const self = hero(plain.w, 1);
    const p0 = plain.bot.beliefs.rebelness(plain.w, self, hero(plain.w, 5));
    line(plain.w, 0, ACCUSE_CHAT, 5);
    const p1 = plain.bot.beliefs.rebelness(plain.w, self, hero(plain.w, 5));
    expect(p1).toBeGreaterThan(p0 + 0.03);
    const read = setup(1);
    line(read.w, 0, ACCUSE_CHAT, 5, 'edict');
    expect(read.bot.beliefs.rebelness(read.w, hero(read.w, 1), hero(read.w, 5))).toBeGreaterThan(p1);
  });

  it('a stranger who keeps telling the truth is not turned against, nor does repeating it add up', () => {
    // (the same minute without the repeats is the yardstick: the table's own doings move beliefs too)
    const quiet = setup(1);
    line(quiet.w, 2, ACCUSE_CHAT, 5);
    stepN(quiet.w, 6 * (30 * 6 + 20));
    const { w, bot } = setup(1);
    const self = hero(w, 1);
    const [a0, s0] = [bot.beliefs.rebelness(w, self, hero(w, 5)), bot.beliefs.rebelness(w, self, hero(w, 2))];
    line(w, 2, ACCUSE_CHAT, 5);
    for (let i = 0; i < 6; i++) {
      stepN(w, 30 * 6);
      line(w, 2, ACCUSE_CHAT, 5);
    }
    expect(bot.beliefs.rebelness(w, self, hero(w, 5))).toBeGreaterThan(a0 - 0.03);
    expect(bot.beliefs.rebelness(w, self, hero(w, 5))).toBeCloseTo(quiet.bot.beliefs.rebelness(quiet.w, hero(quiet.w, 1), hero(quiet.w, 5)), 1);
    expect(bot.beliefs.rebelness(w, self, hero(w, 2))).toBeLessThan(s0 + 0.06);
  });

  it('an admitted rebel’s word counts the other way round, a stranger’s hardly at all', () => {
    const { w, bot } = setup(1);
    const self = hero(w, 1);
    const before = bot.beliefs.rebelness(w, self, hero(w, 7));
    line(w, 5, ACCUSE_CHAT, 7);
    expect(Math.abs(bot.beliefs.rebelness(w, self, hero(w, 7)) - before)).toBeLessThan(0.12);
    hero(w, 3).hero!.roleRevealed = true;
    stepN(w, 5);
    const l0 = bot.beliefs.lordSideness(w, self, hero(w, 2));
    line(w, 3, ACCUSE_CHAT, 2);
    expect(bot.beliefs.lordSideness(w, self, hero(w, 2))).toBeGreaterThan(l0);
  });

  it('担保 from the lord makes a hero look loyal', () => {
    const { w, bot } = setup(1);
    const self = hero(w, 1);
    const l0 = bot.beliefs.lordSideness(w, self, hero(w, 2));
    line(w, 0, VOUCH_CHAT, 2);
    expect(bot.beliefs.lordSideness(w, self, hero(w, 2))).toBeGreaterThan(l0 + 0.03);
  });
});

describe('a bot speaks for itself', () => {
  it('accused, a loyal bot answers 「冤枉！」 within a few seconds', () => {
    const { w } = setup(1);
    const heard: GameEvent[] = [];
    w.setInput('p5', { ...emptyInput(seq++), actions: [{ a: 'quickchat', id: `${ACCUSE_CHAT}:1` }] });
    for (let i = 0; i < 30 * 6; i++) {
      w.step();
      heard.push(...w.drainEvents());
    }
    expect(heard.filter((e) => e.t === 'quickchat' && e.who === hero(w, 1).id && e.id === DENY_CHAT)).toHaveLength(1);
  });

  it('a loyal bot that sees somebody shoot the lord says who, and why', () => {
    const { w } = setup(1);
    const heard: GameEvent[] = [];
    w.tick = 60 * 30; // (nobody points fingers in the first 45 s)
    w.time = 60;
    for (let i = 0; i < 30 * 12; i++) {
      if (i < 200 && i % 20 === 0) w.dealDamage({ targetId: hero(w, 0).id, sourceId: hero(w, 5).id, amount: 15, type: 'normal', weaponId: 'pistol' });
      w.step();
      heard.push(...w.drainEvents());
    }
    const lines = heard.filter((e) => e.t === 'quickchat' && e.who === hero(w, 1).id && e.id === ACCUSE_CHAT);
    expect(lines).toEqual([expect.objectContaining({ target: hero(w, 5).id, why: 'hitLord' })]);
  });

  it('in the first four minutes a bot leaves a downed stranger to crawl away', () => {
    for (const [at, dies] of [[60, false], [260, true]] as const) {
      const { w, bot } = setup(3);
      ROLES.forEach((_, i) => i !== 3 && i !== 7 && place(w, hero(w, i), -45, -40 + i * 3));
      place(w, hero(w, 3), 0, 25);
      place(w, hero(w, 7), 0, 18);
      w.tick = at * 30;
      w.time = at;
      w.step();
      w.dealDamage({ targetId: hero(w, 7).id, amount: 1e4, type: 'true' });
      stepN(w, 2);
      expect(bot.spares(hero(w, 7)), `${at} s`).toBe(!dies);
    }
  });
});
