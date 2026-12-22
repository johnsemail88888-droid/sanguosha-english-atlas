// 火、风、水、雷、烟 on screen: reads the 'thing' entities, the ground fire hazards and the 'react' events of
// the view and drives everything in this folder. One per renderer, only on maps that react (MapData.ground /
// things / wind); every other map is drawn exactly as before.
//
// Budget (all tiers): flames ≤ MAX_FLAMES and smoke ≤ MAX_PUFFS sprites in one draw each, plants four draws,
// things two draws per 64 m of map, arrows, chains, flags, wind strokes and birds one each. The per-frame work
// writes fixed buffers and allocates nothing.
import * as THREE from 'three';
import { GROUND, GROUND_CELL, terrainHeight, type MapData } from '../../core/map';
import type { GameEvent, ViewEntity } from '../../core/types';
import { VF_DEAD, VF_WET } from '../../core/types';
import { PT } from '../core/textures';
import type { QualityPreset } from '../quality';
import type { Effects } from '../vfx/effects';
import { featherColor } from '../../data/feathers';
import { HEAT_SPOTS } from '../scene/post';
import { FlameField, MAX_FLAMES, MAX_PUFFS, SmokeField, columnSeed } from './fireField';
import { GroundState } from './groundState';
import { PARTERS, Plants } from './plants';
import { BRIDGE_HOLD, ThingLayer, type ThingRow } from './thingLayer';
import { WaterFx } from './waterFx';
import { WindField, type WindSample, yawDir } from './wind';
import { WindLines } from './windLines';

/** Does this map have anything that reacts? */
export const mapReacts = (map: MapData): boolean => !!(map.ground || map.things?.length || map.wind);

const GROUND_FIRE = new Set(['kindle', 'blaze']);
const CLOUDS = new Set(['smoke', 'steam']);

/** Hazards this layer draws instead of the generic hazard view. */
export const reactHazard = (sub: string): boolean => GROUND_FIRE.has(sub) || CLOUDS.has(sub);

/** flame height (m) and smoke per ground material */
const BURNS: Record<string, { h: number; smoke: number }> = {
  grass: { h: 0.62, smoke: 0.3 },
  dryGrass: { h: 0.95, smoke: 0.38 },
  reed: { h: 1.55, smoke: 0.8 },
  crop: { h: 1.0, smoke: 0.4 },
  straw: { h: 1.15, smoke: 0.55 },
  wood: { h: 1.0, smoke: 0.5 },
  none: { h: 0.9, smoke: 0.5 },
};
/** burnt cells that still smoke, and for how long (s) */
const ASHES = 20;
const ASH_TIME = 9;
const PLAIN_FEATHER = 0xe4dcc8;
/** the pool of water a bolt runs through (m; sim/react poolAt) */
const SHOCK_RADIUS = 8;
const MAX_CLOUD_VIEWS = 12;
const PUFFS_PER_CLOUD = 13;
const CHEAP_PUFFS = 8;

const C = (r: number, g: number, b: number): THREE.Color => new THREE.Color(r, g, b);
const COL = {
  fire: C(2.2, 0.85, 0.16),
  fireEnd: C(0.7, 0.08, 0.02),
  spark: C(2.4, 1.2, 0.35),
  steam: C(0.95, 0.96, 0.95),
  spray: C(0.78, 0.86, 0.86),
  foam: C(0.95, 0.97, 0.94),
  soot: C(0.07, 0.065, 0.065),
  dust: C(0.42, 0.34, 0.22),
  sand: C(1, 0.93, 0.74),
  straw: C(0.86, 0.66, 0.32),
  rope: C(0.62, 0.5, 0.32),
  wood: C(0.34, 0.23, 0.14),
  leaf: C(0.5, 0.42, 0.14),
  oil: C(0.05, 0.035, 0.02),
  bolt: C(0.8, 1.2, 2.8),
  charge: C(0.22, 0.5, 1.5),
  danger: C(1.7, 0.1, 0.04),
  lamp: C(1, 0.5, 0.16),
  ringGold: C(1.6, 1.05, 0.35),
} as const;

const _a = new THREE.Vector3();
const _b = new THREE.Vector3();
const _d = new THREE.Vector3();
const W: WindSample = { dx: 0, dz: 1, k: 0, g: 0 };
const _dir = { x: 0, z: 0 };

const hash = (i: number, k: number): number => {
  const v = Math.sin(i * 12.9898 + k * 78.233) * 43758.5453;
  return v - Math.floor(v);
};

export interface ReactStats {
  flames: number;
  puffs: number;
  cells: number;
  things: number;
  plants: number;
  plantTriangles: number;
  thingTriangles: number;
  arrows: number;
}

export class ReactLayer {
  readonly group = new THREE.Group();
  readonly wind: WindField;
  readonly ground: GroundState;
  readonly things: ThingLayer;
  readonly plants: Plants;
  readonly water: WaterFx | null;
  readonly flames: FlameField;
  readonly smoke: SmokeField;
  readonly lines: WindLines;
  readonly heat: THREE.Vector4[] = Array.from({ length: HEAT_SPOTS }, () => new THREE.Vector4());
  private readonly heatD = new Float32Array(HEAT_SPOTS);
  /** ground height (+ a deck's) of each cell that has burnt */
  private readonly cellY: Float32Array;
  private readonly clouds = new Float32Array(MAX_CLOUD_VIEWS * 7);
  private cloudN = 0;
  private readonly ashAt = new Int32Array(ASHES).fill(-1);
  private readonly ashAge = new Float32Array(ASHES);
  private ashNext = 0;
  private readonly wasHot: Uint8Array;
  private readonly inWater = new Map<number, boolean>();
  private tongues = 6;
  private embers = 3;
  private points = 14;
  private columns = 1;
  private low = false;
  /** fewer flames and puffs on the cheap tiers stand a little bigger, so the fire keeps its size */
  private grow = 1;
  private lightIn = 0;
  private lights = 0;
  private readonly lightAt = new THREE.Vector3();
  private lightW = 0;
  private time = 0;
  private lastTime = 0;
  private dripIn = 0;
  /** when the wind will turn (s; −1: nobody drums), where to, and which altar said so */
  private turnAt = -1;
  private turnYaw = 0;
  private turnFrom: ThingRow | null = null;
  /** lightning about to strike: x, y, z, when, on the water? */
  private readonly bolts: { x: number; y: number; z: number; at: number; wet: boolean; next: number }[] = [];
  /** splashes to come */
  private readonly later: { at: number; x: number; z: number; power: number }[] = [];
  /** the sound of a gong running over the ground */
  private readonly gongs: { x: number; z: number; r: number }[] = [];
  private readonly heroOf = new Map<number, number>();
  private readonly partD = new Float32Array(PARTERS);

