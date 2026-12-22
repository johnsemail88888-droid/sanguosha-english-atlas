// The elements at work: fire on the ground and on things, water, lightning, wind (docs/REACTIONS.md).
//
//  - Elements change materials (fire + dry grass → blaze), elements change elements (water + fire → steam),
//    materials never change each other. Nothing here asks for a material's name: only its numbers.
//  - Everybody is affected, the one who lit it and his squad too; the credit is the lighter's.
//  - A fire on the ground announces itself for KINDLE_TIME before it hurts.
//  - Lasting state is in entities (kind 'thing', hazards 'kindle' / 'blaze' / 'smoke' / 'steam') and so in
//    every snapshot; one-shot cues are 'react' events.
//  - Rules think 5 times a second and look only at what is changing. A map without ground, things and wind
//    has no Reactions at all (World.react = null). All randomness is the world's.
//
// Things (boats, lanterns, jars, F) live in things' own file: thingRules.ts.
import type { Material, MapData } from '../../core/map';
import { GROUND, GROUND_CELL } from '../../core/map';
import type { Vec3 } from '../../core/math';
import type { DamageType, ElementCause, Entity, EntityId, ReactKind, ViewEntity } from '../../core/types';
import { SIM_DT } from '../../core/types';
import type { RayHit } from '../api';
import { registerHazardKind } from '../hazards';
import { isInWater, terrainAt } from '../physics';
import type { World } from '../world';
import { heroDef } from '../defs';
import { FIRE_REACH, GROUND_MATERIAL, KINDLE_TIME, MATERIALS, MAX_BLAZES, MAX_CLOUDS, WET_GROUND_TIME, WET_TIME, windFactors } from './materials';
import type { MaterialDef } from './materials';
import { Renewal } from './renew';
import { ThingRules } from './thingRules';

// standing in it hurts; brains step out (ai/perception.ts). The rules here do the hurting themselves.
registerHazardKind({ kind: 'blaze', harmful: true, tick: () => true });
registerHazardKind({ kind: 'kindle', harmful: true, tick: () => true });
registerHazardKind({ kind: 'smoke', tick: () => true });
registerHazardKind({ kind: 'steam', tick: () => true });

/** ticks between two thinks (5 per second) */
export const THINK_TICKS = 6;
const THINK_DT = THINK_TICKS * SIM_DT;
/** burning ground and burning things hurt this often */
const PULSE_TICKS = 15;
const PULSE_DT = PULSE_TICKS * SIM_DT;
/** heat a direct flame gives per second */
const FLAME_HEAT = 4;
/** warm ground cools by this much per second */
const COOLING = 0.15;
/** what stepping out of a blaze leaves on you */
const AFTERBURN = { time: 1.5, dps: 8 };
/** lightning into water: how far it reaches, what it does; once per person per SHOCK_GAP */
export const SHOCK_RANGE = 8;
const SHOCK_GAP = 0.5;
const BOLT = { damage: 35, stun: 0.5 };
const SPARK = { damage: 12, stun: 0 };
/** seconds between seeing the light run over the water / the iron and being struck */
export const SHOCK_WARN = 0.6;
/** after a roll: seconds without catching fire again */
const ROLL_SAFE = 1;
/** a horse in the flames: rears this long (its rider cannot shoot), then throws him; one that is part of its rider (马超, 吕布) keeps him and goes slower */
const REAR = { time: 0.6, slow: 0.4, slowTime: 3, again: 4 };
/** a burning man lights what he runs through: patches per burn at most, metres each may still spread */
const CARRY = { cells: 3, reach: 15 };
/** metres every fire may go on when the drum turns the wind */
export const TURN_REACH = 15;
/** oil on the ground */
const OIL: MaterialDef = { ignite: 0.2, fuel: 12, heat: 1.6, cost: 0.5, dps: 26, smoke: 0.7 };

const FRESH = 0;
const KINDLE = 1;
const BLAZE = 2;
const BURNT = 3;

interface Fire {
  cell: number;
  x: number;
  y: number;
  z: number;
  blaze: boolean;
  /** kindling until, then seconds of fuel left */
  until: number;
  fuel: number;
  fuel0: number;
  mat: MaterialDef;
  lighter: EntityId | undefined;
  ent: Entity;
}

interface Cloud {
  ent: Entity;
  born: number;
  until: number;
  r0: number;
  r1: number;
}

interface Strike {
  x: number;
  y: number;
  z: number;
  src: EntityId | undefined;
  power: typeof BOLT;
  /** when it strikes (a bolt shows for SHOCK_WARN first) */
  at: number;
  /** the bolt itself hit them already */
  spare: EntityId[];
}

const NEIGHBOURS = [-1, 0, 1].flatMap((dz) => [-1, 0, 1].map((dx) => ({ dx, dz, d: Math.sqrt(dx * dx + dz * dz) }))).filter((n) => n.d > 0);

