// What the map's things do: burn, break, fall, keep arrows, answer F (docs/REACTIONS.md, table "things").
import type { MapThing, ThingType } from '../../core/map';
import type { Vec3 } from '../../core/math';
import type { DamageType, Entity, EntityId, ViewEntity } from '../../core/types';
import { BTN_INTERACT, SIM_DT } from '../../core/types';
import type { RayHit } from '../api';
import { maxReserve, usesAmmo, weaponDef } from '../defs';
import { GRAVITY, groundAt, setRange, terrainAt } from '../physics';
import { FIRE_REACH, KINDLE_TIME, LENT_ROUNDS, MATERIALS, THINGS, WET_TIME, WIND_REF, windFactors } from './materials';
import type { Reactions } from './reactions';
import { footprintDist, halfExtent, isDeck, raySegment, raySphere, touches } from './thingRt';
import type { ThingRt } from './thingRt';

/** heat a burning thing passes along a link per second, straight down a 6 m/s wind / dead against it */
const LINK_HEAT = { down: 0.45, side: 0.25, up: 0.15 };
/** a fresh fire in straw, oil or cloth carries at least this far (m) */
const SPARK_REACH = 12;
const JAR_RADIUS = 4;
/** the gong is heard this far, and so is the drum */
export const GONG_RANGE = 40;
const GONG_EVERY = 20;
/** 鸣金收兵: soldiers fall back and hold their fire this long */
export const RECALL_TIME = 5;
/** how long the curious keep looking for the drum */
const DRUM_LOOK = 12;
/** a rope bridge loses this much hp a second at most, however many guns are on it */
export const MAX_BRIDGE_DPS = 160;
/** 铁索: a shot this close to it hits it (m) */
const CHAIN_HIT = 0.35;
export const ALTAR_DELAY = 6;
export const ALTAR_REST = 60;
export const QIN_TIME = 12;
export const QIN_RANGE = 25;
/** how far the qin may stand from the gate it guards */
const QIN_GATE = 40;
/** F reaches this far to a thing's edge (m) */
export const THING_REACH = 1.8;
/** a lamp's or a basin's own flame on the ground */
const FLAME = { radius: 1.3, time: 3, damage: 5 };

/** Where the drum beats / the gong rang / which gate nobody dares to enter: read by the brains (ai/elements.ts, ai/recall.ts). */
export interface Noise {
  pos: Vec3;
  until: number;
  /** side that made it (credit id): does not run to its own drum */
  by: EntityId | undefined;
}

export class ThingRules {
  readonly list: ThingRt[] = [];
  /** drums: idle soldiers come and look */
  noise: Noise | null = null;
  /** 鸣金: every soldier near falls back to his commander */
  recall: Noise | null = null;
  /** 空城计: the open gate somebody plays the qin over */
  dread: Noise | null = null;
  anyBurning = false;
  private readonly byEnt = new Map<EntityId, ThingRt>();
  /** by MapData.colliders index */
  private readonly byCol = new Map<number, ThingRt>();
  private readonly byCell = new Map<number, ThingRt[]>();
  private readonly hanging: ThingRt[] = [];
  private readonly chains: ThingRt[] = [];
  private bridges: ThingRt[] = [];
  private falling: ThingRt[] = [];
  private pendingWind: { at: number; yaw: number; from: ThingRt } | null = null;

