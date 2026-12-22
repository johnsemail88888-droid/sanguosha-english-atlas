// What fire, water, lightning, wind and the things of the map sound like. The router hands over every 'react'
// event and shows this the view once a frame; from the burning cells and things near the listener it keeps one
// fire bed (it grows with how much burns, and comes from where most of it burns), bamboo and reeds popping in it,
// the wind, and it hears jars, crates and basins break by their entities' flags.
//
// Pure logic against the SoundSink, like the router; no allocation per frame beyond what a sound itself needs.
import { GROUND, GROUND_CELL, type MapData, type MapThing } from '../core/map';
import type { Vec3 } from '../core/math';
import type { EntityId, GameEvent, ReactKind, ViewEntity } from '../core/types';
import { VF_BURNING, VF_DEAD } from '../core/types';
import type { SfxName } from './catalog';
import type { SoundSink } from './router';

type ReactEvent = Extract<GameEvent, { t: 'react' }>;

/** fire further away than this is not part of the bed (m) */
export const FIRE_EARSHOT = 60;
/** how many burning cells at arm's length make the full roar */
const FULL_FIRE = 9;
/** the bed is played from at most this far, in the fire's direction: its level is worked out here */
const BED_AT = 3;
/** things as loud as this many burning cells */
const THING_FIRE: Partial<Record<string, number>> = { boat: 7, strawBoat: 7, tent: 3, hay: 2.5, gate: 3, ropeBridge: 3, crate: 1.5, strawMan: 1.2, banner: 0.6 };
/** m/s of wind: the bed is heard from … to its full level at … */
const WIND_FROM = 1;
const WIND_FULL = 11;
const HOWL_FROM = 6.5;
/** seconds between two pops of one burning reed bed right beside you, at the fastest */
const POP_GAP = 0.09;

/** What a broken thing sounds like. */
const BREAKS: Partial<Record<string, readonly [SfxName, string]>> = {
  boat: ['collapse', 'boat'], strawBoat: ['collapse', 'boat'], ropeBridge: ['collapse', 'bridge'], gate: ['collapse', 'wood'], dam: ['collapse', 'wood'], crate: ['collapse', 'wood'],
  tent: ['collapse', 'straw'], hay: ['collapse', 'straw'], strawMan: ['collapse', 'straw'], banner: ['collapse', 'straw'],
  waterJar: ['jarBreak', 'water'], oilJar: ['jarBreak', 'oil'], brazier: ['jarBreak', 'coals'], lantern: ['ropeSnap', ''], qin: ['ropeSnap', ''],
};

/** 0..1: how loud `cells` burning cells' worth of fire is (each new one adds less). */
export const fireLevel = (cells: number): number => (cells <= 0 ? 0 : Math.min(1, Math.pow(cells / FULL_FIRE, 0.55)));
/** 0..1: the wind bed for a speed in m/s. */
export const windLevel = (speed: number): number => Math.min(1, Math.max(0, (speed - WIND_FROM) / (WIND_FULL - WIND_FROM)));

export class ReactSounds {
  /** last flags of each thing (what was broken when we came makes no sound) */
  private readonly flags = new Map<EntityId, number>();
  private readonly gates = new Map<string, number>();
  /** cells of the ground grid whose burning pops: reeds, and grass under bamboo */
  private pops: Uint8Array | null = null;
  private map: MapData | null = null;
  private nextPop = 0;
  private windNow = 0;
  /** what the last scan found, for tests and the dev page */
  fire = 0;
  readonly fireAt: Vec3 = { x: 0, y: 0, z: 0 };

  constructor(private readonly sink: SoundSink) {}

  reset(): void {
    this.flags.clear();
    this.gates.clear();
    this.pops = null;
    this.map = null;
    this.nextPop = 0;
    this.windNow = 0;
    this.fire = 0;
  }

  private gate(key: string, gap: number, now: number): boolean {
    const last = this.gates.get(key);
    if (last !== undefined && now - last < gap) return false;
    this.gates.set(key, now);
    return true;
  }

