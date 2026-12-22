// AI and the elements (sim/react): out of the fire and off the burning boat (after the moment a person
// needs to notice), into the water when alight, off a bridge whose rope just went, not through a blaze, to
// where the gong rang, not past the qin. Standing reeds hide people (reedsHide). Hero bots also play with
// the things around them (ElementTricks): shoot the lantern over the grass or the boat the enemy stands
// on, the bridge under him, the chain of their own boat; drum the wind round; burn him out of the reeds;
// rob the straw; and fall for a straw man in the distance.
import type { Vec3 } from '../../core/math';
import type { Rng } from '../../core/rng';
import { BTN_ADS, BTN_FIRE, BTN_INTERACT } from '../../core/types';
import type { BotDifficulty, Entity, EntityId, InputFrame } from '../../core/types';
import type { SimApi } from '../api';
import { maxReserve, usesAmmo } from '../defs';
import { ext } from '../ext';
import type { WeaponDef } from '../../data/types';
import { MATERIALS } from '../react/materials';
import type { Reactions } from '../react/reactions';
import { revealedTo } from '../status';
import type { World } from '../world';
import type { MapThing } from '../../core/map';
import { footprintDist, isDeck, touches } from '../react/thingRt';
import type { ThingRt } from '../react/thingRt';
import { GONG_RANGE, QIN_RANGE } from '../react/thingRules';
import type { Aimer } from './aimer';
import type { BotView } from './botTypes';

const DIRS = Array.from({ length: 16 }, (_, i) => ({ x: Math.cos((i / 16) * Math.PI * 2), z: Math.sin((i / 16) * Math.PI * 2) }));
const STEPS = [2, 4, 7, 10];

const flat = (a: Vec3, b: Vec3): number => Math.hypot(a.x - b.x, a.z - b.z);

// ── hiding ──────────────────────────────────────────────────────────────────
/** Standing reeds: nobody beyond this (m) sees whoever keeps still or walks in them … */
export const REED_SIGHT = 8;
/** … nor beyond this whoever runs, rides or has just fired */
export const REED_LOUD = 20;
const REED_QUIET = 1.5;

/** Does this unit stand in reeds that are still there (not burnt, not up on a deck above them)? */
export function inReeds(r: Reactions, e: Entity): boolean {
  if (e.kind !== 'hero' && e.kind !== 'troop' && e.kind !== 'npc') return false;
  const i = r.cellAt(e.pos.x, e.pos.z);
  return r.fuelAt(i) === MATERIALS.reed && e.pos.y <= groundOf(r, i) + 0.8;
}

/** Is `e` hidden from `viewer` by the reeds it stands in? (whoever it just shot knows where it is) */
export function reedsHide(w: World, viewer: Entity, e: Entity): boolean {
  const r = w.react;
  if (!r || !inReeds(r, e)) return false;
  const d = flat(viewer.pos, e.pos);
  if (d <= REED_SIGHT || w.isOwnSide(viewer, e)) return false;
  const loud = !!e.hero?.mount || e.vel.x * e.vel.x + e.vel.z * e.vel.z > 31 || w.sinceFired(e) < REED_QUIET;
  if (loud && d <= REED_LOUD) return false;
  if (e.statuses.length > 0 && (e.statuses.some((s) => s.id === 'marked' && s.until > w.time) || revealedTo(e, viewer.id, w.time))) return false;
  return !w.attackedRecently(viewer.id, e.id, REED_QUIET);
}

// ── getting out of it ───────────────────────────────────────────────────────
const cellBurns = (r: Reactions, x: number, z: number): boolean => r.isBurning(r.cellAt(x, z));

/** Does it burn, or is it about to, where this unit stands? */
export function inFire(r: Reactions, u: Entity): boolean {
  if (r.things.isBurningUnder(u)) return true;
  if (r.burningCells === 0) return false;
  const i = r.cellAt(u.pos.x, u.pos.z);
  return r.isBurning(i) && u.pos.y <= groundOf(r, i) + 1.5;
}

const groundOf = (r: Reactions, i: number): number => Math.max(r.map.waterLevel, r.w.groundHeight(r.cx(i), r.cz(i)));

/** a rope went (≤ 2/3 left) this long ago (s) or less: the bridge is being cut right now */
const CUT_NOW = 3;
const bridgeMem = new WeakMap<ThingRt, { hp: number; at: number }>();

/** Is somebody (or a fire) cutting this bridge down at this moment? */
export function comingDown(t: ThingRt, now: number): boolean {
  if (t.map.type !== 'ropeBridge' || t.dead) return false;
  let m = bridgeMem.get(t);
  if (!m) bridgeMem.set(t, (m = { hp: t.ent.hp, at: -99 }));
  if (t.ent.hp < m.hp) m.at = now;
  m.hp = t.ent.hp;
  return t.ent.hp <= t.ent.maxHp * 0.66 && now - m.at < CUT_NOW;
}

