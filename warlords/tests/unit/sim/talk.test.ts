// 指认 / 担保 / 遗言 / 密诏 / 休整 / the recap: the rules behind the table talk, on the small test map.
import { describe, expect, it } from 'vitest';
import type { GameEvent, InputAction, RoleId } from '../../../src/core/types';
import { ACCUSE_CHAT, DENY_CHAT, emptyInput, VF_REVEALED, VOUCH_CHAT } from '../../../src/core/types';
import { rollAirdrop } from '../../../src/sim/loot';
import { openCrate } from '../../../src/sim/inventory';
import { REST_AFTER, REST_CAP, REST_RATE } from '../../../src/sim/rules';
import { claimIsLie } from '../../../src/sim/recap';
import type { World } from '../../../src/sim/world';
import { hero, makeWorld, place, stepN } from './helpers';

const ROLES: RoleId[] = ['lord', 'loyalist', 'rebel', 'rebel', 'traitor'];
const TPS = 30;

function table(roles = ROLES): World {
  const w = makeWorld(roles);
  roles.forEach((_, i) => place(w, hero(w, i), i * 14 - 28, 45));
  w.step();
  w.drainEvents();
  return w;
}

let seq = 1;
function act(w: World, seat: number, ...actions: InputAction[]): GameEvent[] {
  w.drainEvents();
  w.setInput(`p${seat}`, { ...emptyInput(seq++), actions });
  w.step();
  return w.drainEvents();
}
const spoken = (evs: GameEvent[]) => evs.filter((e) => e.t === 'quickchat');
const say = (w: World, seat: number, id: string, extra: Partial<Extract<InputAction, { a: 'quickchat' }>> = {}) => spoken(act(w, seat, { a: 'quickchat', id, ...extra }));