export class Reactions {
  readonly map: MapData;
  readonly things: ThingRules;
  /** cells per side of the ground grid (GROUND_CELL m each) */
  readonly n: number;
  /** the wind's entity: yaw = blowing toward (forward = −sin, −cos like every yaw), vel = m/s */
  readonly wind: Entity;
  windSpeed: number;

  private readonly renew: Renewal | null = null;
  private readonly mats: (MaterialDef | null)[];
  private readonly mat: Uint8Array;
  private readonly state: Uint8Array;
  private readonly heat: Float32Array;
  private readonly reach: Float32Array;
  private readonly wetUntil: Float32Array;
  private readonly water: Uint8Array;
  private readonly warmed: Uint8Array;
  private readonly lighter = new Map<number, EntityId | undefined>();
  private hot: number[] = [];
  private fires: Fire[] = [];
  private readonly fireAt = new Map<number, Fire>();
  private clouds: Cloud[] = [];
  private strikes: Strike[] = [];
  private readonly wetUnits = new Map<EntityId, number>();
  private readonly shockedAt = new Map<EntityId, number>();
  private readonly smokedAt = new Map<number, number>();
  /** rolled in the dirt: does not catch until */
  private readonly rolled = new Map<EntityId, number>();
  /** horses that shied: next time they may */
  private readonly reared = new Map<EntityId, number>();
  /** patches each burning person has lit in this burn */
  private readonly carried = new Map<EntityId, number>();
  private readonly steamed = new WeakSet<Entity>();
  /** > 0 while explodeAt reports a blast itself: the emit hook stays quiet */
  mute = 0;
  /** the shock of water / iron is being dealt: it starts nothing new */
  private shocking = false;

  constructor(readonly w: World) {
    const map = w.map;
    this.map = map;
    this.n = Math.ceil(map.size / GROUND_CELL);
    const N = this.n * this.n;
    this.mats = [...GROUND.map((g) => (GROUND_MATERIAL[g] ? MATERIALS[GROUND_MATERIAL[g] as Material] : null)), OIL];
    this.mat = new Uint8Array(N);
    if (map.ground) this.mat.set(map.ground.mat.subarray(0, N));
    this.state = new Uint8Array(N);
    this.heat = new Float32Array(N);
    this.reach = new Float32Array(N);
    this.wetUntil = new Float32Array(N);
    this.warmed = new Uint8Array(N);
    this.water = new Uint8Array(N);
    for (let i = 0; i < N; i++) {
      if (terrainAt(w.cw, this.cx(i), this.cz(i)) >= map.waterLevel - 0.25) continue;
      this.water[i] = 1;
      // nothing burns under water; reeds stand out of it
      if (GROUND[this.mat[i]] !== 'reed') this.mat[i] = 0;
    }
    this.windSpeed = Math.max(0, Math.min(12, map.wind?.speed ?? 0));
    this.wind = w.createEntity('thing', { x: 0, y: 0, z: 0 }, { yaw: map.wind?.yaw ?? 0 });
    this.wind.thing = { id: 'wind', type: 'wind' };
    this.setWind(this.wind.yaw, this.windSpeed);
    this.things = new ThingRules(this);
    if (map.renews) this.renew = new Renewal(this, map.renews);
  }

  /** Fresh grass on burnt ground (renew.ts). */
  regrow(i: number): void {
    if (this.state[i] !== BURNT) return;
    this.state[i] = FRESH;
    this.heat[i] = 0;
    this.mat[i] = this.water[i] && GROUND[this.map.ground?.mat[i] ?? 0] !== 'reed' ? 0 : (this.map.ground?.mat[i] ?? 0);
  }

  static wanted(map: MapData): boolean {
    return map.ground !== undefined || map.wind !== undefined || (map.things?.length ?? 0) > 0;
  }

  // ── every tick ──────────────────────────────────────────────────────────
  step(): void {
    const { w } = this;
    if (this.strikes.length > 0) this.runStrikes();
    this.things.move();
    this.renew?.move();
    if (this.clouds.length > 0) this.moveClouds();
    if (w.tick % PULSE_TICKS === 0) this.hurt();
    if (w.tick % THINK_TICKS !== 0) return;
    this.wetPeople();
    this.carryFire();
    this.takeFlames();
    this.burnGround();
    this.warmGround();
    this.things.think(THINK_DT);
    this.renew?.think();
  }

  /** Is anything going on at all? (tests, profiling) */
  get busy(): boolean {
    return this.fires.length + this.hot.length + this.clouds.length > 0 || this.things.busy;
  }