  constructor(private readonly r: Reactions) {
    const { w } = r;
    const byId = new Map<string, ThingRt>();
    for (const m of r.map.things ?? []) {
      const def = THINGS[m.type];
      const maxHp = Number.isFinite(def.hp) ? def.hp : 100;
      const h = halfExtent(m);
      const ent = w.createEntity('thing', { x: m.x, y: m.y, z: m.z }, { radius: Math.max(h.x, h.z), height: m.sy, hp: maxHp, yaw: m.rot });
      ent.thing = { id: m.id, type: m.type };
      const mat = MATERIALS[m.mat ?? def.mat];
      const t: ThingRt = {
        i: this.list.length, map: { ...m }, def, mat, ent, dead: false, deadAt: 0, arrives: 0, burning: false, opened: false, wetUntil: -1, heat: 0, warmed: false, lighter: undefined, reach: 0,
        litAt: 0, fuel: def.fuel ?? mat.fuel, fuel0: def.fuel ?? mat.fuel, dps: def.dps ?? mat.dps, kept: 0, from: new Map(), owed: 0, owedTo: undefined, readyAt: 0, stickAt: 0, smokeAt: 0, fall: 0, links: [], chains: [], ends: [], near: [], cells: [], touched: false, view: null,
      };
      this.list.push(t);
      byId.set(m.id, t);
      this.byEnt.set(ent.id, t);
      if (m.col) for (let i = 0; i < m.col[1]; i++) this.byCol.set(m.col[0] + i, t);
      if (m.type === 'lantern') this.hanging.push(t);
      else if (m.type === 'chain') this.chains.push(t);
      else if (m.type === 'ropeBridge') this.bridges.push(t);
      for (const i of r.cellsNear(m.x, m.z, Math.max(h.x, h.z) + 2)) {
        if (footprintDist(m, r.cx(i), r.cz(i)) > 2 && i !== r.cellAt(m.x, m.z)) continue;
        t.cells.push(i);
        const l = this.byCell.get(i);
        if (l) l.push(t);
        else this.byCell.set(i, [t]);
      }
    }
    for (const t of this.list) {
      if (t.map.type === 'chain') continue;
      for (const id of t.map.links ?? []) {
        const o = byId.get(id);
        if (!o || o === t || t.links.includes(o)) continue;
        const chain = this.chains.find((c) => c.map.links!.includes(t.map.id) && c.map.links!.includes(o.map.id));
        t.links.push(o);
        t.chains.push(chain);
        o.links.push(t);
        o.chains.push(chain);
        if (chain) chain.ends = [t, o];
      }
    }
    for (const a of this.list) {
      for (const b of this.list) {
        if (a === b || a.map.type === 'chain' || b.map.type === 'chain' || a.links.includes(b) || Math.abs(a.map.y - b.map.y) > 3.5) continue;
        const h = halfExtent(a.map);
        if (Math.max(0, footprintDist(b.map, a.map.x, a.map.z) - Math.min(h.x, h.z)) <= 3) a.near.push(b);
      }
    }
  }

  get busy(): boolean {
    return this.anyBurning || this.falling.length > 0 || this.pendingWind !== null;
  }

  byEntity(id: EntityId | undefined): ThingRt | undefined {
    return id === undefined ? undefined : this.byEnt.get(id);
  }

  byId(id: string): ThingRt | undefined {
    return this.list.find((t) => t.map.id === id);
  }

  viewOf(e: Entity, build: (e: Entity) => ViewEntity): ViewEntity {
    const t = this.byEnt.get(e.id);
    return t ? (t.view ??= build(e)) : build(e);
  }

  /** Its state changed: everybody gets it from now on. */
  private changed(t: ThingRt): void {
    t.touched = true;
    t.view = null;
    this.r.w.viewDirty = true;
  }

  isWet(t: ThingRt): boolean {
    return t.wetUntil > this.r.w.time;
  }

  standsOn(t: ThingRt, u: Entity): boolean {
    return touches(t.map, u.pos, 0.35);
  }

  // ── every tick ──────────────────────────────────────────────────────────
  move(): void {
    const { r } = this;
    const { w } = r;
    for (const b of this.bridges) if (b.owed > 0) this.wear(b);
    if (this.pendingWind && w.time >= this.pendingWind.at) {
      const p = this.pendingWind;
      this.pendingWind = null;
      r.turnWind(p.yaw, Math.max(6, r.windSpeed));
      p.from.readyAt = w.time + ALTAR_REST;
      r.cue('windTurn', p.from.ent.pos, p.from.ent.id, undefined, p.yaw);
      w.announce('东风起！风向变了', 'The wind has turned!', 'warn');
    }
    if (this.falling.length === 0) return;
    this.falling = this.falling.filter((t) => {
      t.fall += GRAVITY * SIM_DT;
      const p = t.ent.pos;
      const ground = groundAt(w.cw, p.x, p.z, p.y);
      p.y = Math.max(ground, p.y - t.fall * SIM_DT);
      this.changed(t);
      if (p.y > ground + 1e-3) return true;
      this.flame(p, t.lighter);
      this.finish(t);
      return false;
    });
  }

