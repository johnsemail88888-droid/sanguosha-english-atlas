// The things of the map on screen: one merged mesh per 64 m of map and kind of material, whose vertices look
// up their thing's row in a small float texture. The 'thing' entities of the view say what is burning, wet,
// open or broken; how that looks over time — char creeping up, a boat listing and going down over two and
// a half seconds, a lantern dropping, a gong ringing on — lives here.
import * as THREE from 'three';
import type { MapData, MapProp, MapThing } from '../../core/map';
import { terrainHeight } from '../../core/map';
import type { ViewEntity } from '../../core/types';
import { VF_BURNING, VF_DEAD, VF_OPENED, VF_WET } from '../../core/types';
import { BANNER_GLYPHS } from '../../sim/map/regions';
import { THINGS } from '../../sim/react/materials';
import { withBuildDetail } from '../core/geo';
import { makeRand } from '../core/noise';
import { bindStructureSet } from '../core/structureMaterial';
import { requestStructSet } from '../core/worldArt';
import { solidBoxes } from '../world/aoScene';
import { buildBanners, type BannerMesh } from '../world/banners';
import { thingAsProp } from '../../sim/react/things';
import { THING_STRIDE, THING_TEXELS, T, ThingMaterials, type ThingLook, type ThingUniforms } from './thingMaterial';
import { PART, ThingBuild, type PartRange } from './thingModels';
import { ARROWS_PER_THING, ArrowField, ChainField, arrowsShown, type ChainEnds } from './thingExtras';
import type { WindSample } from './wind';

const CHUNK = 64;
/** seconds a boat takes to go down */
export const SINK_TIME = 2.5;
/** seconds a cut bridge takes to fall */
export const BRIDGE_FALL = 1.15;
/** …after it has hung still for this long: the breath before it goes */
export const BRIDGE_HOLD = 0.25;
/** how deep one side of the deck hangs (m) after the first and the second rope */
export const BRIDGE_DROP = [0, 0.3, 0.62] as const;
/** points a burning thing's flames stand on */
export const FIRE_POINTS = 28;

/** What the flags of a thing's entity mean for the eye. */
export interface ThingLookState {
  burning: boolean;
  wet: boolean;
  open: boolean;
  broken: boolean;
}
export function thingLook(e: Pick<ViewEntity, 'flags'>): ThingLookState {
  const f = e.flags;
  return { burning: (f & VF_BURNING) !== 0, wet: (f & VF_WET) !== 0, open: (f & VF_OPENED) !== 0, broken: (f & VF_DEAD) !== 0 };
}

/** seconds of fire until a thing is black / its cloth and straw are gone */
const CHAR_TIME: Partial<Record<MapThing['type'], number>> = { boat: 8.5, strawBoat: 7, crate: 9, ropeBridge: 7, gate: 14, dam: 16, qin: 4, altar: 40, gong: 40, brazier: 60, waterJar: 40, oilJar: 40 };
const AWAY_TIME: Partial<Record<MapThing['type'], number>> = { boat: 5.5, strawBoat: 7.5, hay: 9.5, strawMan: 7, tent: 5.5, banner: 4.5 };
/** how big its flames stand (m) */
const FLAME: Record<MapThing['type'], number> = { boat: 1.25, strawBoat: 1.35, hay: 1.35, strawMan: 0.85, tent: 1.15, crate: 1.0, banner: 0.55, ropeBridge: 0.75, gate: 1.2, dam: 1.0, qin: 0.6, lantern: 0.42, brazier: 0.8, waterJar: 0.6, oilJar: 0.9, gong: 0.4, altar: 0.4, chain: 0 };

/** A thing on screen. */
export interface ThingRow {
  readonly t: MapThing;
  readonly i: number;
  id: number;
  look: ThingLookState;
  /** seconds since it broke (Infinity: it was broken when we first saw it), −1 whole */
  brokenFor: number;
  burn: number;
  char: number;
  away: number;
  wet: number;
  open: number;
  /** kept rounds shown as arrows, and the colour of their feathers */
  arrows: number;
  feather: number;
  /** pendulum */
  swing: number;
  swingV: number;
  /** which way it lists (±1), and which end of a bridge was cut */
  side: number;
  /** ropes cut so far (0..2) */
  cuts: number;
  /** how deep one side of its deck hangs now (m), and how fast that changes */
  drop: number;
  dropV: number;
  /** seconds of burning so far */
  burnt: number;
  /** points on its surface (local x y z, at rest) for flames; empty when it cannot burn */
  fire: Float32Array;
  /** points + outward normals (world, at rest) for arrows */
  pins: Float32Array | null;
  ground: number;
}