  // ── one-shots ───────────────────────────────────────────────────────────
  event(ev: ReactEvent, get: (id: EntityId) => ViewEntity | undefined, map: MapData | undefined, now: number): void {
    const e = ev.id !== undefined ? get(ev.id) : undefined;
    const type = e?.kind === 'thing' ? e.sub : this.thingAt(map, ev.pos, ev.k);
    const pos = { x: ev.pos.x, y: ev.pos.y + 0.6, z: ev.pos.z };
    switch (ev.k) {
      case 'ignite': {
        const size = Math.min(1.6, 0.7 + 0.13 * (THING_FIRE[type ?? ''] ?? 0));
        if (this.gate(type ? `ignite:${ev.id}` : 'ignite', type ? 0.5 : 0.22, now)) this.sink.play('ignite', { pos, size });
        return;
      }
      case 'douse':
        if (this.gate('douse', 0.12, now)) this.sink.play('steam', { pos, size: e && e.kind !== 'thing' ? 0.6 : 1.1 });
        return;
      case 'creak':
        this.sink.play('creak', { pos, variant: type === 'boat' || type === 'strawBoat' ? 'hull' : 'rope' });
        return;
      case 'snap':
      case 'collapse':
      case 'spill':
        return this.broke(type, ev.k, pos, now);
      case 'shock':
        if (this.gate('shock', 0.1, now)) this.sink.play('waterShock', { pos });
        return;
      case 'ring':
        if (type !== 'gong' && type !== 'qin' && !this.gate('drum', 0.2, now)) return;
        this.sink.play('alarm', { pos, variant: type === 'gong' ? 'gong' : type === 'qin' ? 'qin' : 'drum' });
        this.sink.dipMusic(5, 1.2);
        return;
      case 'windWarn':
        // the drum where it is beaten, and the air itself, which is everywhere
        if (this.gate('drum', 0.2, now)) this.sink.play('alarm', { pos, variant: 'drum' });
        this.sink.play('windGust', { variant: 'warn' });
        this.sink.dipMusic(6, 3);
        return;
      case 'windTurn':
        this.sink.play('windGust', { variant: 'turn' });
        this.sink.dipMusic(6, 1.8);
        return;
      case 'stick':
        if (this.gate(`stick:${ev.id ?? ''}`, 0.05, now)) this.sink.play('straw', { pos, variant: 'stick' });
        return;
      case 'pluck':
        this.sink.play('straw', { pos, variant: 'pluck' });
        return;
      case 'birds':
        this.sink.play('birds', { pos: { ...pos, y: pos.y + 3 } });
        return;
      default:
        return;
    }
  }

  /** A thing gave way: said by an event, by its entity's flag, or by both (heard once). */
  private broke(type: string | undefined, k: ReactKind, pos: Vec3, now: number): void {
    const [name, variant] = BREAKS[type ?? ''] ?? (k === 'snap' ? (['ropeSnap', ''] as const) : k === 'spill' ? (['jarBreak', 'water'] as const) : (['collapse', 'wood'] as const));
    // (a rope of a bridge parts before the bridge falls: that is a snap, not the fall)
    const rope = k === 'snap' && type === 'ropeBridge';
    // (keyed by place: the event may name no entity, the flag always does)
    if (!this.gate(`${rope ? 'rope' : 'broke'}:${Math.round(pos.x)},${Math.round(pos.z)}`, rope ? 0.3 : 2, now)) return;
    this.sink.play(rope ? 'ropeSnap' : name, rope || !variant ? { pos } : { pos, variant });
    if (type === 'waterJar') this.sink.play('splash', { pos, delay: 0.08 });
    if (type === 'lantern') this.sink.play('ignite', { pos, size: 0.6, delay: 0.75 });
    if (variant === 'boat' || variant === 'bridge') this.sink.dipMusic(4, 0.8);
  }

  /** Events that name no entity: the thing standing there that this can be about. */
  private thingAt(map: MapData | undefined, p: Vec3, k: ReactKind): string | undefined {
    if (!map?.things || k === 'ignite' || k === 'douse' || k === 'shock' || k === 'birds') return undefined;
    let best: MapThing | undefined;
    let bd = Infinity;
    for (const t of map.things) {
      const reach = Math.max(t.sx, t.sz) / 2 + 2.5;
      const d = Math.hypot(t.x - p.x, t.z - p.z);
      if (d < reach && d < bd) {
        bd = d;
        best = t;
      }
    }
    return best?.type;
  }