  // ── ground grid ─────────────────────────────────────────────────────────
  cellAt(x: number, z: number): number {
    const c = Math.floor((x + this.map.size / 2) / GROUND_CELL);
    const r = Math.floor((z + this.map.size / 2) / GROUND_CELL);
    return c < 0 || r < 0 || c >= this.n || r >= this.n ? -1 : r * this.n + c;
  }

  cx(i: number): number {
    return -this.map.size / 2 + ((i % this.n) + 0.5) * GROUND_CELL;
  }

  cz(i: number): number {
    return -this.map.size / 2 + (Math.floor(i / this.n) + 0.5) * GROUND_CELL;
  }

  /** cells whose centre is within r of (x, z), and always the one under it */
  cellsNear(x: number, z: number, r: number): number[] {
    const out: number[] = [];
    const own = this.cellAt(x, z);
    if (own >= 0) out.push(own);
    const lo = (v: number): number => Math.max(0, Math.floor((v - r + this.map.size / 2) / GROUND_CELL));
    const hi = (v: number): number => Math.min(this.n - 1, Math.floor((v + r + this.map.size / 2) / GROUND_CELL));
    for (let row = lo(z); row <= hi(z); row++) {
      for (let col = lo(x); col <= hi(x); col++) {
        const i = row * this.n + col;
        if (i !== own && Math.hypot(this.cx(i) - x, this.cz(i) - z) <= r) out.push(i);
      }
    }
    return out;
  }

  /** fuel left on the ground here (null: nothing to burn, or burnt already) */
  fuelAt(i: number): MaterialDef | null {
    return i < 0 || this.state[i] !== FRESH ? null : this.mats[this.mat[i]];
  }

  isBurning(i: number): boolean {
    return i >= 0 && (this.state[i] === KINDLE || this.state[i] === BLAZE);
  }

  isBurnt(i: number): boolean {
    return i >= 0 && this.state[i] === BURNT;
  }

  isWaterCell(i: number): boolean {
    return i >= 0 && this.water[i] === 1;
  }

  isWetCell(i: number): boolean {
    return i >= 0 && this.wetUntil[i] > this.w.time;
  }

  /** number of cells kindling or burning */
  get burningCells(): number {
    return this.fires.length;
  }

  // ── fire on the ground ──────────────────────────────────────────────────
  /** Warm a patch of ground; `reach` = metres the fire may still go from here. */
  heatCell(i: number, amount: number, src: EntityId | undefined, reach = FIRE_REACH): void {
    if (i < 0 || !(amount > 0)) return;
    const st = this.state[i];
    if (st === BURNT) return;
    if (st !== FRESH) {
      if (reach > this.reach[i]) this.reach[i] = reach;
      return;
    }
    const m = this.mats[this.mat[i]];
    if (!m) return;
    if (this.wetUntil[i] > this.w.time) {
      // fire on wet grass: it only smokes, and dries
      this.wetUntil[i] -= amount;
      if ((this.smokedAt.get(i) ?? -99) < this.w.time - 3) {
        this.smokedAt.set(i, this.w.time);
        this.cloud('smoke', this.cx(i), this.groundY(i), this.cz(i), 2.2, 3.8, 7);
      }
      return;
    }
    if (this.heat[i] <= 0) this.hot.push(i);
    if (this.heat[i] < m.ignite) this.lighter.set(i, src);
    this.heat[i] += amount;
    this.warmed[i] = 1;
    if (reach > this.reach[i]) this.reach[i] = reach;
  }

  heatAround(x: number, z: number, r: number, amount: number, src: EntityId | undefined): void {
    for (const i of this.cellsNear(x, z, r)) this.heatCell(i, amount, src);
  }

  private groundY(i: number): number {
    return Math.max(this.map.waterLevel, terrainAt(this.w.cw, this.cx(i), this.cz(i)));
  }

  /** warm cells catch fire or cool */
  private warmGround(): void {
    if (this.hot.length === 0) return;
    const keep: number[] = [];
    for (const i of this.hot) {
      const m = this.mats[this.mat[i]];
      if (this.state[i] !== FRESH || !m) {
        this.heat[i] = 0;
        continue;
      }
      if (this.heat[i] >= m.ignite && this.fires.length < MAX_BLAZES) {
        this.kindle(i, m);
        continue;
      }
      if (!this.warmed[i]) this.heat[i] -= COOLING * THINK_DT;
      this.warmed[i] = 0;
      if (this.heat[i] > 0) keep.push(i);
      else {
        this.heat[i] = 0;
        this.reach[i] = 0;
      }
    }
    this.hot = keep;
  }

