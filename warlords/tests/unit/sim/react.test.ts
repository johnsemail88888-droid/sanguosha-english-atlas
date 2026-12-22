// The elements and the map's things (docs/REACTIONS.md), rule by rule, on the 演武场.
import { describe, expect, it } from 'vitest';
import type { MapData, MapThing } from '../../../src/core/map';
import type { Entity, GameEvent, RoleId, Snapshot, ViewEntity } from '../../../src/core/types';
import { BTN_INTERACT, BTN_FIRE, VF_BURNING, VF_DEAD, VF_OPENED, VF_WET, emptyInput } from '../../../src/core/types';
import { generateMap } from '../../../src/sim/map/generate';
import { buildNavGrid, findPath, forkNav, locateNode, rebuildNavAreas } from '../../../src/sim/map/nav';
import { buildCollisionWorld, groundAt } from '../../../src/sim/physics';
import { HeroBot } from '../../../src/sim/ai/heroBot';
import { fireEscape, fireReaches, heedElements } from '../../../src/sim/ai/elements';
import { hasLineOfSight } from '../../../src/sim/ai/perception';
import { MAX_BLAZES, MAX_CLOUDS, windFactors } from '../../../src/sim/react/materials';
import { playground, ALTAR, BOATS, RIVER_Z } from '../../../src/sim/react/playground';
import type { Reactions } from '../../../src/sim/react/reactions';
import { addThings, syncThingColliders } from '../../../src/sim/react/things';
import type { World } from '../../../src/sim/world';
import { StringTable, buildMatchStrings, decodeSnapshotMsg, encodeSnapshotMsg } from '../../../src/net/codec';
import { filterEventsFor } from '../../../src/net/eventFilter';
import { buildRecap } from '../../../src/sim/recap';
import { createWorld } from '../../../src/sim/world';
import { hero, makeInit, makeWorld, place, stepN } from './helpers';

const ROLES: RoleId[] = ['lord', 'rebel', 'loyalist', 'traitor', 'rebel'];
const S = 30; // ticks per second

interface Rig {
  w: World;
  r: Reactions;
  me: Entity;
  foe: Entity;
}

/** Five humans parked on the bare south bank, no squads; `me` = seat 1, `foe` = seat 0. */
function rig(edit?: (m: MapData) => void, squads = false): Rig {
  const map = playground();
  map.wind = { yaw: Math.PI / 2, speed: 6 }; // toward −x: the numbers below are easier to read
  edit?.(map);
  const w = createWorld(makeInit(ROLES, ['liubei', 'zhangfei', 'guanyu', 'sunquan', 'huangzhong'], {}, [0, 1, 2, 3, 4]), {
    map, ambient: false, zone: false, airdrops: false, squads, onWarn: () => {},
  });
  for (let i = 0; i < 5; i++) place(w, hero(w, i), 30 + i * 4, 51);
  w.drainEvents();
  return { w, r: w.react!, me: hero(w, 1), foe: hero(w, 0) };
}

const reacts = (w: World): Extract<GameEvent, { t: 'react' }>[] => w.drainEvents().filter((e): e is Extract<GameEvent, { t: 'react' }> => e.t === 'react');
const thing = (r: Reactions, id: string) => r.things.byId(id)!;
const view = (w: World, seat: number, id: string): ViewEntity | undefined => w.snapshotFor(`p${seat}`).ents.find((e) => e.kind === 'thing' && e.name === id);
const cell = (r: Reactions, x: number, z: number): number => r.cellAt(x, z);
/** a card's fire field, as 火攻 lays one */
const flame = (w: World, x: number, z: number, owner?: Entity, radius = 1.5, y?: number): Entity =>
  w.spawnHazard({ kind: 'fire', ownerId: owner?.id, pos: { x, y: y ?? w.groundHeight(x, z), z }, radius, duration: 3, tickEvery: 0.5, params: { damage: 5 }, dtype: 'fire' });
/** one shot straight at a thing, through the hero's real gun */
function shoot(w: World, e: Entity, at: { x: number; y: number; z: number }): void {
  const eye = w.eyePos(e);
  const yaw = Math.atan2(-(at.x - eye.x), -(at.z - eye.z));
  const pitch = Math.atan2(at.y - eye.y, Math.hypot(at.x - eye.x, at.z - eye.z));
  const seq = (w.tick + 1) * 2;
  w.setInput(e.hero!.playerId, { ...emptyInput(seq), yaw, pitch, buttons: BTN_FIRE, aimPoint: { ...at } });
  w.step();
  w.setInput(e.hero!.playerId, { ...emptyInput(seq + 1), yaw, pitch });
}
/** press F (and keep it down) for `seconds` */
function holdF(w: World, e: Entity, seconds: number, yaw = e.yaw): void {
  const n = Math.ceil(seconds * S);
  for (let i = 0; i <= n; i++) {
    w.setInput(e.hero!.playerId, { ...emptyInput(w.tick * 2 + 2), yaw, buttons: BTN_INTERACT, actions: i === 0 ? [{ a: 'interact' }] : [] });
    w.step();
  }
  w.setInput(e.hero!.playerId, { ...emptyInput(w.tick * 2 + 2), yaw });
}
/** one shot at the middle of a chain, as hard as wanted */
function cut(r: Reactions, id: string, damage = 150, src?: number): void {
  const p = thing(r, id).map;
  r.things.shot({ x: p.x, y: p.y + 0.1, z: p.z + 10 }, { x: 0, y: 0, z: -1 }, 20, null, damage, 'normal', src);
}
const burntCells = (r: Reactions): number[] => Array.from({ length: r.n * r.n }, (_, i) => i).filter((i) => r.isBurnt(i));

describe('things as entities', () => {
  it('a map without ground, things or wind has no reactions at all', () => {
    const w = makeWorld(['lord', 'rebel', 'loyalist', 'traitor', 'rebel']);
    expect(w.react).toBeNull();
    expect([...w.entities()].some((e) => e.kind === 'thing')).toBe(false);
  });

  it('every thing and the wind are in the snapshot, with their type, hp and turn', () => {
    const { w, r } = rig();
    const boat = view(w, 0, 'boat-3')!;
    expect(boat).toMatchObject({ sub: 'boat', x: BOATS[2], z: RIVER_Z, hp: 100, maxHp: 100 });
    expect(boat.flags & (VF_DEAD | VF_BURNING | VF_OPENED | VF_WET)).toBe(0);
    expect(view(w, 0, 'bridge')!.yaw).toBeCloseTo(Math.PI / 2, 2);
    expect(view(w, 0, 'wind')).toMatchObject({ sub: 'wind', speed: 6 });
    expect(r.things.list).toHaveLength(w.map.things!.length);
  });

  it('far things are left out until they change; the wind always comes', () => {
    const { w, r, foe } = rig();
    place(w, foe, 52, 52);
    w.step();
    expect(view(w, 0, 'lantern-1')).toBeUndefined();
    expect(view(w, 0, 'wind')).toBeDefined();
    r.things.heat(thing(r, 'banner-1'), 9, undefined);
    w.step();
    expect(view(w, 0, 'banner-1')!.flags & VF_BURNING).toBeTruthy();
  });

  it('nobody else trips over them: a plain area query returns no things', () => {
    const { w } = rig();
    expect(w.queryRadius({ x: -6, y: 1, z: RIVER_Z }, 30).some((e) => e.kind === 'thing')).toBe(false);
  });
});