export interface ThingEvents {
  /** a thing broke in front of us (never for what was broken when we came) */
  broke(r: ThingRow): void;
  caught(r: ThingRow): void;
}

const _q = new THREE.Quaternion();
const _e = new THREE.Euler();
const _p = new THREE.Vector3();
const _v = new THREE.Vector3();

export class ThingLayer {
  readonly group = new THREE.Group();
  readonly rows: ThingRow[] = [];
  readonly chains: ChainField;
  readonly arrows: ArrowField;
  readonly state: Float32Array;
  private readonly tex: THREE.DataTexture;
  private readonly uniforms: ThingUniforms;
  private readonly mats: ThingMaterials;
  private readonly opaque: THREE.Mesh[] = [];
  private readonly cloth: THREE.Mesh[] = [];
  private readonly banners: BannerMesh;
  private readonly bannerRows: ThingRow[] = [];
  private readonly rowOf = new Map<number, ThingRow | null>();
  private readonly water: number;
  private look: ThingLook = 'world';
  private textured = true;
  private lite = false;
  private structSet = false;
  private disposed = false;
  private time = 0;
  private arrowsDirty = false;
  readonly triangles: number;

  constructor(
    map: MapData,
    private readonly events: ThingEvents,
    low = false,
  ) {
    this.group.name = 'things';
    this.water = map.waterLevel;
    const things = map.things ?? [];
    const n = Math.max(1, things.length);
    this.state = new Float32Array(n * THING_STRIDE);
    this.moved = new Float32Array(n * 3);
    this.tex = new THREE.DataTexture(this.state, THING_TEXELS, n, THREE.RGBAFormat, THREE.FloatType);
    this.tex.magFilter = this.tex.minFilter = THREE.NearestFilter;
    this.tex.generateMipmaps = false;
    this.uniforms = { uThings: { value: this.tex } };
    this.mats = new ThingMaterials(this.uniforms);
    const solids = solidBoxes(map);
    const chunks = new Map<string, MapThing[]>();
    things.forEach((t, i) => {
      this.rows.push(this.makeRow(t, i, map));
      const k = `${Math.floor((t.x + map.size / 2) / CHUNK)},${Math.floor((t.z + map.size / 2) / CHUNK)}`;
      const l = chunks.get(k);
      if (l) l.push(t);
      else chunks.set(k, [t]);
    });
    let tris = 0;
    withBuildDetail(low, () => {
      for (const [k, list] of chunks) {
        const b = new ThingBuild(map, solids);
        for (const t of list) b.add(t, things.indexOf(t));
        for (const kind of ['opaque', 'cloth'] as const) {
          if (b[kind].isEmpty()) continue;
          const g = b[kind].build();
          this.tag(g, b.ranges[kind]);
          tris += g.getAttribute('position').count / 3;
          // (things move a little: a boat goes down, a bridge falls)
          g.computeBoundingSphere();
          (g.boundingSphere as THREE.Sphere).radius += 5;
          const mesh = new THREE.Mesh(g, this.mats.get(this.look, kind === 'cloth'));
          mesh.name = `things_${k}_${kind}`;
          mesh.castShadow = true;
          mesh.receiveShadow = true;
          mesh.customDepthMaterial = this.mats.depth;
          mesh.matrixAutoUpdate = false;
          (kind === 'cloth' ? this.cloth : this.opaque).push(mesh);
          this.group.add(mesh);
        }
      }
    });
    this.triangles = tris;
    for (const r of this.rows) if (r.t.type === 'banner') this.bannerRows.push(r);
    this.banners = buildBanners([
      ...this.bannerRows.map((r) => ({ ...(thingAsProp(r.t) as NonNullable<ReturnType<typeof thingAsProp>>) })),
      ...this.rows.filter((r) => r.t.type === 'altar').flatMap((r) => altarFlags(r.t)),
    ]);
    if (this.banners.mesh) this.group.add(this.banners.mesh);
    this.arrows = new ArrowField(this.uniforms);
    this.group.add(this.arrows.mesh);
    this.chains = new ChainField(this.links());
    if (this.chains.mesh) this.group.add(this.chains.mesh);
    for (const r of this.rows) this.write(r);
    this.tex.needsUpdate = true;
    requestStructSet((set) => {
      if (this.disposed) return;
      bindStructureSet(set);
      this.structSet = true;
      this.setShading(this.textured, this.lite);
    });
  }