const bridgesOf = new WeakMap<Reactions, ThingRt[]>();
function bridges(r: Reactions): ThingRt[] {
  let b = bridgesOf.get(r);
  if (!b) bridgesOf.set(r, (b = r.things.list.filter((t) => t.map.type === 'ropeBridge')));
  return b;
}

/** To the nearer end of a bridge that is coming down (the end he is running to counts as nearer). */
function bridgeEscape(r: Reactions, self: Entity): Escape | null {
  for (const t of bridges(r)) {
    if (!comingDown(t, r.w.time) || !touches(t.map, self.pos, 0.3)) continue;
    const ux = Math.cos(t.map.rot);
    const uz = -Math.sin(t.map.rot);
    const along = (self.pos.x - t.map.x) * ux + (self.pos.z - t.map.z) * uz + (self.vel.x * ux + self.vel.z * uz) * 0.6;
    const s = along >= 0 ? 1 : -1;
    return { x: ux * s, z: uz * s, run: true };
  }
  return null;
}

/** seconds until somebody notices that it burns under him */
export const NOTICE: Record<BotDifficulty, number> = { easy: 0.9, normal: 0.7, hard: 0.5 };
const noticed = new WeakMap<Entity, { since: number; last: number }>();

export interface Escape {
  x: number;
  z: number;
  /** over the bulwark */
  jump?: boolean;
  /** for his life: sprint */
  run?: boolean;
}

/**
 * The way out of a fire on the ground, a burning thing or a burning deck (unit x / z), or null when there
 * is none here. Bare, burnt or wet ground and water are safe; dry grass downwind is where it goes next.
 */
export function fireEscape(sim: SimApi, self: Entity, notice = 0.5 + (self.id % 5) * 0.1): Escape | null {
  const r = ext(sim).react;
  if (!r) return null;
  const off = bridgeEscape(r, self);
  if (off) return off;
  const alight = self.statuses.some((s) => s.id === 'burn' && s.until > sim.time + 1);
  if (r.burningCells === 0 && !r.things.anyBurning && !alight) return null;
  if (!inFire(r, self)) {
    if (!(alight && nearWater(r, self.pos, 9))) return null;
  } else {
    let m = noticed.get(self);
    if (!m) noticed.set(self, (m = { since: sim.time, last: sim.time }));
    else if (sim.time - m.last > 1.2) m.since = sim.time;
    m.last = sim.time;
    if (sim.time - m.since < notice) return null;
  }
  // off a burning deck the way is over the rail
  const jump = r.things.isBurningUnder(self);
  const from = { x: self.pos.x, y: self.pos.y + (jump ? 1.5 : 0.8), z: self.pos.z };
  const spots: { x: number; z: number; cost: number; d: number }[] = [];
  for (const d of DIRS) {
    let through = 0;
    for (const len of STEPS) {
      const x = self.pos.x + d.x * len;
      const z = self.pos.z + d.z * len;
      const i = r.cellAt(x, z);
      if (i < 0) break;
      const burns = r.isBurning(i) || r.things.list.some((t) => t.burning && footprintDist(t.map, x, z) < 1);
      if (burns) {
        through += 3;
        continue;
      }
      let cost = len + through;
      if (r.isWaterCell(i)) cost += alight ? -8 : jump ? 0 : 3;
      else if (r.fuelAt(i) && !r.isWetCell(i)) cost += 5 + 3 * (d.x * -Math.sin(r.wind.yaw) + d.z * -Math.cos(r.wind.yaw));
      spots.push({ x: d.x, z: d.z, cost, d: len });
    }
  }
  spots.sort((a, b) => a.cost - b.cost);
  for (const s of spots.slice(0, 5)) if (sim.lineOfSight(from, { x: from.x + s.x * Math.min(3, s.d), y: from.y, z: from.z + s.z * Math.min(3, s.d) })) return { x: s.x, z: s.z, jump };
  return spots.length > 0 ? { x: spots[0].x, z: spots[0].z, jump } : null;
}

function nearWater(r: Reactions, p: Vec3, range: number): boolean {
  return r.cellsNear(p.x, p.z, range).some((i) => r.isWaterCell(i));
}

/**
 * Last word on a unit's move direction: it does not walk into a blaze (it goes round, or waits), and an
 * enemy of whoever plays the qin does not come near the open gate.
 */