describe('fire on the ground', () => {
  it('kindles for 0.6 s without hurting, then burns', () => {
    const { w, r, foe } = rig();
    place(w, foe, -10.5, -40.5);
    r.heatCell(cell(r, -10.5, -40.5), 5, undefined);
    stepN(w, 6);
    const field = [...w.entities()].find((e) => e.hazard?.kind === 'kindle')!;
    expect(field).toBeDefined();
    const hp = foe.hp;
    stepN(w, 14);
    expect(foe.hp).toBe(hp);
    stepN(w, 20);
    const blaze = [...w.entities()].find((e) => e.hazard?.kind === 'blaze')!;
    expect(blaze.maxHp).toBe(10);
    expect(foe.hp).toBeLessThan(hp);
  });

  it('runs about 25 m with the wind, far less across it and against it, then dies and never relights', () => {
    const { w, r } = rig((m) => {
      m.things = [];
      m.ground!.mat.fill(2); // dry grass everywhere
    });
    const from = cell(r, 4.5, -40.5);
    r.heatCell(from, 5, undefined);
    stepN(w, 30 * S);
    expect(r.burningCells).toBe(0);
    const xs = burntCells(r).map((i) => r.cx(i) - 4.5);
    const zs = burntCells(r).map((i) => r.cz(i) + 40.5);
    // the wind blows toward −x
    expect(-Math.min(...xs)).toBeGreaterThanOrEqual(21);
    expect(-Math.min(...xs)).toBeLessThanOrEqual(25);
    expect(Math.max(...xs)).toBeLessThanOrEqual(6);
    expect(Math.max(...zs)).toBeLessThanOrEqual(12);
    const n = burntCells(r).length;
    r.heatCell(from, 50, undefined);
    stepN(w, 3 * S);
    expect(burntCells(r)).toHaveLength(n);
  });

  it('without wind it stays a small round fire', () => {
    expect(windFactors(1, 0)).toEqual(windFactors(-1, 0));
    expect(windFactors(1, 6).cost).toBe(1);
    expect(windFactors(-1, 6).cost).toBeGreaterThan(windFactors(0, 6).cost);
  });

  it('stops at a six metre path', () => {
    const { w, r } = rig((m) => (m.wind = { yaw: -Math.PI / 2, speed: 10 })); // toward +x
    r.heatCell(cell(r, 10, -40), 5, undefined);
    stepN(w, 25 * S);
    expect(burntCells(r).some((i) => r.cx(i) > 14)).toBe(true);
    expect(burntCells(r).every((i) => r.cx(i) < 22)).toBe(true);
  });

  it('never more than 48 patches and 12 clouds at once', () => {
    const { w, r } = rig((m) => m.ground!.mat.fill(3)); // reeds: they smoke
    let cells = 0;
    let clouds = 0;
    for (let k = 0; k < 9; k++) r.heatCell(cell(r, -45 + (k % 3) * 40, -45 + Math.floor(k / 3) * 30), 5, undefined);
    for (let i = 0; i < 12 * S; i++) {
      w.step();
      cells = Math.max(cells, r.burningCells);
      clouds = Math.max(clouds, w.kindList('hazard').filter((h) => h.hazard!.kind === 'smoke').length);
    }
    expect(cells).toBe(MAX_BLAZES);
    expect(clouds).toBeLessThanOrEqual(MAX_CLOUDS);
    expect(clouds).toBeGreaterThan(3);
  });

  it('hurts everyone: the enemy on the lighter’s account, the lighter and his own soldiers on nobody’s', () => {
    const { w, r, me, foe } = rig(undefined, true);
    const mate = w.get(me.hero!.squad[0])!;
    place(w, me, -10.5, -40.5);
    place(w, mate, -10, -40.5);
    place(w, foe, -11, -40.5);
    // (the others' soldiers would run up the lighter's account too)
    for (const t of [...w.kindList('troop')]) if (t !== mate) w.removeEntity(t.id);
    const before = [me.hp, mate.hp, foe.hp];
    const dealt = me.hero!.stats.damage;
    r.heatCell(cell(r, -10.5, -40.5), 5, me.id);
    for (let i = 0; i < 2 * S; i++) {
      place(w, me, -11.5, -41.5);
      place(w, mate, -9.5, -39.5);
      place(w, foe, -9.5, -41.5);
      w.step();
    }
    expect(me.hp).toBeLessThan(before[0]);
    expect(mate.hp).toBeLessThan(before[1]);
    expect(foe.hp).toBeLessThan(before[2]);
    expect(me.hero!.stats.damage - dealt).toBeGreaterThan(0);
    expect(me.hero!.stats.damage - dealt).toBeLessThanOrEqual(before[2] - foe.hp + 1e-6);
  });

  it('a horse in the fire rears for 0.6 s, its rider cannot shoot, then he is thrown', () => {
    const { w, r, foe } = rig();
    foe.hero!.mount = 'chitu';
    place(w, foe, -10.5, -40.5);
    r.heatCell(cell(r, -10.5, -40.5), 5, undefined);
    let reared = 0;
    for (let i = 0; i < 2 * S && foe.hero!.mount; i++) {
      w.step();
      if (!reared && w.hasStatus(foe.id, 'disarm')) reared = w.time;
    }
    expect(reared).toBeGreaterThan(0);
    expect(reacts(w).some((e) => e.k === 'rear' && e.id === foe.id)).toBe(true);
    expect(foe.hero!.mount).toBeNull();
    expect(w.time - reared).toBeCloseTo(0.6, 1);
  });

  it('马超 stays in the saddle, but goes slower for a while', () => {
    const map = playground();
    const w = createWorld(makeInit(ROLES, ['liubei', 'machao', 'guanyu', 'sunquan', 'huangzhong'], {}, [0, 1, 2, 3, 4]), { map, ambient: false, zone: false, airdrops: false, squads: false, onWarn: () => {} });
    const ma = hero(w, 1);
    place(w, ma, -10.5, -40.5);
    w.react!.heatCell(w.react!.cellAt(-10.5, -40.5), 5, undefined);
    let disarmed = false;
    let slow = false;
    for (let i = 0; i < 2.5 * S; i++) {
      w.step();
      disarmed ||= w.hasStatus(ma.id, 'disarm');
      slow ||= w.hasStatus(ma.id, 'slow');
    }
    expect([disarmed, slow]).toEqual([true, true]);
  });

  it('a card’s fire field lights dry grass, and the one who played it gets the credit', () => {
    const { w, r, me } = rig();
    flame(w, -10.5, -40.5, me);
    stepN(w, S);
    const blaze = [...w.entities()].find((e) => e.hazard?.kind === 'kindle' || e.hazard?.kind === 'blaze')!;
    expect(blaze.ownerId).toBeUndefined(); // …which nobody sees
    expect(reacts(w).some((e) => e.k === 'ignite' && e.src === me.id)).toBe(true);
    expect(r.burningCells).toBeGreaterThan(0);
  });

  it('a grenade lights dry grass but not green grass; a fire blast lights both', () => {
    const { w, r } = rig();
    w.explode({ x: -10, y: w.groundHeight(-10, -40), z: -40 }, 4, 50, 'explosive', undefined);
    w.explode({ x: 40, y: w.groundHeight(40, -48), z: -48 }, 4, 50, 'explosive', undefined);
    stepN(w, S);
    expect(r.isBurning(cell(r, -10, -40))).toBe(true);
    expect(r.isBurning(cell(r, 40, -48))).toBe(false);
    w.explode({ x: 40, y: w.groundHeight(40, -48), z: -48 }, 4, 50, 'fire', undefined);
    stepN(w, S);
    expect(r.isBurning(cell(r, 40, -48))).toBe(true);
  });
});

