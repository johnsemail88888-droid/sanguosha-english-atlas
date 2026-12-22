// What the elements and the map's things sound like (src/audio/react.ts), through the event router.
import { beforeEach, describe, expect, it } from 'vitest';
import type { MapData } from '../../../src/core/map';
import type { Vec3 } from '../../../src/core/math';
import type { GameEvent, ReactKind, ViewEntity } from '../../../src/core/types';
import { VF_BURNING, VF_DEAD } from '../../../src/core/types';
import type { SfxName } from '../../../src/audio/catalog';
import { SFX } from '../../../src/audio/catalog';
import { THROTTLE_RULES } from '../../../src/audio/voices';
import { FIRE_EARSHOT, fireLevel, windLevel } from '../../../src/audio/react';
import type { LoopName } from '../../../src/audio/recipes/loops';
import { fakeView } from '../../../src/audio/render';
import { EventRouter } from '../../../src/audio/router';
import type { SoundSink } from '../../../src/audio/router';
import type { LoopOpts, PlayOpts } from '../../../src/audio/sfx';
import type { ViewSource } from '../../../src/render/view';
import { playground } from '../../../src/sim/react/playground';

class RecSink implements SoundSink {
  t = 10;
  lis: Vec3 = { x: 0, y: 1.6, z: 0 };
  plays: { name: SfxName; o: PlayOpts }[] = [];
  loops: { name: LoopName; o: LoopOpts }[] = [];
  now(): number {
    return this.t;
  }
  listener(): Vec3 {
    return this.lis;
  }
  play(name: SfxName, o: PlayOpts = {}) {
    this.plays.push({ name, o: { ...o, pos: o.pos && { ...o.pos } } });
    return { end: this.t + 0.5, stop: () => undefined };
  }
  loop(_key: string, name: LoopName, o: LoopOpts = {}): void {
    this.loops.push({ name, o: { ...o, pos: o.pos && { ...o.pos } } });
  }
  music(): void {}
  dipMusic(): void {}
  autoDowned(): void {}
  downedUrgency(): void {}
}

let sink: RecSink;
let router: EventRouter;
let map: MapData;
let nextId = 1;

beforeEach(() => {
  sink = new RecSink();
  router = new EventRouter(sink);
  map = playground();
  map.wind = undefined;
  nextId = 1;
});

const ent = (kind: ViewEntity['kind'], sub: string, x: number, z: number, o: Partial<ViewEntity> = {}): ViewEntity =>
  ({ id: nextId++, kind, sub, x, y: 0, z, yaw: 0, pitch: 0, speed: 0, hp: 10, maxHp: 10, shield: 0, flags: 0, ...o }) as ViewEntity;
const viewOf = (ents: ViewEntity[]): ViewSource => ({ ...fakeView(ents), map });
const react = (k: ReactKind, o: Partial<Extract<GameEvent, { t: 'react' }>> = {}): GameEvent => ({ t: 'react', k, pos: { x: 0, y: 0, z: 0 }, ...o });
/** the last time each loop was fed */
const heard = (name: LoopName): LoopOpts | undefined => sink.loops.filter((l) => l.name === name).at(-1)?.o;
const names = (): string[] => sink.plays.map((p) => (p.o.variant ? `${p.name}:${p.o.variant}` : p.name));

describe('fire', () => {
  it('is one bed that grows with what burns, never one loop per patch', () => {
    const view = viewOf([ent('hazard', 'blaze', 10, 0)]);
    router.handle([], view);
    const one = heard('blaze')?.gain ?? 0;
    expect(one).toBeGreaterThan(0.02);
    sink.loops = [];
    const field = viewOf(Array.from({ length: 48 }, (_, i) => ent('hazard', 'blaze', 6 + (i % 8) * 3, -9 + Math.floor(i / 8) * 3)));
    router.handle([], field);
    expect(sink.loops.filter((l) => l.name === 'blaze')).toHaveLength(1);
    expect(sink.loops.some((l) => l.name === 'fire')).toBe(false);
    expect(heard('blaze')!.gain!).toBeGreaterThan(one * 2);
    expect(heard('crackling')).toBeDefined();
  });

  it('comes from where most of it burns', () => {
    router.handle([], viewOf([ent('hazard', 'blaze', 20, 0), ent('hazard', 'blaze', 20, 3), ent('hazard', 'blaze', -30, 0)]));
    const p = heard('blaze')!.pos!;
    expect(p.x).toBeGreaterThan(0.5);
    expect(Math.hypot(p.x, p.z)).toBeLessThanOrEqual(3.01);
    // all round: from everywhere
    sink.loops = [];
    router.handle([], viewOf([ent('hazard', 'blaze', 8, 0), ent('hazard', 'blaze', -8, 0), ent('hazard', 'blaze', 0, 8), ent('hazard', 'blaze', 0, -8)]));
    expect(Math.hypot(heard('blaze')!.pos!.x, heard('blaze')!.pos!.z)).toBeLessThan(0.1);
  });

  it('a warning, a cold field and one out of earshot are silent; a burning boat is not', () => {
    router.handle([], viewOf([ent('hazard', 'kindle', 5, 0), ent('hazard', 'steam', 5, 0), ent('hazard', 'blaze', FIRE_EARSHOT + 5, 0)]));
    expect(sink.loops).toHaveLength(0);
    router.handle([], viewOf([ent('thing', 'boat', 12, 0, { flags: VF_BURNING })]));
    expect(heard('blaze')!.gain!).toBeGreaterThan(0.3);
  });

  it('reeds pop in it, dry grass does not', () => {
    const g = map.ground!;
    const at = (mat: number): [number, number] => {
      const i = g.mat.indexOf(mat);
      return [-60 + ((i % g.cols) + 0.5) * 3, -60 + (Math.floor(i / g.cols) + 0.5) * 3];
    };
    const count = (mat: number): number => {
      const [x, z] = at(mat);
      sink.lis = { x: x + 4, y: 1.6, z };
      sink.plays = [];
      const view = viewOf([ent('hazard', 'blaze', x, z)]);
      for (let i = 0; i < 300; i++) {
        sink.t += 1 / 30;
        router.handle([], view);
      }
      return sink.plays.filter((p) => p.name === 'bambooPop').length;
    };
    expect(count(3)).toBeGreaterThan(4);
    expect(count(2)).toBe(0);
  });

  it('levels stay in 0..1 and never fall as more burns', () => {
    let last = 0;
    for (let c = 0; c < 200; c++) {
      expect(fireLevel(c)).toBeGreaterThanOrEqual(last);
      last = fireLevel(c);
    }
    expect(last).toBe(1);
    expect(windLevel(0)).toBe(0);
    expect(windLevel(30)).toBe(1);
  });
});