  // ── every frame ─────────────────────────────────────────────────────────
  scan(ents: readonly ViewEntity[], map: MapData | undefined, lis: Vec3, now: number, dt: number): void {
    if (!map || !(map.ground || map.things?.length || map.wind)) return;
    if (map !== this.map) {
      this.map = map;
      this.pops = popCells(map);
    }
    let sum = 0;
    let near = 0;
    let pops = 0;
    let sx = 0;
    let sy = 0;
    let sz = 0;
    let popX = 0;
    let popY = 0;
    let popZ = 0;
    let popD = Infinity;
    let wind = map.wind?.speed ?? 0;
    for (const e of ents) {
      let cells = 0;
      let pop = false;
      if (e.kind === 'hazard') {
        if (e.sub !== 'blaze') continue;
        cells = 1;
        const c = this.pops && map.ground ? cellOf(map, e.x, e.z) : -1;
        pop = c >= 0 && this.pops?.[c] === 1;
      } else if (e.kind === 'thing') {
        if (e.sub === 'wind') {
          wind = e.speed ?? wind;
          continue;
        }
        const was = this.flags.get(e.id);
        if (was !== e.flags) {
          this.flags.set(e.id, e.flags);
          if (was !== undefined && e.flags & VF_DEAD && !(was & VF_DEAD)) this.broke(e.sub, 'collapse', { x: e.x, y: e.y + 0.6, z: e.z }, now);
        }
        if (!(e.flags & VF_BURNING) || e.flags & VF_DEAD) continue;
        cells = THING_FIRE[e.sub] ?? 0.5;
      } else continue;
      const dx = e.x - lis.x;
      const dy = e.y - lis.y;
      const dz = e.z - lis.z;
      const d = Math.hypot(dx, dy, dz);
      if (d > FIRE_EARSHOT) continue;
      // loudness of one cell from here; what is close weighs most, in level and in direction
      const w = (cells * (1 - d / FIRE_EARSHOT)) / (1 + d / 7);
      sum += w;
      if (d < 26) near += (cells * (1 - d / 26)) / (1 + d / 4);
      sx += (dx / Math.max(d, 1)) * w;
      sy += (dy / Math.max(d, 1)) * w;
      sz += (dz / Math.max(d, 1)) * w;
      if (pop && d < 34) {
        pops += 1 / (1 + d / 8);
        if (d < popD || (this.nextPop <= now && Math.random() < 0.3)) {
          popD = d;
          popX = e.x;
          popY = e.y;
          popZ = e.z;
        }
      }
    }
    this.fire = fireLevel(sum);
    if (sum > 0.02) {
      // fire on one side pans hard; fire all round comes from everywhere
      const k = BED_AT / sum;
      this.fireAt.x = lis.x + sx * k;
      this.fireAt.y = lis.y + sy * k;
      this.fireAt.z = lis.z + sz * k;
      this.sink.loop('react:blaze', 'blaze', { pos: this.fireAt, gain: 0.95 * this.fire, keepAlive: 0.7, priority: 3 });
      const crackle = fireLevel(near);
      if (crackle > 0.06) this.sink.loop('react:crackle', 'crackling', { pos: this.fireAt, gain: 0.6 * crackle, keepAlive: 0.6, priority: 2 });
    }
    if (pops > 0 && now >= this.nextPop) {
      if (this.nextPop > 0) this.sink.play('bambooPop', { pos: { x: popX, y: popY + 0.5, z: popZ }, gain: 0.55 + 0.45 * Math.random() });
      this.nextPop = now + POP_GAP + (-Math.log(1 - Math.random() * 0.95) * 0.5) / Math.min(4, pops);
    }
    // the wind follows its thing over a second or so
    this.windNow += (wind - this.windNow) * (dt > 0 ? 1 - Math.exp(-dt * 1.4) : 1);
    const w = windLevel(this.windNow);
    if (w > 0.02) this.sink.loop('react:wind', 'wind', { gain: 0.5 * w, keepAlive: 1, priority: 1 });
    const h = Math.min(1, Math.max(0, (this.windNow - HOWL_FROM) / 5));
    if (h > 0.03) this.sink.loop('react:howl', 'howl', { gain: 0.28 * h, keepAlive: 1, priority: 0 });
  }

  /** Forget things that are gone from the view and old gates (the router calls it now and then). */
  prune(now: number): void {
    for (const [k, t] of this.gates) if (now - t > 30) this.gates.delete(k);
  }
}

const cellOf = (map: MapData, x: number, z: number): number => {
  const g = map.ground;
  if (!g) return -1;
  const c = Math.floor((x + map.size / 2) / GROUND_CELL);
  const r = Math.floor((z + map.size / 2) / GROUND_CELL);
  return c < 0 || r < 0 || c >= g.cols || r >= g.rows ? -1 : r * g.cols + c;
};

/** Reeds are hollow and pop like the bamboo that stands over its own patch of grass. */
function popCells(map: MapData): Uint8Array | null {
  const g = map.ground;
  if (!g) return null;
  const reed = GROUND.indexOf('reed');
  const out = new Uint8Array(g.mat.length);
  for (let i = 0; i < out.length; i++) out[i] = g.mat[i] === reed ? 1 : 0;
  for (const p of map.props) {
    if (p.type !== 'bamboo') continue;
    for (let dz = -1; dz <= 1; dz++)
      for (let dx = -1; dx <= 1; dx++) {
        const c = cellOf(map, p.x + dx * GROUND_CELL, p.z + dz * GROUND_CELL);
        if (c >= 0) out[c] = 1;
      }
  }
  return out;
}