describe('water', () => {
  it('whoever comes out of the river is wet for 12 s: he stops burning, takes half the fire, and does not catch', () => {
    const { w, r, foe } = rig();
    w.applyStatus(foe.id, 'burn', 10, { params: { dps: 5 } });
    place(w, foe, 33, RIVER_Z);
    foe.pos.y = -1.1;
    stepN(w, 8);
    expect(w.hasStatus(foe.id, 'burn')).toBe(false);
    expect(reacts(w).some((e) => e.k === 'douse' && e.id === foe.id)).toBe(true);
    place(w, foe, 30, 50);
    stepN(w, 2);
    expect(w.snapshotFor('p0').ents.find((e) => e.id === foe.id)!.flags & VF_WET).toBeTruthy();
    expect(w.applyStatus(foe.id, 'burn', 3, { params: { dps: 5 } })).toBe(false);
    expect(w.dealDamage({ targetId: foe.id, amount: 20, type: 'fire', canDodge: false }).dealt).toBeCloseTo(10);
    stepN(w, 12.5 * S);
    expect(r.isWet(foe.id)).toBe(false);
  });

  it('a broken water jar puts out the fire around it, and the ground there will not burn, only smoke', () => {
    const { w, r, me } = rig();
    r.heatCell(cell(r, -20, -16), 5, undefined);
    stepN(w, S);
    expect(r.isBurning(cell(r, -20, -16))).toBe(true);
    place(w, me, -14, -8);
    for (let i = 0; i < 40 && !thing(r, 'water-2').dead; i++) {
      shoot(w, me, { x: -20, y: thing(r, 'water-2').ent.pos.y + 0.6, z: -14 });
      stepN(w, 3);
    }
    expect(thing(r, 'water-2').dead).toBe(true);
    stepN(w, 7);
    expect(r.isBurning(cell(r, -20, -16))).toBe(false);
    const cues = reacts(w).map((e) => e.k);
    expect(cues).toContain('spill');
    expect(cues).toContain('douse');
    expect(w.kindList('hazard').some((h) => h.hazard!.kind === 'steam')).toBe(true);
    stepN(w, 5 * S);
    for (const h of [...w.kindList('hazard')]) w.removeEntity(h.id);
    flame(w, -20, -16, undefined, 1.4);
    stepN(w, S);
    expect(r.isBurning(cell(r, -20, -16))).toBe(false);
    expect(w.kindList('hazard').some((h) => h.hazard!.kind === 'smoke')).toBe(true);
  });

  it('smoke hides from bots’ eyes and drifts with the wind', () => {
    const { w, r, me, foe } = rig();
    place(w, me, -10, 44);
    place(w, foe, 10, 44);
    expect(hasLineOfSight(w, me, foe)).toBe(true);
    r.cloud('smoke', 2, w.groundHeight(2, 44), 44, 3, 4, 5);
    expect(hasLineOfSight(w, me, foe)).toBe(false);
    expect(w.lineOfSight(w.eyePos(me), w.eyePos(foe))).toBe(true); // bullets still pass
    const c = w.kindList('hazard')[0];
    const x = c.pos.x;
    stepN(w, S);
    expect(c.pos.x).toBeCloseTo(x - 3, 1);
    stepN(w, 5 * S);
    expect(hasLineOfSight(w, me, foe)).toBe(true);
  });
});

describe('lightning', () => {
  const bolt = (w: World, p: { x: number; y: number; z: number }, by?: Entity): void => w.explode({ ...p }, 1.5, 0, 'thunder', by?.id);
  const inRiver = (w: World, e: Entity, x: number, z = RIVER_Z): void => {
    place(w, e, x, z);
    e.pos.y = -1.1;
  };

  it('into water: everyone standing in it within 8 m is shocked, once; nobody on the bank', () => {
    const { w, me, foe } = rig();
    const third = hero(w, 2);
    const fourth = hero(w, 3);
    inRiver(w, foe, 37);
    inRiver(w, third, 41);
    place(w, fourth, 38, 31);
    const hp = [foe.hp, third.hp, fourth.hp];
    w.step();
    bolt(w, { x: 38, y: -1, z: RIVER_Z }, me);
    bolt(w, { x: 38, y: -1, z: RIVER_Z }, me);
    w.step();
    // first the light runs over the water: 0.6 s to get out
    expect(reacts(w).find((e) => e.k === 'shock')!.delay).toBeCloseTo(0.6);
    expect(foe.hp).toBe(hp[0]);
    stepN(w, 18);
    const first = foe.hp;
    expect(first).toBeLessThan(hp[0]);
    expect(third.hp).toBeLessThan(hp[1]);
    expect(fourth.hp).toBe(hp[2]);
    expect(w.hasStatus(foe.id, 'stun')).toBe(true);
    stepN(w, 5);
    expect(foe.hp).toBe(first); // no echo of its own shock
  });

  it('out of reach at 12 m', () => {
    const { w, foe } = rig();
    inRiver(w, foe, 36);
    const hp = foe.hp;
    bolt(w, { x: 48, y: -1, z: RIVER_Z });
    stepN(w, 20);
    expect(foe.hp).toBe(hp);
  });

  it('runs along the chain from boat to boat', () => {
    const { w, r, foe } = rig();
    place(w, foe, BOATS[3] + 3, RIVER_Z);
    expect(foe.pos.y).toBeCloseTo(1.15, 1);
    const hp = foe.hp;
    bolt(w, { x: BOATS[0] - 2, y: 1.2, z: RIVER_Z });
    stepN(w, 20);
    expect(foe.hp).toBeLessThan(hp);
    expect(reacts(w).filter((e) => e.k === 'shock').map((e) => e.id)).toContain(thing(r, 'boat-4').ent.id);
    // with the chain cut it goes no further
    cut(r, 'chain:boat-2:boat-3');
    const now = foe.hp;
    stepN(w, S);
    bolt(w, { x: BOATS[0] - 2, y: 1.2, z: RIVER_Z });
    stepN(w, 20);
    expect(foe.hp).toBe(now);
  });
});

