// Dev-only ViewSource of the reactions: the 演武场 with a written play instead of the simulation, so the
// pictures can be judged and compared shot by shot. Deterministic: the same second always looks the same
// (?mode=react&t=…). The real rules live in src/sim/react; this is only a stand-in with the same entities,
// hazards and events (docs: 反应规则-接口).
//
//   0 s    a calm afternoon, the wind sets toward the river
//   3      somebody shoots the lantern down over the dry grass
//   4–14   the field burns down the wind, over the hay and the tent, to the reeds
//   14–    the reeds catch, at 16.5 the first boat, then one boat after the other along the chain
//   28–    the boats break up and go down, one after the other
//   29     the drum: a warning on the air — 33 the wind turns and the fire turns with it
import { GROUND, GROUND_CELL, terrainHeight, type MapData, type MapThing } from '../../core/map';
import type { EntityId, GameEvent, GameResult, InputFrame, PrivateHeroView, PublicPlayerView, ReactKind, ViewEntity, ZoneView } from '../../core/types';
import { VF_ADS, VF_BURNING, VF_DEAD, VF_OPENED, VF_SPRINTING, VF_WET } from '../../core/types';
import { MATERIALS, MAX_BLAZES, THINGS } from '../../sim/react/materials';
import { playground } from '../../sim/react/playground';
import type { ViewSource } from '../view';

/** rules run at this rate, like the real ones */
const TICK = 0.2;
/** toward the river, a little east: yaw of (0.35, 0.94) */
const WIND_1 = Math.atan2(-0.35, -0.94);
/** 东风: from the east, toward −X and a little north */
const WIND_2 = Math.atan2(0.96, 0.28);
/** the first boat catches; the next one along a chain this much later (s) */
const BOAT_AT = 16.5;
const CHAIN_DELAY = 2.3;
/** seconds a boat burns before she breaks */
const BOAT_LIFE = 11.5;
export const TURN_AT = 33;
export const TIMELINE_END = 48;

interface Cell {
  heat: number;
  kindle: number;
  fuel: number;
  max: number;
  done: boolean;
}

const ent = (id: number, kind: ViewEntity['kind'], sub: string, x: number, y: number, z: number, o: Partial<ViewEntity> = {}): ViewEntity =>
  ({ id, kind, sub, x, y, z, yaw: 0, pitch: 0, hp: 1, maxHp: 1, flags: 0, speed: 0, ...o }) as ViewEntity;

export class ReactTimeline implements ViewSource {
  readonly map: MapData;
  t = 0;
  private acc = 0;
  private readonly list: ViewEntity[] = [];
  private readonly byId = new Map<EntityId, ViewEntity>();
  private events: GameEvent[] = [];
  private readonly wind: ViewEntity;
  private readonly things = new Map<string, { e: ViewEntity; t: MapThing; heat: number; burn: number }>();
  private readonly cells: Cell[] = [];
  private readonly burning = new Map<number, ViewEntity>();
  private readonly people: { e: ViewEntity; path: readonly (readonly [number, number, number, number])[] }[] = [];
  private nextId = 5000;
  private readonly fired = new Set<string>();
  /** boats going down: the steam comes up when the water reaches the fire */
  private sunk: { x: number; z: number; at: number }[] = [];
  private clouds: { e: ViewEntity; life: number }[] = [];

