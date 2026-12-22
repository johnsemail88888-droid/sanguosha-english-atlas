// 明阵营 on the HUD (演武场·水战), and what the river's things say there: F prompts, elements in the feed, ear marks.
import { describe, expect, it } from 'vitest';
import type { MapThing } from '../../../src/core/map';
import type { GameEvent, PrivateHeroView, PublicPlayerView, ViewEntity } from '../../../src/core/types';
import { VF_DEAD } from '../../../src/core/types';
import { HEROES } from '../../../src/data/heroes';
import { featherColor } from '../../../src/data/feathers';
import { OPEN_TIME } from '../../../src/sim/openTimes';
import { earOf } from '../../../src/ui/hud/earMarks';
import { arrowText, elementLine, elementText, elementTip } from '../../../src/ui/hud/elementCause';
import { deriveInteract } from '../../../src/ui/hud/logic';
import { OpenScore, deckUnder, openLeft, openObjective } from '../../../src/ui/hud/openBattle';

const death = (role: string): GameEvent => ({ t: 'death', target: 1, kind: 'hero', role }) as unknown as GameEvent;

describe('score', () => {
  it('a fall counts for the other side, whoever did it', () => {
    const s = new OpenScore();
    s.onEvent(death('rebel'));
    s.onEvent(death('rebel'));
    s.onEvent(death('lord'));
    s.onEvent({ t: 'death', target: 2, kind: 'troop' } as unknown as GameEvent);
    expect(s.n).toEqual({ wu: 2, wei: 1 });
  });
  it('who joins late starts from what the players have', () => {
    const s = new OpenScore();
    s.prime([{ role: 'lord', kills: 3 }, { role: 'loyalist', kills: 1 }, { role: 'rebel', kills: 2 }] as unknown as PublicPlayerView[]);
    s.prime([{ role: 'lord', kills: 9 }] as unknown as PublicPlayerView[]);
    expect(s.n).toEqual({ wu: 4, wei: 2 });
  });
  it('counts down to nothing', () => {
    expect(openLeft(0)).toBe(OPEN_TIME);
    expect(openLeft(OPEN_TIME + 5)).toBe(0);
  });
});

describe('one line at a time', () => {
  const now = { elapsed: 100, hp: 100, burning: false, deck: null, passive: false } as const;
  it('danger first', () => {
    expect(openObjective({ ...now, burning: true, deck: 'boat' }).key).toBe('deckFire');
    expect(openObjective({ ...now, burning: true }).key).toBe('burning');
    expect(openObjective({ ...now, elapsed: 5 }).key).toBe('first');
    expect(openObjective({ ...now, elapsed: OPEN_TIME - 20 }).key).toBe('last');
    expect(openObjective({ ...now, passive: true }).key).toBe('practice');
  });
  it('knows the deck under your feet, however it lies', () => {
    const boat = { id: 'b', type: 'boat', x: 10, y: 1, z: 5, rot: Math.PI / 2, sx: 12, sy: 2, sz: 5 } as MapThing;
    expect(deckUnder([boat], { x: 10, y: 1, z: 10 })?.id).toBe('b');
    expect(deckUnder([boat], { x: 15, y: 1, z: 5 })).toBeNull();
    expect(deckUnder([boat], { x: 10, y: -1, z: 5 })).toBeNull();
  });
});

describe('F at a thing', () => {
  const me = { entityId: 1, heroId: 'zhouyu', weapons: [], items: [], cooldowns: {}, dead: false, downed: false } as unknown as PrivateHeroView;
  const drum = { id: 'altar', type: 'altar', x: 0, y: 0, z: -3, rot: 0, sx: 3, sy: 1, sz: 3 } as MapThing;
  const ent = (flags = 0): ViewEntity => ({ id: 5, kind: 'thing', sub: 'altar', name: 'altar', x: 0, y: 0, z: -3, yaw: 0, pitch: 0, hp: 1, maxHp: 1, flags, shield: 0, speed: 0 }) as ViewEntity;
  const things = new Map([['altar', drum]]);
  it('offers the drum when you stand before it, not when it is gone or far', () => {
    expect(deriveInteract(me, { x: 0, y: 0, z: 0, yaw: 0 }, [ent()], things)?.kind).toBe('thing');
    expect(deriveInteract(me, { x: 0, y: 0, z: 9, yaw: 0 }, [ent()], things)).toBeNull();
    expect(deriveInteract(me, { x: 0, y: 0, z: 0, yaw: 0 }, [ent(VF_DEAD)], things)).toBeNull();
    expect(deriveInteract(me, { x: 0, y: 0, z: 0, yaw: 0 }, [ent()])).toBeNull();
  });
});

describe('deaths without a name on them', () => {
  it('says how, and what to do next time', () => {
    for (const c of ['fire', 'shock', 'fall', 'smoke'] as const) {
      expect(elementText(c, false).length).toBeGreaterThan(3);
      expect(elementText(c, true)).not.toBe(elementText(c, false));
      expect(elementLine(c).length).toBeGreaterThan(3);
      expect(elementTip(c).length).toBeGreaterThan(5);
    }
    expect(arrowText('X', true)).not.toBe(arrowText('X', false));
    expect(arrowText('X', false)).toContain('X');
  });
  it('marks the sounds you must not miss, and only those', () => {
    expect(earOf('windWarn')).toBe('drum');
    expect(earOf('creak')).toBe('rope');
    expect(earOf('shock')).toBe('thunder');
    expect(earOf('ignite')).toBeNull();
  });
});

it('every hero has feathers; neighbours in the roster never share a colour', () => {
  for (let i = 1; i < HEROES.length; i++) expect(featherColor(HEROES[i].id)).not.toBe(featherColor(HEROES[i - 1].id));
  const wu = ['sunquan', 'zhouyu', 'huanggai', 'ganning', 'caocao', 'xiahoudun', 'zhangliao', 'xuchu'].map(featherColor);
  expect(new Set(wu).size).toBeGreaterThan(5);
});