export function heedElements(sim: SimApi, self: Entity, mx: number, mz: number, out: { x: number; z: number }): boolean {
  out.x = mx;
  out.z = mz;
  const r = ext(sim).react;
  if (!r || (mx === 0 && mz === 0)) return false;
  const dread = r.things.dread;
  if (dread && dread.by !== undefined && !sim.isOwnSide(self, sim.get(dread.by) ?? self) && dares(self) && flat(self.pos, dread.pos) < QIN_RANGE + 1.5) {
    const dx = self.pos.x - dread.pos.x;
    const dz = self.pos.z - dread.pos.z;
    const d = Math.hypot(dx, dz) || 1;
    if (d < QIN_RANGE) {
      out.x = dx / d;
      out.z = dz / d;
      return true;
    }
    if (mx * dx + mz * dz < 0) {
      out.x = 0;
      out.z = 0;
      return true;
    }
  }
  const l = Math.hypot(mx, mz);
  const ux = mx / l;
  const uz = mz / l;
  // nobody steps onto a bridge that is being cut down
  for (const t of bridges(r)) {
    if (!comingDown(t, sim.time) || touches(t.map, self.pos, 0.3) || !touches(t.map, { x: self.pos.x + ux * 1.6, y: self.pos.y, z: self.pos.z + uz * 1.6 }, 0.3)) continue;
    out.x = 0;
    out.z = 0;
    return true;
  }
  if (r.burningCells === 0 || inFire(r, self)) return false;
  const clear = (x: number, z: number): boolean => !cellBurns(r, self.pos.x + x * 1.6, self.pos.z + z * 1.6) && !cellBurns(r, self.pos.x + x * 3.2, self.pos.z + z * 3.2);
  if (clear(ux, uz)) return false;
  for (const a of self.id % 2 === 0 ? [0.8, -0.8, 1.5, -1.5] : [-0.8, 0.8, -1.5, 1.5]) {
    const c = Math.cos(a);
    const s = Math.sin(a);
    if (!clear(ux * c - uz * s, ux * s + uz * c)) continue;
    out.x = (ux * c - uz * s) * l;
    out.z = (ux * s + uz * c) * l;
    return true;
  }
  out.x = 0;
  out.z = 0;
  return true;
}

/** most believe the trap (soldiers and camps all; one hero bot in four calls the bluff) */
const dares = (self: Entity): boolean => self.kind !== 'hero' || (self.hero!.isBot && self.hero!.seat % 4 !== 3);

/** Where a unit with nothing better to do goes and looks: a gong rang. */
export function curious(sim: SimApi, self: Entity): Vec3 | null {
  const n = ext(sim).react?.things.noise;
  if (!n || flat(n.pos, self.pos) > GONG_RANGE || flat(n.pos, self.pos) < 4) return null;
  const by = n.by !== undefined ? sim.get(n.by) : undefined;
  return by && sim.isOwnSide(self, by) ? null : n.pos;
}

// ── hero bots ───────────────────────────────────────────────────────────────
type Plan =
  /** shoot this thing until it goes (lamp, basin, bridge, chain); `why` is asked again while he shoots */
  | { kind: 'shoot'; t: ThingRt; at: Vec3; since: number; until: number; why?: () => boolean; /** walk along the rail of this deck to its end until he has it in sight */ rail?: ThingRt }
  /** set fire to the spot with his own gun */
  | { kind: 'torch'; at: Vec3; since: number; until: number }
  /** he takes the straw for a person */
  | { kind: 'decoy'; t: ThingRt; at: Vec3; since: number; until: number; rounds: number }
  | { kind: 'pluck'; t: ThingRt; until: number }
  | { kind: 'drum'; t: ThingRt; yaw: number; until: number };

const CONSIDER_EVERY = 1.2;
const TRICK_GAP = 6;
/** how often he sees the chance at all */
const WIT: Record<BotDifficulty, number> = { easy: 0.3, normal: 0.65, hard: 1 };
/** a straw man far off: how likely he is taken in, for how many rounds, how often a match */
const GULLIBLE: Record<BotDifficulty, { p: number; rounds: number; times: number }> = { easy: { p: 0.9, rounds: 8, times: 3 }, normal: { p: 0.6, rounds: 5, times: 2 }, hard: { p: 0.3, rounds: 3, times: 1 } };
export const DECOY_FROM = 25;
/** a shot fired at him from the reeds or a last look at him there is worth a fire for this long (s) */
const HIDDEN_FOR = 8;

/** One hero bot's dealings with the things around it: at most one plan at a time. */
export class ElementTricks {
  private plan: Plan | null = null;
  private nextAt = 0;
  private trickAt = 0;
  private pressAt = 0;
  private clickAt = 0;
  private readonly sawThrough = new Set<number>();
  /** whose arrows he pulled last, and until when he looks for him with them */
  lender: { id: EntityId; until: number } | null = null;
  /** things tried (tests, metrics) */
  shots = 0;
  plucks = 0;
  drums = 0;
  torches = 0;
  bridges = 0;
  chains = 0;
  fooled = 0;

  /** not everybody at the same moment */
  private readonly gullibleFrom: number;

  constructor(private readonly rng: Rng) {
    this.gullibleFrom = 10 + rng.next() * 25;
  }