describe('指认 / 担保', () => {
  it('names a seat out loud, once every 6 s', () => {
    const w = table();
    expect(say(w, 1, `${ACCUSE_CHAT}:3`)).toEqual([expect.objectContaining({ who: hero(w, 1).id, id: ACCUSE_CHAT, target: hero(w, 3).id })]);
    expect(say(w, 1, `${VOUCH_CHAT}:2`)).toHaveLength(0);
    stepN(w, TPS * 6);
    expect(say(w, 1, `${VOUCH_CHAT}:2`)).toEqual([expect.objectContaining({ id: VOUCH_CHAT, target: hero(w, 2).id })]);
  });

  it('a player cannot forge a reason or a target through the action, nor name himself, a dead hero or an empty seat', () => {
    const w = table();
    // (nobody under the crosshair: the forged fields are ignored)
    w.setInput('p1', { ...emptyInput(seq++), pitch: 1.2 });
    w.step();
    w.drainEvents();
    w.setInput('p1', { ...emptyInput(seq++), pitch: 1.2, actions: [{ a: 'quickchat', id: ACCUSE_CHAT, target: hero(w, 3).id, why: 'edict' }] });
    w.step();
    expect(spoken(w.drainEvents())).toHaveLength(0);
    expect(say(w, 1, `${ACCUSE_CHAT}:1`)).toHaveLength(0);
    expect(say(w, 1, `${ACCUSE_CHAT}:9`)).toHaveLength(0);
    const line = say(w, 1, `${ACCUSE_CHAT}:3`, { why: 'edict' })[0];
    expect(line).toBeDefined();
    expect((line as { why?: string }).why).toBeUndefined();
    w.dealDamage({ targetId: hero(w, 4).id, amount: 1e4, type: 'true' });
    stepN(w, TPS * 40);
    expect(hero(w, 4).hero!.dead).toBe(true);
    expect(say(w, 1, `${ACCUSE_CHAT}:4`)).toHaveLength(0);
  });

  it('「冤枉！」 never waits for one’s own last accusation; a second accusation is refused out loud', () => {
    const w = table();
    say(w, 1, `${ACCUSE_CHAT}:3`);
    expect(say(w, 1, `${DENY_CHAT}:3`)).toEqual([expect.objectContaining({ id: DENY_CHAT, target: hero(w, 3).id })]);
    const evs = act(w, 1, { a: 'quickchat', id: `${ACCUSE_CHAT}:2` });
    expect(spoken(evs)).toHaveLength(0);
    expect(evs).toContainEqual(expect.objectContaining({ t: 'sfx', name: 'abilityDenied', reason: 'tooSoon', privateTo: hero(w, 1).id }));
  });

  it('a flood of claims is throttled and never fills the story', () => {
    const w = table();
    for (let i = 0; i < TPS * 60; i++) {
      w.setInput('p2', { ...emptyInput(seq++), actions: Array.from({ length: 12 }, (_, k) => ({ a: 'claim', role: k % 2 ? 'rebel' : 'loyalist' }) as InputAction) });
      w.step();
    }
    expect(w.drainEvents().filter((e) => e.t === 'claim').length).toBeLessThanOrEqual(61);
    say(w, 1, `${ACCUSE_CHAT}:2`);
    w.dealDamage({ targetId: hero(w, 0).id, sourceId: hero(w, 2).id, amount: 1e4, type: 'true' });
    for (let i = 0; i < TPS * 60 && !w.result(); i++) w.step();
    const m = w.result()!.recap!.moments;
    expect(m.filter((x) => x.k === 'claim').length).toBeLessThanOrEqual(40);
    expect(m.some((x) => x.k === 'accuse' && x.who === hero(w, 1).id)).toBe(true);
  });

  it('遗言: a dead hero names one hero, once, within 40 s — and says nothing else', () => {
    const w = table();
    const dead = hero(w, 3);
    w.dealDamage({ targetId: dead.id, amount: 1e4, type: 'true' });
    for (let i = 0; i < TPS * 60 && !dead.hero!.dead; i++) w.step();
    expect(dead.hero!.dead).toBe(true);
    expect(say(w, 3, 'gather')).toHaveLength(0);
    expect(say(w, 3, `${DENY_CHAT}:1`)).toHaveLength(0);
    expect(say(w, 3, `${ACCUSE_CHAT}:1`)).toEqual([expect.objectContaining({ id: ACCUSE_CHAT, target: hero(w, 1).id, why: 'will' })]);
    stepN(w, TPS * 7);
    expect(say(w, 3, `${ACCUSE_CHAT}:2`)).toHaveLength(0);
    // too late
    const late = hero(w, 4);
    w.dealDamage({ targetId: late.id, amount: 1e4, type: 'true' });
    for (let i = 0; i < TPS * 60 && !late.hero!.dead; i++) w.step();
    stepN(w, TPS * 42);
    expect(say(w, 4, `${ACCUSE_CHAT}:2`)).toHaveLength(0);
  });
});

describe('密诏', () => {
  it('only the reader learns the role; everybody sees that he read it', () => {
    const w = table();
    const [me, spy] = [hero(w, 1), hero(w, 3)];
    w.readEdict(me, spy);
    const evs = w.drainEvents().filter((e) => e.t === 'edict');
    const pub = evs.filter((e) => e.privateTo === undefined);
    expect(pub).toHaveLength(1);
    expect(JSON.stringify(pub)).not.toContain('rebel');
    expect(evs.filter((e) => e.privateTo !== undefined)).toEqual([expect.objectContaining({ privateTo: me.id, role: 'rebel' })]);
    w.step();
    const seen = (pid: string) => w.snapshotFor(pid).ents.find((v) => v.id === spy.id)!;
    expect(seen('p1').role).toBe('rebel');
    expect(seen('p1').flags & VF_REVEALED).toBe(0);
    for (const pid of ['p0', 'p2', 'p4']) expect(seen(pid).role, pid).toBeUndefined();
    expect(spy.hero!.roleRevealed).toBe(false);
    // …and it is the reason he gives when he names him
    expect(say(w, 1, `${ACCUSE_CHAT}:3`)).toEqual([expect.objectContaining({ why: 'edict' })]);
  });

  it('every airdrop holds exactly one, and it goes to the hero who opened it — full hands or not', () => {
    const w = makeWorld(ROLES, { airdrops: true });
    ROLES.forEach((_, i) => place(w, hero(w, i), i * 14 - 28, 45));
    for (let i = 0; i < 20; i++) expect(rollAirdrop(w.rng).filter((r) => r.itemId === 'mizhao')).toHaveLength(1);
    const a = hero(w, 2);
    a.hero!.items = [{ id: 'sha', count: 1 }, { id: 'tao', count: 3 }, { id: 'shan', count: 1 }, { id: 'wuxie', count: 1 }];
    while (w.kindList('airdrop').length === 0) w.step();
    openCrate(w, w.kindList('airdrop')[0], a);
    expect(a.hero!.items.filter((s) => s?.id === 'mizhao')).toHaveLength(1);
    expect(a.hero!.items.some((s) => s?.id === 'tao')).toBe(true);
    // the card he laid down for it lies on the ground; no second 密诏 anywhere
    expect(w.kindList('loot').some((l) => l.loot!.itemId === 'mizhao')).toBe(false);
  });
});