describe('things that burn and break', () => {
  it('a burning boat hands its fire down the chain, breaks after 12 s, and whoever stood on it is in the water', () => {
    const { w, r, foe } = rig();
    const last = thing(r, 'boat-5');
    place(w, foe, BOATS[3] + 3, RIVER_Z);
    r.things.heat(last, 9, undefined);
    expect(last.burning).toBe(true);
    const at: Record<string, number> = {};
    let sunk = 0;
    for (let i = 0; i < 70 * S; i++) {
      foe.hp = foe.maxHp;
      w.step();
      for (const b of ['boat-4', 'boat-3']) if (thing(r, b).burning) at[b] ??= w.time;
      if (last.dead && !sunk) sunk = w.time;
    }
    expect(sunk).toBeGreaterThan(11);
    expect(sunk).toBeLessThan(13);
    expect(at['boat-4']).toBeGreaterThan(3); // downwind: 5 s or so a boat
    expect(at['boat-4']).toBeLessThan(9);
    expect(at['boat-3']).toBeGreaterThan(at['boat-4'] + 3);
    expect(thing(r, 'boat-4').dead).toBe(true);
    expect(foe.pos.y).toBeLessThan(-0.5);
    expect(r.isWet(foe.id)).toBe(true);
    expect(view(w, 0, 'boat-4')!.flags & VF_DEAD).toBeTruthy();
  });

  it('against the wind the boat sinks before the next one catches', () => {
    const { w, r } = rig();
    r.things.heat(thing(r, 'boat-1'), 9, undefined);
    stepN(w, 30 * S);
    expect(thing(r, 'boat-1').dead).toBe(true);
    expect(thing(r, 'boat-2').burning || thing(r, 'boat-2').dead).toBe(false);
  });

  it('whoever stays on a burning deck to the end has about half his health left, and is put out by the river', () => {
    const { w, r, foe } = rig();
    foe.maxHp = foe.hp = 400;
    place(w, foe, BOATS[4] - 3, RIVER_Z);
    r.things.heat(thing(r, 'boat-5'), 9, undefined);
    let left = 0;
    for (let i = 0; i < 14 * S; i++) {
      w.step();
      if (!left && thing(r, 'boat-5').dead) left = foe.hp;
    }
    expect(left).toBeGreaterThan(170);
    expect(left).toBeLessThan(260);
    expect(w.hasStatus(foe.id, 'burn')).toBe(false);
    expect(r.isWet(foe.id)).toBe(true);
  });

  it('a chain takes about a second of rifle fire; cut, it carries no fire', () => {
    const { w, r } = rig();
    const c = thing(r, 'chain:boat-4:boat-5');
    cut(r, 'chain:boat-4:boat-5', 100);
    expect(c.dead).toBe(false);
    expect(view(w, 0, 'chain:boat-4:boat-5')).toMatchObject({ sub: 'chain', maxHp: 150 });
    cut(r, 'chain:boat-4:boat-5', 60);
    expect(c.dead).toBe(true);
    expect(reacts(w).some((e) => e.k === 'snap' && e.id === c.ent.id)).toBe(true);
    // a shot half a metre over it is a miss
    r.things.shot({ x: thing(r, 'chain:boat-3:boat-4').map.x, y: 2.5, z: 30 }, { x: 0, y: 0, z: -1 }, 30, null, 999, 'normal', undefined);
    expect(thing(r, 'chain:boat-3:boat-4').dead).toBe(false);
    r.things.heat(thing(r, 'boat-5'), 9, undefined);
    stepN(w, 11 * S);
    expect(thing(r, 'boat-4').burning).toBe(false);
  });

  it('a blade cuts a chain too', () => {
    const { r } = rig();
    const m = thing(r, 'chain:boat-1:boat-2').map;
    for (let i = 0; i < 3; i++) r.things.swing({ x: m.x, y: m.y + 0.5, z: m.z + 1.4 }, { x: 0, y: 0, z: -1 }, 2.2, 55, undefined);
    expect(thing(r, 'chain:boat-1:boat-2').dead).toBe(true);
  });

  it('paths follow: no way over a sunken deck, water where it was', () => {
    const { w, r } = rig();
    const deck = { x: 45, y: 1.5, z: RIVER_Z };
    const dry = (): boolean => findPath(w.navGrid()!, { x: 45, y: 1, z: -6 }, deck)!.at(-1)!.y > 1.4;
    expect(dry()).toBe(true);
    const shared = w.navGrid();
    expect(locateNode(w.navGrid()!, deck, 0.4)).toBeGreaterThanOrEqual(0);
    for (let i = 0; i < 6 * S && !thing(r, 'bridge').dead; i++) {
      r.things.shot({ x: 0, y: 0, z: 0 }, { x: 1, y: 0, z: 0 }, 1, { point: deck, normal: deck, dist: 1, collider: thing(r, 'bridge').map.col![0] }, 99, 'normal', undefined);
      w.step();
    }
    expect(thing(r, 'bridge').dead).toBe(true);
    expect(w.navGrid()).not.toBe(shared); // the map's own grid stays as it was, for the next match
    expect(locateNode(w.navGrid()!, deck, 0.4)).toBe(-1);
    expect(locateNode(shared!, deck, 0.4)).toBeGreaterThanOrEqual(0);
    expect(dry()).toBe(false);
    expect(groundAt(w.cw, 45, RIVER_Z, 3)).toBeLessThan(0);
  });

  it('patching the grid gives what a full build gives', () => {
    const map = playground();
    const full = buildNavGrid(map);
    const again = rebuildNavAreas(forkNav(full), [{ minX: -60, minZ: -60, maxX: 60, maxZ: 60 }]);
    expect(again.height).toEqual(full.height);
    expect(again.links).toEqual(full.links);
    expect(again.flags).toEqual(full.flags);
  });

  it('the rope bridge gives way in three steps, however many guns are on it', () => {
    for (const guns of [1, 3]) {
      const { w, r, me, foe } = rig();
      place(w, me, 45, 38);
      place(w, foe, 45, RIVER_Z);
      const b = thing(r, 'bridge');
      const t0 = w.time;
      const cues: [string, number][] = [];
      let stumbled = false;
      for (let i = 0; i < 8 * S && !b.dead; i++) {
        if (i % 3 === 0) for (let g = 0; g < guns; g++) w.fireHitscan(me.id, { x: 45, y: 1.4, z: 38 }, { x: 0, y: 0, z: -1 }, { damage: 18, range: 60, dtype: 'normal' });
        w.step();
        if (cues.length === 1) stumbled ||= w.hasStatus(foe.id, 'slow');
        cues.push(...reacts(w).map((e): [string, number] => [e.k, w.time - t0]));
      }
      expect(cues.map((c) => c[0])).toEqual(['creak', 'creak', 'collapse']);
      expect(stumbled).toBe(true);
      expect(cues[0][1]).toBeGreaterThan(1.4);
      expect(cues[0][1]).toBeLessThan(1.8);
      expect(cues[2][1]).toBeGreaterThan(4.5);
      expect(cues[2][1]).toBeLessThan(5.1);
      const hp = foe.hp;
      stepN(w, 2 * S);
      expect(foe.hp).toBe(hp); // the fall is free…
      expect(r.isWet(foe.id)).toBe(true); // …but wet
    }
  });

  it('fire eats the bridge in 8 s', () => {
    const { w, r } = rig();
    r.things.heat(thing(r, 'bridge'), 9, undefined);
    stepN(w, 7.5 * S);
    expect(thing(r, 'bridge').dead).toBe(false);
    stepN(w, S);
    expect(thing(r, 'bridge').dead).toBe(true);
  });

  it('a lantern has no volume, yet a shot finds it: it falls and lights the grass below', () => {
    const { w, r, me } = rig();
    place(w, me, -39, 0);
    const l = thing(r, 'lantern-1');
    const y0 = l.ent.pos.y;
    for (let i = 0; i < 40 && l.fall === 0 && !l.dead; i++) {
      shoot(w, me, { x: -39, y: y0 + 0.4, z: -15 });
      stepN(w, 3);
    }
    stepN(w, 5);
    expect(l.ent.pos.y).toBeLessThan(y0);
    stepN(w, 2 * S);
    expect(l.dead).toBe(true);
    expect(r.burningCells).toBeGreaterThan(0);
    const cues = reacts(w);
    expect(cues.find((e) => e.k === 'snap')!.src).toBe(me.id);
    expect(cues.map((e) => e.k)).toEqual(expect.arrayContaining(['snap', 'ignite']));
  });

  it('a basin knocked over throws its coals the way the shot went', () => {
    const { w, r, me } = rig();
    const b = thing(r, 'brazier-1');
    r.things.shot({ x: -6, y: 2, z: 40 }, { x: 0, y: 0, z: -1 }, 7, { point: b.ent.pos, normal: b.ent.pos, dist: 7, collider: b.map.col![0] }, 60, 'normal', me.id);
    const coals = w.kindList('hazard').filter((h) => h.hazard!.kind === 'fire');
    expect(coals).toHaveLength(3);
    expect(Math.min(...coals.map((h) => h.pos.z))).toBeLessThan(b.map.z - 3);
    expect(coals.every((h) => h.pos.z < b.map.z)).toBe(true);
  });

  it('oil makes bare earth burn at a touch', () => {
    const { w, r } = rig();
    expect(r.fuelAt(cell(r, -12, 38))).toBeNull();
    const o = thing(r, 'oil-2');
    r.things.shot({ x: 0, y: 0, z: 0 }, { x: 1, y: 0, z: 0 }, 1, { point: o.ent.pos, normal: o.ent.pos, dist: 1, collider: o.map.col![0] }, 60, 'normal', undefined);
    expect(reacts(w).map((e) => e.k)).toContain('spill');
    expect(r.fuelAt(cell(r, -12, 38))).not.toBeNull();
    flame(w, -12, 38, undefined, 0.5);
    stepN(w, S);
    expect(r.isBurning(cell(r, -12, 38))).toBe(true);
  });

  it('tents, hay, banners and crates burn down and leave nothing solid', () => {
    const { w, r } = rig();
    for (const id of ['tent-1', 'hay-1', 'banner-2', 'crate-1']) r.things.heat(thing(r, id), 9, undefined);
    stepN(w, 27 * S);
    for (const id of ['tent-1', 'hay-1', 'banner-2', 'crate-1']) {
      const t = thing(r, id);
      expect(t.dead, id).toBe(true);
      expect(groundAt(w.cw, t.map.x, t.map.z, t.map.y + 8), id).toBeLessThan(t.map.y + 0.6);
    }
  });
});

