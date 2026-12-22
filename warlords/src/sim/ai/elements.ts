// AI and the elements (sim/react): out of the fire and off the burning boat, into the water when alight,
// not through a blaze, to where the gong rang, not past the qin; and for hero bots one trick: shoot the
// lantern over the dry grass the enemy stands in, and pull arrows out of the straw when short of them.
import type { Vec3 } from '../../core/math';
import type { Rng } from '../../core/rng';
import { BTN_FIRE, BTN_INTERACT } from '../../core/types';
import type { Entity, InputFrame } from '../../core/types';
import type { SimApi } from '../api';
import { maxReserve, usesAmmo } from '../defs';
import { ext } from '../ext';
import type { Reactions } from '../react/reactions';
import { footprintDist, isDeck, touches } from '../react/thingRt';
import type { ThingRt } from '../react/thingRt';
import { GONG_RANGE, QIN_RANGE } from '../react/thingRules';
import type { Aimer } from './aimer';
import type { BotView } from './botTypes';

const DIRS = Array.from({ length: 16 }, (_, i) => ({ x: Math.cos((i / 16) * Math.PI * 2), z: Math.sin((i / 16) * Math.PI * 2) }));
const STEPS = [2, 4, 7, 10];

const flat = (a: Vec3, b: Vec3): number => Math.hypot(a.x - b.x, a.z - b.z);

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

export interface Escape {
  x: number;
  z: number;
  /** over the bulwark */
  jump?: boolean;
}

/**
 * The way out of a fire on the ground, a burning thing or a burning deck (unit x / z), or null when there
 * is none here. Bare, burnt or wet ground and water are safe; dry grass downwind is where it goes next.
 */
