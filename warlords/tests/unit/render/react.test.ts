// The view of the reactions (src/render/react): how entity state becomes looks, the wind field, the burning
// ground, and that the buffers keep their size whatever burns.
import * as THREE from 'three';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { GROUND, type MapData, type MapThing, type ThingType } from '../../../src/core/map';
import type { GameEvent, ViewEntity } from '../../../src/core/types';
import { VF_BURNING, VF_DEAD, VF_OPENED, VF_WET } from '../../../src/core/types';
import { camPose, parseCam, REACT_CAMS } from '../../../src/render/dev/reactCameras';
import { ReactTimeline, TIMELINE_END, TURN_AT } from '../../../src/render/dev/reactTimeline';
import { QUALITY_PRESETS } from '../../../src/render/quality';
import { MAX_FLAMES, MAX_PUFFS, columnSeed, fireNoise } from '../../../src/render/react/fireField';
import { GroundState, blazeHeat } from '../../../src/render/react/groundState';
import { mapReacts, ReactLayer, reactHazard } from '../../../src/render/react/reactLayer';
import { ARROWS_PER_THING, arrowsShown, linkHeat } from '../../../src/render/react/thingExtras';
import { BRIDGE_DROP, BRIDGE_HOLD, SINK_TIME, ThingLayer, thingLook } from '../../../src/render/react/thingLayer';
import { T, THING_STRIDE } from '../../../src/render/react/thingMaterial';
import { FRONT_SPEED, WindField, type WindSample, windUniforms } from '../../../src/render/react/wind';
import type { Effects } from '../../../src/render/vfx/effects';
import { THINGS } from '../../../src/sim/react/materials';
import { playground } from '../../../src/sim/react/playground';

const TYPES = Object.keys(THINGS) as ThingType[];
const calm = (_x: number, _z: number, o: WindSample): WindSample => Object.assign(o, { dx: 0, dz: 1, k: 0.5, g: 0.5 });

/** Every kind of effect call lands here and does nothing. */
const fx = (): Effects => {
  const any: unknown = new Proxy(() => undefined, { get: (_t, k) => (k === 'then' ? undefined : any), apply: () => undefined });
  return any as Effects;
};
const entityOf = (t: MapThing, id: number, o: Partial<ViewEntity> = {}): ViewEntity =>
  ({ id, kind: 'thing', sub: t.type, name: t.id, x: t.x, y: t.y, z: t.z, yaw: t.rot, pitch: 0, hp: 1, maxHp: 1, flags: 0, speed: 0, shield: 0, ...o }) as ViewEntity;
/** one thing of every kind on the playground's ground */
const allThings = (): MapData => {
  const map = playground();
  map.things = TYPES.map((type, i) => ({ id: `x-${type}`, type, x: -40 + (i % 9) * 10, y: type === 'lantern' ? 3 : 0.5, z: 30 + Math.floor(i / 9) * 14, rot: i * 0.4, sx: type === 'boat' || type === 'strawBoat' ? 12 : 2.4, sy: 2, sz: type === 'boat' || type === 'strawBoat' ? 5 : 2 }));
  return map;
};

let layer: ReactLayer | null = null;
afterEach(() => {
  layer?.dispose();
  layer = null;
});