describe('F on things', () => {
  it('straw keeps the rounds shot into it and gives them back', () => {
    const { w, r, me } = rig();
    const s = thing(r, 'straw-1');
    place(w, me, -8, -24);
    me.hero!.activeSlot = 1; // the pistol
    const def = w.activeWeapon(me.id)!;
    for (let i = 0; i < 30; i++) {
      shoot(w, me, { x: -8, y: s.ent.pos.y + 1, z: -34 });
      stepN(w, 5);
    }
    expect(s.kept).toBeGreaterThan(2);
    expect(view(w, 1, 'straw-1')!.shield).toBe(s.kept);
    expect(reacts(w).some((e) => e.k === 'stick')).toBe(true);
    def.inst.reserve = 0;
    const n = s.kept;
    place(w, me, -8, -32.6);
    holdF(w, me, 0.9, 0);
    expect(w.activeWeapon(me.id)!.inst.reserve).toBe(n);
    expect(s.kept).toBe(0);
    expect(reacts(w).some((e) => e.k === 'pluck' && e.src === me.id)).toBe(true);
  });

  it('crates, loot and the fallen still come first', () => {
    const { w, r, me } = rig();
    place(w, me, 24, 37.3);
    w.spawnLoot({ x: 24, y: me.pos.y, z: 36.6 }, { itemId: 'shan' });
    holdF(w, me, 0.1, 0);
    expect(reacts(w).some((e) => e.k === 'ring')).toBe(false);
    stepN(w, 2);
    holdF(w, me, 0.1, 0);
    expect(reacts(w).some((e) => e.k === 'ring')).toBe(true);
    expect(r.things.recall).not.toBeNull();
  });

  it('two seconds of drums on the altar: a warning now, the wind 6 s later, then a rest', () => {
    const { w, r, me } = rig();
    const a = thing(r, 'altar');
    place(w, me, ALTAR.x, ALTAR.z + 2.6);
    holdF(w, me, 1, 0);
    expect(a.opened).toBe(false); // let go too early
    stepN(w, 2);
    holdF(w, me, 2.1, 0.4);
    const warn = reacts(w).find((e) => e.k === 'windWarn')!;
    expect(warn.yaw).toBeCloseTo(0.4, 2);
    expect(warn.delay).toBe(6);
    expect(r.things.noise).not.toBeNull(); // the idle come and look
    expect(view(w, 0, 'altar')!.flags & VF_OPENED).toBeTruthy();
    expect(r.wind.yaw).toBeCloseTo(Math.PI / 2, 3);
    stepN(w, 6.2 * S);
    expect(reacts(w).some((e) => e.k === 'windTurn')).toBe(true);
    expect(r.wind.yaw).toBeCloseTo(0.4, 2);
    expect(view(w, 0, 'wind')!.yaw).toBeCloseTo(0.4, 2);
    expect(r.things.usable(me)).toBeNull();
    stepN(w, 61 * S);
    expect(r.things.usable(me)?.t).toBe(a);
  });

  it('a fire that still burns when the wind turns goes back over where it started', () => {
    const { w, r } = rig((m) => {
      m.things = [];
      m.ground!.mat.fill(2);
    });
    r.heatCell(cell(r, 4.5, -16.5), 5, undefined);
    stepN(w, 6 * S);
    expect(Math.max(...burntCells(r).map((i) => r.cx(i)), 0)).toBeLessThan(12);
    r.turnWind(-Math.PI / 2, 6);
    stepN(w, 20 * S);
    expect(Math.max(...burntCells(r).map((i) => r.cx(i)))).toBeGreaterThan(14);
  });

  it('straw keeps whose arrows they are; the next 30 rounds are his: +15 % against him, and the feed says so', () => {
    const { w, r, me, foe } = rig();
    const s = thing(r, 'straw-1');
    const third = hero(w, 2);
    const stick = (by: Entity, n: number): void => {
      for (let i = 0; i < n; i++) r.things.shot({ x: -8, y: 2, z: -20 }, { x: 0, y: 0, z: -1 }, 14, { point: s.ent.pos, normal: s.ent.pos, dist: 14, collider: s.map.col![0] }, 1, 'normal', by.id);
    };
    stick(foe, 40);
    stick(third, 12);
    expect(view(w, 1, 'straw-1')).toMatchObject({ owner: foe.id, shield: 52 });
    expect(w.drainEvents().some((e) => e.t === 'hit')).toBe(false); // no hit marker for whoever shot it
    place(w, me, -8, -32.6);
    holdF(w, me, 0.9, 0);
    expect(w.snapshotFor('p1').you!.lent).toEqual({ id: foe.id, n: 30 });
    expect(w.snapshotFor('p0').you!.lent).toBeUndefined();
    const st = new StringTable(buildMatchStrings());
    expect(decodeSnapshotMsg(encodeSnapshotMsg(w.snapshotFor('p1'), st), st).you!.lent).toEqual({ id: foe.id, n: 30 });
    const dealt = (t: Entity, arrow?: number): number => w.dealDamage({ targetId: t.id, sourceId: me.id, amount: 20, type: 'normal', canDodge: false, ignoreArmor: true, arrow }).dealt;
    expect(dealt(foe, foe.id) / dealt(foe)).toBeCloseTo(1.15);
    expect(dealt(third, foe.id)).toBeCloseTo(dealt(third));
    // the real gun
    place(w, me, 0, 44);
    place(w, foe, 0, 36);
    w.drainEvents();
    foe.hp = 1;
    for (let i = 0; i < 20 && !foe.hero!.downed; i++) {
      shoot(w, me, w.centerOf(foe));
      stepN(w, 3);
    }
    const ev = w.drainEvents();
    expect(ev.find((e) => e.t === 'shot')).toMatchObject({ arrow: foe.id });
    expect(ev.find((e) => e.t === 'downed')).toMatchObject({ target: foe.id, src: me.id, arrow: foe.id });
    expect(w.snapshotFor('p1').you!.lent!.n).toBeLessThan(30);
    w.killHero(foe, undefined);
    expect(w.drainEvents().find((e) => e.t === 'death')).toMatchObject({ killer: me.id, arrow: foe.id });
  });
});

/** a wall with a gate in it, and a qin above, on the bare south bank */
function withGate(m: MapData): void {
  const g: MapThing = { id: 'gate', type: 'gate', x: 0, y: 1, z: 40, rot: 0, sx: 6, sy: 4, sz: 0.8 };
  const q: MapThing = { id: 'qin', type: 'qin', x: 8, y: 1, z: 44, rot: 0, sx: 1.4, sy: 0.6, sz: 0.5 };
  addThings(m, [g, q]);
}