  constructor(
    private readonly map: MapData,
    private readonly fx: Effects,
    low: boolean,
  ) {
    this.group.name = 'react';
    this.wind = new WindField(map.size / 2);
    if (map.wind) this.wind.start(map.wind.yaw, map.wind.speed);
    this.ground = new GroundState(map);
    this.cellY = new Float32Array(this.ground.cols * this.ground.rows).fill(NaN);
    this.wasHot = new Uint8Array(this.ground.cols * this.ground.rows);
    this.water = map.waterLevel > -50 ? new WaterFx() : null;
    this.things = new ThingLayer(map, { broke: (r) => this.broke(r), caught: (r) => this.caught(r) }, low);
    this.plants = new Plants(map);
    this.flames = new FlameField();
    this.smoke = new SmokeField();
    this.things.featherOf = (id) => (id === undefined ? PLAIN_FEATHER : (this.heroOf.get(id) ?? PLAIN_FEATHER));
    this.lines = new WindLines();
    this.group.add(this.things.group, this.plants.group, this.flames.mesh, this.smoke.mesh, this.lines.group);
  }

  setQuality(p: QualityPreset): void {
    const b = p.particles;
    this.low = b <= 0.5;
    this.grow = b <= 0.3 ? 1.35 : b <= 0.5 ? 1.22 : 1;
    this.tongues = Math.round(2 + 4.5 * b);
    this.embers = b <= 0.3 ? 1 : b <= 0.5 ? 2 : 4;
    this.points = Math.round(8 + 14 * b);
    this.columns = b <= 0.3 ? 0.5 : 1;
    this.lights = p.vfxLights;
    this.plants.setDensity(b <= 0.3 ? 0.4 : b <= 0.5 ? 0.6 : b < 1 ? 0.85 : 1);
    this.lines.setStrength(b <= 0.3 ? 0 : 1);
  }

  get stats(): ReactStats {
    return {
      flames: this.flames.count,
      puffs: this.smoke.count,
      cells: this.ground.liveCount,
      things: this.things.rows.length,
      plants: this.plants.beds.reduce((a, b) => a + b.drawn, 0),
      plantTriangles: Math.round(this.plants.beds.reduce((a, b) => a + b.triangles, 0)),
      thingTriangles: Math.round(this.things.triangles),
      arrows: this.things.arrows.count,
    };
  }

  // ── per frame ───────────────────────────────────────────────────────────────
  update(dt: number, time: number, entities: readonly ViewEntity[], cam: THREE.Vector3, camera?: THREE.PerspectiveCamera): void {
    this.time = time;
    this.lastTime = time;
    const { ground, wind } = this;
    ground.begin();
    this.cloudN = 0;
    this.partD.fill(30 * 30);
    for (let i = 0; i < PARTERS; i++) this.plants.setParter(i, 0, -1e4, 0, 0);
    this.dripIn -= dt;
    const drip = this.dripIn <= 0;
    if (drip) this.dripIn = 0.12;
    for (const e of entities) {
      switch (e.kind) {
        case 'thing':
          if (e.sub === 'wind') wind.aim(e.yaw, e.speed ?? 0);
          else this.things.apply(e);
          break;
        case 'hazard':
          if (GROUND_FIRE.has(e.sub)) {
            ground.mark(e);
            const c = ground.cellAt(e.x, e.z);
            if (c >= 0 && Number.isNaN(this.cellY[c])) this.cellY[c] = Math.max(this.surface(e.x, e.z), e.y > terrainHeight(this.map, e.x, e.z) + 0.6 ? e.y : -1e9);
          } else if (CLOUDS.has(e.sub)) this.cloud(e);
          break;
        case 'hero':
          if (!this.heroOf.has(e.id)) this.heroOf.set(e.id, parseInt(featherColor(e.sub).slice(1), 16));
          this.person(e, cam, drip);
          break;
        case 'troop':
        case 'npc':
          this.person(e, cam, drip);
          break;
        default:
          break;
      }
    }
    ground.end(dt);
    this.drum(dt);
    wind.update(dt);
    this.things.update(dt, time, this.sampleWind);
    this.water?.begin();
    this.lightW = 0;
    this.heatD.fill(1e9);
    for (const h of this.heat) h.w = 0;
    this.flames.begin();
    this.smoke.begin();
    this.drawClouds();
    // (boats and tents first: the field takes what is left of the buffers)
    this.burnThings(cam);
    this.burnGround(cam, dt);
    this.omen(cam);
    this.flames.end();
    this.charge();
    this.run(dt);
    this.smoke.sort(cam);
    this.smoke.end();
    this.water?.update(dt);
    this.glow(dt);
    if (camera) this.projectHeat(camera);
    if (wind.turning || (this.turnAt > time && !wind.still)) this.gust(cam);
    this.lines.update();
    this.plants.update(cam, camera);
  }

  private readonly sampleWind = (x: number, z: number, out: WindSample): WindSample => this.wind.sample(x, z, out);

  /** Tell the water, the lights and the haze about a fire at (x, y, z). */
  private shine(x: number, y: number, z: number, strength: number, cam: THREE.Vector3): void {
    const d2 = (x - cam.x) ** 2 + (y - cam.y) ** 2 + (z - cam.z) ** 2;
    const w = strength / (d2 + 60);
    this.lightAt.multiplyScalar(this.lightW).addScaledVector(_d.set(x, y, z), w);
    this.lightW += w;
    this.lightAt.multiplyScalar(1 / this.lightW);
    if (y < this.map.waterLevel + 6) this.water?.fire(x, Math.max(0.2, y - this.map.waterLevel), z, strength, d2);
    // the nearest few shimmer, one per place
    if (d2 > 45 * 45) return;
    let worst = 0;
    for (let i = 0; i < HEAT_SPOTS; i++) {
      if (this.heatD[i] < 1e9 && (this.heat[i].x - x) ** 2 + (this.heat[i].z - z) ** 2 < 16) return;
      if (this.heatD[i] > this.heatD[worst]) worst = i;
    }
    if (d2 >= this.heatD[worst]) return;
    this.heatD[worst] = d2;
    this.heat[worst].set(x, y, z, strength);
  }

  /** How much of a fire at (x, y, z) the steam and smoke clouds between it and the eye hide (0..0.95): the
   *  flames are one draw after the smoke, so they are dimmed here instead of sorted. */
  private veil(x: number, y: number, z: number, cam: THREE.Vector3): number {
    const c = this.clouds;
    const dx = x - cam.x;
    const dy = y - cam.y;
    const dz = z - cam.z;
    const dd = dx * dx + dy * dy + dz * dz + 1e-3;
    let v = 0;
    for (let k = 0; k < this.cloudN; k++) {
      const o = k * 7;
      const r = c[o + 3];
      const ex = c[o] - cam.x;
      const ey = c[o + 1] + r * 0.45 - cam.y;
      const ez = c[o + 2] - cam.z;
      const t = (ex * dx + ey * dy + ez * dz) / dd;
      if (t <= 0 || t >= 1) continue;
      const m = Math.sqrt((ex - dx * t) ** 2 + (ey - dy * t) ** 2 + (ez - dz * t) ** 2) / r;
      if (m < 1.1) v = Math.max(v, Math.min(1, (1.1 - m) * 2) * c[o + 4]);
    }
    return v * 0.95;
  }