  private makeRow(t: MapThing, i: number, map: MapData): ThingRow {
    const h = Math.sin((i + 1) * 127.1) * 43758.5;
    return {
      t, i, id: -1, look: { burning: false, wet: false, open: false, broken: false }, brokenFor: -1, burn: 0, char: 0, away: 0, wet: 0, open: 0, arrows: 0, feather: 0xe4dcc8,
      swing: 0, swingV: 0, side: h - Math.floor(h) > 0.5 ? 1 : -1, cuts: 0, drop: 0, dropV: 0, burnt: 0, fire: EMPTY, pins: null, ground: terrainHeight(map, t.x, t.z),
    };
  }

  /** Two strands for every 'chain' of the map: from the end of one boat that faces the other, on either side of the gangplanks. */
  private links(): ChainEnds[] {
    const out: ChainEnds[] = [];
    for (const r of this.rows) {
      if (r.t.type !== 'chain') continue;
      const [a, b] = (r.t.links ?? []).map((id) => this.rows.find((x) => x.t.id === id));
      if (!a || !b) continue;
      for (const s of [-1, 1]) {
        // (one boat may lie the other way round: the strand stays on its side)
        const la = cleat(a.t, b.t, s);
        const turned = Math.cos(a.t.rot - b.t.rot) < 0 ? -1 : 1;
        out.push({ a: a.i, b: b.i, row: r.i, la, lb: cleat(b.t, a.t, s * turned) });
      }
    }
    return out;
  }

  /** Which thing and part every vertex belongs to; on the way, where its flames and arrows go. */
  private tag(g: THREE.BufferGeometry, ranges: readonly PartRange[]): void {
    const P = g.getAttribute('position') as THREE.BufferAttribute;
    const tag = new Float32Array(P.count * 3);
    const byRow = new Map<number, PartRange[]>();
    for (const r of ranges) {
      for (let v = r.from; v < r.to; v++) {
        tag[v * 3] = r.row;
        tag[v * 3 + 1] = r.part;
        tag[v * 3 + 2] = r.glow ? 1 : 0;
      }
      if (r.part === PART.wreck || r.glow) continue;
      const l = byRow.get(r.row);
      if (l) l.push(r);
      else byRow.set(r.row, [r]);
    }
    g.setAttribute('aThing', new THREE.BufferAttribute(tag, 3));
    for (const [i, l] of byRow) {
      const r = this.rows[i];
      if (THINGS[r.t.type].mat === 'stone' || THINGS[r.t.type].mat === 'iron') continue;
      const burns = l.filter((x) => x.part !== PART.fixed || r.t.type === 'gate');
      const fire = surfacePoints(P, burns.length ? burns : l, FIRE_POINTS, i * 13 + 5, (nx, ny) => ny > -0.35, r.t.type === 'boat' ? this.water + 0.4 : -1e9);
      r.fire = r.fire.length ? mixPoints(r.fire, toLocal(fire, r.t)) : toLocal(fire, r.t);
      const straw = l.filter((x) => x.straw);
      if (straw.length && THINGS[r.t.type].keeps && !r.pins?.length) r.pins = surfacePoints(P, straw, ARROWS_PER_THING, i * 7 + 3, (_nx, ny) => Math.abs(ny) < 0.75, r.t.y + 0.25);
    }
  }

  /** Textured (structure art, once its paintings are in) / plain / diffuse only, like the world around. */
  setShading(textured: boolean, lite: boolean): void {
    this.textured = textured;
    this.lite = lite;
    const look: ThingLook = this.structSet && textured ? 'structure' : lite ? 'lite' : 'world';
    if (look === this.look) return;
    this.look = look;
    for (const m of this.opaque) m.material = this.mats.get(look, false);
    for (const m of this.cloth) m.material = this.mats.get(look, true);
  }

  /** The row an entity belongs to: the thing of its name, or the one of its kind standing where it stands. */
  rowFor(e: ViewEntity): ThingRow | null {
    const known = this.rowOf.get(e.id);
    if (known !== undefined && (known === null || known.t.type === e.sub)) return known;
    let best: ThingRow | null = null;
    let bd = 6 * 6;
    for (const r of this.rows) {
      if (r.t.type !== e.sub || (r.id !== -1 && r.id !== e.id)) continue;
      if (e.name !== undefined && e.name === r.t.id) {
        best = r;
        break;
      }
      const d = (r.t.x - e.x) ** 2 + (r.t.z - e.z) ** 2;
      if (d < bd) {
        bd = d;
        best = r;
      }
    }
    if (best) best.id = e.id;
    this.rowOf.set(e.id, best);
    return best;
  }