  private kindle(i: number, mat: MaterialDef): void {
    const { w } = this;
    this.heat[i] = 0;
    this.warmed[i] = 0;
    this.state[i] = KINDLE;
    const x = this.cx(i);
    const y = this.groundY(i);
    const z = this.cz(i);
    const lighter = this.lighter.get(i);
    this.lighter.delete(i);
    const fuel = mat.fuel * (0.85 + 0.3 * w.rng.next());
    const f: Fire = { cell: i, x, y, z, blaze: false, until: w.time + KINDLE_TIME, fuel, fuel0: fuel, mat, lighter, ent: this.field('kindle', x, y, z, 1.7, { warn: 1 }) };
    this.fires.push(f);
    this.fireAt.set(i, f);
    // a new fire, not one spreading
    if (this.reach[i] >= FIRE_REACH - 1e-3) this.cue('ignite', { x, y, z }, undefined, lighter);
  }

  /** (nobody owns it: whose fire it is, is this file's secret) */
  private field(kind: string, x: number, y: number, z: number, radius: number, params: Record<string, number>): Entity {
    const e = this.w.spawnHazard({ kind, pos: { x, y, z }, radius, duration: 1e6, tickEvery: 1e6, params: { ...params, everyone: 1 } });
    // (spawnHazard looks for a roof or deck to lie on; a ground fire is on the ground)
    e.pos.y = y;
    e.hazard!.nextTickAt = Infinity;
    return e;
  }

  private burnGround(): void {
    if (this.fires.length === 0) return;
    const { w, wind } = this;
    const wx = -Math.sin(wind.yaw);
    const wz = -Math.cos(wind.yaw);
    const keep: Fire[] = [];
    // (cells lit in this loop are only heated: `fires` grows in warmGround)
    for (const f of this.fires) {
      if (this.wetUntil[f.cell] > w.time) {
        this.endFire(f, FRESH);
        continue;
      }
      if (!f.blaze && w.time + 1e-9 < f.until) {
        keep.push(f);
        continue;
      }
      if (!f.blaze) {
        f.blaze = true;
        this.state[f.cell] = BLAZE;
        w.removeEntity(f.ent.id);
        f.ent = this.field('blaze', f.x, f.y, f.z, 1.7, { dps: f.mat.dps });
        f.ent.maxHp = 10;
        if (w.rng.chance(f.mat.smoke * 0.5)) this.cloud('smoke', f.x, f.y, f.z, 2, 4, 6);
      }
      f.fuel -= THINK_DT;
      if (f.fuel <= 0) {
        this.endFire(f, BURNT);
        continue;
      }
      keep.push(f);
      f.ent.hp = Math.max(1, Math.ceil((f.fuel / f.fuel0) * 10));
      // pass it on
      const c = f.cell % this.n;
      const r = Math.floor(f.cell / this.n);
      const reach = this.reach[f.cell];
      for (const nb of NEIGHBOURS) {
        const nc = c + nb.dx;
        const nr = r + nb.dz;
        if (nc < 0 || nr < 0 || nc >= this.n || nr >= this.n) continue;
        const j = nr * this.n + nc;
        const m = this.fuelAt(j);
        if (!m) continue;
        const k = windFactors((nb.dx * wx + nb.dz * wz) / nb.d, this.windSpeed);
        const left = reach - nb.d * GROUND_CELL * k.cost * m.cost;
        if (left < 0) continue;
        this.heatCell(j, (f.mat.heat * k.heat * THINK_DT) / nb.d, f.lighter, left);
      }
      this.things.heatFromCell(f.cell, f.mat.heat * THINK_DT, f.lighter, reach);
    }
    this.fires = keep;
  }

  private endFire(f: Fire, next: typeof FRESH | typeof BURNT): void {
    this.state[f.cell] = next;
    if (next === BURNT) this.renew?.burnt(f.cell);
    this.reach[f.cell] = 0;
    this.fireAt.delete(f.cell);
    this.w.removeEntity(f.ent.id);
  }

  /** Flames of cards, abilities and weapons (any 'fire' field that does damage) warm what they lie on. */
  private takeFlames(): void {
    const { w } = this;
    for (const h of w.kindList('hazard')) {
      const hz = h.hazard;
      if (!hz || !((hz.params.damage ?? 0) > 0) || w.hazardRt.get(h.id)?.dtype !== 'fire') continue;
      const src = w.creditOf(h.ownerId);
      const amount = FLAME_HEAT * THINK_DT;
      const cell = this.cellAt(h.pos.x, h.pos.z);
      if (this.isWaterCell(cell) && h.pos.y < this.map.waterLevel + 0.4 && !this.steamed.has(h)) {
        this.steamed.add(h);
        this.cue('douse', h.pos, undefined, src);
        this.cloud('steam', h.pos.x, this.map.waterLevel, h.pos.z, 1.8, 3.4, 4);
      }
      // a field on a deck or a roof warms that, not the ground under it
      if (cell >= 0 && h.pos.y <= this.groundY(cell) + 1.2) this.heatAround(h.pos.x, h.pos.z, hz.radius, amount, src);
      this.things.heatNear(h.pos, hz.radius, amount, src);
    }
  }