  /** ground, or the water over it (reeds stand and burn in the shallows) */
  private surface(x: number, z: number): number {
    return Math.max(terrainHeight(this.map, x, z), this.map.waterLevel);
  }

  private burnGround(cam: THREE.Vector3, dt: number): void {
    const g = this.ground;
    const half = this.map.size / 2;
    const n = g.liveCount;
    // sprites left for each burning cell: the front thins evenly instead of missing at one end
    const room = Math.max(3, Math.floor((MAX_FLAMES - this.flames.count) / Math.max(1, n)) - 2);
    const tongues = Math.min(this.tongues, Math.ceil(room * 0.65));
    const embers = Math.min(this.embers, Math.max(0, room - tongues));
    const puffs = this.low ? 1 : Math.max(1, Math.min(3, Math.floor((MAX_PUFFS - this.smoke.count - 60 - this.cloudN * PUFFS_PER_CLOUD) / Math.max(1, n))));
    for (let k = 0; k < n; k++) {
      const i = g.liveCell(k);
      const heat = g.heat[i];
      const kin = g.kindle[i];
      const cx = -half + ((i % g.cols) + 0.5) * GROUND_CELL;
      const cz = -half + (((i / g.cols) | 0) + 0.5) * GROUND_CELL;
      let y = this.cellY[i];
      if (Number.isNaN(y)) y = this.cellY[i] = this.surface(cx, cz);
      const b = BURNS[GROUND[g.mat[i]]] ?? BURNS.none;
      const deck = y > this.surface(cx, cz) + 0.5;
      if (kin > 0.04) {
        // three thin threads of smoke say: here, next
        for (let q = 0; q < 3; q++) {
          const x = cx + (hash(i, q) - 0.5) * 2.4;
          const z = cz + (hash(i, q + 9) - 0.5) * 2.4;
          this.smoke.wisp(x, deck ? y : this.surface(x, z), z, 0.85, hash(i, q + 20), 0.62 * kin, 0.5);
        }
      }
      if (heat > 0.6) this.wasHot[i] = 1;
      else if (heat < 0.25 && this.wasHot[i]) {
        this.wasHot[i] = 0;
        this.ashAt[this.ashNext] = i;
        this.ashAge[this.ashNext] = 0;
        this.ashNext = (this.ashNext + 1) % ASHES;
      }
      if (heat <= 0.03) continue;
      const d = Math.sqrt((cx - cam.x) ** 2 + (y - cam.y) ** 2 + (cz - cam.z) ** 2);
      const far = d > 60;
      const h = b.h * (0.75 + 0.35 * hash(i, 3));
      const veil = this.veil(cx, y + 0.6, cz, cam);
      // two low walls across the wind, long enough to join the neighbours', and tall tongues among them
      const w = this.wind.sample(cx, cz, W);
      for (let q = 0; q < 2; q++) {
        const s = (q - 0.5) * 1.5;
        const j = (hash(i, q + 30) - 0.5) * 1.0;
        const x = cx + w.dx * s - w.dz * j;
        const z = cz + w.dz * s + w.dx * j;
        this.flames.sheet(x, deck ? y : this.surface(x, z), z, 1.0 + 0.32 * h, hash(i, q + 40), heat, veil);
      }
      const t = far ? Math.ceil(tongues / 2) : tongues;
      for (let q = 0; q < t; q++) {
        const x = cx + (hash(i, q + 50) - 0.5) * 3.1;
        const z = cz + (hash(i, q + 70) - 0.5) * 3.1;
        this.flames.tongue(x, deck ? y : this.surface(x, z), z, h * (0.62 + 0.75 * hash(i, q + 90)) * (far ? 1.35 : 1) * this.grow, hash(i, q + 110), heat, veil);
      }
      if (!far) for (let q = 0; q < embers; q++) this.flames.ember(cx + (hash(i, q + 130) - 0.5) * 2.6, y, cz + (hash(i, q + 140) - 0.5) * 2.6, 1 + h * 0.5, hash(i, q + 150), heat, hash(i, q + 160));
      if (hash(i, 5) < b.smoke * 1.6 * this.columns) {
        for (let q = 0; q < puffs; q++) this.smoke.column(cx + (hash(i, q + 174) - 0.5) * 2, y + h * 0.7, cz, (1.7 + 0.7 * b.smoke) * this.grow, columnSeed(q, puffs, hash(i, 170), hash(i, 172)), 0.62 * heat * (0.45 + 0.6 * b.smoke), 0.14);
        if (b.smoke > 0.7) this.smoke.column(cx + 0.8, y + h * 0.5, cz - 0.6, 1.9, hash(i, 171), 0.9 * heat, 0.06);
      }
      this.shine(cx, y + h * 0.6, cz, heat * 0.55, cam);
    }
    // black ground goes on smoking, thinner and thinner
    for (let k = 0; k < ASHES; k++) {
      const i = this.ashAt[k];
      if (i < 0) continue;
      this.ashAge[k] += dt;
      const f = 1 - this.ashAge[k] / ASH_TIME;
      if (f <= 0) {
        this.ashAt[k] = -1;
        continue;
      }
      const x = -half + ((i % g.cols) + 0.5) * GROUND_CELL + (hash(i, 7) - 0.5) * 2;
      const z = -half + (((i / g.cols) | 0) + 0.5) * GROUND_CELL + (hash(i, 8) - 0.5) * 2;
      this.smoke.column(x, this.cellY[i], z, 0.7, hash(i, 180), 0.2 * f, 0.45);
    }
  }