  constructor() {
    this.map = playground();
    this.map.wind = { yaw: WIND_1, speed: 5 };
    this.wind = this.add(ent(1, 'thing', 'wind', 0, 0, 0, { yaw: WIND_1, speed: 5 }));
    (this.map.things ?? []).forEach((t, i) => {
      const e = this.add(ent(100 + i, 'thing', t.type, t.x, t.y, t.z, { yaw: t.rot, hp: 100, maxHp: 100, shield: 0 }));
      this.things.set(t.id, { e, t, heat: 0, burn: 0 });
    });
    for (const [id, who] of [['straw-boat', 10], ['straw-1', 11], ['hay-2', 13]] as const) {
      const r = this.things.get(id);
      if (r) r.e.owner = who;
    }
    this.setShield('straw-boat', 74);
    this.setShield('straw-1', 22);
    this.setShield('hay-2', 9);
    const g = this.map.ground;
    for (let i = 0; i < (g ? g.mat.length : 0); i++) this.cells.push({ heat: 0, kindle: 0, fuel: 0, max: 0, done: false });
    // [time, x, z, look yaw] way points
    this.person('zhouyu', [[0, -34, -33.4, Math.PI], [46, -34, -33.4, Math.PI]], 1.4);
    this.person('huanggai', [[0, -2, -13, 2.6], [5, -2, -13, 2.6], [9, -5, 1.6, 2.9], [30, -5, 1.6, 2.9]]);
    this.person('guanyu', [[0, -7, 14, 0], [19, -7, 14, 0.2], [23, 5, 14.6, -1.5], [46, 5, 14.6, -1.5]], 1.15);
    this.person('sunshangxiang', [[0, 12, 34, 0.4], [46, 12, 34, 0.4]]);
    this.person('zhangfei', [[0, 45.6, 14, 2.9], [46, 45.6, 14, 2.9]]);
  }

  private add(e: ViewEntity): ViewEntity {
    this.list.push(e);
    this.byId.set(e.id, e);
    return e;
  }
  private drop(e: ViewEntity): void {
    const i = this.list.indexOf(e);
    if (i >= 0) this.list.splice(i, 1);
    this.byId.delete(e.id);
  }
  private person(sub: string, path: readonly (readonly [number, number, number, number])[], y?: number): void {
    const [, x, z, yaw] = path[0];
    const e = this.add(ent(10 + this.people.length, 'hero', sub, x, y ?? terrainHeight(this.map, x, z), z, { yaw, hp: 100, maxHp: 100, kingdom: 'wu', name: '', weapon: 'rifle' } as Partial<ViewEntity>));
    this.people.push({ e, path });
  }
  private setShield(id: string, n: number): void {
    const r = this.things.get(id);
    if (r) r.e.shield = n;
  }

  private react(k: ReactKind, x: number, y: number, z: number, o: { id?: number; yaw?: number; delay?: number } = {}): void {
    this.events.push({ t: 'react', k, pos: { x, y, z }, ...o });
  }

  update(dt: number): void {
    this.t += dt;
    this.acc += dt;
    while (this.acc >= TICK - 1e-9) {
      this.acc -= TICK;
      this.tick();
    }
    for (const p of this.people) this.walk(p.e, p.path);
    for (const c of this.clouds) {
      c.life -= dt;
      const w = this.windVec();
      c.e.x += w.x * dt * 0.55;
      c.e.z += w.z * dt * 0.55;
      c.e.y += dt * 0.25;
      c.e.radius = Math.min(5.5, (c.e.radius ?? 3) + dt * 0.35);
      c.e.hp = Math.max(0, c.life);
    }
    for (const c of this.clouds) if (c.life <= 0) this.drop(c.e);
    this.clouds = this.clouds.filter((c) => c.life > 0);
  }

  private windVec(): { x: number; z: number } {
    return { x: -Math.sin(this.wind.yaw) * (this.wind.speed ?? 0), z: -Math.cos(this.wind.yaw) * (this.wind.speed ?? 0) };
  }

  private once(key: string, at: number, fn: () => void): void {
    if (this.t < at || this.fired.has(key)) return;
    this.fired.add(key);
    fn();
  }