describe('things', () => {
  it('reads the flags of an entity', () => {
    expect(thingLook({ flags: 0 })).toEqual({ burning: false, wet: false, open: false, broken: false });
    expect(thingLook({ flags: VF_BURNING | VF_WET })).toEqual({ burning: true, wet: true, open: false, broken: false });
    expect(thingLook({ flags: VF_DEAD | VF_OPENED })).toEqual({ burning: false, wet: false, open: true, broken: true });
  });

  it('shows arrows in proportion to the rounds kept', () => {
    expect(arrowsShown(0, 60)).toBe(0);
    expect(arrowsShown(1, 160)).toBe(1);
    expect(arrowsShown(30, 60)).toBe(30);
    expect(arrowsShown(160, 160)).toBe(ARROWS_PER_THING);
    expect(arrowsShown(999, 60)).toBeLessThanOrEqual(ARROWS_PER_THING);
  });

  it('builds every kind of thing, full and cheap', () => {
    for (const low of [false, true]) {
      const l = new ThingLayer(allThings(), { broke: () => {}, caught: () => {} }, low);
      expect(l.rows).toHaveLength(TYPES.length);
      expect(l.triangles).toBeGreaterThan(1000);
      expect(l.triangles).toBeLessThan(80_000);
      for (const m of l.group.children as THREE.Mesh[]) {
        const p = m.geometry?.getAttribute('position');
        if (!p || !/^things_/.test(m.name)) continue;
        for (const v of p.array as Float32Array) if (!Number.isFinite(v)) throw new Error(`${m.name}: ${v}`);
      }
      l.dispose();
    }
  });

  it('stands arrows in the straw that keeps them', () => {
    const map = allThings();
    const l = new ThingLayer(map, { broke: () => {}, caught: () => {} });
    const things = map.things ?? [];
    for (const type of ['strawBoat', 'strawMan', 'hay'] as const) {
      const i = things.findIndex((t) => t.type === type);
      const before = l.arrows.count;
      l.apply(entityOf(things[i], 100 + i, { shield: 20 }));
      l.update(0.016, 0, calm);
      expect(l.arrows.count - before, type).toBe(arrowsShown(20, THINGS[type].keeps ?? 0));
    }
    l.dispose();
  });

  it('a boat catches, blackens, breaks once and goes down', () => {
    const map = playground();
    const broke = vi.fn();
    const caught = vi.fn();
    const l = new ThingLayer(map, { broke, caught });
    const i = (map.things ?? []).findIndex((t) => t.type === 'boat');
    const t = (map.things ?? [])[i];
    const say = (flags: number): void => l.apply(entityOf(t, 7, { flags }));
    say(0);
    l.update(0.1, 0, calm);
    say(VF_BURNING);
    for (let k = 0; k < 60; k++) l.update(0.1, k * 0.1, calm);
    expect(caught).toHaveBeenCalledTimes(1);
    const row = l.rows[i];
    expect(row.char).toBeGreaterThan(0.4);
    const at = i * THING_STRIDE;
    const floating = l.state[at + T.dy];
    for (let k = 0; k < 40; k++) {
      say(VF_DEAD);
      l.update(0.1, 6 + k * 0.1, calm);
    }
    expect(broke).toHaveBeenCalledTimes(1);
    expect(row.brokenFor).toBeGreaterThan(SINK_TIME);
    expect(l.state[at + T.dy]).toBeLessThan(floating - 1.4);
    expect(l.state[at + T.split]).toBeGreaterThan(0.1);
    l.dispose();
  });

  it('what was broken before we came is a wreck without a bang', () => {
    const map = playground();
    const broke = vi.fn();
    const l = new ThingLayer(map, { broke, caught: () => {} });
    const t = (map.things ?? []).find((x) => x.type === 'boat') as MapThing;
    l.apply(entityOf(t, 7, { flags: VF_DEAD }));
    l.update(0.016, 0, calm);
    expect(broke).not.toHaveBeenCalled();
    expect(l.about(7, 0, 0)?.brokenFor).toBe(Infinity);
    l.dispose();
  });

  it('a bridge hangs lower rope by rope, holds its breath, then falls; who stands on it goes down with the deck', () => {
    const map = playground();
    const l = new ThingLayer(map, { broke: () => {}, caught: () => {} });
    const t = (map.things ?? []).find((x) => x.type === 'ropeBridge') as MapThing;
    const r = l.rows.find((x) => x.t === t)!;
    let now = 0;
    const run = (hp: number, flags: number, secs: number): void => {
      for (let k = 0; k < secs * 60; k++) {
        l.apply(entityOf(t, 9, { hp, maxHp: 500, flags }));
        l.update(1 / 60, (now += 1 / 60), calm);
      }
    };
    run(500, 0, 0.5);
    expect(l.deckShift(t.x, t.y, t.z)).toBe(0);
    run(330, 0, 1.5);
    expect(r.drop).toBeCloseTo(BRIDGE_DROP[1], 2);
    // a step off the middle, on the side that fell and on the one that holds
    const c = Math.cos(t.rot);
    const s = Math.sin(t.rot);
    const at = (q: number): number => l.deckShift(t.x + q * s, t.y, t.z + q * c);
    expect(Math.min(at(1.2), at(-1.2))).toBeLessThan(-0.25);
    expect(Math.max(at(1.2), at(-1.2))).toBeGreaterThan(-0.06);
    // the event and the snapshot tell of the same rope: it is counted once
    l.creak(r);
    expect(r.cuts).toBe(2);
    l.creak(r);
    run(160, 0, 1.5);
    expect(r.cuts).toBe(2);
    expect(r.drop).toBeCloseTo(BRIDGE_DROP[2], 2);
    const o = l.rows.indexOf(r) * THING_STRIDE;
    run(0, VF_DEAD, BRIDGE_HOLD - 0.05);
    expect(l.state[o + T.bend]).toBe(0);
    run(0, VF_DEAD, 1.5);
    expect(Math.abs(l.state[o + T.bend])).toBeCloseTo(1, 1);
    expect(at(0)).toBe(0);
    l.dispose();
  });

  it('a chain glows from the burning boat outward, and when it is cut both halves hang from their boats', () => {
    // the front is the hottest, what lies before it is black, what lies behind it dull
    expect(linkHeat(0.8, 0.4, 0, 1)).toBe(0);
    expect(linkHeat(0.42, 0.4, 0, 1)).toBeGreaterThan(linkHeat(0.05, 0.4, 0, 1));
    expect(linkHeat(0.05, 0.4, 0, 1)).toBeGreaterThan(0.3);
    const map = playground();
    const l = new ThingLayer(map, { broke: () => {}, caught: () => {} });
    const chain = (map.things ?? []).find((x) => x.type === 'chain') as MapThing;
    const boat = (map.things ?? []).find((x) => x.id === chain.links![0]) as MapThing;
    const strand = l.chains.strands.find((x) => l.rows[x.row].t === chain)!;
    expect(l.chains.strands.length).toBe(2 * (map.things ?? []).filter((x) => x.type === 'chain').length);
    for (let k = 0; k < 60; k++) {
      l.apply(entityOf(boat, 3, { flags: VF_BURNING }));
      l.update(1 / 30, k / 30, calm);
    }
    expect(Math.max(strand.fromA, strand.fromB)).toBeGreaterThan(0.2);
    expect(Math.min(strand.fromA, strand.fromB)).toBe(0);
    const n = strand.p.length / 3;
    const y = (i: number): number => strand.p[i * 3 + 1];
    const middle = y(n >> 1);
    l.apply(entityOf(chain, 4, { flags: 0 }));
    for (let k = 0; k < 90; k++) {
      l.apply(entityOf(chain, 4, { flags: VF_DEAD }));
      l.update(1 / 30, 2 + k / 30, calm);
    }
    expect(strand.cut).toBeGreaterThan(1);
    expect(y(strand.cut)).toBeLessThan(middle - 0.35);
    expect(y(strand.cut + 1)).toBeLessThan(middle - 0.35);
    // the ends stay on their rings, and nothing has stretched
    expect(y(0)).toBeGreaterThan(middle);
    expect(y(n - 1)).toBeGreaterThan(middle);
    for (let i = 0; i < n - 1; i++) {
      if (i === strand.cut) continue;
      const d = Math.hypot(strand.p[i * 3 + 3] - strand.p[i * 3], y(i + 1) - y(i), strand.p[i * 3 + 5] - strand.p[i * 3 + 2]);
      expect(d).toBeLessThan(strand.seg * 1.5);
    }
    l.dispose();
  });

  it('arrows in the straw wear the feathers of the hero who leads', () => {
    const map = playground();
    const l = new ThingLayer(map, { broke: () => {}, caught: () => {} });
    l.featherOf = (id) => (id === 5 ? 0x123456 : 0xe4dcc8);
    const t = (map.things ?? []).find((x) => x.type === 'strawMan') as MapThing;
    l.apply(entityOf(t, 7, { shield: 20, owner: 5 }));
    l.update(0.016, 0, calm);
    const x = (l.arrows.mesh.geometry.getAttribute('iX') as THREE.InterleavedBufferAttribute).getW(0);
    expect(x).toBe(0x123456);
    l.dispose();
  });

  it('finds the thing an event is about, by its id or by its place', () => {
    const map = playground();
    const l = new ThingLayer(map, { broke: () => {}, caught: () => {} });
    const gong = (map.things ?? []).find((x) => x.type === 'gong') as MapThing;
    expect(l.about(undefined, gong.x + 0.5, gong.z)?.t.id).toBe(gong.id);
    expect(l.about(undefined, 0, -55)).toBeNull();
    l.dispose();
  });
});