  /** One 'thing' entity of this frame. */
  apply(e: ViewEntity): void {
    const r = this.rowFor(e);
    if (!r) return;
    const was = r.look;
    const now = thingLook(e);
    const first = r.id === e.id && !this.met.has(e.id);
    if (first) this.met.add(e.id);
    if (now.broken && r.brokenFor < 0) {
      r.brokenFor = first ? Infinity : 0;
      if (first) {
        // it happened before we came: show how it ended
        r.char = /Jar|gong|lantern/.test(r.t.type) ? 0 : 1;
        r.away = AWAY_TIME[r.t.type] ? 1 : 0;
      } else this.events.broke(r);
      if (r.t.type === 'chain') this.chains.cut(r.i, undefined, undefined, first);
    } else if (!now.broken && r.brokenFor >= 0) this.renew(r);
    if (now.burning && !was.burning && !first) this.events.caught(r);
    r.look = now;
    const keeps = THINGS[r.t.type].keeps;
    if (keeps) {
      const a = arrowsShown(e.shield ?? 0, keeps);
      const f = this.featherOf(e.owner);
      if (a !== r.arrows || f !== r.feather) {
        r.arrows = a;
        r.feather = f;
        this.arrowsDirty = true;
      }
    }
    // (the ropes that are gone, for whoever did not hear them go)
    if (r.t.type === 'ropeBridge' && e.maxHp > 0) {
      const gone = e.hp <= e.maxHp / 3 ? 2 : e.hp <= (e.maxHp * 2) / 3 ? 1 : 0;
      if (gone > r.cuts) {
        r.cuts = gone;
        this.creaked.set(r.i, this.time);
        if (first) r.drop = BRIDGE_DROP[gone];
      }
    }
    // (a thing the rules have moved is drawn where they say)
    const o = r.i * THING_STRIDE;
    this.moved[r.i * 3] = e.x - this.state[o + T.x];
    this.moved[r.i * 3 + 1] = e.y - this.state[o + T.y];
    this.moved[r.i * 3 + 2] = e.z - this.state[o + T.z];
  }
  /** A new one in its place (practice grounds). */
  private renew(r: ThingRow): void {
    r.brokenFor = -1;
    r.burn = r.char = r.away = r.wet = r.open = r.burnt = 0;
    r.cuts = r.drop = r.dropV = r.swing = r.swingV = 0;
    if (r.t.type === 'chain') this.chains.mend(r.i);
  }
  /** feather colour (0xrrggbb) of the hero whose arrows lead in a thing; set by the layer, which knows the heroes */
  featherOf: (owner: number | undefined) => number = () => 0xe4dcc8;
  private readonly met = new Set<number>();
  private readonly moved: Float32Array;

  /** The row an event is about: by its entity, or the thing standing there. */
  about(id: number | undefined, x: number, z: number): ThingRow | null {
    if (id !== undefined) for (const r of this.rows) if (r.id === id) return r;
    let best: ThingRow | null = null;
    let bd = Infinity;
    for (const r of this.rows) {
      const d = (r.t.x - x) ** 2 + (r.t.z - z) ** 2;
      const reach = Math.max(r.t.sx, r.t.sz) / 2 + 2.5;
      if (d < bd && d < reach * reach) {
        bd = d;
        best = r;
      }
    }
    return best;
  }

  /** A rope of a bridge has gone. (The entity's hp says so too, a snapshot later: whichever comes first.) */
  creak(r: ThingRow): void {
    const e = Math.max(0, Math.min(2, r.cuts + 1));
    if (this.time - (this.creaked.get(r.i) ?? -9) < 1) return;
    this.creaked.set(r.i, this.time);
    r.cuts = e;
    r.swingV += 2.2;
  }
  private readonly creaked = new Map<number, number>();
  /** A gong or drum was struck. */
  strike(r: ThingRow, power = 1): void {
    if (r.t.type === 'gong' || r.t.type === 'altar' || r.t.type === 'lantern') r.swingV += (r.t.type === 'altar' ? 1.2 : 3.4) * power;
  }

