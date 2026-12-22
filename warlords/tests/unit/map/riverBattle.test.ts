// 演武场·水战: the map by its seed, its two sides, and a battle on it without roles, a zone or airdrops.
import { describe, expect, it } from 'vitest';
import { PLAYGROUND_SEED, terrainHeight } from '../../../src/core/map';
import { defaultSettings } from '../../../src/core/types';
import { HERO_BY_ID } from '../../../src/data';
import { dealOpen, openKingdom } from '../../../src/net/flow';
import { generateMap } from '../../../src/sim/map/generate';
import { createMatch, type World } from '../../../src/sim/world';

const battle = (over: Record<string, unknown> = {}) => {
  const d = dealOpen(8, [0]);
  const pool = { wu: ['zhouyu', 'huanggai', 'sunquan', 'ganning'], wei: ['caocao', 'xiahoudun', 'zhangliao', 'xuchu'] };
  const seats = d.roles.map((role, seat) => ({ seat, playerId: `p${seat}`, name: '', isBot: seat !== 0, role, heroId: pool[openKingdom(role)].shift() as string }));
  const warn: string[] = [];
  const w = createMatch({ settings: { ...defaultSettings(), playerCount: 8, open: true, mapSeed: PLAYGROUND_SEED, ...over }, seed: 4, seats }, { onWarn: (m) => warn.push(m) }) as World;
  return { w, warn };
};

describe('the map', () => {
  const map = generateMap(PLAYGROUND_SEED);
  it('is the river, the same every time, with a side on either bank', () => {
    expect(map.size).toBe(120);
    expect(generateMap(PLAYGROUND_SEED).colliders).toEqual(map.colliders);
    for (const [side, south] of [['lord', true], ['rebel', false]] as const) {
      expect(map.sides?.[side].length).toBe(8);
      for (const p of map.sides?.[side] ?? []) {
        expect(p.z > 14).toBe(south);
        expect(terrainHeight(map, p.x, p.z)).toBeGreaterThan(map.waterLevel);
      }
    }
  });
});

describe('dealOpen', () => {
  it('two even sides, the player at home, a bot for a lord', () => {
    const d = dealOpen(8, [3]);
    expect(d.roles.filter((r) => r === 'rebel').length).toBe(4);
    expect(openKingdom(d.roles[3])).toBe('wu');
    expect(d.lordSeat).not.toBe(3);
  });
});

describe('the battle', () => {
  it('runs with seven bots: they fight at once, nothing falls from the sky, no zone hurts', () => {
    const { w, warn } = battle();
    let hits = 0;
    for (let i = 0; i < 30 * 22; i++) {
      w.step();
      for (const e of w.drainEvents()) if (e.t === 'hit' && w.get(e.target)?.hero && e.src !== undefined && w.get(e.src)?.hero) hits++;
    }
    expect(warn).toEqual([]);
    expect(hits).toBeGreaterThan(2);
    expect(w.heroList().length).toBe(8);
    for (const h of w.heroList()) expect(HERO_BY_ID[h.hero!.heroId].kingdom).toBe(openKingdom(h.hero!.role));
    expect([...w.entities()].some((e) => (e.kind as string) === 'airdrop')).toBe(false);
  }, 60000);
  it('practice: the bots stand and wait', () => {
    const { w } = battle({ passive: true });
    let hurt = 0;
    for (let i = 0; i < 30 * 15; i++) {
      w.step();
      for (const e of w.drainEvents()) if (e.t === 'hit' && w.get(e.target)?.hero) hurt++;
    }
    expect(hurt).toBe(0);
    expect(w.result()).toBeNull();
  }, 60000);
});