describe('gate and qin', () => {
  it('F opens the gate for feet, bullets and paths, and shuts it again', () => {
    const { w, r, me } = rig(withGate);
    const g = thing(r, 'gate');
    place(w, me, 0, 41.5);
    const through = (): boolean => w.lineOfSight({ x: 0, y: 2.2, z: 42 }, { x: 0, y: 2.2, z: 38 });
    expect(through()).toBe(false);
    holdF(w, me, 0.5, 0);
    expect(g.opened).toBe(true);
    expect(through()).toBe(true);
    expect(locateNode(w.navGrid()!, { x: 0.5, y: w.groundHeight(0.5, 40), z: 40 })).toBeGreaterThanOrEqual(0);
    stepN(w, 3);
    holdF(w, me, 0.5, 0);
    expect(through()).toBe(false);
  });

  it('the qin over an open gate: enemy soldiers stay 25 m away for 12 s, the player’s own do not care', () => {
    const { w, r, me } = rig(withGate, true);
    r.things.complete(((): Entity => (place(w, me, 0, 41.5), me))(), thing(r, 'gate'));
    place(w, me, 8, 45.4);
    r.things.complete(me, thing(r, 'qin'));
    expect(r.things.dread).not.toBeNull();
    const enemy = w.kindList('troop').find((t) => !w.isOwnSide(t, me))!;
    const mine = w.get(me.hero!.squad[0])!;
    const out = { x: 0, z: 0 };
    place(w, enemy, 26, 40);
    expect(heedElements(w, enemy, -1, 0, out)).toBe(true);
    expect(out.x).toBeGreaterThanOrEqual(0);
    expect(heedElements(w, enemy, 1, 0, out)).toBe(false);
    place(w, mine, 26, 40);
    expect(heedElements(w, mine, -1, 0, out)).toBe(false);
    stepN(w, 13 * S);
    expect(r.things.dread).toBeNull();
    expect(thing(r, 'qin').opened).toBe(false);
  });
});

describe('brains', () => {
  it('soldiers get out of a fire, off a burning boat, and do not walk into a blaze', () => {
    const { w, r, foe } = rig(undefined, true);
    const t = w.get(foe.hero!.squad[0])!;
    place(w, t, -10.5, -40.5);
    r.heatCell(cell(r, -10.5, -40.5), 5, undefined);
    stepN(w, 7);
    place(w, t, -10.5, -40.5);
    expect(fireEscape(w, t)).toBeNull(); // (a moment to notice)
    const esc = fireEscape(w, t, 0)!;
    expect(esc).not.toBeNull();
    // not where the wind takes the fire
    expect(esc.x).toBeGreaterThan(-0.5);
    place(w, t, -6.5, -40.5);
    const out = { x: 0, z: 0 };
    expect(heedElements(w, t, -1, 0, out)).toBe(true);
    expect(Math.abs(out.x)).toBeLessThan(0.99);
    place(w, t, BOATS[3] + 3, RIVER_Z);
    expect(fireEscape(w, t)).toBeNull();
    r.things.heat(thing(r, 'boat-4'), 9, undefined);
    expect(fireEscape(w, t, 0)).not.toBeNull();
  });

  /** `foe` and his squad alone, far from `me` */
  function squadOf(w: World, me: Entity, foe: Entity): Entity[] {
    for (const h of w.heroList()) if (h !== foe && h !== me) place(w, h, -50, -50);
    for (const t of [...w.kindList('troop')]) if (!w.isOwnSide(t, foe)) w.removeEntity(t.id);
    return foe.hero!.squad.map((id) => w.get(id)!);
  }

  it('idle soldiers go and look when the drum beats', () => {
    const { w, r, me, foe } = rig(undefined, true);
    place(w, foe, 33, -40);
    const mine = squadOf(w, me, foe);
    for (const t of mine) place(w, t, 33, -37);
    place(w, me, ALTAR.x, ALTAR.z + 2.4);
    w.applyStatus(me.id, 'untargetable', 60);
    const d = (): number => Math.min(...mine.map((t) => Math.hypot(t.pos.x - ALTAR.x, t.pos.z - ALTAR.z)));
    stepN(w, S);
    const before = d();
    r.things.complete(me, thing(r, 'altar'));
    stepN(w, 4 * S);
    expect(d()).toBeLessThan(before - 5);
  });

  it('鸣金收兵: at the gong every soldier near falls back to his commander and holds his fire, once in 20 s', () => {
    const { w, r, me, foe } = rig(undefined, true);
    const mine = squadOf(w, me, foe);
    place(w, foe, 0, 50);
    place(w, me, 24, 48);
    mine.forEach((t, i) => place(w, t, 18 + i, 44));
    for (const t of mine) w.recordAttack(t.id, me.id);
    w.recordAttack(foe.id, me.id);
    const g = thing(r, 'gong');
    const ring = (): void => r.things.shot({ x: 24, y: 1, z: 50 }, { x: 0, y: 0, z: -1 }, 14, { point: g.ent.pos, normal: g.ent.pos, dist: 14, collider: g.map.col![0] }, 5, 'normal', me.id);
    ring();
    expect(reacts(w).filter((e) => e.k === 'ring')).toHaveLength(1);
    const far = Math.max(...mine.map((t) => Math.hypot(t.pos.x - foe.pos.x, t.pos.z - foe.pos.z)));
    let shots = 0;
    for (let i = 0; i < 4.5 * S; i++) {
      w.step();
      shots += w.drainEvents().filter((e) => e.t === 'shot' && mine.some((t) => t.id === e.src)).length;
    }
    expect(shots).toBe(0);
    expect(Math.max(...mine.map((t) => Math.hypot(t.pos.x - foe.pos.x, t.pos.z - foe.pos.z)))).toBeLessThan(far - 8);
    ring();
    expect(reacts(w).filter((e) => e.k === 'ring')).toHaveLength(0);
    stepN(w, S);
    expect(r.things.recall).toBeNull();
  });

  it('knows whom the fire under a lantern would reach', () => {
    const { r } = rig();
    const lamp = thing(r, 'lantern-1').ent.pos;
    expect(fireReaches(r, lamp, { x: -50, y: 1, z: -15 })).toBe(true); // downwind
    expect(fireReaches(r, lamp, { x: -27, y: 1, z: -15 })).toBe(false); // upwind
    expect(fireReaches(r, { x: BOATS[3], y: 2, z: RIVER_Z }, { x: BOATS[0], y: 1.2, z: RIVER_Z })).toBe(true); // chained boats
  });
});