  // ── thinking ────────────────────────────────────────────────────────────
  think(dt: number): void {
    const { r } = this;
    const { w } = r;
    this.anyBurning = false;
    for (const t of this.list) {
      if (t.dead || t.arrives > 0) continue;
      if (t.opened && t.map.type === 'altar' && !this.pendingWind && w.time >= t.readyAt) this.setOpened(t, false);
      if (t.opened && t.map.type === 'qin' && w.time >= t.readyAt) this.setOpened(t, false);
      if (t.wetUntil > 0 && !this.isWet(t)) {
        t.wetUntil = -1;
        this.changed(t);
      }
      if (t.burning) this.burn(t, dt);
      else if (t.heat > 0) {
        if (!t.warmed) t.heat = Math.max(0, t.heat - 0.15 * dt);
        t.warmed = false;
      }
    }
    if (this.noise && w.time >= this.noise.until) this.noise = null;
    if (this.recall && w.time >= this.recall.until) this.recall = null;
    if (this.dread && w.time >= this.dread.until) this.dread = null;
  }

  // ── fire ────────────────────────────────────────────────────────────────
  heat(t: ThingRt, amount: number, src: EntityId | undefined, reach = FIRE_REACH): void {
    if (t.dead || t.burning || t.arrives > 0 || !(amount > 0) || !Number.isFinite(t.mat.ignite) || t.fall > 0) return;
    if (this.isWet(t)) {
      t.wetUntil -= amount;
      if (this.r.w.time >= t.smokeAt) {
        t.smokeAt = this.r.w.time + 3;
        this.r.cloud('smoke', t.map.x, t.map.y, t.map.z, 2, 3.6, 6);
      }
      return;
    }
    t.heat += amount;
    t.warmed = true;
    if (t.heat < t.mat.ignite) return;
    t.lighter = src;
    if (t.map.type === 'lantern') {
      this.drop(t, src);
      return;
    }
    t.burning = true;
    t.litAt = this.r.w.time;
    t.reach = t.mat.heat >= 1.5 ? Math.max(reach, SPARK_REACH) : reach;
    this.anyBurning = true;
    // what was stuck in it is lost
    this.clearStraw(t);
    this.changed(t);
    this.r.cue('ignite', t.ent.pos, t.ent.id, src);
  }

  /** a burning patch of ground beside or under it (called from Reactions.burnGround) */
  heatFromCell(cell: number, amount: number, src: EntityId | undefined, reach: number): void {
    const l = this.byCell.get(cell);
    if (!l) return;
    const y = terrainAt(this.r.w.cw, this.r.cx(cell), this.r.cz(cell));
    // (a lantern hanging up to 4 m over the grass catches too)
    for (const t of l) if (t.map.y - y < 4 || isDeck(t.map)) this.heat(t, amount, src, reach);
  }

  /** a flame lying at `at` (card, ability, lamp oil) */
  heatNear(at: Vec3, radius: number, amount: number, src: EntityId | undefined): void {
    for (const t of this.list) {
      if (t.dead || t.burning || at.y < t.map.y - 1.5 || at.y > t.map.y + (isDeck(t.map) ? 2 : t.map.sy + 1)) continue;
      if (footprintDist(t.map, at.x, at.z) <= radius) this.heat(t, amount, src);
    }
  }