  private burnThings(cam: THREE.Vector3): void {
    for (const r of this.things.rows) {
      const lit = r.t.type === 'brazier' && r.brokenFor < 0 && r.wet < 0.4 && !r.look.open;
      if (lit) {
        _a.set(r.t.x, r.t.y + r.t.sy - 0.05, r.t.z);
        for (let q = 0; q < 3; q++) this.flames.tongue(_a.x + (hash(r.i, q) - 0.5) * r.t.sx * 0.5, _a.y, _a.z + (hash(r.i, q + 5) - 0.5) * r.t.sx * 0.5, r.t.sx * (q ? 0.55 : 0.8), hash(r.i, q + 10), 1);
        for (let q = 0; q < Math.min(2, this.embers); q++) this.flames.ember(_a.x, _a.y, _a.z, 0.7, hash(r.i, q + 20), 1, hash(r.i, q + 30));
        this.shine(_a.x, _a.y + 0.3, _a.z, 0.4, cam);
      }
      if (r.t.type === 'altar' && r.brokenFor < 0) this.smoke.wisp(r.t.x - Math.sin(r.t.rot) * r.t.sz * 0.36, r.t.y + r.t.sy + 0.7, r.t.z - Math.cos(r.t.rot) * r.t.sz * 0.36, 0.42, 0.3, 0.35, 0.9);
      if (r.burn < 0.03 || !r.fire.length) continue;
      const dead = r.brokenFor >= 0;
      const size = this.things.flameSize(r) * (dead ? 0.5 : 1);
      const n = r.fire.length / 3;
      const d2 = (r.t.x - cam.x) ** 2 + (r.t.z - cam.z) ** 2;
      const many = Math.min(n, Math.ceil(this.points * (d2 > 60 * 60 ? 0.6 : 1) * (r.t.sx > 8 ? 1.25 : 0.8)));
      // it catches at one point and runs over the rest
      const run = Math.min(1, r.burnt / (r.t.sx > 8 ? 5 : 2) + (dead ? 1 : 0.15));
      let top = 0;
      let lit2 = 0;
      let sx = 0;
      let sz = 0;
      for (let k = 0; k < many; k++) {
        if ((k + 1) / many > run + 1e-3) break;
        this.things.firePoint(r, k, _a);
        if (_a.y < this.map.waterLevel + 0.05 && this.overWater(_a.x, _a.z)) continue;
        const s = size * this.grow * (0.6 + 0.75 * hash(r.i, k + 40));
        const veil = this.veil(_a.x, _a.y, _a.z, cam);
        this.flames.tongue(_a.x, _a.y - 0.08, _a.z, s, hash(r.i, k + 60), r.burn, veil);
        if (k % 3 === 0 && !dead) this.flames.sheet(_a.x, _a.y - 0.1, _a.z, s * 0.8, hash(r.i, k + 80), r.burn * 0.9, veil);
        if (k < this.embers * 2) this.flames.ember(_a.x, _a.y, _a.z, 0.9 + size * 0.5, hash(r.i, k + 100), r.burn, hash(r.i, k + 120));
        top = Math.max(top, _a.y);
        sx += _a.x;
        sz += _a.z;
        lit2++;
      }
      if (!lit2) {
        sx = r.t.x;
        sz = r.t.z;
        top = Math.max(r.t.y, this.map.waterLevel);
      } else {
        sx /= lit2;
        sz /= lit2;
      }
      // one great column from the middle of it
      const cols = Math.round((r.t.sx > 8 ? 16 : r.t.sx > 2 ? 8 : 3) * (this.low ? 0.6 : 1));
      for (let k = 0; k < cols; k++)
        this.smoke.column(sx + (hash(r.i, k + 140) - 0.5) * r.t.sx * 0.45, (top + r.t.y) / 2, sz + (hash(r.i, k + 150) - 0.5) * r.t.sz * 0.5, (0.9 + size * 0.9) * this.grow, columnSeed(k, cols, hash(r.i, k + 160), hash(r.i, 159)), (dead ? 0.6 : 0.95) * Math.min(1, r.burn * 1.4) * (0.5 + 0.5 * run), dead ? 0.35 : 0.05);
      if (!dead) this.shine(sx, (top + r.t.y) / 2 + 0.4, sz, r.burn * Math.min(1, 0.35 + size * 0.5) * run, cam);
      if (!dead && r.t.type !== 'boat' && r.t.type !== 'strawBoat' && r.t.type !== 'ropeBridge' && r.burnt > 2) this.ground.scorch(r.t.x, r.t.z, Math.min(1, r.char * 1.2));
    }
  }

  private overWater(x: number, z: number): boolean {
    return terrainHeight(this.map, x, z) < this.map.waterLevel;
  }

  private cloud(e: ViewEntity): void {
    if (this.cloudN >= MAX_CLOUD_VIEWS) return;
    const o = this.cloudN++ * 7;
    const c = this.clouds;
    c[o] = e.x;
    c[o + 1] = Math.max(e.y, terrainHeight(this.map, e.x, e.z), this.map.waterLevel);
    c[o + 2] = e.z;
    c[o + 3] = Math.max(0.8, e.radius ?? 3);
    // it thins out over its last third
    c[o + 4] = Math.min(1, (e.maxHp > 0 ? e.hp / e.maxHp : 1) * 3);
    c[o + 5] = e.sub === 'steam' ? 1 : 0.34;
    c[o + 6] = e.id;
  }

  private drawClouds(): void {
    const c = this.clouds;
    // (fewer puffs on the cheap tiers, but as wide and as thick together: smoke hides the same for everybody)
    const n = this.low ? CHEAP_PUFFS : PUFFS_PER_CLOUD;
    const wide = Math.sqrt(PUFFS_PER_CLOUD / n);
    for (let k = 0; k < this.cloudN; k++) {
      const o = k * 7;
      const r = c[o + 3];
      const id = c[o + 6] % 97;
      for (let q = 0; q < n; q++) {
        const a = q * 2.399963 + id;
        const d = r * 0.72 * Math.sqrt((q + 0.5) / n);
        const up = r * (0.28 + 0.62 * hash(id, q)) * (1 - 0.45 * (d / r) ** 2);
        this.smoke.cloud(c[o] + Math.cos(a) * d, c[o + 1] + up * 0.8, c[o + 2] + Math.sin(a) * d, r * (0.95 + 0.4 * hash(id, q + 20)) * (1 + (wide - 1) * 0.6), hash(id, q + 40), (c[o + 5] > 0.9 ? 0.62 : 0.86) * c[o + 4], c[o + 5]);
      }
    }
  }

  /** Somebody near: he parts the reeds, he drips, he goes into the water with a splash. */
  private person(e: ViewEntity, cam: THREE.Vector3, drip: boolean): void {
    const d2 = (e.x - cam.x) ** 2 + (e.z - cam.z) ** 2;
    if (d2 > 70 * 70) return;
    if (this.water) {
      const wet = e.y < this.map.waterLevel - 0.12;
      const was = this.inWater.get(e.id);
      if (was !== wet) {
        this.inWater.set(e.id, wet);
        if (was === false && wet) this.splash(e.x, e.z, 0.55);
      } else if (wet && drip && (e.speed ?? 0) > 1.2 && d2 < 900 && Math.random() < 0.22) this.water.ripple(e.x, e.z, 0.22);
    }
    if (e.flags & VF_DEAD) return;
    if (drip && e.flags & VF_WET && d2 < 25 * 25) {
      this.fx.burst(_a.set(e.x + (Math.random() - 0.5) * 0.5, e.y + 0.6 + Math.random() * 0.8, e.z + (Math.random() - 0.5) * 0.5), { count: 1, tex: PT.spark, color: COL.spray, speed: [0, 0.3], life: [0.35, 0.5], size: [0.03, 0.02], gravity: 9, additive: false, alpha: 0.8, stretch: 0.03 });
    }
    if (d2 > 900) return;
    let slot = 0;
    for (let i = 1; i < PARTERS; i++) if (this.partD[i] > this.partD[slot]) slot = i;
    if (d2 >= this.partD[slot]) return;
    this.partD[slot] = d2;
    this.plants.setParter(slot, e.x, e.y, e.z, 1);
  }