  private tick(): void {
    const th = (id: string): { e: ViewEntity; t: MapThing; heat: number; burn: number } => this.things.get(id) as { e: ViewEntity; t: MapThing; heat: number; burn: number };
    // ── the play ──
    this.once('drum', 1.2, () => this.react('ring', -34, 2, -36));
    this.once('lantern', 3, () => {
      th('lantern-1').e.flags |= VF_DEAD;
      this.react('snap', -20, th('lantern-1').t.y + 0.6, -26);
    });
    this.once('light', 3.8, () => {
      const i = this.cellAt(-20, -26);
      this.cells[i].kindle = 0.6;
    });
    this.once('oil', 8.5, () => {
      th('oil-1').e.flags |= VF_DEAD;
      this.react('spill', 7, 1.4, -20);
    });
    this.once('water', 9.6, () => {
      const w = th('water-2');
      w.e.flags |= VF_DEAD;
      this.react('douse', w.t.x, w.t.y + 0.6, w.t.z);
      this.cloud('steam', w.t.x, w.t.y + 0.8, w.t.z, 3.4, 9);
      for (let i = 0; i < this.cells.length; i++) {
        const c = this.centre(i);
        if (Math.hypot(c.x - w.t.x, c.z - w.t.z) < 5) {
          this.cells[i].done = true;
          this.cells[i].fuel = 0;
        }
      }
    });
    this.once('birds', 6, () => this.react('birds', 41, 1.5, -26, { yaw: Math.PI * 0.75 }));
    this.once('warn', TURN_AT - 6, () => this.react('windWarn', -34, 3, -36, { yaw: WIND_2, delay: 6 }));
    this.once('turn', TURN_AT, () => {
      this.wind.yaw = WIND_2;
      this.wind.speed = 8;
      this.react('windTurn', 0, 2, 0, { yaw: WIND_2 });
    });
    this.once('chain', 12, () => {
      const c = this.things.get('chain:boat-4:boat-5');
      if (!c) return;
      c.e.flags |= VF_DEAD;
      this.react('snap', c.t.x, c.t.y, c.t.z, { id: c.e.id });
    });
    this.once('gong', 2, () => {
      const g = [...this.things.values()].find((r) => r.t.type === 'gong');
      if (g) this.react('ring', g.t.x, g.t.y, g.t.z, { id: g.e.id });
    });
    const bridge = th('bridge');
    const rope = (hp: number): void => {
      bridge.e.hp = hp;
      this.react('creak', 45, 1.5, RIVER, { id: bridge.e.id });
    };
    this.once('rope1', 33.5, () => rope(60));
    this.once('rope2', 35.2, () => rope(30));
    this.once('rope3', 37, () => {
      bridge.e.flags |= VF_DEAD;
      bridge.e.hp = 0;
      this.react('collapse', 45, 1.5, RIVER, { id: bridge.e.id });
    });
    this.once('shockWarn', 40, () => this.react('shock', 32, 0, 15, { delay: 0.6 }));
    this.once('shock', 40.6, () => this.react('shock', 32, 0, 15));
    if (this.t > TURN_AT - 6 && this.t < TURN_AT) th('altar').e.flags |= VF_OPENED;
    this.spread();
    this.burnThings();
    for (const s of this.sunk) if (this.t >= s.at) this.cloud('steam', s.x + 1, 0.4, s.z - 1, 2.3, 6);
    this.sunk = this.sunk.filter((s) => this.t < s.at);
  }

  private cellAt(x: number, z: number): number {
    const g = this.map.ground;
    const cols = g ? g.cols : 40;
    return Math.floor((z + this.map.size / 2) / GROUND_CELL) * cols + Math.floor((x + this.map.size / 2) / GROUND_CELL);
  }
  private centre(i: number): { x: number; z: number } {
    const cols = this.map.ground ? this.map.ground.cols : 40;
    return { x: -this.map.size / 2 + ((i % cols) + 0.5) * GROUND_CELL, z: -this.map.size / 2 + (Math.floor(i / cols) + 0.5) * GROUND_CELL };
  }