describe('wind', () => {
  it('blows toward its yaw', () => {
    const w = new WindField(60);
    w.start(Math.PI / 2, 6); // yaw π/2 looks along −x
    const s = w.sample(3, 4, { dx: 0, dz: 0, k: 0, g: 0 });
    expect(s.dx).toBeCloseTo(-1);
    expect(s.dz).toBeCloseTo(0);
    expect(s.k).toBeCloseTo(1);
    expect(s.g).toBeGreaterThanOrEqual(0);
    expect(s.g).toBeLessThanOrEqual(1);
    w.dispose();
  });

  it('holds its breath before a turn', () => {
    const w = new WindField(60);
    w.start(0, 6);
    w.still = true;
    for (let i = 0; i < 60; i++) w.update(1 / 60);
    expect(w.sample(0, 0, { dx: 0, dz: 0, k: 0, g: 0 }).k).toBeLessThan(0.06);
    w.aim(Math.PI / 2, 8);
    expect(w.still).toBe(false);
    expect(w.turning).toBe(true);
    w.dispose();
  });

  it('a big turn sweeps over the map as a front, a small one is eased in', () => {
    const w = new WindField(60);
    w.start(0, 6);
    w.aim(0.1, 6);
    expect(w.turning).toBe(false);
    w.aim(Math.PI, 9); // now toward +z: the front comes in from −z
    expect(w.turning).toBe(true);
    const o: WindSample = { dx: 0, dz: 0, k: 0, g: 0 };
    for (let i = 0; i < 30; i++) w.update(1 / 30);
    expect(w.frontAt).toBeCloseTo(-68 + FRONT_SPEED, 0);
    expect(w.sample(0, -60, o).dz).toBeGreaterThan(0.9); // behind it: the new wind
    expect(w.sample(0, 40, o).dz).toBeLessThan(-0.9); // ahead of it: still the old one
    expect(w.sample(0, w.frontAt, o).k).toBeGreaterThan(1.5); // along it: a blow
    for (let i = 0; i < 300; i++) w.update(1 / 30);
    expect(w.turning).toBe(false);
    expect(w.sample(0, 40, o).dz).toBeGreaterThan(0.9);
    w.dispose();
    expect(windUniforms.uWindB.value.w).toBe(0);
  });
});