  get busyWith(): Plan['kind'] | null {
    return this.plan?.kind ?? null;
  }

  /** Called while the bot acts. True: it has set the frame's view (and perhaps the trigger). `mv` may be changed. */
  act(b: BotView, f: InputFrame, dt: number, aimer: Aimer, mv: { x: number; z: number }, steer: (to: Vec3, arrive: number) => { x: number; z: number }): boolean {
    const r = b.x.react;
    if (!r || r.things.list.length === 0) return false;
    const { now, self } = b;
    if (this.plan && this.over(b, this.plan)) this.plan = null;
    if (!this.plan && now >= this.nextAt) {
      this.nextAt = now + CONSIDER_EVERY * (0.7 + 0.6 * this.rng.next());
      this.plan = this.consider(b, r);
    }
    const p = this.plan;
    if (!p) return false;
    if (p.kind === 'shoot' && p.rail) {
      if (clearTo(b, p.at)) p.rail = undefined;
      else {
        alongRail(p.rail.map, self.pos, p.at, mv);
        p.since = now;
        return false;
      }
    }
    if (p.kind === 'shoot' || p.kind === 'torch' || p.kind === 'decoy') {
      const o = aimer.lookAt(self, p.at, dt, 0.12);
      f.yaw = o.yaw;
      f.pitch = o.pitch;
      f.aimPoint = o.point;
      const def = b.weapon;
      // he plants his feet and takes aim, unless somebody is shooting at him
      if (now - b.lastHurtAt > 1) {
        mv.x = 0;
        mv.z = 0;
        if (def && !def.melee) f.buttons |= BTN_ADS;
      }
      if (!def || now - p.since <= 0.25 + b.prof.reaction || flat(o.point, p.at) >= 0.6 || Math.abs(o.point.y - p.at.y) >= 0.5) return true;
      if (def.auto) {
        f.buttons |= BTN_FIRE;
        if (p.kind === 'decoy') p.rounds -= dt * def.fireRate;
      } else if (now >= this.clickAt) {
        this.clickAt = now + 1 / Math.max(0.5, Math.min(def.fireRate, b.prof.clickRate));
        f.buttons |= BTN_FIRE;
        if (p.kind === 'decoy') p.rounds--;
      }
      return true;
    }
    if (p.kind === 'drum') return this.drum(b, p, f, dt, aimer, mv, steer);
    // off to the straw
    const d = footprintDist(p.t.map, self.pos.x, self.pos.z);
    if (self.hero!.channel) {
      mv.x = 0;
      mv.z = 0;
      f.buttons |= BTN_INTERACT;
      p.until = Math.max(p.until, now + 0.2);
      return false;
    }
    if (d > 1.2) {
      const n = steer({ x: p.t.map.x, y: p.t.map.y, z: p.t.map.z }, 1);
      mv.x = n.x;
      mv.z = n.z;
      return false;
    }
    mv.x = 0;
    mv.z = 0;
    const o = aimer.lookAt(self, { x: p.t.map.x, y: p.t.map.y + 0.6, z: p.t.map.z }, dt, 0.1);
    f.yaw = o.yaw;
    f.pitch = o.pitch;
    f.aimPoint = o.point;
    if (now >= this.pressAt) {
      this.pressAt = now + 1;
      this.plucks++;
      const from = p.t.ent.ownerId;
      if (from !== undefined && from !== self.id) this.lender = { id: from, until: now + 60 };
      f.actions.push({ a: 'interact' });
    }
    return true;
  }

  private over(b: BotView, p: Plan): boolean {
    if (b.now > p.until) return true;
    if (p.kind === 'torch') return false;
    if (p.t.dead || p.t.fall > 0) return true;
    if (p.kind === 'shoot') return p.why !== undefined && !p.why();
    if (p.kind === 'decoy') {
      if (p.rounds > 0 && b.now - b.lastHurtAt > 0.5 && !b.target) return false;
      // (so that was a straw man)
      return true;
    }
    if (p.kind === 'drum') return p.t.opened || b.now - b.lastHurtAt < 0.4;
    return p.t.kept === 0 && !b.self.hero!.channel;
  }