  /** A small cellular fire: neighbours warm up, faster down the wind; the reach is not modelled. */
  private spread(): void {
    const g = this.map.ground;
    if (!g) return;
    const w = this.windVec();
    let n = 0;
    for (const c of this.cells) if (c.fuel > 0) n++;
    for (let i = 0; i < this.cells.length; i++) {
      const c = this.cells[i];
      const m = GROUND[g.mat[i]];
      if (c.fuel > 0) {
        c.fuel -= TICK;
        if (c.fuel <= 0) c.done = true;
        const col = i % g.cols;
        const row = Math.floor(i / g.cols);
        for (let dz = -1; dz <= 1; dz++)
          for (let dx = -1; dx <= 1; dx++) {
            if (!dx && !dz) continue;
            const x = col + dx;
            const z = row + dz;
            if (x < 0 || z < 0 || x >= g.cols || z >= g.rows) continue;
            const o = this.cells[z * g.cols + x];
            const om = GROUND[g.mat[z * g.cols + x]];
            if (o.done || o.fuel > 0 || om === 'none') continue;
            const l = Math.hypot(dx, dz);
            const with_ = (dx * w.x + dz * w.z) / (l * 6);
            o.heat += (TICK * MATERIALS[om === 'wood' ? 'wood' : om].heat * 1.25 * Math.max(0.05, 0.28 + 1.15 * with_)) / l;
          }
      } else if (c.kindle > 0) {
        c.kindle -= TICK;
        if (c.kindle <= 0 && m !== 'none') {
          c.max = MATERIALS[m === 'wood' ? 'wood' : m].fuel * (0.8 + 0.4 * ((i * 0.618) % 1));
          c.fuel = c.max;
          const p = this.centre(i);
          if (i % 5 === 0) this.react('ignite', p.x, terrainHeight(this.map, p.x, p.z), p.z);
        }
      } else if (!c.done && m !== 'none' && c.heat > MATERIALS[m === 'wood' ? 'wood' : m].ignite * (0.75 + 0.5 * ((i * 0.377) % 1)) && n < MAX_BLAZES) {
        c.kindle = 0.6;
        n++;
      }
      // the hazards of the view
      const old = this.burning.get(i);
      const sub = c.fuel > 0 ? 'blaze' : c.kindle > 0 ? 'kindle' : null;
      if (old && old.sub !== sub) {
        this.drop(old);
        this.burning.delete(i);
      }
      if (!sub) continue;
      let e = this.burning.get(i);
      if (!e) {
        const p = this.centre(i);
        e = this.add(ent(this.nextId++, 'hazard', sub, p.x, Math.max(0, terrainHeight(this.map, p.x, p.z)), p.z, { radius: 1.8 }));
        this.burning.set(i, e);
      }
      e.hp = c.fuel > 0 ? c.fuel : 1;
      e.maxHp = c.fuel > 0 ? c.max : 1;
    }
  }

  private burnThings(): void {
    for (const r of this.things.values()) {
      const { e, t } = r;
      if (e.flags & VF_DEAD || e.flags & VF_WET) continue;
      const mat = MATERIALS[THINGS[t.type].mat];
      if (!Number.isFinite(mat.ignite)) continue;
      if (e.flags & VF_BURNING) {
        r.burn += TICK;
        const life = t.type === 'boat' ? BOAT_LIFE : t.type === 'strawBoat' ? 10 : mat.fuel;
        e.hp = Math.max(0, 100 * (1 - r.burn / life));
        if (t.type === 'boat' && r.burn > life - 2.4 && !this.fired.has(`creak${t.id}`)) {
          this.fired.add(`creak${t.id}`);
          this.react('creak', t.x, t.y, t.z, { id: e.id });
        }
        if (r.burn > life) {
          e.flags = (e.flags & ~VF_BURNING) | VF_DEAD;
          this.react('collapse', t.x, t.y, t.z, { id: e.id });
          if (t.type === 'boat' || t.type === 'strawBoat') {
            this.react('douse', t.x, 0.2, t.z);
            this.sunk.push({ x: t.x, z: t.z, at: this.t + 1.3 });
          }
        }
        continue;
      }
      // near a burning patch, or tied to a burning boat
      let heat = 0;
      const reach = Math.max(t.sx, t.sz) / 2 + 2.2;
      for (const b of this.burning.values()) {
        if (b.sub !== 'blaze') continue;
        const d = Math.hypot(b.x - t.x, b.z - t.z);
        if (d < reach + 1.5) heat += 1;
      }
      if (heat > 0) r.heat += heat * TICK * 0.8;
      // the boats keep to the script: the first from the reeds, the others from the one they are chained to
      const boat = t.type === 'boat' || t.type === 'strawBoat';
      let now = !boat && r.heat > mat.ignite * 0.8;
      if (t.id === 'boat-3' && this.t >= BOAT_AT) now = true;
      if (boat)
        for (const o of this.things.values())
          if (o.burn > CHAIN_DELAY && (o.t.links?.includes(t.id) || t.links?.includes(o.t.id) || (t.id === 'straw-boat' && o.t.id === 'boat-1'))) now = true;
      if (now) {
        e.flags |= VF_BURNING;
        this.react('ignite', t.x, t.y + 0.5, t.z, { id: e.id });
      }
    }
  }