describe('burning ground', () => {
  const cell = (id: number, sub: string, x: number, z: number, hp = 10): ViewEntity => ({ id, kind: 'hazard', sub, x, y: 0, z, yaw: 0, hp, maxHp: 10, flags: 0, shield: 0, speed: 0 }) as unknown as ViewEntity;

  it('warns, burns, and stays black', () => {
    const g = new GroundState(playground());
    const i = g.cellAt(-10, -20);
    const run = (sub: string | null, s: number): void => {
      for (let t = 0; t < s; t += 0.05) {
        g.begin();
        if (sub) g.mark(cell(1, sub, -10, -20));
        g.end(0.05);
      }
    };
    run('kindle', 0.6);
    expect(g.kindle[i]).toBe(1);
    expect(g.heat[i]).toBe(0);
    run('blaze', 3);
    expect(g.kindle[i]).toBe(0);
    expect(g.heat[i]).toBeCloseTo(1);
    expect(g.char[i]).toBe(1);
    run(null, 4);
    expect(g.heat[i]).toBe(0);
    expect(g.char[i]).toBe(1);
    expect(g.liveCount).toBe(0);
    g.dispose();
  });

  it('sinks over its last quarter of fuel', () => {
    expect(blazeHeat(10, 10)).toBe(1);
    expect(blazeHeat(5, 10)).toBe(1);
    expect(blazeHeat(1, 10)).toBeCloseTo(0.4);
    expect(blazeHeat(0, 10)).toBe(0.25);
  });

  it('is only drawn here for the kinds this layer owns', () => {
    expect(['kindle', 'blaze', 'smoke', 'steam'].every(reactHazard)).toBe(true);
    expect(reactHazard('fire')).toBe(false);
    expect(mapReacts(playground())).toBe(true);
    expect(mapReacts({ ...playground(), ground: undefined, things: undefined, wind: undefined })).toBe(false);
  });
});