  /** To the drum, on the side from which he looks where the wind shall blow, and hold F. */
  private drum(b: BotView, p: Extract<Plan, { kind: 'drum' }>, f: InputFrame, dt: number, aimer: Aimer, mv: { x: number; z: number }, steer: (to: Vec3, arrive: number) => { x: number; z: number }): boolean {
    const { self, now } = b;
    const m = p.t.map;
    const back = Math.max(m.sx, m.sz) / 2 + 0.9;
    const spot = { x: m.x + Math.sin(p.yaw) * back, y: m.y, z: m.z + Math.cos(p.yaw) * back };
    if (!self.hero!.channel && flat(spot, self.pos) > 0.9) {
      const n = steer(spot, 0.6);
      mv.x = n.x;
      mv.z = n.z;
      return false;
    }
    mv.x = 0;
    mv.z = 0;
    aimer.face(self, p.yaw, dt, 0.1);
    f.yaw = aimer.yaw;
    f.pitch = aimer.pitch;
    f.aimPoint = { x: self.pos.x - Math.sin(p.yaw) * 10, y: self.pos.y + 1.4, z: self.pos.z - Math.cos(p.yaw) * 10 };
    f.buttons |= BTN_INTERACT;
    const off = Math.abs(Math.atan2(Math.sin(f.yaw - p.yaw), Math.cos(f.yaw - p.yaw)));
    if (!self.hero!.channel && off < 0.15 && now >= this.pressAt) {
      this.pressAt = now + 0.8;
      f.actions.push({ a: 'interact' });
    }
    if (self.hero!.channel) p.until = Math.max(p.until, now + 0.3);
    return true;
  }

  private trick(now: number, plan: Plan): Plan {
    this.trickAt = now + TRICK_GAP;
    return plan;
  }

  private consider(b: BotView, r: Reactions): Plan | null {
    const { now, self } = b;
    if (b.mode === 'revive' || b.mode === 'zone' || self.hero!.channel) return null;
    const gun = b.weapon && !b.weapon.melee ? b.weapon : undefined;
    // his own boat hangs on a burning one: cut loose (nobody needs wit for that)
    const chain = gun && this.chainToCut(b, r, gun);
    if (chain) {
      this.chains++;
      return { kind: 'shoot', t: chain.t, at: middleOf(chain.t), since: now, until: now + 7, rail: chain.rail };
    }
    if (b.mode === 'retreat') return null;
    if (now >= this.trickAt && this.rng.next() < WIT[b.prof.name]) {
      const foes = foesOf(b);
      // (somebody in plain sight is mostly shot himself)
      const bridge = gun && !gun.projectile && (!b.targetLos || b.targetDist > 30 || this.rng.next() < 0.35) && this.bridgeUnder(b, r, gun, foes);
      if (bridge) {
        this.bridges++;
        const t = bridge.t;
        return this.trick(now, { kind: 'shoot', t, at: bridge.at, since: now, until: now + 7, why: () => on(t, foesOf(b)) && !on(t, friendsOf(b)) });
      }
      const lamp = gun && !gun.projectile && this.lampOver(b, r, gun, foes);
      if (lamp) {
        this.shots++;
        return this.trick(now, { kind: 'shoot', t: lamp, at: middleOf(lamp), since: now, until: now + 2.2 });
      }
      const spot = gun && this.smokeOut(b, r, gun, foes);
      if (spot) {
        this.torches++;
        return this.trick(now, { kind: 'torch', at: spot, since: now, until: now + 2 });
      }
      const wind = this.windFor(b, r, foes);
      if (wind) {
        this.drums++;
        return this.trick(now, { kind: 'drum', t: wind.t, yaw: wind.yaw, until: now + 12 });
      }
    }
    if (b.mode === 'fight' || b.threats.some((t) => t.los && t.dist < 45 && t.hostility >= 0.5)) return null;
    const straw = this.strawToRob(b, r);
    if (straw) return { kind: 'pluck', t: straw, until: now + 12 };
    const man = gun && !b.target && now - b.lastHurtAt > 4 && this.lookalike(b, r, gun);
    if (man) {
      this.fooled++;
      return { kind: 'decoy', t: man, at: { x: man.map.x, y: man.map.y + man.map.sy * 0.6, z: man.map.z }, since: now, until: now + 5, rounds: GULLIBLE[b.prof.name].rounds };
    }
    return null;
  }

  /** The chain between the boat he stands on and a neighbour that burns. */
  private chainToCut(b: BotView, r: Reactions, gun: WeaponDef): { t: ThingRt; rail: ThingRt } | null {
    if (!r.things.anyBurning) return null;
    const mine = r.things.list.find((t) => !t.dead && !t.burning && t.links.length > 0 && touches(t.map, b.self.pos, 0.3));
    if (!mine) return null;
    for (const c of r.things.list) {
      if (c.map.type !== 'chain' || c.dead || !c.map.links?.includes(mine.map.id) || flat(c.map, b.self.pos) > gun.maxRange * 0.8) continue;
      const other = r.things.byId(c.map.links.find((id) => id !== mine.map.id) ?? '');
      if (other?.burning) return { t: c, rail: mine };
    }
    return null;
  }