  private burn(t: ThingRt, dt: number): void {
    const { r } = this;
    const { w } = r;
    if (this.isWet(t)) {
      t.burning = false;
      t.heat = 0;
      this.changed(t);
      return;
    }
    this.anyBurning = true;
    t.fuel -= dt;
    const before = Math.ceil(t.ent.hp);
    if (Number.isFinite(t.def.hp)) t.ent.hp -= (t.ent.maxHp * dt) / t.fuel0;
    else t.ent.hp = Math.max(1, (t.ent.maxHp * t.fuel) / t.fuel0);
    this.creak(t, before);
    if (Math.ceil(t.ent.hp) !== before) this.changed(t);
    if (t.fuel <= 0 || t.ent.hp <= 0) {
      this.collapse(t, t.lighter, null);
      return;
    }
    const amount = t.mat.heat * dt;
    for (const i of t.cells) r.heatCell(i, amount, t.lighter, t.reach);
    for (const o of t.near) this.heat(o, amount * 0.35, t.lighter, t.reach);
    // chained ships: the wind decides which way the fire runs
    for (let i = 0; i < t.links.length; i++) {
      const o = t.links[i];
      if (t.chains[i]?.dead) continue;
      const dx = o.map.x - t.map.x;
      const dz = o.map.z - t.map.z;
      const along = (-dx * Math.sin(r.wind.yaw) - dz * Math.cos(r.wind.yaw)) / (Math.hypot(dx, dz) || 1);
      const k = Math.min(1.5, r.windSpeed / WIND_REF);
      const rate = LINK_HEAT.side + (along > 0 ? (LINK_HEAT.down - LINK_HEAT.side) * along * k : (LINK_HEAT.side - LINK_HEAT.up) * along * Math.min(1, k));
      this.heat(o, rate * dt, t.lighter, t.reach);
    }
    if (w.time >= t.smokeAt && w.time - t.litAt > 1) {
      t.smokeAt = w.time + 3 + 2 * w.rng.next();
      if (w.rng.chance(t.mat.smoke + 0.3)) r.cloud('smoke', t.map.x, t.map.y, t.map.z, 2.2, 4.2, 6);
    }
  }

  /** What burns this person: a thing he stands on or against. Small at first, then the whole of it. */
  burningUnder(u: Entity): { dps: number; lighter: EntityId | undefined; at: MapThing } | null {
    if (!this.anyBurning) return null;
    for (const t of this.list) {
      if (!t.burning || !touches(t.map, u.pos, isDeck(t.map) ? 0.3 : 0.9)) continue;
      const age = this.r.w.time - t.litAt;
      if (age < KINDLE_TIME) continue;
      return { dps: t.dps * (isDeck(t.map) && age < 5 ? 0.35 : 1), lighter: t.lighter, at: t.map };
    }
    return null;
  }

  isBurningUnder(u: Entity): boolean {
    return this.anyBurning && this.list.some((t) => t.burning && touches(t.map, u.pos, isDeck(t.map) ? 0.3 : 1.2));
  }

  /** Water over the things within r; true when it put a fire out. */
  splash(at: Vec3, r: number): boolean {
    let out = false;
    for (const t of this.list) {
      if (t.dead || Math.abs(t.map.y - at.y) > 4 || footprintDist(t.map, at.x, at.z) > r || t.map.type === 'waterJar') continue;
      // (a jar wets a hull, it does not put out a warship)
      if (t.burning && isDeck(t.map)) continue;
      if (t.burning) out = true;
      t.burning = false;
      t.heat = 0;
      t.wetUntil = this.r.w.time + WET_TIME;
      this.changed(t);
    }
    return out;
  }

  /** lightning went in at `s`: the thing it struck and everything chained to it (≤ 6 links) */
  linkedTo(s: Vec3): ThingRt[] {
    const struck = this.list.find((t) => !t.dead && (t.links.length > 0 || t.ends.length > 0 || t.mat.conducts) && touches(t.map, s, 0.6));
    if (!struck) return [];
    const out = struck.ends.length > 0 ? struck.ends.filter((e) => !e.dead) : [struck];
    let ring = [...out];
    for (let d = 0; d < 6 && ring.length > 0; d++) {
      const next: ThingRt[] = [];
      for (const t of ring) t.links.forEach((o, i) => void (!o.dead && !t.chains[i]?.dead && !out.includes(o) && (out.push(o), next.push(o))));
      ring = next;
    }
    return out;
  }

  /** the wind turned: whatever still burns may go on (Reactions.turnWind) */
  freshReach(m: number): void {
    for (const t of this.list) if (t.burning) t.reach = Math.max(t.reach, m);
  }

  /** somebody on fire runs past: straw and cloth catch from him */
  brush(u: Entity, amount: number, src: EntityId | undefined): void {
    for (const t of this.list) if (!t.dead && !t.burning && t.mat.ignite <= amount && !isDeck(t.map) && t.map.type !== 'lantern' && touches(t.map, u.pos, 0.9)) this.heat(t, amount, src);
  }