describe('hero bots', () => {
  /** seat 1 is a bot, alone with a hero who keeps hitting him */
  function duel(heroId: string): Rig & { bot: HeroBot } {
    let bot!: HeroBot;
    const w = createWorld(makeInit(ROLES, ['liubei', heroId, 'guanyu', 'sunquan', 'machao'], {}, [0, 2, 3, 4]), {
      map: playground(), ambient: false, zone: false, airdrops: false, squads: false, onWarn: () => {},
      botFactory: (seat, d, seed) => (bot = new HeroBot(seat, d, seed)),
    });
    for (const i of [0, 2, 3, 4]) place(w, hero(w, i), 50, 55 - i);
    return { w, r: w.react!, me: hero(w, 1), foe: hero(w, 2), bot };
  }

  it('shoots the lantern over the dry grass his enemy stands in', () => {
    const { w, r, me, foe, bot } = duel('zhangliao');
    for (let i = 0; i < 25 * S && !thing(r, 'lantern-1').dead; i++) {
      foe.hp = foe.maxHp;
      me.hp = me.maxHp;
      place(w, foe, -29, -9);
      if (i % 15 === 0) {
        place(w, me, -52, 2);
        w.dealDamage({ targetId: me.id, sourceId: foe.id, amount: 6, type: 'normal', canDodge: false });
      }
      w.step();
    }
    expect(bot.tricks.shots).toBeGreaterThan(0);
    expect(thing(r, 'lantern-1').dead).toBe(true);
  });

  it('pulls arrows out of the straw when he is short of them', () => {
    const { w, r, me } = duel('huangzhong');
    place(w, me, -8, -22);
    for (const wi of me.hero!.weapons) if (wi) wi.reserve = 0;
    thing(r, 'straw-1').kept = 30;
    stepN(w, 12 * S);
    expect(thing(r, 'straw-1').kept).toBeLessThan(30);
    expect(me.hero!.weapons.reduce((n, wi) => n + (wi?.reserve ?? 0), 0)).toBeGreaterThan(0);
  });

  it('alight, he runs into the river; on a burning deck he jumps off', () => {
    const { w, r, me } = duel('huangzhong');
    place(w, me, 20, 3);
    w.applyStatus(me.id, 'burn', 12, { params: { dps: 4 } });
    stepN(w, 5 * S);
    expect(w.hasStatus(me.id, 'burn')).toBe(false);
    place(w, me, BOATS[2] - 3, RIVER_Z);
    r.things.heat(thing(r, 'boat-3'), 9, undefined);
    stepN(w, 4 * S);
    expect(r.things.isBurningUnder(me)).toBe(false);
  });
});

describe('fire has no name on it', () => {
  it('the others learn that he burned, not whose fire it was; the lighter does, the end screen too', () => {
    const { w, r, me, foe } = rig();
    foe.hero!.role = 'rebel';
    place(w, foe, -10.5, -40.5);
    foe.hp = 5;
    r.heatCell(cell(r, -10.5, -40.5), 5, me.id);
    const all: GameEvent[] = [];
    for (let i = 0; i < 3 * S; i++) {
      w.step();
      all.push(...w.drainEvents());
    }
    expect(foe.hero!.downed).toBe(true);
    w.killHero(foe, undefined);
    all.push(...w.drainEvents());
    const mine = filterEventsFor(all, me.id);
    const his = filterEventsFor(all, foe.id);
    const nobody = filterEventsFor(all, null);
    const of = (l: GameEvent[], t: string) => l.filter((e) => e.t === t && (e as { cause?: string }).cause === 'fire') as unknown as Record<string, unknown>[];
    expect(of(mine, 'death')[0]).toMatchObject({ target: foe.id, killer: me.id });
    expect(of(mine, 'downed')[0].src).toBe(me.id);
    for (const l of [his, nobody]) {
      expect(of(l, 'hit').length).toBeGreaterThan(0);
      for (const t of ['hit', 'downed', 'death']) for (const e of of(l, t)) expect([e.src, e.killer]).toEqual([undefined, undefined]);
      expect(l.some((e) => e.t === 'react' && e.src !== undefined)).toBe(false);
      expect(l.some((e) => e.t === 'reward')).toBe(false);
    }
    expect(mine.some((e) => e.t === 'reward')).toBe(true);
    // the brains get what the players get
    expect(w.publicEventsSince(0).events.some((e) => (e.t === 'hit' || e.t === 'downed') && e.cause && e.src !== undefined)).toBe(false);
    expect(w.attackedRecently(foe.id, me.id)).toBe(false);
    // the kill counts, but only on his own board
    expect(me.hero!.stats.kills).toBe(1);
    expect(w.snapshotFor('p1').players.find((p) => p.entityId === me.id)!.kills).toBe(1);
    expect(w.snapshotFor('p2').players.find((p) => p.entityId === me.id)!.kills).toBe(0);
    // no burning patch says whose it is
    expect(w.snapshotFor('p2').ents.filter((e) => e.kind === 'hazard').every((e) => e.owner === undefined)).toBe(true);
    const recap = buildRecap(w, w.matchLog, []);
    expect(recap.moments.find((m) => m.k === 'kill')).toMatchObject({ who: me.id, on: foe.id });
  });

  it('the hurt points at the flames beside him, not at the one who lit them', () => {
    const { w, r, me, foe } = rig();
    r.heatCell(cell(r, -10.5, -40.5), 5, me.id);
    stepN(w, 25);
    place(w, foe, -11.6, -39.3);
    w.drainEvents();
    stepN(w, 16);
    const hit = w.drainEvents().find((e) => e.t === 'hit' && e.target === foe.id && e.cause === 'fire') as Extract<GameEvent, { t: 'hit' }>;
    expect(hit.pos.x).toBeGreaterThan(foe.pos.x + 0.3);
    expect(hit.pos.z).toBeLessThan(foe.pos.z - 0.3);
  });
});

describe('a way out of everything', () => {
  it('a roll puts the fire on you out, and nothing catches for a second', () => {
    const { w, r, me } = rig();
    w.applyStatus(me.id, 'burn', 10, { params: { dps: 5 } });
    w.setInput(me.hero!.playerId, { ...emptyInput(w.tick * 2 + 2), moveZ: 1, actions: [{ a: 'dodge' }] });
    stepN(w, 2);
    expect(w.hasStatus(me.id, 'burn')).toBe(false);
    expect(w.applyStatus(me.id, 'burn', 5, { params: { dps: 5 } })).toBe(false);
    expect(reacts(w).some((e) => e.k === 'douse' && e.id === me.id)).toBe(true);
    stepN(w, 1.1 * S);
    expect(r.shrugsFire(me.id)).toBe(false);
  });

  it('a grass fire passing over a fallen hero takes nothing from the time he has', () => {
    const { w, r, foe } = rig();
    place(w, foe, -10.5, -40.5);
    w.downHero(foe, undefined);
    const until = foe.hero!.downedUntil;
    r.heatCell(cell(r, -10.5, -40.5), 5, undefined);
    stepN(w, 8 * S);
    expect(foe.hero!.downed).toBe(true);
    expect(foe.hero!.downedUntil).toBeCloseTo(until);
  });

  it('a burning man lights the dry grass he runs through, three patches and no more', () => {
    const { w, r, me } = rig((m) => (m.wind = { yaw: 0, speed: 0 }));
    w.applyStatus(me.id, 'burn', 20, { params: { dps: 1 } });
    for (let k = 0; k < 6; k++) {
      place(w, me, -46.5 + k * 9, -46.5);
      stepN(w, 7);
    }
    const lit = Array.from({ length: 6 }, (_, k) => cell(r, -46.5 + k * 9, -46.5)).filter((i) => r.isBurning(i) || r.isBurnt(i));
    expect(lit).toHaveLength(3);
  });

  it('when twelve clouds are out, the oldest smoke makes room for the steam', () => {
    const { w, r } = rig();
    for (let i = 0; i < 12; i++) r.cloud('smoke', i, 1, 44, 2, 3, 30);
    const first = w.kindList('hazard')[0].id;
    r.cloud('steam', 0, 1, 40, 2, 3, 30);
    const now = w.kindList('hazard');
    expect(now).toHaveLength(MAX_CLOUDS);
    expect(now.some((h) => h.hazard!.kind === 'steam')).toBe(true);
    expect(now.some((h) => h.id === first)).toBe(false);
  });
});