  update(dt: number, time: number, windAt: (x: number, z: number, out: WindSample) => WindSample): void {
    this.time = time;
    for (const r of this.rows) this.step(r, dt, windAt(r.t.x, r.t.z, W));
    this.tex.needsUpdate = true;
    this.chains.update(dt, this.state, this.water);
    if (this.arrowsDirty) {
      this.arrowsDirty = false;
      this.arrows.begin();
      for (const r of this.rows) if (r.arrows && r.pins?.length) this.arrows.add(r.i, r.pins, r.arrows, r.feather);
      this.arrows.end();
    }
    this.bannerRows.forEach((r, i) => this.banners.setBurn(i, r.away, r.burn));
  }

  private step(r: ThingRow, dt: number, w: WindSample): void {
    const { t, look } = r;
    const fire = look.burning && r.brokenFor < 0 ? 1 : 0;
    // a wreck smoulders on for a while
    const smoulder = r.brokenFor >= 0 && r.brokenFor < 1e6 && r.char > 0.3 ? 0.4 * Math.max(0, 1 - r.brokenFor / 18) : 0;
    const want = look.burning ? 1 : smoulder;
    r.burn = ease(r.burn, want, dt / (want > r.burn ? 0.9 : 1.6));
    if (look.burning) r.burnt += dt;
    r.char = Math.min(1, r.char + (dt * r.burn) / (CHAR_TIME[t.type] ?? 6));
    const away = AWAY_TIME[t.type];
    if (away && (fire || r.away > 0.02) && r.burn > 0.1) r.away = Math.min(1, r.away + (dt * r.burn) / away);
    r.wet = ease(r.wet, look.wet ? 1 : 0, dt / (look.wet ? 0.3 : 3));
    r.open = ease(r.open, look.open ? 1 : 0, dt / 1.1);
    if (r.brokenFor >= 0 && r.brokenFor < 1e6) {
      r.brokenFor += dt;
      if (away) r.away = Math.min(1, r.away + dt / 1.2);
    }
    // pendulums: pushed by the wind, damped
    const hang = t.type === 'lantern' || t.type === 'gong' || t.type === 'altar' || t.type === 'ropeBridge';
    if (hang) {
      const stiff = t.type === 'lantern' ? 9 : t.type === 'gong' ? 22 : t.type === 'altar' ? 160 : 30;
      const push = t.type === 'lantern' ? Math.min(0.55, w.k * (0.1 + 0.32 * w.g)) : t.type === 'ropeBridge' ? 0.01 * w.k * Math.sin(this.time * 1.3) : 0;
      // (small steps: a long frame must not blow the spring up)
      for (let left = dt; left > 1e-5; left -= 1 / 60) {
        const h = Math.min(left, 1 / 60);
        r.swingV += (-stiff * (r.swing - push) - (t.type === 'gong' ? 0.9 : 1.5) * r.swingV) * h;
        r.swing += r.swingV * h;
      }
    }
    if (t.type === 'ropeBridge') {
      // a rope goes: the deck drops on that side, overshoots and settles; it hangs dead still before it falls
      const to = BRIDGE_DROP[r.brokenFor >= 0 ? 2 : r.cuts];
      if (r.brokenFor >= 0) r.dropV = 0;
      else
        for (let left = Math.min(dt, 0.1); left > 1e-5; left -= 1 / 120) {
          const h = Math.min(left, 1 / 120);
          r.dropV += (150 * (to - r.drop) - 9 * r.dropV) * h;
          r.drop += r.dropV * h;
        }
    }
    this.write(r, w);
  }