  // ── who gets hurt ───────────────────────────────────────────────────────
  /** Burning ground and burning things, twice a second, each person once. */
  private hurt(): void {
    const { w } = this;
    if (this.fires.length === 0 && !this.things.anyBurning) return;
    for (const u of w.hittables()) {
      if (!u.alive || u.hero?.dead) continue;
      const f = this.fireAt.get(this.cellAt(u.pos.x, u.pos.z));
      if (f?.blaze && u.pos.y <= f.y + 1) {
        this.burn(u, f.mat.dps, f.lighter, f);
        continue;
      }
      const t = this.things.burningUnder(u);
      if (t) this.burn(u, t.dps, t.lighter, t.at);
    }
  }

  private burn(u: Entity, dps: number, lighter: EntityId | undefined, at: { x: number; z: number }): void {
    // (the fallen are left alone: combat.ts)
    if (!(dps > 0) || u.hero?.downed) return;
    // where it comes from: the flames beside him, never the one who lit them
    const pos = this.w.centerOf(u);
    const l = Math.hypot(at.x - pos.x, at.z - pos.z);
    const k = l > 1.2 ? 1.2 / l : 1;
    pos.x += (at.x - pos.x) * k;
    pos.z += (at.z - pos.z) * k;
    this.hit(u, dps * PULSE_DT, 'fire', 'fire', lighter, 'blaze', pos);
    if (!u.alive || u.hero?.dead || u.hero?.downed) return;
    this.periodic(() => this.w.applyStatus(u.id, 'burn', AFTERBURN.time, { sourceId: this.blame(u, lighter), params: { dps: AFTERBURN.dps, element: 1 } }));
    if (u.hero) this.shy(u);
  }

  /** No horse stands in a fire: it rears (you see it coming), then throws him; 马超 and 吕布 stay on, slower. */
  private shy(u: Entity): void {
    const { w } = this;
    const own = !u.hero!.mount && heroDef(u.hero!.heroId).visual.mount !== undefined;
    if ((!u.hero!.mount && !own) || (this.reared.get(u.id) ?? 0) > w.time) return;
    this.reared.set(u.id, w.time + REAR.again);
    this.periodic(() => w.applyStatus(u.id, 'disarm', REAR.time, {}));
    this.cue('rear', u.pos, u.id);
    w.schedule(REAR.time, () => {
      if (!u.alive || u.hero!.dead || u.hero!.downed) return;
      if (own) this.periodic(() => w.applyStatus(u.id, 'slow', REAR.slowTime, { params: { amount: REAR.slow } }));
      else w.dismount(u.id, { lock: 3 });
    });
  }

  /** The elements spare nobody: the lighter himself and his own side are hurt too, by nobody's hand. */
  private blame(u: Entity, src: EntityId | undefined): EntityId | undefined {
    return src !== undefined && this.w.creditOf(u.id) === src ? undefined : src;
  }

  private hit(u: Entity, amount: number, type: DamageType, cause: ElementCause, src: EntityId | undefined, abilityId: string, pos = this.w.centerOf(u)): void {
    this.periodic(() => this.w.dealDamage({ targetId: u.id, sourceId: this.blame(u, src), amount, type, canDodge: false, noReflect: true, abilityId, pos, cause }));
  }

  // ── people on fire ──────────────────────────────────────────────────────
  /** A roll in the dirt puts it out, and nothing catches for a moment. */
  roll(u: Entity): void {
    this.rolled.set(u.id, this.w.time + ROLL_SAFE);
    if (!this.w.hasStatus(u.id, 'burn')) return;
    this.w.removeStatus(u.id, 'burn');
    this.cue('douse', this.w.centerOf(u), u.id);
  }

  /** wet, or just rolled: 'burn' does not take (status.ts) */
  shrugsFire(id: EntityId): boolean {
    return this.isWet(id) || (this.rolled.get(id) ?? -1) > this.w.time;
  }

  /** Whoever burns lights the dry grass, the straw and the tents he runs through: three patches, then it is only him. */
  private carryFire(): void {
    const { w } = this;
    for (const u of w.hittables()) {
      if (u.statuses.length === 0 || !u.alive || !w.hasStatus(u.id, 'burn')) {
        if (this.carried.size > 0) this.carried.delete(u.id);
        continue;
      }
      const n = this.carried.get(u.id) ?? 0;
      if (n >= CARRY.cells) continue;
      const amount = FLAME_HEAT * THINK_DT;
      const by = w.creditOf(u.id);
      const i = this.cellAt(u.pos.x, u.pos.z);
      const m = this.fuelAt(i);
      if (m && m.ignite <= amount && !this.isWetCell(i) && u.pos.y <= this.groundY(i) + 1) {
        this.heatCell(i, amount, by, CARRY.reach);
        this.carried.set(u.id, n + 1);
      }
      this.things.brush(u, amount, by);
    }
    if (this.rolled.size > 0) for (const [id, t] of this.rolled) if (t <= w.time) this.rolled.delete(id);
  }