  /** A rope bridge with an enemy well out on it and no friend: where to shoot it. */
  private bridgeUnder(b: BotView, r: Reactions, gun: WeaponDef, foes: readonly Vec3[]): { t: ThingRt; at: Vec3 } | null {
    for (const t of bridges(r)) {
      if (t.dead || !on(t, foes) || on(t, friendsOf(b)) || flat(t.map, b.self.pos) > gun.maxRange * 0.8) continue;
      const m = t.map;
      const ux = Math.cos(m.rot);
      const uz = -Math.sin(m.rot);
      // well out: he has a run of 4 m or more to either end
      const out = foes.some((p) => touches(m, p, 0.3) && Math.abs((p.x - m.x) * ux + (p.z - m.z) * uz) < m.sx / 2 - 4);
      if (!out) continue;
      const near = Math.max(-m.sx / 2 + 1, Math.min(m.sx / 2 - 1, (b.self.pos.x - m.x) * ux + (b.self.pos.z - m.z) * uz));
      const at = { x: m.x + ux * near, y: m.y - 0.05, z: m.z + uz * near };
      if (clearTo(b, { x: at.x, y: at.y + 0.3, z: at.z })) return { t, at };
    }
    return null;
  }

  /** A lantern or a basin of coals whose fire would reach an enemy — and neither friends nor this bot. */
  private lampOver(b: BotView, r: Reactions, def: WeaponDef, foes: readonly Vec3[]): ThingRt | null {
    const { self } = b;
    // a clean shot at him is better
    if (foes.length === 0 || (b.target && b.targetLos && b.targetDist < 14)) return null;
    for (const t of r.things.list) {
      if (t.dead || t.fall > 0 || (t.map.type !== 'lantern' && t.map.type !== 'brazier')) continue;
      const at = t.ent.pos;
      if (flat(at, self.pos) > Math.min(60, def.maxRange * 0.8) || flat(at, self.pos) < 8) continue;
      // (over bare ground it only singes whoever stands right under it)
      const feeds = !!r.fuelAt(r.cellAt(at.x, at.z)) || r.things.list.some((o) => o !== t && !o.dead && !o.burning && Number.isFinite(o.mat.ignite) && footprintDist(o.map, at.x, at.z) < 1);
      if (!foes.some((p) => (feeds ? fireReaches(r, at, p) : flat(at, p) < 1.5))) continue;
      if (fireReaches(r, at, self.pos) || friendsOf(b).some((p) => fireReaches(r, at, p))) continue;
      if (clearTo(b, { x: at.x, y: at.y + t.map.sy / 2 + (t.map.type === 'brazier' ? t.map.sy / 2 + 0.1 : 0), z: at.z })) return t;
    }
    return null;
  }

  /** He went into the reeds or the dry grass over there and is gone from sight: burn it (with a gun that can). */
  private smokeOut(b: BotView, r: Reactions, gun: WeaponDef, foes: readonly Vec3[]): Vec3 | null {
    if ((gun.special !== 'fireConvert' && gun.dtype !== 'fire') || (b.target && b.targetLos)) return null;
    for (const p of foes) {
      const i = r.cellAt(p.x, p.z);
      const d = flat(p, b.self.pos);
      if (!r.fuelAt(i) || r.isWetCell(i) || d < 9 || d > gun.maxRange * 0.7) continue;
      if (fireReaches(r, p, b.self.pos) || friendsOf(b).some((q) => fireReaches(r, p, q))) continue;
      const at = { x: r.cx(i), y: groundOf(r, i) + 0.1, z: r.cz(i) };
      if (clearTo(b, { x: at.x, y: at.y + 0.4, z: at.z })) return at;
    }
    return null;
  }

  /**
   * Which way must the wind blow so that a fire that burns now (or the lamp over there) goes for the enemy,
   * and for no friend? Only from a drum close by that is free, with nobody about to shoot him at it.
   */
  private windFor(b: BotView, r: Reactions, foes: readonly Vec3[]): { t: ThingRt; yaw: number } | null {
    if (foes.length === 0 || b.threats.some((t) => t.los && t.dist < 15 && t.hostility >= 0.5) || b.now - b.lastHurtAt < 1.5) return null;
    const lit = r.burningCells > 0 || r.things.anyBurning;
    let drum: ThingRt | undefined;
    for (const t of r.things.list) {
      if (t.map.type !== 'altar' || t.dead || t.opened || b.now < t.readyAt) continue;
      if (flat(t.map, b.self.pos) <= (lit ? 22 : 35) && (!drum || flat(t.map, b.self.pos) < flat(drum.map, b.self.pos))) drum = t;
    }
    if (!drum) return null;
    const now = r.wind.yaw;
    const tryFrom = (at: Vec3, p: Vec3): number | null => {
      const d = flat(at, p);
      if (d < 4 || d > 18) return null;
      const yaw = Math.atan2(-(p.x - at.x), -(p.z - at.z));
      // it does already
      if (r.windSpeed > 3 && Math.cos(yaw - now) > 0.6) return null;
      if (!fireReaches(r, at, p, yaw)) return null;
      const spares = (q: Vec3): boolean => !fireReaches(r, at, q, yaw);
      return spares(b.self.pos) && spares(drum.map) && friendsOf(b).every(spares) ? yaw : null;
    };
    for (const p of foes) {
      if (r.burningCells > 0) {
        let best = -1;
        for (const i of r.cellsNear(p.x, p.z, 16)) if (r.isBurning(i) && (best < 0 || near(r, i, p) < near(r, best, p))) best = i;
        const yaw = best >= 0 ? tryFrom({ x: r.cx(best), y: 0, z: r.cz(best) }, p) : null;
        if (yaw !== null) return { t: drum, yaw };
      }
      for (const t of r.things.list) {
        if (t.dead) continue;
        const source = t.burning ? isDeck(t.map) && t.links.length > 0 : t.map.type === 'lantern' && !lit;
        const yaw = source ? tryFrom(t.map, p) : null;
        if (yaw !== null) return { t: drum, yaw };
      }
    }
    return null;
  }