  private write(r: ThingRow, w?: WindSample): void {
    const { t } = r;
    const s = this.state;
    const o = r.i * THING_STRIDE;
    const mx = this.moved[r.i * 3];
    const my = this.moved[r.i * 3 + 1];
    const mz = this.moved[r.i * 3 + 2];
    const b = r.brokenFor < 0 ? 0 : Math.min(r.brokenFor, 60);
    let dx = Math.abs(mx) + Math.abs(mz) > 0.05 ? mx : 0;
    let dy = Math.abs(my) > 0.05 ? my : 0;
    let dz = dx !== 0 ? mz : 0;
    let rx = 0;
    let rz = 0;
    let split = 0;
    let bend = 0;
    let broken = r.brokenFor >= 0 ? 1 : 0;
    let param = 0;
    let swing = 0;
    let height = t.sy;
    switch (t.type) {
      case 'boat':
      case 'strawBoat': {
        height = 3.4;
        const ph = r.i * 1.7;
        const p = Math.min(1, b / SINK_TIME);
        const calm = 1 - p;
        // riding the river, lower and lopsided as the fire eats her
        dy += (0.028 * Math.sin(this.time * 1.1 + ph) - 0.07 * r.char) * calm;
        rx = (0.011 * Math.sin(this.time * 0.9 + ph) + r.side * 0.045 * r.char * r.char) * calm;
        rz = 0.006 * Math.sin(this.time * 0.75 + ph * 1.3) * calm;
        if (p > 0) {
          const go = p * p * (3 - 2 * p);
          const late = Math.max(0, (p - 0.25) / 0.75);
          rx = rx + r.side * 0.3 * go;
          rz += 0.05 * go;
          split = 0.21 * late * late;
          dy -= 1.75 * p * p + (b < SINK_TIME ? 0.09 * Math.sin(p * 14) * (1 - p) : 0);
        }
        broken = 0; // (she is drawn whole, however she lies)
        s[o + T.broken] = r.brokenFor >= 0 ? 1 : 0;
        break;
      }
      case 'lantern': {
        const lift = 0.62 + Math.max(0.26, t.sx * 0.52);
        if (broken) {
          const fall = Math.max(0.1, t.y - r.ground - 0.22);
          const land = Math.sqrt((2 * fall) / 9.8);
          const down = Math.min(fall, 4.9 * b * b);
          dy = -down;
          if (w) {
            dx = w.dx * 0.25 * Math.min(b, land);
            dz = w.dz * 0.25 * Math.min(b, land);
          }
          rx = 0.5 * Math.min(b, land) * r.side + (b > land ? 1.1 : 0);
          rz = 0.9 * Math.min(1, b / land);
          param = lift;
          // it bursts where it lands
          broken = b >= land ? 1 : 0;
        } else {
          // hung from the pole's tip, blown to leeward (the wind in its own frame)
          param = lift;
          const c = Math.cos(t.rot);
          const n = Math.sin(t.rot);
          const wx = w ? w.dx * c - w.dz * n : 0;
          const wz = w ? w.dx * n + w.dz * c : 0;
          rx = -r.swing * wz;
          rz = r.swing * wx;
          _q.setFromEuler(_e.set(rx, 0, rz));
          _p.set(0, lift, 0);
          _v.copy(_p).applyQuaternion(_q);
          _p.sub(_v);
          dx += _p.x * c + _p.z * n;
          dy += _p.y;
          dz += -_p.x * n + _p.z * c;
        }
        break;
      }
      case 'brazier':
        if (broken) {
          const p = Math.min(1, b / 0.45);
          rx = -1.62 * p * p;
          dy = 0.28 * p;
          broken = 0;
        }
        break;
      case 'gong':
        param = t.sy - 0.14;
        swing = r.swing;
        break;
      case 'altar':
        param = t.sy + 1.12;
        swing = r.swing;
        break;
      case 'ropeBridge': {
        param = Math.max(this.water - t.y, r.ground - t.y) + 0.12;
        height = 1.2;
        const p = Math.min(1, Math.max(0, b - BRIDGE_HOLD) / BRIDGE_FALL);
        bend = broken && b > BRIDGE_HOLD ? r.side * Math.max(0.02, p) : 0;
        // it turns about the ropes of the side that still holds
        rx = ((broken ? 0 : r.swing * 0.12) + r.side * Math.asin(Math.min(0.9, r.drop / t.sz))) * (1 - p);
        dy -= (r.drop / 2) * (1 - p);
        break;
      }
      case 'hay':
        height = t.sy;
        break;
      case 'tent':
        height = t.sy;
        break;
      default:
        break;
    }
    if ((t.type === 'hay' || t.type === 'strawMan') && broken && r.away < 0.75) broken = 0;
    _q.setFromEuler(_e.set(rx, 0, rz, 'YXZ'));
    s[o + T.x] = t.x;
    s[o + T.y] = t.y;
    s[o + T.z] = t.z;
    s[o + T.height] = height;
    s[o + T.cos] = Math.cos(t.rot);
    s[o + T.sin] = Math.sin(t.rot);
    s[o + T.half] = t.sx / 2;
    s[o + T.param] = param;
    s[o + T.qx] = _q.x;
    s[o + T.qy] = _q.y;
    s[o + T.qz] = _q.z;
    s[o + T.qw] = _q.w;
    s[o + T.dx] = dx;
    s[o + T.dy] = dy;
    s[o + T.dz] = dz;
    if (!/boat/i.test(t.type)) s[o + T.broken] = broken;
    s[o + T.burn] = r.burn;
    s[o + T.char] = r.char;
    s[o + T.wet] = r.wet;
    s[o + T.away] = r.away;
    s[o + T.split] = split;
    s[o + T.bend] = bend;
    s[o + T.open] = r.open * 1.75;
    s[o + T.swing] = swing;
  }

