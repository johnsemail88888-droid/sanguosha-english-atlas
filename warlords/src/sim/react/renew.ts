// Practice grounds only (MapData.renews): what burnt or broke comes back, so that there is always something
// left to play with. Boats come together, as a new fleet that sails in along the south side of the river and
// falls into line; the rest simply stands there again once nobody is near. Burnt grass grows back.
import type { ThingRules } from './thingRules';
import type { ThingRt } from './thingRt';
import type { Reactions } from './reactions';
import { footprintDist, touches } from './thingRt';

/** seconds the new fleet is under way, how far it comes (m along the row), and how far south it keeps */
const SAIL_TIME = 11;
const SAIL_FROM = 92;
const SAIL_SIDE = 7.5;
/** nobody may be this near (m) when something stands up again */
const CLEAR = 5;

export class Renewal {
  private fleet: ThingRt[] = [];
  private arriveAt = 0;
  private readonly cells: { i: number; at: number }[] = [];
  private readonly boats: ThingRt[];
  /** lanterns over a deck: they come with it */
  private readonly aboard = new Map<ThingRt, ThingRt[]>();

  constructor(
    private readonly r: Reactions,
    private readonly after: number,
  ) {
    const list = this.things.list;
    this.boats = list.filter((t) => t.map.type === 'boat');
    for (const b of this.boats) this.aboard.set(b, list.filter((t) => t.map.type === 'lantern' && touches(b.map, { x: t.map.x, y: b.map.y + 0.1, z: t.map.z }, 0.5)));
  }

  private get things(): ThingRules {
    return this.r.things;
  }

  burnt(i: number): void {
    this.cells.push({ i, at: this.r.w.time + this.after });
  }

  /** every tick while a fleet is under way */
  move(): void {
    if (this.fleet.length === 0) return;
    const { w } = this.r;
    const left = Math.max(0, this.arriveAt - w.time);
    // along the south channel, then sideways into line
    const x = -SAIL_FROM * ease(Math.max(0, left - 2.5) / (SAIL_TIME - 2.5));
    const z = SAIL_SIDE * ease(Math.min(1, left / 3.5));
    for (const t of this.fleet) this.things.shift(t, x, z);
    if (left > 0) return;
    for (const t of this.fleet) {
      t.arrives = 0;
      this.things.shift(t, 0, 0);
      if (t.map.type !== 'boat') continue;
      this.things.solid(t, true);
      // whoever swims where the hull comes to lie finds himself on deck
      for (const u of w.hittables()) if (footprintDist(t.map, u.pos.x, u.pos.z) < 0.4 && u.pos.y < t.map.y) w.teleport(u.id, { x: u.pos.x, y: t.map.y + 0.05, z: u.pos.z });
    }
    this.fleet = [];
  }

  /** five times a second */
  think(): void {
    const { w } = this.r;
    while (this.cells.length > 0 && this.cells[0].at <= w.time) this.r.regrow(this.cells.shift()!.i);
    if (w.tick % 30 !== 0) return;
    for (const t of this.things.list) {
      const type = t.map.type;
      if (!t.dead || type === 'boat' || type === 'chain' || w.time < t.deadAt + this.after) continue;
      if ([...this.aboard.values()].some((l) => l.includes(t))) {
        // its boat is still there: a new lamp is hung up; otherwise it waits for the fleet
        const boat = this.boats.find((b) => this.aboard.get(b)!.includes(t))!;
        if (boat.dead || boat.burning || boat.arrives > 0) continue;
      }
      if (this.near(t)) continue;
      this.things.restore(t);
      this.things.solid(t, true);
    }
    this.newFleet();
  }

  private near(t: ThingRt): boolean {
    for (const u of this.r.w.hittables()) if (footprintDist(t.map, u.pos.x, u.pos.z) < CLEAR && Math.abs(u.pos.y - t.map.y) < 6) return true;
    return false;
  }

  /** Once the last of the lost boats has been down long enough, the replacements come. */
  private newFleet(): void {
    if (this.fleet.length > 0 || this.boats.length === 0) return;
    const { w } = this.r;
    const lost = this.boats.filter((b) => b.dead);
    if (lost.length === 0 || this.boats.some((b) => b.burning) || lost.some((b) => w.time < b.deadAt + this.after)) return;
    this.arriveAt = w.time + SAIL_TIME;
    for (const b of lost) this.fleet.push(b, ...this.aboard.get(b)!.filter((l) => l.dead));
    // chains between boats that will all be there again
    for (const c of this.things.list) if (c.map.type === 'chain' && c.dead) this.fleet.push(c);
    for (const t of this.fleet) {
      this.things.restore(t);
      t.arrives = this.arriveAt;
    }
    this.move();
    w.announce('新的船队开进来了', 'A new fleet is sailing in', 'info');
  }
}

const ease = (k: number): number => (k <= 0 ? 0 : k >= 1 ? 1 : k * k * (3 - 2 * k));