describe('休整', () => {
  it('a wounded hero left alone climbs back to half his HP, no further; a hit restarts the clock', () => {
    const w = table();
    const e = hero(w, 2);
    w.dealDamage({ targetId: e.id, amount: e.maxHp * 0.8, type: 'true' });
    const low = e.hp;
    stepN(w, TPS * (REST_AFTER - 1));
    expect(e.hp).toBe(low);
    stepN(w, TPS * 6);
    expect(e.hp).toBeGreaterThan(low + REST_RATE * 4);
    const mid = e.hp;
    w.dealDamage({ targetId: e.id, amount: 5, type: 'true' });
    stepN(w, TPS * (REST_AFTER - 1));
    expect(e.hp).toBeLessThan(mid);
    stepN(w, TPS * 60);
    expect(e.hp).toBeCloseTo(e.maxHp * REST_CAP, 3);
  });
});

describe('战报', () => {
  it('knows a lie when the roles are on the table', () => {
    expect(claimIsLie('rebel', 'loyalist')).toBe(true);
    expect(claimIsLie('traitor', 'loyalist')).toBe(true);
    expect(claimIsLie('loyalist', 'loyalist')).toBe(false);
    expect(claimIsLie('double', 'loyalist')).toBe(false);
    expect(claimIsLie('lord', 'loyalist')).toBe(false); // (his crown is there for all to see)
  });

  it('the result tells the story: claims, accusations, 密诏, kills — lies marked — and nothing before the end', () => {
    const w = table();
    act(w, 2, { a: 'claim', role: 'loyalist' });
    say(w, 2, `${ACCUSE_CHAT}:1`); // a rebel frames the loyalist
    say(w, 1, `${ACCUSE_CHAT}:2`); // the loyalist is right about him
    w.readEdict(hero(w, 1), hero(w, 4));
    expect(w.result()).toBeNull();
    const lord = hero(w, 0);
    w.dealDamage({ targetId: lord.id, sourceId: hero(w, 2).id, amount: 1e4, type: 'true' });
    for (let i = 0; i < TPS * 60 && !w.result(); i++) w.step();
    const r = w.result()!;
    expect(r.winner).toBe('rebel');
    const m = r.recap!.moments;
    const [two, one] = [hero(w, 2).id, hero(w, 1).id];
    expect(m.find((x) => x.k === 'claim' && x.who === two)).toMatchObject({ role: 'loyalist', lie: true });
    expect(m.find((x) => x.k === 'accuse' && x.who === two)).toMatchObject({ on: one, lie: true });
    expect(m.find((x) => x.k === 'accuse' && x.who === one)?.lie).toBeUndefined();
    expect(m.find((x) => x.k === 'edict')).toMatchObject({ who: one, on: hero(w, 4).id, role: 'traitor' });
    expect(m.find((x) => x.k === 'kill')).toMatchObject({ on: lord.id });
    expect(r.recap!.heroes).toHaveLength(5);
    // small enough to send once at the end
    expect(JSON.stringify(r.recap).length).toBeLessThan(9000);
  });
});