  /** The nearest fires light what stands around them (tiers with at least two flash lights: one stays free for guns). */
  private glow(dt: number): void {
    this.lightIn -= dt;
    if (this.lights < 2 || this.lightW <= 0.0006 || this.lightIn > 0) return;
    this.lightIn = 0.09;
    const k = Math.min(1, this.lightW * 60);
    this.fx.lights.flash(_a.copy(this.lightAt).setY(this.lightAt.y + 1.1), COL.lamp, (13 + 5 * Math.random()) * k, 17, 0.42);
  }

  private projectHeat(camera: THREE.PerspectiveCamera): void {
    for (const h of this.heat) {
      if (h.w <= 0) continue;
      const s = h.w;
      _a.set(h.x, h.y + 0.9, h.z);
      const d = _a.distanceTo(camera.position);
      _a.project(camera);
      if (_a.z > 1 || Math.abs(_a.x) > 1.4 || Math.abs(_a.y) > 1.6) {
        h.w = 0;
        continue;
      }
      h.set(_a.x * 0.5 + 0.5, _a.y * 0.5 + 0.5, Math.min(0.5, 2.3 / Math.max(2, d) / Math.tan((camera.fov * Math.PI) / 360)), s * Math.min(1, 14 / d));
    }
  }

  /** The gust front: a line of dust and leaves torn up where it passes. */
  private gust(cam: THREE.Vector3): void {
    const w = this.wind.sample(cam.x, cam.z, W);
    const n = this.low ? 1 : 3;
    if (this.wind.turning) {
      const at = this.wind.frontAt;
      const here = cam.x * w.dx + cam.z * w.dz;
      if (Math.abs(at - here) > 45) return;
      for (let i = 0; i < n; i++) {
        const across = (Math.random() - 0.5) * 50;
        const x = w.dx * at - w.dz * (across + -cam.x * w.dz + cam.z * w.dx);
        const z = w.dz * at + w.dx * (across + -cam.x * w.dz + cam.z * w.dx);
        const y = Math.max(terrainHeight(this.map, x, z), this.map.waterLevel);
        _b.set(w.dx, 0.25, w.dz);
        const wet = this.overWater(x, z);
        this.fx.burst(_a.set(x, y + 0.3, z), { count: 1, tex: PT.dust, color: wet ? COL.spray : COL.dust, dir: _b, spread: 0.2, speed: [9, 15], life: [0.6, 1.1], size: [0.7, 2.4], additive: false, alpha: 0.34, drag: 1.2 });
        if (!wet) this.fx.burst(_a.setY(y + 0.4 + Math.random()), { count: 1, tex: PT.leaf, color: COL.leaf, dir: _b, spread: 0.35, speed: [9, 16], life: [1, 1.8], size: [0.12, 0.1], additive: false, alpha: 0.95, drag: 0.5, gravity: 0.8, spin: 9 });
      }
      return;
    }
    // before it turns: the air holds its breath, then leaves lift and circle
    if (Math.random() < 0.35) {
      const a = Math.random() * 6.28;
      const r = 4 + Math.random() * 14;
      const x = cam.x + Math.cos(a) * r;
      const z = cam.z + Math.sin(a) * r;
      if (this.overWater(x, z)) return;
      this.fx.burst(_a.set(x, terrainHeight(this.map, x, z) + 0.2, z), { count: 2, tex: PT.leaf, color: COL.leaf, dir: _b.set(-Math.sin(a), 0.7, Math.cos(a)), spread: 0.25, speed: [2, 4.5], life: [1.2, 2], size: [0.11, 0.09], additive: false, alpha: 0.9, drag: 0.6, gravity: 0.4, spin: 8 });
    }
  }