  private periodic(fn: () => void): void {
    this.w.periodicDepth++;
    try {
      fn();
    } finally {
      this.w.periodicDepth--;
    }
  }

  // ── water ───────────────────────────────────────────────────────────────
  isWet(id: EntityId): boolean {
    return (this.wetUnits.get(id) ?? -1) > this.w.time;
  }

  wetUnit(u: Entity, time = WET_TIME): void {
    this.wetUnits.set(u.id, this.w.time + time);
    this.w.viewDirty = true;
    if (u.statuses.length > 0 && this.w.hasStatus(u.id, 'burn')) {
      this.w.removeStatus(u.id, 'burn');
      this.cue('douse', this.w.centerOf(u), u.id);
    }
  }

  private wetPeople(): void {
    const { w } = this;
    for (const u of w.hittables()) if (u.alive && !u.hero?.dead && isInWater(w.cw, u.pos)) this.wetUnit(u);
    if (this.wetUnits.size > 0) for (const [id, t] of this.wetUnits) if (t <= w.time) this.wetUnits.delete(id);
  }

  /** Water over everything within r: fires out, ground and people wet. */
  splash(at: Vec3, r: number, src?: EntityId): void {
    const { w } = this;
    let out = false;
    for (const i of this.cellsNear(at.x, at.z, r)) {
      if (this.isBurning(i)) out = true;
      this.wetUntil[i] = w.time + WET_GROUND_TIME;
      this.heat[i] = 0;
    }
    if (this.things.splash(at, r)) out = true;
    for (const h of w.kindList('hazard')) {
      if (h.hazard?.kind !== 'fire' || h.hazard.radius > r + 0.5 || Math.hypot(h.pos.x - at.x, h.pos.z - at.z) > r) continue;
      w.removeEntity(h.id);
      out = true;
    }
    for (const u of w.hittables()) if (u.alive && Math.hypot(u.pos.x - at.x, u.pos.z - at.z) <= r && Math.abs(u.pos.y - at.y) < 3) this.wetUnit(u);
    if (!out) return;
    this.cue('douse', at, undefined, src);
    this.cloud('steam', at.x, at.y, at.z, 2, 4, 4);
  }

  /** Oil over the ground within r: burns at a touch, even where the grass is gone or was never there. */
  spillOil(at: Vec3, r: number): void {
    for (const i of this.cellsNear(at.x, at.z, r)) {
      if (this.isBurning(i)) continue;
      this.mat[i] = this.mats.length - 1;
      this.state[i] = FRESH;
    }
  }

  // ── smoke and steam ─────────────────────────────────────────────────────
  cloud(kind: 'smoke' | 'steam', x: number, y: number, z: number, r0: number, r1: number, life: number): void {
    if (this.clouds.length >= MAX_CLOUDS) {
      // the oldest smoke makes room (steam is what just happened)
      const i = Math.max(0, this.clouds.findIndex((c) => c.ent.hazard!.kind === 'smoke'));
      this.w.removeEntity(this.clouds[i].ent.id);
      this.clouds.splice(i, 1);
    }
    this.clouds.push({ ent: this.field(kind, x, y, z, r0, {}), born: this.w.time, until: this.w.time + life, r0, r1 });
  }

  private moveClouds(): void {
    const { w, wind } = this;
    const v = this.windSpeed * 0.5 * SIM_DT;
    this.clouds = this.clouds.filter((c) => {
      if (w.time < c.until && w.ents.has(c.ent.id)) {
        c.ent.pos.x -= Math.sin(wind.yaw) * v;
        c.ent.pos.z -= Math.cos(wind.yaw) * v;
        c.ent.hazard!.radius = c.r0 + (c.r1 - c.r0) * Math.min(1, (w.time - c.born) / (c.until - c.born));
        return true;
      }
      w.removeEntity(c.ent.id);
      return false;
    });
  }