  // ── shots and blasts ────────────────────────────────────────────────────
  shot(from: Vec3, dir: Vec3, dist: number, hit: RayHit | null, damage: number, type: DamageType, src: EntityId | undefined, first = true): void {
    for (const t of this.hanging) {
      if (t.dead || t.fall > 0 || t.arrives > 0) continue;
      const p = t.ent.pos;
      if (raySphere(from, dir, { x: p.x, y: p.y + t.map.sy / 2, z: p.z }, 0.45, dist) >= 0) this.drop(t, src);
    }
    if (first) {
      for (const t of this.chains) {
        if (t.dead) continue;
        const m = t.map;
        const x = (Math.cos(m.rot) * m.sx) / 2;
        const z = (-Math.sin(m.rot) * m.sx) / 2;
        const y = m.y + m.sy / 2;
        if (raySegment(from, dir, { x: m.x - x, y, z: m.z - z }, { x: m.x + x, y, z: m.z + z }, CHAIN_HIT, dist) >= 0) this.strike(t, damage, type, src, dir);
      }
    }
    const t = hit?.collider !== undefined ? this.byCol.get(hit.collider) : undefined;
    if (t) this.strike(t, damage, type, src, dir);
  }

  /** a blade's swing */
  swing(at: Vec3, dir: Vec3, range: number, damage: number, src: EntityId | undefined): void {
    const x = at.x + dir.x * range * 0.6;
    const z = at.z + dir.z * range * 0.6;
    for (const t of this.list) {
      if (t.dead || at.y < t.map.y - 1.5 || at.y > t.map.y + t.map.sy + 1.5 || footprintDist(t.map, x, z) > range * 0.4) continue;
      if (t.map.type === 'lantern') this.drop(t, src);
      else this.strike(t, damage, 'melee', src, dir, false);
    }
  }

  blast(at: Vec3, radius: number, damage: number, heat: number, src: EntityId | undefined): void {
    for (const t of [...this.list]) {
      if (t.dead || at.y < t.map.y - radius || at.y > t.map.y + t.map.sy + radius) continue;
      const d = footprintDist(t.map, at.x, at.z);
      if (d > radius) continue;
      if (t.map.type === 'lantern') {
        this.drop(t, src);
        continue;
      }
      this.heat(t, heat, src);
      const l = Math.hypot(t.map.x - at.x, t.map.z - at.z) || 1;
      this.strike(t, damage * (1 - 0.5 * (d / radius)), 'explosive', src, { x: (t.map.x - at.x) / l, y: 0, z: (t.map.z - at.z) / l }, false);
    }
  }

  private strike(t: ThingRt, damage: number, type: DamageType, src: EntityId | undefined, dir: Vec3, round = true): void {
    if (t.dead || t.arrives > 0) return;
    const { w } = this.r;
    if (type === 'fire') this.heat(t, 0.5, src);
    if (t.map.type === 'gong') {
      this.ring(t, src);
      return;
    }
    // straw keeps the round
    if (t.def.keeps && round && !t.burning && type !== 'fire' && t.kept < t.def.keeps) {
      t.kept++;
      t.ent.shield = t.kept;
      if (src !== undefined && w.get(src)?.hero) {
        t.from.set(src, (t.from.get(src) ?? 0) + 1);
        t.ent.ownerId = mostOf(t.from);
      }
      this.changed(t);
      if (w.time >= t.stickAt) {
        t.stickAt = w.time + 0.15;
        this.r.cue('stick', t.ent.pos, t.ent.id, src);
      }
    }
    if (!Number.isFinite(t.def.hp) || !(damage > 0)) return;
    // …and is none the worse for it: a straw man falls to blades, blasts and fire
    if (t.def.keeps && round) return;
    if (t.map.type === 'ropeBridge') {
      // rope gives way strand by strand: two guns are hardly faster than one, and you hear it coming
      t.owed = Math.min(MAX_BRIDGE_DPS, t.owed + damage);
      t.owedTo = src;
      return;
    }
    const before = Math.ceil(t.ent.hp);
    t.ent.hp -= damage;
    this.creak(t, before);
    this.changed(t);
    if (t.ent.hp <= 0) this.collapse(t, src, dir);
  }