describe('火烧连船 on the ground as it is, with its own wind', () => {
  const play = (lamp: string): { at: Record<string, number>; field: number } => {
    const map = playground();
    const w = createWorld(makeInit(ROLES, ['liubei', 'zhangfei', 'guanyu', 'sunquan', 'huangzhong'], {}, [0, 1, 2, 3, 4]), { map, ambient: false, zone: false, airdrops: false, squads: false, onWarn: () => {} });
    for (let i = 0; i < 5; i++) place(w, hero(w, i), 30 + i * 4, 51);
    const r = w.react!;
    const p = thing(r, lamp).ent.pos;
    r.things.shot({ x: p.x, y: p.y + 0.4, z: p.z - 5 }, { x: 0, y: 0, z: 1 }, 10, null, 30, 'normal', undefined);
    const t0 = w.time;
    const at: Record<string, number> = {};
    for (let i = 0; i < 52 * S; i++) {
      w.step();
      for (const t of r.things.list) {
        if (t.burning) at[`+${t.map.id}`] ??= w.time - t0;
        if (t.dead) at[`x${t.map.id}`] ??= w.time - t0;
      }
    }
    return { at, field: burntCells(r).length };
  };

  it('one shot at the lantern in the field: grass, reeds, the first boat, and down the chain to the last', () => {
    const { at, field } = play('lantern-1');
    expect(field).toBeGreaterThan(40);
    expect(at['+boat-1']).toBeGreaterThan(6);
    expect(at['+boat-1']).toBeLessThan(16);
    for (let i = 2; i <= 5; i++) {
      const gap = at[`+boat-${i}`] - at[`+boat-${i - 1}`];
      expect(gap).toBeGreaterThan(4.5);
      expect(gap).toBeLessThan(7);
    }
    expect(at['xboat-5']).toBeLessThan(50);
  });

  it('one shot at the lamp over the first boat burns all five; over the last, only that one', () => {
    const first = play('lamp-1').at;
    expect(first['+boat-1']).toBeLessThan(1.5);
    expect(first['xboat-1'] - first['+boat-1']).toBeCloseTo(12, 0);
    expect(first['+boat-5']).toBeLessThan(26);
    const last = play('lamp-5').at;
    expect(last['xboat-5']).toBeLessThan(14);
    expect(last['+boat-4']).toBeUndefined();
  });
});

describe('clients', () => {
  it('things, fires and wet people come through the wire as they are', () => {
    const { w, r, foe } = rig();
    place(w, foe, -10.5, -40.5);
    r.heatCell(cell(r, -10.5, -40.5), 5, undefined);
    r.things.heat(thing(r, 'boat-3'), 9, undefined);
    r.wetUnit(foe);
    const st = new StringTable(buildMatchStrings());
    for (let i = 0; i < 40; i++) {
      w.step();
      const s = w.snapshotFor('p1');
      const back = decodeSnapshotMsg(encodeSnapshotMsg(s, st), st).ents;
      for (const e of s.ents.filter((x) => x.kind === 'thing' || x.kind === 'hazard' || x.id === foe.id)) {
        const b = back.find((x) => x.id === e.id)!;
        expect([b.kind, b.sub, b.name, b.hp, b.maxHp, b.shield, b.flags]).toEqual([e.kind, e.sub, e.name, e.hp, e.maxHp, e.shield, e.flags]);
        expect(b.yaw).toBeCloseTo(e.yaw > Math.PI ? e.yaw - 2 * Math.PI : e.yaw, 2);
      }
    }
  });

  it('a client’s own world loses the sunken boat too, and gets the gate back when it shuts', () => {
    const { w, r, me } = rig(withGate);
    const cw = buildCollisionWorld(w.map);
    const off = new Set<string>();
    const sync = (): void => syncThingColliders(cw, w.snapshotFor('p1').ents, off);
    sync();
    expect(groundAt(cw, BOATS[2] - 3, RIVER_Z, 3)).toBeCloseTo(1.15, 2);
    r.things.heat(thing(r, 'boat-3'), 9, undefined);
    stepN(w, 26 * S);
    sync();
    expect(groundAt(cw, BOATS[2] - 3, RIVER_Z, 3)).toBeLessThan(0);
    place(w, me, 0, 41.5);
    r.things.complete(me, thing(r, 'gate'));
    w.step();
    sync();
    expect(off.has('gate')).toBe(true);
    r.things.complete(me, thing(r, 'gate'));
    w.step();
    sync();
    expect(off.has('gate')).toBe(false);
  });
});

describe('the same seed makes the same fire', () => {
  it('tick for tick', () => {
    const run = (): string => {
      const { w, r, me } = rig(undefined, true);
      flame(w, -10.5, -40.5, me);
      r.things.heat(thing(r, 'boat-5'), 9, me.id);
      stepN(w, 15 * S);
      const s: Snapshot = w.snapshotFor('p1');
      return JSON.stringify([burntCells(r), s.ents.map((e) => [e.id, e.sub, e.x, e.y, e.z, e.hp, e.flags])]);
    };
    expect(run()).toBe(run());
  });
});

describe('a whole match on the 演武场', () => {
  it('seven bots, squads and all: nobody throws, nobody ends up in the air or off the map', () => {
    const roles: RoleId[] = ['lord', 'rebel', 'loyalist', 'traitor', 'rebel', 'rebel', 'loyalist'];
    const heroes = ['liubei', 'zhangfei', 'guanyu', 'sunquan', 'huangzhong', 'zhouyu', 'zhangjiao'];
    const warnings: string[] = [];
    let burnt = 0;
    for (const seed of [11, 12]) {
      const w = createWorld({ ...makeInit(roles, heroes, {}, []), seed }, {
        map: playground(), ambient: false, onWarn: (m) => warnings.push(m), botFactory: (seat, d, s) => new HeroBot(seat, d, s),
      });
      for (let i = 0; i < 150 * S && !w.result(); i++) {
        w.step();
        if (i % 30 === 0) {
          burnt = Math.max(burnt, w.react!.burningCells);
          for (const e of w.hittables()) {
            expect(Number.isFinite(e.pos.x + e.pos.y + e.pos.z)).toBe(true);
            expect(Math.abs(e.pos.x)).toBeLessThan(60);
          }
        }
        if (i % 900 === 0) w.snapshotFor('bot-0');
        w.drainEvents();
      }
    }
    expect(warnings).toEqual([]);
    // (with 周瑜 and 张角 at the table something burns)
    expect(burnt).toBeGreaterThan(0);
  }, 90_000);
});

describe('cost', () => {
  it('the real map (no ground data yet) has none of it', () => {
    expect(generateMap(7).things === undefined ? createWorld(makeInit(ROLES), { map: generateMap(7), ambient: false }).react : null).toBeNull();
  });
});

describe('a practice ground renews itself', () => {
  it('a new fleet sails in, solid only once it is in line; grass and jars come back', () => {
    const { w, r } = rig();
    const boat = thing(r, 'boat-1');
    for (const t of r.things.list) if (t.map.type === 'boat') r.things.heat(t, 9, undefined);
    const sunk = until(() => r.things.list.filter((t) => t.map.type === 'boat').every((t) => t.dead), w, 60);
    expect(sunk).toBe(true);
    stepN(w, S * 47);
    expect(boat.dead).toBe(false);
    expect(boat.arrives).toBeGreaterThan(0);
    expect(boat.ent.pos.x).toBeLessThan(boat.map.x - 10);
    const deck = (): number => groundAt(w.cw, boat.map.x, boat.map.z - 1.5, 3);
    expect(deck()).toBeLessThan(0.5);
    // it cannot be lit on the way
    r.things.heat(boat, 9, undefined);
    expect(boat.burning).toBe(false);
    stepN(w, S * 12);
    expect(boat.ent.pos.x).toBeCloseTo(boat.map.x, 3);
    expect(deck()).toBeGreaterThan(1);
    expect(thing(r, 'chain:boat-1:boat-2').dead).toBe(false);
    r.things.heat(boat, 9, undefined);
    expect(boat.burning).toBe(true);
  });
});

function until(ok: () => boolean, w: { step(): void }, secs: number): boolean {
  for (let i = 0; i < secs * 30; i++) {
    if (ok()) return true;
    w.step();
  }
  return ok();
}