  /** Straw worth a walk: short of rounds, or somebody he fights has left his arrows in it. */
  private strawToRob(b: BotView, r: Reactions): ThingRt | null {
    const { self } = b;
    const wi = b.x.activeWeapon(self.id);
    if (!wi || !usesAmmo(wi.def)) return null;
    const short = wi.inst.reserve <= maxReserve(wi.def) * 0.3;
    const room = wi.inst.reserve < maxReserve(wi.def);
    let best: ThingRt | null = null;
    for (const t of r.things.list) {
      if (t.dead || t.burning || t.kept < 8 || flat(t.map, self.pos) > (short ? 30 : 20)) continue;
      const from = t.ent.ownerId !== undefined ? b.sim.get(t.ent.ownerId) : undefined;
      const his = !!from?.hero && from !== self && !from.hero.dead && b.hostility(from) >= 0.6;
      if (!short && !(his && room && t.kept >= 12 && !this.lender)) continue;
      if (!best || flat(t.map, self.pos) < flat(best.map, self.pos)) best = t;
    }
    return best;
  }

  /** 草船借箭: a hat and a shape far off, and nobody else to shoot at. Each figure takes him in once. */
  private lookalike(b: BotView, r: Reactions, gun: WeaponDef): ThingRt | null {
    if (b.now < this.gullibleFrom || this.fooled >= GULLIBLE[b.prof.name].times) return null;
    for (const t of r.things.list) {
      if ((t.map.type !== 'strawMan' && t.map.type !== 'strawBoat') || t.dead || t.burning || this.sawThrough.has(t.i)) continue;
      const d = flat(t.map, b.self.pos);
      if (d < 12) this.sawThrough.add(t.i);
      if (d < DECOY_FROM || d > Math.min(60, gun.maxRange * 0.9)) continue;
      const c = Math.cos(b.self.yaw) * -(t.map.z - b.self.pos.z) + Math.sin(b.self.yaw) * -(t.map.x - b.self.pos.x);
      if (c < d * 0.4 || !clearTo(b, { x: t.map.x, y: t.map.y + t.map.sy * 0.6, z: t.map.z })) continue;
      if (b.sim.heroes().some((h) => h !== b.self && !h.hero?.dead && b.seesNow(h) && flat(h.pos, t.map) < 6)) continue;
      this.sawThrough.add(t.i);
      if (this.rng.next() < GULLIBLE[b.prof.name].p) return t;
    }
    return null;
  }
}

const near = (r: Reactions, i: number, p: Vec3): number => Math.hypot(r.cx(i) - p.x, r.cz(i) - p.z);
const middleOf = (t: ThingRt): Vec3 => ({ x: t.ent.pos.x, y: t.ent.pos.y + t.map.sy / 2, z: t.ent.pos.z });
const on = (t: ThingRt, list: readonly Vec3[]): boolean => list.some((p) => touches(t.map, p, 0.3));

/** On a deck with a tower in the middle: over to the nearer rail, then along it to the end that faces `to`. */
function alongRail(m: MapThing, p: Vec3, to: Vec3, out: { x: number; z: number }): void {
  const ux = Math.cos(m.rot);
  const uz = -Math.sin(m.rot);
  const along = (p.x - m.x) * ux + (p.z - m.z) * uz;
  const side = (p.x - m.x) * -uz + (p.z - m.z) * ux;
  const end = ((to.x - m.x) * ux + (to.z - m.z) * uz >= 0 ? 1 : -1) * (m.sx / 2 - 0.7);
  const rail = (side >= 0 ? 1 : -1) * (m.sz / 2 - 0.72);
  const ds = rail - side;
  // sideways first, away from the tower's wall
  const da = Math.abs(ds) > 0.35 ? -Math.sign(end) * 0.25 : end - along;
  const l = Math.hypot(da, ds);
  out.x = l > 0.25 ? (ux * da - uz * ds) / l : 0;
  out.z = l > 0.25 ? (uz * da + ux * ds) / l : 0;
}