  /** Where fire point `k` of a thing is now (world). */
  firePoint(r: ThingRow, k: number, out: THREE.Vector3): THREE.Vector3 {
    const f = r.fire;
    const o = k * 3;
    const s = this.state;
    const b = r.i * THING_STRIDE;
    out.set(f[o], f[o + 1], f[o + 2]);
    if (r.t.type === 'ropeBridge' && r.brokenFor >= 0) out.y = s[b + T.param];
    const sp = s[b + T.split];
    if (sp) out.y += Math.abs(out.x) * Math.sin(sp);
    _q.set(s[b + T.qx], s[b + T.qy], s[b + T.qz], s[b + T.qw]);
    out.applyQuaternion(_q);
    const c = s[b + T.cos];
    const n = s[b + T.sin];
    const x = out.x * c + out.z * n;
    const z = -out.x * n + out.z * c;
    return out.set(r.t.x + s[b + T.dx] + x, r.t.y + s[b + T.dy] + out.y, r.t.z + s[b + T.dz] + z);
  }

  /** How far the deck under somebody standing at (x, y, z) has left its place (m): a bridge that hangs on one
   *  side, a boat that lists and settles. The rules keep the deck level until it goes. */
  deckShift(x: number, y: number, z: number): number {
    for (const r of this.rows) {
      const { t } = r;
      const bridge = t.type === 'ropeBridge';
      if (!bridge && t.type !== 'boat' && t.type !== 'strawBoat') continue;
      if ((bridge ? r.drop < 0.01 : r.char < 0.02) || r.brokenFor > (bridge ? BRIDGE_HOLD : 0)) continue;
      const dx = x - t.x;
      const dz = z - t.z;
      if (Math.abs(y - t.y) > 0.35 || Math.abs(dx) + Math.abs(dz) > t.sx + t.sz) continue;
      const o = r.i * THING_STRIDE;
      const s = this.state;
      const lx = dx * s[o + T.cos] - dz * s[o + T.sin];
      const lz = dx * s[o + T.sin] + dz * s[o + T.cos];
      if (Math.abs(lx) > t.sx / 2 || Math.abs(lz) > t.sz / 2) continue;
      _q.set(s[o + T.qx], s[o + T.qy], s[o + T.qz], s[o + T.qw]);
      return s[o + T.dy] + _v.set(lx, 0, lz).applyQuaternion(_q).y;
    }
    return 0;
  }

  /** How big its flames are now (m). */
  flameSize(r: ThingRow): number {
    const k = FLAME[r.t.type];
    // (when the straw has nearly gone there is little left to burn)
    return k * (AWAY_TIME[r.t.type] && r.t.type !== 'boat' && r.t.type !== 'strawBoat' ? 1 - 0.55 * r.away * r.away : 1);
  }

  get meshCount(): number {
    return this.opaque.length + this.cloth.length;
  }

  dispose(): void {
    this.disposed = true;
    for (const m of [...this.opaque, ...this.cloth]) m.geometry.dispose();
    this.banners.dispose();
    this.arrows.dispose();
    this.chains.dispose();
    this.mats.dispose();
    this.tex.dispose();
    this.group.removeFromParent();
    this.group.clear();
  }
}

/** 四风旗: a flag on each of the altar's four poles; they say what the wind does, and hang when it holds its breath. */
function altarFlags(t: MapThing): MapProp[] {
  const c = Math.cos(t.rot);
  const s = Math.sin(t.rot);
  return [-1, 1].flatMap((a) =>
    [-1, 1].map((b): MapProp => {
      const lx = a * t.sx * 0.47;
      const lz = b * t.sz * 0.47;
      return { type: 'banner', x: t.x + lx * c + lz * s, y: t.y, z: t.z - lx * s + lz * c, rot: t.rot, sx: 0.85, sy: t.sy + 2.6, sz: 0.1, variant: 1 + BANNER_GLYPHS.indexOf('令'), color: '#8a6d3a' };
    }),
  );
}

const EMPTY = new Float32Array(0);
const W: WindSample = { dx: 0, dz: 1, k: 0, g: 0 };
const ease = (v: number, to: number, step: number): number => (v < to ? Math.min(to, v + step) : Math.max(to, v - step));