describe('wind', () => {
  it('has a bed that follows its speed, and howls in a gale', () => {
    const w = ent('thing', 'wind', 0, 0, { speed: 4 });
    const view = viewOf([w]);
    const run = (s: number): void => {
      for (let i = 0; i < s * 30; i++) {
        sink.t += 1 / 30;
        router.handle([], view);
      }
    };
    run(3);
    const soft = heard('wind')!.gain!;
    expect(heard('howl')).toBeUndefined();
    w.speed = 11;
    run(6);
    expect(heard('wind')!.gain!).toBeGreaterThan(soft * 2);
    expect(heard('howl')).toBeDefined();
  });

  it('ordinary maps stay as they were', () => {
    router.handle([], { ...fakeView([ent('hazard', 'fire', 5, 0)]) });
    expect(sink.loops.map((l) => l.name)).toEqual(['fire']);
  });
});

describe('one-shots', () => {
  const cases: [ReactKind, string | null, string[]][] = [
    ['ignite', null, ['ignite']],
    ['douse', null, ['steam']],
    ['creak', 'ropeBridge', ['creak:rope']],
    ['creak', 'boat', ['creak:hull']],
    ['snap', 'lantern', ['ropeSnap', 'ignite']],
    ['collapse', 'boat', ['collapse:boat']],
    ['collapse', 'ropeBridge', ['collapse:bridge']],
    ['collapse', 'hay', ['collapse:straw']],
    ['spill', 'waterJar', ['jarBreak:water', 'splash']],
    ['spill', 'oilJar', ['jarBreak:oil']],
    ['spill', 'brazier', ['jarBreak:coals']],
    ['shock', null, ['waterShock']],
    ['ring', 'gong', ['alarm:gong']],
    ['ring', 'altar', ['alarm:drum']],
    ['ring', 'qin', ['alarm:qin']],
    ['windWarn', 'altar', ['alarm:drum', 'windGust:warn']],
    ['windTurn', null, ['windGust:turn']],
    ['stick', 'strawMan', ['straw:stick']],
    ['pluck', 'strawMan', ['straw:pluck']],
    ['birds', null, ['birds']],
  ];
  it.each(cases)('%s of %s', (k, type, want) => {
    const e = type ? ent('thing', type, 4, 4) : null;
    router.handle([react(k, { id: e?.id, pos: { x: 4, y: 0, z: 4 } })], viewOf(e ? [e] : []));
    expect(names()).toEqual(want);
  });

  it('knows the thing by its place when the event names no entity', () => {
    const gong = map.things!.find((t) => t.type === 'gong')!;
    router.handle([react('ring', { pos: { x: gong.x, y: gong.y, z: gong.z } })], viewOf([]));
    expect(names()).toEqual(['alarm:gong']);
  });

  it('breaking is heard once, from the event, the flag or both; an old wreck is silent', () => {
    const jar = ent('thing', 'waterJar', 5, 0);
    const wreck = ent('thing', 'boat', 9, 0, { flags: VF_DEAD });
    const view = viewOf([jar, wreck]);
    router.handle([], view);
    expect(names()).toEqual([]);
    jar.flags |= VF_DEAD;
    router.handle([react('spill', { id: jar.id, pos: { x: 5, y: 0, z: 0 } })], view);
    router.handle([], view);
    expect(names()).toEqual(['jarBreak:water', 'splash']);
  });

  it('every new sound has a throttle rule of its own group', () => {
    for (const n of ['ignite', 'bambooPop', 'steam', 'creak', 'ropeSnap', 'collapse', 'jarBreak', 'straw', 'waterShock', 'alarm', 'windGust', 'birds'] as const) expect(THROTTLE_RULES[SFX[n].group], n).toBeDefined();
  });
});