  // ── one-shots ───────────────────────────────────────────────────────────────
  handle(evs: readonly GameEvent[]): void {
    for (const ev of evs) {
      if (ev.t !== 'react') continue;
      const p = _a.set(ev.pos.x, ev.pos.y, ev.pos.z);
      const r = this.things.about(ev.id, ev.pos.x, ev.pos.z);
      const type = r?.t.type;
      switch (ev.k) {
        case 'ignite':
          this.fx.burst(p, { count: this.low ? 5 : 10, tex: PT.lick, color: COL.fire, color1: COL.fireEnd, speed: [1, 3.4], up: 1, life: [0.3, 0.6], size: [0.35, 0.75], gravity: -3, drag: 1.5, align: true });
          this.fx.burst(p, { count: 10, tex: PT.spark, color: COL.spark, speed: [2, 6], up: 1, life: [0.4, 0.9], size: [0.05, 0.02], gravity: 3, stretch: 0.03 });
          break;
        case 'douse':
          this.douse(p);
          break;
        case 'snap':
          if (r && (type === 'ropeBridge' || type === 'chain')) p.y = r.t.y + 0.5;
          else if (type && type !== 'lantern' && type !== 'boat') break; // (a crate or a straw man giving way: broke() has it)
          else if (r) p.y = r.t.y + r.t.sy;
          this.fx.burst(p, { count: 14, tex: PT.splinter, color: COL.rope, speed: [2, 6], up: 0.6, life: [0.4, 0.8], size: [0.12, 0.1], additive: false, alpha: 1, gravity: 9, spin: 14 });
          this.fx.burst(p, { count: 5, tex: PT.dust, color: COL.dust, speed: [0.5, 1.6], up: 0.6, life: [0.5, 0.9], size: [0.3, 0.9], additive: false, alpha: 0.5, drag: 2 });
          this.fx.shakeAt(p, 0.25, 18);
          break;
        case 'creak':
          // (a rope of the bridge has gone: she hangs lower on that side)
          if (r && type === 'ropeBridge') this.creak(r);
          else this.fx.burst(p, { count: 4, tex: PT.splinter, color: COL.wood, speed: [0.5, 2], up: 0.4, life: [0.4, 0.7], size: [0.08, 0.07], additive: false, alpha: 1, gravity: 9, spin: 10 });
          break;
        case 'collapse':
          this.fx.shakeAt(p, 0.55, 40);
          break;
        case 'shock':
          if (ev.delay) this.warnShock(p, ev.delay, ev.id !== undefined);
          else this.shock(p);
          break;
        case 'ring':
          if (r) this.things.strike(r);
          if (r) p.y = r.t.y + r.t.sy * 0.5;
          this.fx.fx.ring(_b.set(p.x, p.y + 0.1, p.z), { color: COL.ringGold, radius0: 0.4, radius1: 9, life: 1.1, inner: 0.93, alpha: 0.45 });
          this.fx.fx.ring(_b.set(p.x, p.y + 0.1, p.z), { color: COL.ringGold, radius0: 0.2, radius1: 6, life: 1.4, inner: 0.95, alpha: 0.25 });
          // the sound runs over the ground: a ring of dust and light, as far as an eye follows it
          if (this.gongs.length < 4) this.gongs.push({ x: p.x, z: p.z, r: 0.8 });
          break;
        case 'spill':
          if (type !== undefined && type !== 'oilJar') break;
          this.fx.burst(p, { count: 16, tex: PT.splat, color: COL.oil, speed: [2, 5], up: 0.7, life: [0.4, 0.7], size: [0.16, 0.3], additive: false, alpha: 0.95, gravity: 11 });
          break;
        case 'windWarn':
          this.turnAt = this.lastTime + (ev.delay ?? 4);
          this.turnYaw = ev.yaw ?? 0;
          this.turnFrom = r;
          this.drumIn = 0;
          break;
        case 'windTurn':
          break; // (the wind itself says so: WindField.aim)
        case 'stick':
          this.fx.burst(p, { count: 5, tex: PT.splinter, color: COL.straw, speed: [0.8, 2.6], up: 0.4, life: [0.4, 0.8], size: [0.11, 0.09], additive: false, alpha: 1, gravity: 5, drag: 1.5, spin: 12 });
          break;
        case 'pluck':
          this.fx.burst(p, { count: 16, tex: PT.splinter, color: COL.straw, speed: [1, 3.4], up: 0.7, life: [0.6, 1.1], size: [0.13, 0.1], additive: false, alpha: 1, gravity: 4, drag: 1.5, spin: 12, radius: 0.5 });
          break;
        case 'birds': {
          yawDir(ev.yaw ?? 0, _dir);
          this.lines.flock(p.setY(p.y + 4), _dir.x, _dir.z);
          this.fx.burst(p, { count: 12, tex: PT.leaf, color: COL.leaf, speed: [1, 3], up: 0.2, life: [1, 2], size: [0.13, 0.1], additive: false, alpha: 0.95, gravity: 1.2, drag: 1, spin: 7, radius: 2 });
          break;
        }
        default:
          break;
      }
    }
  }

  private creak(r: ThingRow): void {
    this.things.creak(r);
    // splinters and dust along the side that has dropped
    const c = Math.cos(r.t.rot);
    const s = Math.sin(r.t.rot);
    for (let i = 0; i < 5; i++) {
      const l = ((i + 0.5) / 5 - 0.5) * r.t.sx;
      const q = (r.side * r.t.sz) / 2;
      _a.set(r.t.x + l * c + q * s, r.t.y, r.t.z - l * s + q * c);
      this.fx.burst(_a, { count: 3, tex: PT.splinter, color: i & 1 ? COL.rope : COL.wood, speed: [0.6, 2.6], up: 0.3, life: [0.5, 0.9], size: [0.12, 0.1], additive: false, alpha: 1, gravity: 9, spin: 12 });
      this.fx.burst(_a, { count: 1, tex: PT.dust, color: COL.dust, speed: [0.2, 0.8], life: [0.5, 0.9], size: [0.3, 1.1], additive: false, alpha: 0.4, gravity: 1, drag: 2 });
    }
    this.fx.shakeAt(_a.set(r.t.x, r.t.y, r.t.z), 0.3, 14);
  }

  // ── the drum on the altar ───────────────────────────────────────────────────
  private drumIn = 0;
  /** It beats until the wind turns; for the last second nothing moves at all. */
  private drum(dt: number): void {
    const left = this.turnAt - this.lastTime;
    this.wind.still = this.turnAt > 0 && left < 1.05 && !this.wind.turning;
    if (this.turnAt < 0) return;
    if (left < -1.5) {
      this.turnAt = -1;
      this.turnFrom = null;
      this.wind.still = false;
      return;
    }
    this.drumIn -= dt;
    if (this.drumIn > 0 || left < 0.9 || !this.turnFrom) return;
    this.drumIn = 0.55;
    this.things.strike(this.turnFrom, 1.6);
  }

  /** An arrow of lamps on the ground before the altar says where the wind will go: lit one after the other, over and over. */
  private omen(cam: THREE.Vector3): void {
    const a = this.turnFrom;
    const left = this.turnAt - this.lastTime;
    if (!a || left < -0.3) return;
    yawDir(this.turnYaw, _dir);
    const { x: dx, z: dz } = _dir;
    const start = Math.max(a.t.sx, a.t.sz) / 2 + 1.6;
    const grow = Math.min(1, (this.lastTime - (this.turnAt - 6)) / 0.9 + 0.2);
    for (let k = 0; k < 14; k++) {
      // eight along the shaft, three back along either barb
      const barb = k >= 8;
      const q = barb ? ((k - 8) % 3) + 1 : 0;
      const along = barb ? 7 - q * 0.85 : k;
      const across = barb ? (k < 11 ? 1 : -1) * q * 0.85 : 0;
      if (along / 7 > grow) continue;
      const x = a.t.x + dx * (start + along) - dz * across;
      const z = a.t.z + dz * (start + along) + dx * across;
      const y = this.surface(x, z);
      const run = (((this.lastTime * 1.5 - along / 7) % 1) + 1) % 1;
      const s = 0.5 + 0.5 * Math.max(0, 1 - run * 3);
      this.flames.tongue(x, y + 0.02, z, s, hash(k, 3), 1);
      this.flames.sheet(x, y, z, s * 0.42, hash(k, 6), 1);
      if (!this.low) this.flames.ember(x, y, z, 0.5, hash(k, 4), 1, hash(k, 5));
      if (k === 3) this.shine(x, y + 0.4, z, 0.5, cam);
    }
  }