/** Can he shoot at this spot? (seen up to a step in front of it: it may be the thing's own hull) */
function clearTo(b: BotView, at: Vec3): boolean {
  const eye = b.sim.eyePos(b.self);
  const d = Math.hypot(at.x - eye.x, at.y - eye.y, at.z - eye.z);
  const k = Math.max(0, d - 1) / (d || 1);
  return b.sim.lineOfSight(eye, { x: eye.x + (at.x - eye.x) * k, y: eye.y + (at.y - eye.y) * k, z: eye.z + (at.z - eye.z) * k });
}

/** Where his enemies are, as far as he knows: in sight, or gone into something that hides and burns. */
function foesOf(b: BotView): Vec3[] {
  const out: Vec3[] = [];
  const r = b.x.react!;
  for (const t of b.threats) {
    if (t.hostility < 0.6 || !t.e.alive) continue;
    if (t.e.kind !== 'hero') {
      if (t.los) out.push(t.e.pos);
      continue;
    }
    const p = b.posOf(t.e, 3) ?? b.posOf(t.e, HIDDEN_FOR);
    if (p && (b.posOf(t.e, 3) || r.fuelAt(r.cellAt(p.x, p.z)))) out.push(p);
  }
  return out;
}

const friendsOf = (b: BotView): Vec3[] => b.allies(true).map((a) => b.posOf(a) ?? a.pos);

/** What a soldier of `cmd` far from any enemy takes for one (see lookalike): each figure once per squad. */
const squadFooled = new WeakMap<Entity, { known: Set<number>; t: ThingRt | null; until: number; next: number }>();
export function squadDecoy(sim: SimApi, self: Entity, cmd: Entity, range: number): ThingRt | null {
  const r = ext(sim).react;
  if (!r || sim.time < 15) return null;
  let m = squadFooled.get(cmd);
  if (!m) squadFooled.set(cmd, (m = { known: new Set(), t: null, until: 0, next: 0 }));
  if (sim.time < m.until) return m.t && !m.t.dead && !m.t.burning && flat(m.t.map, self.pos) <= range ? m.t : null;
  if (sim.time < m.next) return null;
  m.next = sim.time + 1.5;
  m.t = null;
  for (const t of r.things.list) {
    if ((t.map.type !== 'strawMan' && t.map.type !== 'strawBoat') || t.dead || t.burning || m.known.has(t.i)) continue;
    const d = flat(t.map, self.pos);
    if (flat(t.map, cmd.pos) < 12) m.known.add(t.i);
    if (d < DECOY_FROM - 3 || d > range) continue;
    const eye = sim.eyePos(self);
    const k = Math.max(0, d - 1) / d;
    if (!sim.lineOfSight(eye, { x: eye.x + (t.map.x - eye.x) * k, y: eye.y + (t.map.y + t.map.sy * 0.6 - eye.y) * k, z: eye.z + (t.map.z - eye.z) * k })) continue;
    m.known.add(t.i);
    m.t = t;
    m.until = sim.time + 1;
    return t;
  }
  return null;
}

/** Would a fire starting under `at` get to somebody at `p`? (fuel at both ends, and p downwind or close; or both on linked boats) */
export function fireReaches(r: Reactions, at: Vec3 | { x: number; z: number }, p: { x: number; y?: number; z: number }, yaw = r.wind.yaw): boolean {
  const dx = p.x - at.x;
  const dz = p.z - at.z;
  const d = Math.hypot(dx, dz);
  if (d < 3) return true;
  const along = (dx * -Math.sin(yaw) + dz * -Math.cos(yaw)) / d;
  const deck = r.things.list.find((t) => isDeck(t.map) && !t.dead && t.links.length > 0 && footprintDist(t.map, at.x, at.z) < 1);
  if (deck) {
    const pos = { x: p.x, y: p.y ?? deck.map.y, z: p.z };
    // (against the wind it takes so long that everybody is gone)
    return r.things.linkedTo({ x: deck.map.x, y: deck.map.y, z: deck.map.z }).some((t) => touches(t.map, pos, 0.5) && (t === deck || along > -0.2));
  }
  if (!r.fuelAt(r.cellAt(p.x, p.z)) || !(r.fuelAt(r.cellAt(at.x, at.z)) || r.isBurning(r.cellAt(at.x, at.z)))) return false;
  if (d > (along > 0.8 ? 18 : along > 0 ? 8 : 4)) return false;
  // no gap wider than a cell on the way
  let gap = 0;
  for (let k = 1.5; k < d; k += 1.5) {
    const c = r.cellAt(at.x + (dx / d) * k, at.z + (dz / d) * k);
    gap = r.fuelAt(c) || r.isBurning(c) ? 0 : gap + 1;
    if (gap >= 3) return false;
  }
  return true;
}