describe('the whole layer', () => {
  it('keeps its buffers whatever burns, on every tier, and allocates no new ones', () => {
    const map = playground();
    const l = (layer = new ReactLayer(map, fx(), false));
    const g = map.ground!;
    const ents: ViewEntity[] = (map.things ?? []).map((t, i) => entityOf(t, i + 1, { flags: VF_BURNING }));
    // far more than the rules allow at once
    for (let i = 0; i < g.mat.length && ents.length < 400; i++)
      if (GROUND[g.mat[i]] !== 'none') ents.push({ id: 1000 + i, kind: 'hazard', sub: 'blaze', x: -60 + ((i % g.cols) + 0.5) * 3, y: 0, z: -60 + (Math.floor(i / g.cols) + 0.5) * 3, yaw: 0, hp: 10, maxHp: 10, flags: 0 } as unknown as ViewEntity);
    for (let k = 0; k < 14; k++) ents.push({ id: 2000 + k, kind: 'hazard', sub: k % 2 ? 'steam' : 'smoke', x: k * 4 - 20, y: 0, z: 5, yaw: 0, hp: 5, maxHp: 9, radius: 4, flags: 0 } as unknown as ViewEntity);
    const cam = new THREE.Vector3(0, 6, 30);
    const attr = l.flames.mesh.geometry.getAttribute('iA');
    for (const q of ['potato', 'low', 'medium', 'high', 'ultra'] as const) {
      l.setQuality(QUALITY_PRESETS[q]);
      for (let f = 0; f < 40; f++) l.update(0.05, f * 0.05, ents, cam);
      const s = l.stats;
      expect(s.flames, q).toBeGreaterThan(200);
      expect(s.flames, q).toBeLessThanOrEqual(MAX_FLAMES);
      expect(s.puffs, q).toBeGreaterThan(50);
      expect(s.puffs, q).toBeLessThanOrEqual(MAX_PUFFS);
      // every burning cell has its share: none is left out because the buffer ran full
      expect(s.cells).toBeGreaterThan(100);
    }
    expect(l.flames.mesh.geometry.getAttribute('iA')).toBe(attr);
    expect((attr.array as Float32Array).length).toBe(MAX_FLAMES * 4);
  });

  it('takes every event, with and without an entity', () => {
    const map = playground();
    const l = (layer = new ReactLayer(map, fx(), true));
    const ents = (map.things ?? []).map((t, i) => entityOf(t, i + 1));
    l.update(0.016, 0, ents, new THREE.Vector3());
    const kinds = ['ignite', 'douse', 'snap', 'creak', 'collapse', 'shock', 'ring', 'spill', 'windWarn', 'windTurn', 'stick', 'pluck', 'birds'] as const;
    for (const k of kinds)
      for (const id of [undefined, 1, 999]) {
        const ev: GameEvent = { t: 'react', k, pos: { x: 44, y: 1, z: 14 }, id, yaw: 1 };
        expect(() => l.handle([ev]), `${k} ${id}`).not.toThrow();
      }
    expect(() => l.update(0.016, 0.016, ents, new THREE.Vector3())).not.toThrow();
  });

  it('puffs of one column leave one after the other', () => {
    const phase = (k: number): number => (columnSeed(k, 8, 0.5, 0.3) * 9.13) % 1;
    const p = Array.from({ length: 8 }, (_, k) => phase(k)).sort((a, b) => a - b);
    for (let i = 1; i < p.length; i++) expect(p[i] - p[i - 1]).toBeCloseTo(1 / 8, 3);
    expect(fireNoise()).toBe(fireNoise());
  });
});