  // ── lightning in the water ──────────────────────────────────────────────────
  /** It is about to strike: a red band on the edge, blue light running over everything inside it. */
  private warnShock(p: THREE.Vector3, delay: number, iron: boolean): void {
    const wet = !iron && this.overWater(p.x, p.z);
    const y = wet ? this.map.waterLevel + 0.07 : p.y + 0.12;
    if (this.bolts.length < 8) this.bolts.push({ x: p.x, y, z: p.z, at: this.lastTime + delay, wet, next: 0 });
    if (iron) return;
    this.fx.fx.ring(_b.set(p.x, y, p.z), { color: COL.danger, radius0: SHOCK_RADIUS, radius1: SHOCK_RADIUS, life: delay * 1.6, inner: 0.9, alpha: 1, alphaEnd: 0.7, additive: false });
    this.fx.fx.ring(_b.set(p.x, y + 0.02, p.z), { color: COL.danger, radius0: SHOCK_RADIUS, radius1: 0.6, life: delay, inner: 0.95, alpha: 0.7, alphaEnd: 0.9 });
    this.fx.fx.ring(_b.set(p.x, y + 0.01, p.z), { color: COL.charge, radius0: 0.5, radius1: SHOCK_RADIUS * 0.98, life: delay + 0.1, inner: 0, alpha: 0.25, alphaEnd: 0.75, soft: 0.5 });
  }

  /** What happens a little later, and the rings of the gongs. */
  private run(dt: number): void {
    for (let i = this.later.length - 1; i >= 0; i--) {
      const l = this.later[i];
      if (this.lastTime < l.at) continue;
      this.later.splice(i, 1);
      this.splash(l.x, l.z, l.power);
    }
    for (let i = this.gongs.length - 1; i >= 0; i--) {
      const g = this.gongs[i];
      g.r += dt * 17;
      if (g.r > 24) {
        this.gongs.splice(i, 1);
        continue;
      }
      const n = Math.min(this.low ? 5 : 12, Math.ceil(g.r * dt * 60 * (this.low ? 0.5 : 1)));
      const k = 1 - g.r / 26;
      for (let q = 0; q < n; q++) {
        const a = Math.random() * 6.283;
        const x = g.x + Math.cos(a) * g.r;
        const z = g.z + Math.sin(a) * g.r;
        const wet = this.overWater(x, z);
        _b.set(Math.cos(a), 0.12, Math.sin(a));
        this.fx.burst(_a.set(x, this.surface(x, z) + 0.12, z), { count: 1, tex: PT.glow, color: COL.ringGold, dir: _b, spread: 0.05, speed: [7, 9], life: [0.22, 0.4], size: [0.7, 1.3], alpha: 0.55 * k, drag: 2 });
        if (q % 3 === 1) this.fx.burst(_a, { count: 1, tex: PT.dust, color: wet ? COL.spray : COL.sand, dir: _b, spread: 0.1, speed: [4, 6], life: [0.3, 0.6], size: [0.25, 0.8], additive: false, alpha: 0.45 * k, drag: 2 });
        if (q % 3 === 0) this.fx.burst(_a, { count: 1, tex: PT.spark, color: COL.ringGold, dir: _b, spread: 0.2, speed: [6, 10], life: [0.3, 0.6], size: [0.06, 0.02], stretch: 0.05 });
      }
    }
  }

  /** The light that runs over the water while it gathers. */
  private charge(): void {
    for (let i = this.bolts.length - 1; i >= 0; i--) {
      const b = this.bolts[i];
      if (this.lastTime >= b.at) {
        this.bolts.splice(i, 1);
        continue;
      }
      if (this.lastTime < b.next) continue;
      const near = 1 - (b.at - this.lastTime) / 0.6;
      b.next = this.lastTime + (this.low ? 0.08 : 0.045);
      const reach = b.wet ? SHOCK_RADIUS : 2.6;
      const a = Math.random() * 6.283;
      const d = Math.sqrt(Math.random()) * reach * 0.9;
      const c = a + (Math.random() - 0.5) * 1.6;
      const l = (1.2 + 2 * Math.random()) * (0.6 + 0.6 * near);
      const x = b.x + Math.cos(a) * d;
      const z = b.z + Math.sin(a) * d;
      this.fx.beams.lightning(new THREE.Vector3(x, b.y + 0.04, z), new THREE.Vector3(x + Math.cos(c) * l, b.y + 0.05 + (b.wet ? 0 : 0.5 * Math.random()), z + Math.sin(c) * l), COL.bolt, 0.05 + 0.04 * near, 0.12);
      this.fx.burst(_b.set(x, b.y + 0.1, z), { count: 1, tex: PT.spark, color: COL.bolt, speed: [0.6, 1.8], up: 1, life: [0.25, 0.5], size: [0.05, 0.02], stretch: 0.04, gravity: -1.5 });
      this.fx.lights.flash(_b.set(b.x, b.y + 1, b.z), COL.bolt, 5 + 9 * near, 14, 0.12);
    }
  }

  /** Water meets fire: a burst of white, drops, and the hiss of it (the steam cloud itself is a hazard). */
  private douse(p: THREE.Vector3): void {
    this.fx.burst(p, { count: this.low ? 6 : 12, tex: PT.smoke, color: COL.steam, speed: [1.5, 4.5], up: 0.9, life: [0.9, 1.7], size: [0.6, 2.4], additive: false, alpha: 0.75, gravity: -1.8, drag: 1.6 });
    this.fx.burst(p, { count: 14, tex: PT.spark, color: COL.spray, speed: [3, 7], up: 0.7, life: [0.35, 0.7], size: [0.05, 0.03], additive: false, alpha: 0.9, gravity: 11, stretch: 0.03 });
  }