  /** the damage a rope bridge still owes, at most MAX_BRIDGE_DPS of it */
  private wear(t: ThingRt): void {
    if (t.dead) return;
    const d = Math.min(t.owed, MAX_BRIDGE_DPS * SIM_DT);
    t.owed -= d;
    const before = Math.ceil(t.ent.hp);
    t.ent.hp -= d;
    this.creak(t, before);
    if (Math.ceil(t.ent.hp) !== before) this.changed(t);
    if (t.ent.hp <= 0) this.collapse(t, t.owedTo, null);
  }

  /** a bridge's first rope goes at two thirds of its hp (whoever is on it stumbles), the second at one third */
  private creak(t: ThingRt, before: number): void {
    if (t.map.type !== 'ropeBridge') return;
    const max = t.ent.maxHp;
    for (const k of [2 / 3, 1 / 3]) {
      if (!(before > max * k && t.ent.hp <= max * k && t.ent.hp > 0)) continue;
      this.r.cue('creak', t.ent.pos, t.ent.id);
      if (k < 0.5) continue;
      const { w } = this.r;
      for (const u of w.hittables()) if (u.alive && this.standsOn(t, u)) w.applyStatus(u.id, 'slow', 0.4, { sourceId: u.id, params: { amount: 0.4 } });
    }
  }

  /** the string is cut: it falls, burning */
  private drop(t: ThingRt, src: EntityId | undefined): void {
    if (t.dead || t.fall > 0) return;
    t.lighter = src;
    t.burning = false;
    t.fall = 0.01;
    this.falling.push(t);
    this.changed(t);
    this.r.cue('snap', t.ent.pos, t.ent.id, src);
  }

  /** burning oil on the ground (or on whatever it fell on) */
  private flame(at: Vec3, src: EntityId | undefined): void {
    this.r.w.spawnHazard({
      kind: 'fire', ownerId: src, pos: { x: at.x, y: at.y, z: at.z }, radius: FLAME.radius, duration: FLAME.time, tickEvery: 0.5,
      params: { damage: FLAME.damage, everyone: 1, element: 1 }, dtype: 'fire', affectsOwner: true,
    });
  }

  private collapse(t: ThingRt, src: EntityId | undefined, dir: Vec3 | null): void {
    const { r } = this;
    const { w } = r;
    const wasBurning = t.burning;
    const type: ThingType = t.map.type;
    this.finish(t);
    r.cue(type === 'waterJar' || type === 'oilJar' || type === 'brazier' ? 'spill' : type === 'crate' || type === 'strawMan' || type === 'qin' || type === 'chain' ? 'snap' : 'collapse', t.ent.pos, t.ent.id, src);
    // (a wreck pulls its chains down with it)
    if (t.chains.length > 0) for (const c of t.chains) if (c && !c.dead) this.finish(c);
    if (type === 'waterJar') r.splash(t.ent.pos, JAR_RADIUS, src);
    else if (type === 'oilJar') {
      r.spillOil(t.ent.pos, JAR_RADIUS);
      if (wasBurning) this.flame(t.ent.pos, src);
    } else if (type === 'brazier') {
      // the coals fly on the way the blow went
      const l = dir ? Math.hypot(dir.x, dir.z) : 0;
      const dx = l > 1e-3 ? dir!.x / l : -Math.sin(r.wind.yaw);
      const dz = l > 1e-3 ? dir!.z / l : -Math.cos(r.wind.yaw);
      const p = t.ent.pos;
      for (const d of [0.8, 2.3, 3.8]) {
        const q = { x: p.x + dx * d, y: p.y + 0.6, z: p.z + dz * d };
        if (!w.lineOfSight({ x: p.x, y: p.y + 0.6, z: p.z }, q)) break;
        this.flame(q, src);
      }
    }
  }