/** (beside the open bow and stern: the chains are the hand rails of the gangplanks) */
const CLEAT_Z = 1.3;
/** Where a chain is made fast on boat `t` toward boat `o`, on side `s` (local). */
function cleat(t: MapThing, o: MapThing, s: number): THREE.Vector3 {
  const c = Math.cos(t.rot);
  const n = Math.sin(t.rot);
  const dx = o.x - t.x;
  const dz = o.z - t.z;
  const lx = dx * c - dz * n;
  const lz = dx * n + dz * c;
  // off the bow / stern, or off the side when they lie abreast
  if (Math.abs(lx) / t.sx > Math.abs(lz) / t.sz) return new THREE.Vector3(Math.sign(lx) * (t.sx / 2 - 0.1), 0.92, s * CLEAT_Z);
  return new THREE.Vector3(s * t.sx * 0.22, 0.95, Math.sign(lz) * (t.sz / 2 - 0.1));
}

/** `n` points spread over the triangles of some ranges by area: x y z (and the normal, 6 floats) in the mesh's frame. */
function surfacePoints(P: THREE.BufferAttribute, ranges: readonly PartRange[], n: number, seed: number, ok: (nx: number, ny: number, nz: number) => boolean, minY: number): Float32Array {
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();
  const u = new THREE.Vector3();
  const v = new THREE.Vector3();
  const tri: number[] = [];
  const cum: number[] = [];
  let sum = 0;
  for (const r of ranges)
    for (let i = r.from; i + 2 < r.to; i += 3) {
      a.fromBufferAttribute(P, i);
      b.fromBufferAttribute(P, i + 1);
      c.fromBufferAttribute(P, i + 2);
      if ((a.y + b.y + c.y) / 3 < minY) continue;
      u.subVectors(b, a).cross(v.subVectors(c, a));
      const area = u.length() / 2;
      if (area < 1e-5) continue;
      u.multiplyScalar(1 / (area * 2));
      if (!ok(u.x, u.y, u.z)) continue;
      sum += Math.min(area, 1.5);
      tri.push(i);
      cum.push(sum);
    }
  if (!tri.length) return EMPTY;
  const rand = makeRand(seed);
  const out = new Float32Array(n * 6);
  for (let k = 0; k < n; k++) {
    // (one from every nth of the surface: spread, not clumped)
    const want = ((k + rand()) / n) * sum;
    let lo = 0;
    let hi = cum.length - 1;
    while (lo < hi) {
      const m = (lo + hi) >> 1;
      if (cum[m] < want) lo = m + 1;
      else hi = m;
    }
    const i = tri[lo];
    a.fromBufferAttribute(P, i);
    b.fromBufferAttribute(P, i + 1);
    c.fromBufferAttribute(P, i + 2);
    let s = rand();
    let t = rand();
    if (s + t > 1) {
      s = 1 - s;
      t = 1 - t;
    }
    u.subVectors(b, a);
    v.subVectors(c, a);
    out.set([a.x + u.x * s + v.x * t, a.y + u.y * s + v.y * t, a.z + u.z * s + v.z * t], k * 6);
    u.cross(v).normalize();
    out.set([u.x, u.y, u.z], k * 6 + 3);
  }
  return out;
}

/** World points + normals → local points (what firePoint turns back). */
function toLocal(p: Float32Array, t: MapThing): Float32Array {
  const n = p.length / 6;
  const out = new Float32Array(n * 3);
  const c = Math.cos(t.rot);
  const s = Math.sin(t.rot);
  for (let i = 0; i < n; i++) {
    const x = p[i * 6] - t.x;
    const z = p[i * 6 + 2] - t.z;
    out[i * 3] = x * c - z * s;
    out[i * 3 + 1] = p[i * 6 + 1] - t.y;
    out[i * 3 + 2] = x * s + z * c;
  }
  // scattered over the thing, so that any first few of them cover it
  const order = Array.from({ length: n }, (_, i) => (i * 11) % n);
  if (new Set(order).size !== n) return out;
  const mixed = new Float32Array(n * 3);
  order.forEach((k, i) => mixed.set(out.subarray(k * 3, k * 3 + 3), i * 3));
  return mixed;
}

/** Half from one set, half from the other (hull and sail). */
function mixPoints(a: Float32Array, b: Float32Array): Float32Array {
  if (!a.length || !b.length) return a.length ? a : b;
  const out = a.slice();
  for (let i = 1; i < out.length / 3; i += 3) for (let k = 0; k < 3; k++) out[i * 3 + k] = b[(i * 3 + k) % b.length];
  return out;
}