  /** Lightning runs over the water / along the iron from here. */
  private shock(p: THREE.Vector3): void {
    const n = this.low ? 5 : 9;
    const wl = this.map.waterLevel;
    const y = this.overWater(p.x, p.z) ? wl + 0.08 : p.y + 0.1;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * 6.28 + Math.random() * 0.5;
      const r = 3 + Math.random() * 5.5;
      this.fx.beams.lightning(_b.set(p.x, y, p.z).clone(), new THREE.Vector3(p.x + Math.cos(a) * r, y + 0.05, p.z + Math.sin(a) * r), COL.bolt, 0.09, 0.28 + Math.random() * 0.2);
    }
    this.fx.burst(_b.set(p.x, y + 0.2, p.z), { count: 18, tex: PT.spark, color: COL.bolt, speed: [2, 8], up: 0.5, life: [0.2, 0.5], size: [0.05, 0.02], stretch: 0.04, gravity: 4 });
    this.fx.lights.flash(_b.setY(y + 1.5), COL.bolt, 16, 22, 0.3);
    if (this.overWater(p.x, p.z)) this.water?.ripple(p.x, p.z, 0.9);
  }

  private splash(x: number, z: number, power: number): void {
    const y = this.map.waterLevel;
    this.water?.ripple(x, z, power);
    const n = Math.round((this.low ? 8 : 16) * (0.6 + power));
    this.fx.burst(_a.set(x, y + 0.1, z), { count: n, tex: PT.spark, color: COL.foam, speed: [2 + power * 1.5, 4 + power * 4], up: 1, life: [0.45, 0.95], size: [0.09, 0.05], additive: false, alpha: 0.95, gravity: 10, stretch: 0.035, radius: 0.4 * power });
    this.fx.burst(_a.set(x, y + 0.2, z), { count: Math.round(5 + 5 * power), tex: PT.dust, color: COL.spray, speed: [0.8, 1.6 + power * 2.2], up: 0.9, life: [0.5, 1.0], size: [0.4 + 0.4 * power, 1.1 + 1.2 * power], additive: false, alpha: 0.6, gravity: 2, drag: 1.4, radius: 0.5 * power });
  }

  private caught(r: ThingRow): void {
    _a.set(r.t.x, r.t.y + r.t.sy * 0.5, r.t.z);
    this.fx.burst(_a, { count: this.low ? 6 : 12, tex: PT.lick, color: COL.fire, color1: COL.fireEnd, speed: [1, 3], up: 1, life: [0.35, 0.7], size: [0.4, 0.8], gravity: -3, drag: 1.4, align: true, radius: Math.min(2, r.t.sx * 0.3) });
  }

  private broke(r: ThingRow): void {
    const { t } = r;
    const p = _d.set(t.x, t.y, t.z);
    switch (t.type) {
      case 'boat':
      case 'strawBoat':
      case 'ropeBridge': {
        // along her whole length, one after the other
        const c = Math.cos(t.rot);
        const s = Math.sin(t.rot);
        const n = t.type === 'ropeBridge' ? 5 : 4;
        for (let i = 0; i < n; i++) {
          const l = ((i + 0.5) / n - 0.5) * t.sx * 0.9;
          const x = t.x + l * c;
          const z = t.z - l * s;
          // (a bridge hangs still for a moment and goes from the end where the rope went)
          if (this.overWater(x, z)) this.later.push({ at: this.lastTime + (t.type === 'ropeBridge' ? BRIDGE_HOLD + 0.35 + 0.35 * (r.side > 0 ? n - 1 - i : i) * 0.45 : 0.12 * i), x, z, power: t.type === 'ropeBridge' ? 0.8 : 1.25 });
        }
        this.fx.burst(p.setY(p.y + 0.6), { count: this.low ? 14 : 30, tex: PT.splinter, color: r.char > 0.4 ? COL.soot : COL.wood, speed: [2, 8], up: 0.9, life: [0.8, 1.6], size: [0.28, 0.24], additive: false, alpha: 1, gravity: 9, spin: 11, radius: t.sx * 0.3, flat: true });
        if (r.char > 0.3) {
          this.fx.burst(p, { count: this.low ? 6 : 14, tex: PT.smoke, color: COL.steam, speed: [1, 3.5], up: 1, life: [1.4, 2.6], size: [1.4, 4], additive: false, alpha: 0.7, gravity: -1.2, drag: 1.2, radius: t.sx * 0.35, flat: true });
          this.fx.burst(p, { count: this.low ? 14 : 34, tex: PT.spark, color: COL.spark, speed: [2, 7], up: 1, life: [0.8, 1.8], size: [0.06, 0.02], gravity: 1, radius: t.sx * 0.3, flat: true });
        }
        this.fx.shakeAt(p, 0.6, 45);
        break;
      }
      case 'waterJar':
      case 'oilJar': {
        const oil = t.type === 'oilJar';
        p.y += t.sy * 0.5;
        this.fx.burst(p, { count: 14, tex: PT.shard, color: C(0.3, 0.27, 0.22), speed: [2, 6], up: 0.5, life: [0.5, 0.9], size: [0.2, 0.18], additive: false, alpha: 1, gravity: 11, spin: 12 });
        this.fx.burst(p, { count: 22, tex: oil ? PT.splat : PT.spark, color: oil ? COL.oil : COL.foam, speed: [2, 6], up: 0.6, life: [0.4, 0.8], size: oil ? [0.2, 0.35] : [0.08, 0.05], additive: false, alpha: 0.95, gravity: 11, stretch: oil ? 0 : 0.03 });
        this.fx.decal(_b.set(t.x, r.ground, t.z), PT.splat, oil ? COL.oil : C(0.08, 0.09, 0.09), oil ? 7 : 6.4, oil ? 60 : 22, oil ? 0.8 : 0.5);
        break;
      }
      case 'chain':
        // iron on iron: a shower of sparks where it parts
        this.fx.burst(p.setY(p.y + 0.3), { count: this.low ? 16 : 34, tex: PT.spark, color: COL.spark, speed: [3, 9], up: 0.5, life: [0.3, 0.8], size: [0.06, 0.02], gravity: 9, stretch: 0.03 });
        this.fx.burst(p, { count: 5, tex: PT.shard, color: C(0.2, 0.19, 0.18), speed: [2, 5], up: 0.6, life: [0.5, 0.9], size: [0.12, 0.1], additive: false, alpha: 1, gravity: 11, spin: 14 });
        this.fx.shakeAt(p, 0.2, 14);
        break;
      case 'lantern':
        break; // (it falls first; what it lights is the ground's business)
      case 'brazier':
        this.fx.burst(p.setY(p.y + t.sy), { count: 26, tex: PT.spark, color: COL.spark, speed: [2, 7], up: 0.6, life: [0.6, 1.4], size: [0.07, 0.03], gravity: 7 });
        this.fx.burst(p, { count: 10, tex: PT.lick, color: COL.fire, color1: COL.fireEnd, speed: [2, 5], up: 0.4, life: [0.3, 0.6], size: [0.4, 0.7], gravity: -1, drag: 1.5, align: true });
        break;
      default:
        this.fx.burst(p.setY(p.y + t.sy * 0.4), { count: this.low ? 12 : 24, tex: PT.splinter, color: r.char > 0.4 ? COL.soot : COL.wood, speed: [2, 6], up: 0.7, life: [0.6, 1.2], size: [0.22, 0.18], additive: false, alpha: 1, gravity: 9, spin: 11, radius: t.sx * 0.35 });
        this.fx.burst(p, { count: 8, tex: PT.dust, color: r.char > 0.4 ? COL.soot : COL.dust, speed: [0.8, 2.6], up: 0.6, life: [0.7, 1.4], size: [0.7, 2.2], additive: false, alpha: 0.6, drag: 1.6, radius: t.sx * 0.3 });
        if (r.char > 0.3) this.fx.burst(p, { count: this.low ? 10 : 24, tex: PT.spark, color: COL.spark, speed: [1.5, 6], up: 1, life: [0.8, 1.7], size: [0.06, 0.02], gravity: 1, radius: t.sx * 0.3 });
        this.fx.shakeAt(p, 0.3, 20);
    }
  }

  dispose(): void {
    this.group.removeFromParent();
    this.things.dispose();
    this.plants.dispose();
    this.flames.dispose();
    this.smoke.dispose();
    this.lines.dispose();
    this.ground.dispose();
    this.water?.dispose();
    this.wind.dispose();
  }
}