  /** It is gone: a wreck stays to look at, nothing to stand on or hide behind. */
  private finish(t: ThingRt): void {
    const { w } = this.r;
    t.dead = true;
    t.deadAt = w.time;
    t.burning = false;
    t.fall = 0;
    t.opened = false;
    this.clearStraw(t);
    t.ent.hp = 0;
    this.solid(t, false);
    // whatever lay on it falls (people do by themselves)
    for (const k of ['loot', 'crate', 'airdrop', 'turret'] as const) {
      for (const e of w.kindList(k)) if (touches(t.map, e.pos, 0.2)) e.pos.y = Math.min(e.pos.y, groundAt(w.cw, e.pos.x, e.pos.z, e.pos.y));
    }
    this.changed(t);
  }

  private clearStraw(t: ThingRt): void {
    t.kept = 0;
    t.from.clear();
    t.ent.shield = 0;
    t.ent.ownerId = undefined;
  }

  /** It stands again as on the first day (maps with `renews`; renew.ts). Not solid yet. */
  restore(t: ThingRt): void {
    t.dead = t.burning = t.opened = t.warmed = false;
    t.heat = t.fall = t.owed = t.readyAt = 0;
    t.wetUntil = -1;
    t.fuel = t.fuel0;
    t.lighter = undefined;
    this.clearStraw(t);
    t.ent.hp = t.ent.maxHp;
    t.ent.pos = { x: t.map.x, y: t.map.y, z: t.map.z };
    this.changed(t);
  }

  /** Where it is drawn while it sails in. */
  shift(t: ThingRt, x: number, z: number): void {
    t.ent.pos.x = t.map.x + x;
    t.ent.pos.z = t.map.z + z;
    this.changed(t);
  }

  solid(t: ThingRt, on: boolean): void {
    const col = t.map.col;
    if (!col || col[1] === 0) return;
    const { w } = this.r;
    setRange(w.cw, col[0], col[1], on);
    const h = halfExtent(t.map);
    w.navChanged(col[0], col[1], on, { minX: t.map.x - h.x, minZ: t.map.z - h.z, maxX: t.map.x + h.x, maxZ: t.map.z + h.z });
  }

  private setOpened(t: ThingRt, on: boolean): void {
    if (t.opened === on) return;
    t.opened = on;
    this.changed(t);
  }

  // ── F ───────────────────────────────────────────────────────────────────
  /** What F would do for `e` right now: the nearest thing that has something to give, and how far it is. */
  usable(e: Entity): { t: ThingRt; score: number } | null {
    const fx = -Math.sin(e.yaw);
    const fz = -Math.cos(e.yaw);
    let best: { t: ThingRt; score: number } | null = null;
    for (const t of this.list) {
      if (t.def.use === undefined || Math.abs(t.map.x - e.pos.x) + Math.abs(t.map.z - e.pos.z) > 40 || !this.answers(t, e)) continue;
      const d = footprintDist(t.map, e.pos.x, e.pos.z);
      const dx = t.map.x - e.pos.x;
      const dz = t.map.z - e.pos.z;
      const cos = d < 0.05 ? 1 : (dx * fx + dz * fz) / (Math.hypot(dx, dz) || 1);
      if (cos < 0) continue;
      const score = d + (1 - cos) * 1.5;
      if (!best || score < best.score) best = { t, score };
    }
    return best;
  }

  private answers(t: ThingRt, e: Entity): boolean {
    if (t.dead || t.burning || t.def.use === undefined) return false;
    const m = t.map;
    if (footprintDist(m, e.pos.x, e.pos.z) > THING_REACH || e.pos.y < m.y - 1.6 || e.pos.y > m.y + m.sy + 1) return false;
    const now = this.r.w.time;
    switch (m.type) {
      case 'gong':
        return now >= t.readyAt;
      case 'altar':
      case 'qin':
        return !t.opened;
      case 'gate':
        return true;
      default:
        // somebody else's arrows are worth having with a full quiver too (还你的箭)
        return t.kept > 0 && (mostOf(t.from, e.id) !== undefined || this.ammoRoom(e) !== null);
    }
  }

  /** the weapon the pulled arrows go to: the one in hand, else the other */
  private ammoRoom(e: Entity): { slot: number; room: number } | null {
    const h = e.hero!;
    for (const slot of [h.activeSlot, ...h.weapons.keys()]) {
      const wi = h.weapons[slot];
      const def = wi ? weaponDef(wi.id) : undefined;
      if (wi && def && usesAmmo(def) && wi.reserve < maxReserve(def)) return { slot, room: maxReserve(def) - wi.reserve };
    }
    return null;
  }