describe('the written play', () => {
  const run = (to: number): { v: ReactTimeline; evs: GameEvent[] } => {
    const v = new ReactTimeline();
    const evs: GameEvent[] = [];
    while (v.t < to - 1e-6) {
      v.update(1 / 30);
      evs.push(...v.drainEvents());
    }
    return { v, evs };
  };

  it('is the same every time', () => {
    const a = run(20);
    const b = run(20);
    expect(JSON.stringify(a.v.entities())).toBe(JSON.stringify(b.v.entities()));
    expect(a.evs).toEqual(b.evs);
  });

  it('tells the whole story in order: field, first boat, the chain, sinking, the wind', () => {
    const v = new ReactTimeline();
    const first: Record<string, number> = {};
    const mark = (k: string): void => void (first[k] ??= v.t);
    while (v.t < TIMELINE_END) {
      v.update(1 / 30);
      const boats = v.entities().filter((e) => e.sub === 'boat');
      if (v.entities().some((e) => e.sub === 'blaze')) mark('field');
      if (boats.some((e) => e.flags & VF_BURNING)) mark('boat');
      if (boats.filter((e) => e.flags & VF_BURNING).length >= 3) mark('chain');
      if (boats.some((e) => e.flags & VF_DEAD)) mark('sink');
      for (const e of v.drainEvents()) if (e.t === 'react' && e.k === 'windTurn') mark('turn');
    }
    expect(first.field).toBeLessThan(first.boat);
    expect(first.boat).toBeLessThan(first.chain);
    expect(first.chain).toBeLessThan(first.sink);
    expect(first.sink).toBeLessThan(first.turn);
    expect(first.turn).toBeCloseTo(TURN_AT, 0);
  });

  it('every camera looks where it says', () => {
    for (const [name, c] of Object.entries(REACT_CAMS)) {
      const p = camPose(parseCam(name));
      const d = Math.hypot(c.look.x - c.pos.x, c.look.y - c.pos.y, c.look.z - c.pos.z);
      expect(c.pos.x - Math.sin(p.yaw) * Math.cos(p.pitch) * d, name).toBeCloseTo(c.look.x, 4);
      expect(c.pos.y + Math.sin(p.pitch) * d, name).toBeCloseTo(c.look.y, 4);
    }
    expect(parseCam('1,2,3,4,5,6').look).toEqual({ x: 4, y: 5, z: 6 });
    expect(parseCam('nowhere')).toBe(REACT_CAMS.wide);
  });
});