  private cloud(sub: 'smoke' | 'steam', x: number, y: number, z: number, radius: number, life: number): void {
    this.clouds.push({ e: this.add(ent(this.nextId++, 'hazard', sub, x, y, z, { radius, hp: life, maxHp: life })), life });
  }

  private walk(e: ViewEntity, path: readonly (readonly [number, number, number, number])[]): void {
    let k = 0;
    while (k < path.length - 1 && path[k + 1][0] <= this.t) k++;
    const a = path[k];
    const b = path[Math.min(path.length - 1, k + 1)];
    const f = b[0] > a[0] ? Math.min(1, (this.t - a[0]) / (b[0] - a[0])) : 1;
    const x = a[1] + (b[1] - a[1]) * f;
    const z = a[2] + (b[2] - a[2]) * f;
    const moving = Math.hypot(b[1] - a[1], b[2] - a[2]) > 0.2 && f < 1;
    e.speed = moving ? Math.hypot(b[1] - a[1], b[2] - a[2]) / (b[0] - a[0]) : 0;
    e.yaw = moving ? Math.atan2(-(b[1] - a[1]), -(b[2] - a[2])) : a[3];
    e.x = x;
    e.z = z;
    const deck = [...this.things.values()].find((r) => (r.t.type === 'boat' || r.t.type === 'strawBoat') && !(r.e.flags & VF_DEAD) && Math.abs(x - r.t.x) < r.t.sx / 2 && Math.abs(z - r.t.z) < r.t.sz / 2);
    const alt = this.map.things?.find((t) => t.type === 'altar' && Math.abs(x - t.x) < t.sx / 2 && Math.abs(z - t.z) < t.sz / 2);
    const bridge = this.things.get('bridge');
    const onBridge = bridge && !(bridge.e.flags & VF_DEAD) && Math.abs(x - bridge.t.x) < bridge.t.sz / 2 && Math.abs(z - bridge.t.z) < bridge.t.sx / 2;
    e.y = onBridge ? bridge.t.y : deck ? deck.t.y : alt ? alt.y + alt.sy : terrainHeight(this.map, x, z);
    e.flags = moving && (e.speed ?? 0) > 3 ? VF_SPRINTING : moving ? 0 : e.sub === 'sunshangxiang' ? VF_ADS : 0;
  }

  // ── ViewSource ──
  entities(): readonly ViewEntity[] {
    return this.list;
  }
  get(id: EntityId): ViewEntity | undefined {
    return this.byId.get(id);
  }
  localId(): EntityId | null {
    return null;
  }
  local(): PrivateHeroView | null {
    return null;
  }
  zone(): ZoneView {
    const c = { x: 0, y: 0, z: 0 };
    return { phase: 0, center: c, radius: 600, targetCenter: c, targetRadius: 600, shrinkStart: 1e6, shrinkEnd: 1e6, dps: 0 };
  }
  players(): readonly PublicPlayerView[] {
    return [];
  }
  drainEvents(): GameEvent[] {
    const e = this.events;
    this.events = [];
    return e;
  }
  viewTick(): number {
    return Math.floor(this.t * 30);
  }
  elapsed(): number {
    return this.t;
  }
  result(): GameResult | null {
    return null;
  }
  pushInput(_frame: InputFrame): void {
    /* nobody plays */
  }
}
const RIVER = 14;