export function fireEscape(sim: SimApi, self: Entity): Escape | null {
  const r = ext(sim).react;
  if (!r) return null;
  const alight = self.statuses.some((s) => s.id === 'burn' && s.until > sim.time + 1);
  if (r.burningCells === 0 && !r.things.anyBurning && !alight) return null;
  if (!inFire(r, self) && !(alight && nearWater(r, self.pos, 9))) return null;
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
  if (r.burningCells === 0 || inFire(r, self)) return false;
  const l = Math.hypot(mx, mz);
  const ux = mx / l;
  const uz = mz / l;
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
type Plan = { kind: 'shoot'; t: ThingRt; since: number; until: number } | { kind: 'pluck'; t: ThingRt; until: number };

const CONSIDER_EVERY = 1.5;
const TRICK_GAP = 6;

/** One hero bot's dealings with the things around it: at most one plan at a time. */
export class ElementTricks {
  private plan: Plan | null = null;
  private nextAt = 0;
  private trickAt = 0;
  private pressAt = 0;
  /** tricks tried (tests) */
  shots = 0;
  plucks = 0;

  constructor(private readonly rng: Rng) {}

  /** Called while the bot acts. True: it has set the frame's view (and perhaps the trigger). `mv` may be changed. */
  act(b: BotView, f: InputFrame, dt: number, aimer: Aimer, mv: { x: number; z: number }, steer: (to: Vec3, arrive: number) => { x: number; z: number }): boolean {
    const r = b.x.react;
    if (!r || r.things.list.length === 0) return false;
    const { now, self } = b;
    if (this.plan && (now > this.plan.until || this.plan.t.dead)) this.plan = null;
    if (!this.plan && now >= this.nextAt) {
      this.nextAt = now + CONSIDER_EVERY * (0.7 + 0.6 * this.rng.next());
      this.plan = this.consider(b, r);
    }
    const p = this.plan;
    if (!p) return false;
    if (p.kind === 'shoot') {
      const at = { x: p.t.ent.pos.x, y: p.t.ent.pos.y + p.t.map.sy / 2, z: p.t.ent.pos.z };
      const o = aimer.lookAt(self, at, dt, 0.12);
      f.yaw = o.yaw;
      f.pitch = o.pitch;
      f.aimPoint = o.point;
      if (now - p.since > 0.25 + b.prof.reaction && flat(o.point, at) < 0.6 && Math.abs(o.point.y - at.y) < 0.5) f.buttons |= BTN_FIRE;
      return true;
    }
    // off to the straw
    const d = footprintDist(p.t.map, self.pos.x, self.pos.z);
    if (self.hero!.channel) {
      mv.x = 0;
      mv.z = 0;
      f.buttons |= BTN_INTERACT;
      p.until = Math.max(p.until, now + 0.2);
      return false;
    }
    if (p.t.kept === 0) {
      this.plan = null;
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
      f.actions.push({ a: 'interact' });
    }
    return true;
  }

  private consider(b: BotView, r: Reactions): Plan | null {
    const { now, self } = b;
    if (b.mode === 'revive' || b.mode === 'retreat' || b.mode === 'zone' || self.hero!.channel) return null;
    if (now >= this.trickAt) {
      const t = this.lampOver(b, r);
      if (t) {
        this.trickAt = now + TRICK_GAP;
        this.shots++;
        return { kind: 'shoot', t, since: now, until: now + 2.2 };
      }
    }
    if (b.mode === 'fight' || b.threats.some((t) => t.los && t.dist < 30)) return null;
    const wi = b.x.activeWeapon(self.id);
    if (!wi || !usesAmmo(wi.def) || wi.inst.reserve > maxReserve(wi.def) * 0.3) return null;
    let best: ThingRt | null = null;
    for (const t of r.things.list) {
      if (t.dead || t.burning || t.kept < 8 || flat(t.map, self.pos) > 30) continue;
      if (!best || flat(t.map, self.pos) < flat(best.map, self.pos)) best = t;
    }
    return best && { kind: 'pluck', t: best, until: now + 12 };
  }

  /** A lantern or a basin of coals whose fire would reach an enemy — and neither friends nor this bot. */
  private lampOver(b: BotView, r: Reactions): ThingRt | null {
    const { self } = b;
    const def = b.weapon;
    if (!def || def.melee || def.projectile) return null;
    // a clean shot at him is better
    if (b.target && b.targetLos && b.targetDist < def.maxRange * 0.35) return null;
    const eye = b.sim.eyePos(self);
    const foes = b.threats.filter((t) => t.hostility >= 0.6).map((t) => (t.e.kind === 'hero' ? b.posOf(t.e, 3) : t.los ? t.e.pos : undefined)).filter((p): p is Vec3 => !!p);
    if (foes.length === 0) return null;
    for (const t of r.things.list) {
      if (t.dead || t.fall > 0 || (t.map.type !== 'lantern' && t.map.type !== 'brazier')) continue;
      const at = t.ent.pos;
      if (flat(at, self.pos) > Math.min(60, def.maxRange * 0.8) || flat(at, self.pos) < 8) continue;
      if (!foes.some((p) => fireReaches(r, at, p))) continue;
      if (fireReaches(r, at, self.pos) || b.allies(true).some((a) => fireReaches(r, at, a.pos))) continue;
      if (!b.sim.lineOfSight(eye, { x: at.x, y: at.y + t.map.sy / 2 + (t.map.type === 'brazier' ? t.map.sy / 2 + 0.1 : 0), z: at.z })) continue;
      return t;
    }
    return null;
  }
}

/** Would a fire starting under `at` get to somebody at `p`? (fuel at both ends, and p downwind or close; or both on linked boats) */
export function fireReaches(r: Reactions, at: Vec3, p: Vec3): boolean {
  const dx = p.x - at.x;
  const dz = p.z - at.z;
  const d = Math.hypot(dx, dz);
  if (d < 3) return true;
  const deck = r.things.list.find((t) => isDeck(t.map) && !t.dead && t.links.length > 0 && footprintDist(t.map, at.x, at.z) < 1);
  if (deck) return r.things.linkedTo({ x: deck.map.x, y: deck.map.y, z: deck.map.z }).some((t) => touches(t.map, p, 0.5));
  if (!r.fuelAt(r.cellAt(p.x, p.z)) || !r.fuelAt(r.cellAt(at.x, at.z))) return false;
  const along = (dx * -Math.sin(r.wind.yaw) + dz * -Math.cos(r.wind.yaw)) / d;
  if (d > (along > 0.8 ? 18 : along > 0 ? 8 : 4)) return false;
  // no gap wider than a cell on the way
  let gap = 0;
  for (let k = 1.5; k < d; k += 1.5) {
    gap = r.fuelAt(r.cellAt(at.x + (dx / d) * k, at.z + (dz / d) * k)) ? 0 : gap + 1;
    if (gap >= 3) return false;
  }
  return true;
}