  /** Is there smoke or steam between a and b? (nobody can see through it; at arm's length you still do) */
  smokeBetween(a: Vec3, b: Vec3): boolean {
    if (this.clouds.length === 0) return false;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const dz = b.z - a.z;
    const l2 = dx * dx + dy * dy + dz * dz;
    if (l2 < 9) return false;
    for (const c of this.clouds) {
      const p = c.ent.pos;
      const r = c.ent.hazard!.radius * 0.85;
      const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y + 1.4 - a.y) * dy + (p.z - a.z) * dz) / l2));
      const ex = a.x + dx * t - p.x;
      const ey = a.y + dy * t - p.y - 1.4;
      const ez = a.z + dz * t - p.z;
      if (ex * ex + ey * ey + ez * ez < r * r) return true;
    }
    return false;
  }

  // ── lightning ───────────────────────────────────────────────────────────
  private queue(at: Vec3, src: EntityId | undefined, power: typeof BOLT): void {
    const { w } = this;
    const s: Strike = { x: at.x, y: at.y, z: at.z, src, power, at: w.time, spare: [] };
    if (power === BOLT) {
      const pool = this.poolAt(s);
      const linked = this.things.linkedTo(s);
      if (!pool && linked.length === 0) return;
      s.at += SHOCK_WARN;
      for (const [id, t] of this.shockedAt) if (t >= w.time - 1e-9) s.spare.push(id);
      this.glow(s, pool !== null, linked, SHOCK_WARN);
    }
    this.strikes.push(s);
  }

  private glow(s: Strike, water: boolean, linked: readonly { ent: Entity }[], delay?: number): void {
    if (water) this.cue('shock', { x: s.x, y: this.groundY(this.cellAt(s.x, s.z)), z: s.z }, undefined, s.src, undefined, delay);
    for (const t of linked) this.cue('shock', t.ent.pos, t.ent.id, s.src, undefined, delay);
  }

  private runStrikes(): void {
    const now = this.w.time + 1e-9;
    const list = this.strikes.filter((s) => s.at <= now);
    if (list.length === 0) return;
    this.strikes = this.strikes.filter((s) => s.at > now);
    // the strongest first: a person is shocked once
    list.sort((a, b) => b.power.damage - a.power.damage);
    this.shocking = true;
    try {
      for (const s of list) this.strike(s);
    } finally {
      this.shocking = false;
    }
    for (const [id, t] of this.shockedAt) if (t < this.w.time - SHOCK_GAP) this.shockedAt.delete(id);
  }

  /** The connected water (and wet ground) within SHOCK_RANGE of where it went in; null: it hit nothing wet. */
  private poolAt(s: Strike): Set<number> | null {
    const { w } = this;
    const start = this.cellAt(s.x, s.z);
    const wetHere = (i: number): boolean => this.water[i] === 1 || this.wetUntil[i] > w.time;
    if (start < 0 || !wetHere(start) || s.y >= this.groundY(start) + 0.6) return null;
    const pool = new Set<number>([start]);
    const todo = [start];
    while (todo.length > 0) {
      const i = todo.pop()!;
      for (const nb of NEIGHBOURS) {
        const c = (i % this.n) + nb.dx;
        const r = Math.floor(i / this.n) + nb.dz;
        const j = r * this.n + c;
        if (c < 0 || r < 0 || c >= this.n || r >= this.n || pool.has(j) || !wetHere(j)) continue;
        if (Math.hypot(this.cx(j) - s.x, this.cz(j) - s.z) > SHOCK_RANGE + GROUND_CELL) continue;
        pool.add(j);
        todo.push(j);
      }
    }
    return pool;
  }

  private strike(s: Strike): void {
    const { w } = this;
    const victims = new Set<Entity>();
    // 1. water
    const pool = this.poolAt(s);
    if (pool) {
      for (const u of w.hittables()) {
        const i = this.cellAt(u.pos.x, u.pos.z);
        if (!pool.has(i) || Math.hypot(u.pos.x - s.x, u.pos.z - s.z) > SHOCK_RANGE) continue;
        if (this.water[i] ? isInWater(w.cw, u.pos) : u.pos.y < this.groundY(i) + 0.6) victims.add(u);
      }
    }
    // 2. iron: along the links from the thing it struck
    const linked = this.things.linkedTo(s);
    for (const t of linked) for (const u of w.hittables()) if (this.things.standsOn(t, u)) victims.add(u);
    this.glow(s, pool !== null, linked);
    for (const u of victims) if (!s.spare.includes(u.id)) this.shock(u, s);
  }

  private shock(u: Entity, s: Strike): void {
    if (!u.alive || u.hero?.dead || (this.shockedAt.get(u.id) ?? -99) > this.w.time - SHOCK_GAP) return;
    this.shockedAt.set(u.id, this.w.time);
    this.hit(u, s.power.damage, 'thunder', 'shock', s.src, 'shock');
    if (s.power.stun > 0 && u.alive && !u.hero?.dead && !u.hero?.downed) this.periodic(() => this.w.applyStatus(u.id, 'stun', s.power.stun, { sourceId: this.blame(u, s.src) }));
  }

  // ── hooks (world, combat, hazards) ──────────────────────────────────────
  /** Every hit that did something (combat.ts resolveDamage). */
  onDamage(u: Entity, type: DamageType, src: EntityId | undefined, abilityId: string | undefined): void {
    if (this.shocking || abilityId === 'blaze' || abilityId === 'shock') return;
    if (type === 'fire') {
      // a burning round: a light touch, two or three on the same dry patch light it
      if (!(abilityId?.startsWith('status:') ?? false)) this.heatCell(this.cellAt(u.pos.x, u.pos.z), 0.3, src);
    } else if (type === 'thunder') {
      this.shockedAt.set(u.id, this.w.time);
      // the bolt that struck him has just been queued: it does not come back for him
      const bolt = this.strikes.find((s) => s.power === BOLT && s.at > this.w.time + SHOCK_WARN - 1e-6 && Math.hypot(s.x - u.pos.x, s.z - u.pos.z) < 3);
      if (bolt) bolt.spare.push(u.id);
      else this.queue(u.pos, src, SPARK);
    }
  }

  /** A blast (combat.ts explodeAt) or a bolt. */
  onExplosion(at: Vec3, radius: number, damage: number, type: DamageType, sourceId: EntityId | undefined): void {
    const src = this.w.creditOf(sourceId);
    if (type === 'thunder') {
      this.queue(at, src, BOLT);
      this.heatCell(this.cellAt(at.x, at.z), 0.6, src);
    } else if (type === 'fire' || type === 'explosive') {
      // it blows the smoke away and lights what is easy to light
      for (const c of this.clouds) if (Math.hypot(c.ent.pos.x - at.x, c.ent.pos.z - at.z) < radius + 1) c.until = this.w.time;
      const cell = this.cellAt(at.x, at.z);
      const amount = type === 'fire' ? 1.7 : 0.6;
      if (cell >= 0 && at.y < this.groundY(cell) + 2) this.heatAround(at.x, at.z, radius * 0.7, amount, src);
      this.things.blast(at, radius, damage, amount, src);
    }
  }

  /** 'explosion' cues of code that does its own damage (周瑜's fire, 张角's bolts). */
  onCue(at: Vec3, radius: number, kind: string): void {
    if (this.mute > 0 || (kind !== 'fire' && kind !== 'thunder')) return;
    this.onExplosion(at, radius, 0, kind, this.w.actorId);
  }

  /** A shot that ended at `dist` m (what it hit, if anything, in `hit`): lanterns on the way, the thing it hit. */
  onShot(from: Vec3, dir: Vec3, dist: number, hit: RayHit | null, damage: number, type: DamageType, sourceId: EntityId | undefined, first = true): void {
    const src = this.w.creditOf(sourceId);
    this.things.shot(from, dir, dist, hit, damage, type, src, first);
    if (type === 'fire' && hit && hit.entityId === undefined && hit.point.y < this.map.waterLevel + 40) {
      const i = this.cellAt(hit.point.x, hit.point.z);
      if (i >= 0 && hit.point.y < this.groundY(i) + 1) this.heatCell(i, 0.3, src);
    }
  }

  // ── wind ────────────────────────────────────────────────────────────────
  setWind(yaw: number, speed: number): void {
    this.wind.yaw = yaw;
    this.windSpeed = speed;
    this.wind.vel.x = -Math.sin(yaw) * speed;
    this.wind.vel.z = -Math.cos(yaw) * speed;
    this.windView = null;
    this.w.viewDirty = true;
  }

  /** 东风: the wind turns, and every fire still burning has TURN_REACH fresh metres before it. */
  turnWind(yaw: number, speed: number): void {
    this.setWind(yaw, speed);
    for (const f of this.fires) this.reach[f.cell] = Math.max(this.reach[f.cell], TURN_REACH);
    this.things.freshReach(TURN_REACH);
  }

  // ── what the players see ────────────────────────────────────────────────
  private windView: ViewEntity | null = null;

  viewOf(e: Entity, build: (e: Entity) => ViewEntity): ViewEntity {
    if (e === this.wind) return (this.windView ??= build(e));
    return this.things.viewOf(e, build);
  }

  /** Sent to this viewer? The wind and whatever has changed always, the rest within 90 m. */
  relevant(e: Entity, viewer: Entity | undefined): boolean {
    if (!viewer || e === this.wind) return true;
    const t = this.things.byEntity(e.id);
    return !t || t.touched || Math.hypot(e.pos.x - viewer.pos.x, e.pos.z - viewer.pos.z) <= 90;
  }

  /** (`src` reaches nobody but himself: react/secret.ts) */
  cue(k: ReactKind, pos: Vec3, id?: EntityId, src?: EntityId, yaw?: number, delay?: number): void {
    this.w.emit({ t: 'react', k, pos: { x: pos.x, y: pos.y, z: pos.z }, ...(id !== undefined ? { id } : null), ...(src !== undefined ? { src } : null), ...(yaw !== undefined ? { yaw } : null), ...(delay !== undefined ? { delay } : null) });
  }
}