  use(e: Entity, t: ThingRt): void {
    const { w } = this.r;
    const time = t.def.use ?? 0;
    if (time <= 0) this.complete(e, t);
    else e.hero!.channel = { kind: 'open', start: w.time, until: w.time + time, targetId: t.ent.id };
  }

  /** Still at it? (inventory.ts updateChannel; the long ones want F held) */
  holds(e: Entity, t: ThingRt): boolean {
    return this.answers(t, e) && ((t.def.use ?? 0) < 1 || (this.r.w.inputOf(e).buttons & BTN_INTERACT) !== 0);
  }

  complete(e: Entity, t: ThingRt): void {
    const { r } = this;
    const { w } = r;
    if (!this.answers(t, e)) return;
    switch (t.map.type) {
      case 'gong':
        this.ring(t, e.id);
        return;
      case 'gate':
        this.setOpened(t, !t.opened);
        this.solid(t, !t.opened);
        if (!t.opened && this.dread) this.dread = null;
        return;
      case 'altar':
        this.setOpened(t, true);
        this.pendingWind = { at: w.time + ALTAR_DELAY, yaw: e.yaw, from: t };
        this.noise = { pos: { ...t.ent.pos }, until: w.time + DRUM_LOOK, by: w.creditOf(e.id) };
        r.cue('windWarn', t.ent.pos, t.ent.id, e.id, e.yaw, ALTAR_DELAY);
        w.announce('有人登坛擂鼓，风要变了', 'Drums on the altar: the wind is about to turn', 'warn');
        return;
      case 'qin': {
        t.readyAt = w.time + QIN_TIME;
        this.setOpened(t, true);
        let gate: ThingRt | undefined;
        for (const g of this.list) {
          if (g.map.type !== 'gate' || !g.opened || g.dead || dist(g.map, t.map) > QIN_GATE) continue;
          if (!gate || dist(g.map, t.map) < dist(gate.map, t.map)) gate = g;
        }
        if (gate) this.dread = { pos: { x: gate.map.x, y: gate.map.y, z: gate.map.z }, until: w.time + QIN_TIME, by: e.id };
        return;
      }
      default: {
        const to = this.ammoRoom(e);
        const n = to ? Math.min(t.kept, to.room) : 0;
        if (to) e.hero!.weapons[to.slot]!.reserve += n;
        // 还你的箭: his next rounds are those of whoever shot most of them (his own are just his)
        const whose = mostOf(t.from, e.id);
        const rt = w.heroRt(e.id);
        if (whose !== undefined && rt) rt.lent = { id: whose, n: Math.min(LENT_ROUNDS, t.from.get(whose)!) };
        t.kept -= Math.max(n, Math.min(LENT_ROUNDS, t.kept));
        t.from.clear();
        t.ent.shield = t.kept;
        t.ent.ownerId = undefined;
        this.changed(t);
        r.cue('pluck', t.ent.pos, t.ent.id, e.id);
      }
    }
  }

  private ring(t: ThingRt, src: EntityId | undefined): void {
    const { w } = this.r;
    if (w.time < t.readyAt) return;
    t.readyAt = w.time + GONG_EVERY;
    this.recall = { pos: { ...t.ent.pos }, until: w.time + RECALL_TIME, by: w.creditOf(src) };
    this.noise = null;
    this.r.cue('ring', t.ent.pos, t.ent.id, src);
  }
}

/** the hero with the most rounds in it (the lowest id of several); `not` counts only when nobody else is there */
function mostOf(from: ReadonlyMap<EntityId, number>, not?: EntityId): EntityId | undefined {
  let best: EntityId | undefined;
  for (const [id, n] of from) {
    if (id === not) continue;
    if (best === undefined || n > from.get(best)! || (n === from.get(best)! && id < best)) best = id;
  }
  return best;
}

const dist = (a: MapThing, b: MapThing): number => Math.hypot(a.x - b.x, a.z - b.z);
