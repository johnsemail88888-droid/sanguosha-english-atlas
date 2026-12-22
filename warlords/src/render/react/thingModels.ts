// The things of a map that react (MapData.things), built from the same kit as the buildings: ships, tents,
// crates and fire basins are the world's own builders; lanterns, hay, straw men, jars, the gong, the altar
// with its drum, the qin, the gate, the rope bridge and the dam are made here. Every vertex knows which
// thing and which PART of it it belongs to, so one shader (react/thingMaterial.ts) can sink, swing, open,
// char and burn all of them inside a couple of draw calls.
import * as THREE from 'three';
import type { MapData, MapProp, MapThing } from '../../core/map';
import { thingAsProp } from '../../sim/react/things';
import { bridgePiers } from '../../sim/map/props';
import { GeoBuilder, latheGeo, lowBuildDetail, trs } from '../core/geo';
import { SURF } from '../core/structureMaterial';
import { ARCH } from '../palette';
import { bakePropAo, type SolidBox } from '../world/aoScene';
import { PRIM, V, boxMM, boxWalls, floorFace, jitter, makePropCtx, mixCol, paintedBeam, pillar, shade, surf, type PropCtx } from '../world/propkit';
import { buildBannerPole, buildBrazierStand, buildCrateStack, buildShip, buildTent } from '../world/structures';

/** What a vertex is to its thing (aThing.y; keep in step with THING_VERTEX). */
export const PART = {
  /** moves with the thing */
  body: 0,
  /** only while it is whole */
  whole: 1,
  /** only once it is broken */
  wreck: 2,
  /** the left / right leaf of a gate */
  leafL: 3,
  leafR: 4,
  /** hangs and swings (a lantern, a gong) */
  swing: 5,
  /** stays where it is whatever happens to the rest (a post, a pier) */
  fixed: 6,
  /** cloth and straw: burns away in holes */
  skin: 7,
} as const;
export type Part = (typeof PART)[keyof typeof PART];

/** Vertices from..to of a builder that share a part. */
export interface PartRange {
  row: number;
  part: Part;
  glow: boolean;
  from: number;
  to: number;
  /** arrows stick here */
  straw: boolean;
}

export class ThingBuild {
  readonly opaque = new GeoBuilder({ extraName: 'aSurf', capacity: 16384 });
  readonly cloth = new GeoBuilder({ extraName: 'aSurf', capacity: 4096 });
  readonly ranges: { opaque: PartRange[]; cloth: PartRange[] } = { opaque: [], cloth: [] };
  private readonly glow = new GeoBuilder();

  constructor(
    private readonly map: MapData,
    private readonly solids: readonly SolidBox[],
  ) {}

  /** Build thing `t` as row `row`. */
  add(t: MapThing, row: number): void {
    const m = new THREE.Matrix4().copy(trs(t.x, t.y, t.z, 0, t.rot, 0));
    const p = propOf(t);
    this.opaque.push(m);
    this.cloth.push(m);
    const c = makePropCtx(this.opaque, this.cloth, this.glow, p, this.map, null);
    const kit: Kit = {
      c,
      t,
      part: (part, fn, straw = false) => {
        const o0 = this.opaque.vertexCount;
        const c0 = this.cloth.vertexCount;
        this.glow.reset();
        this.glow.push(m);
        fn();
        bakePropAo(c, o0, c0, this.solids);
        const o1 = this.opaque.vertexCount;
        if (!this.glow.isEmpty()) {
          const g = this.glow.build();
          this.opaque.push(this.opaque.frame.clone().invert()); // (built in the world's frame already)
          this.opaque.extra = 0;
          this.opaque.addRaw(g, IDENTITY);
          this.opaque.pop();
          g.dispose();
        }
        this.glow.pop();
        this.range('opaque', row, part, o0, o1, false, straw);
        this.range('opaque', row, part, o1, this.opaque.vertexCount, true, false);
        this.range('cloth', row, part, c0, this.cloth.vertexCount, false, straw);
      },
    };
    this.opaque.extra = 0;
    this.cloth.extra = 0;
    BUILD[t.type](kit);
    this.opaque.pop();
    this.cloth.pop();
  }

  private range(k: 'opaque' | 'cloth', row: number, part: Part, from: number, to: number, glow: boolean, straw: boolean): void {
    if (to > from) this.ranges[k].push({ row, part, glow, from, to, straw });
  }
}
const IDENTITY = new THREE.Matrix4();

interface Kit {
  c: PropCtx;
  t: MapThing;
  /** run `fn`; what it builds is `part` of the thing (`straw`: arrows stick in it) */
  part(part: Part, fn: () => void, straw?: boolean): void;
}

/** The prop a thing is built like (the ones without a prop of their own only darken towards the ground). */
function propOf(t: MapThing): MapProp {
  const p = thingAsProp(t);
  // (a war boat shows its open deck and the deck house that is there to hide behind)
  if (p && t.type === 'boat') return { ...p, color: t.color ?? '#8a2a22' };
  if (p && t.type !== 'ropeBridge') return p;
  return { type: 'crateStack', variant: 9, x: t.x, y: t.y, z: t.z, rot: t.rot, sx: t.sx, sy: t.sy, sz: t.sz, color: t.color };
}

const STRAW = '#c9a45a';
const STRAW_DARK = '#8d6c33';
const PLANK_BURNT = '#1d1814';

/** Loose straw standing off a bundle: slivers around (x, y, z). */
function wisps(c: PropCtx, n: number, x: number, y: number, z: number, rx: number, ry: number, rz: number, len: number): void {
  if (lowBuildDetail()) n = Math.ceil(n / 3);
  c.cloth.extra = 0;
  for (let i = 0; i < n; i++) {
    const a = c.rand() * Math.PI * 2;
    const u = c.rand() * 2 - 1;
    const k = Math.sqrt(Math.max(0, 1 - u * u));
    const px = x + Math.cos(a) * k * rx;
    const py = y + u * ry;
    const pz = z + Math.sin(a) * k * rz;
    const l = len * (0.6 + 0.8 * c.rand());
    const w = 0.012 + 0.012 * c.rand();
    const dx = Math.cos(a) * (0.5 + c.rand()) * l;
    const dz = Math.sin(a) * (0.5 + c.rand()) * l;
    const dy = (c.rand() - 0.55) * l * 1.2;
    c.cloth.tri(V(px - w * Math.sin(a), py, pz + w * Math.cos(a)), V(px + w * Math.sin(a), py, pz - w * Math.cos(a)), V(px + dx, py + dy, pz + dz), jitter(c, STRAW, 0.2));
  }
}

/** A tied sheaf from a to b. */
function sheaf(c: PropCtx, a: THREE.Vector3, b: THREE.Vector3, r: number): void {
  surf(c, SURF.thatch);
  c.b.rod(a, b, r, jitter(c, STRAW, 0.1), 7, 0.82);
  surf(c, SURF.plain);
  for (const f of [0.28, 0.72]) {
    const p = a.clone().lerp(b, f);
    const q = a.clone().lerp(b, f + 0.05);
    c.b.rod(p, q, r * 1.05, STRAW_DARK, 7);
  }
}

// ── boats ───────────────────────────────────────────────────────────────────
function boat({ c, part }: Kit): void {
  const { sx, sz } = c.p;
  // (the sail and the pennant go up in flames, the hull chars)
  splitCloth(c, part, () => buildShip(c));
  part(PART.body, () => {
    // iron rings and a coil where the chain is made fast, at bow and stern
    surf(c, SURF.bronze);
    for (const s of [-1, 1])
      for (const q of [-1, 1]) {
        c.b.add(PRIM.torus(0.24, 5, 9), trs(s * (sx / 2 + 0.03), 0.86, q * 1.3, 0, 0, 0, 0.17), '#4a4642');
        c.b.boxAt(s * (sx / 2 + 0.01), 1.0, q * 1.3, 0.1, 0.24, 0.2, '#3c342c');
      }
    surf(c, SURF.plain);
    c.b.add(PRIM.torus(0.3, 5, 12), trs(-sx / 2 + 1.7, 0.07, sz * 0.2, Math.PI / 2, 0, 0, 0.42), ARCH.rope);
    c.b.add(PRIM.torus(0.36, 5, 12), trs(-sx / 2 + 1.7, 0.18, sz * 0.2, Math.PI / 2, 0, 0, 0.33), shade(ARCH.rope, 0.9));
  });
}

function strawBoat({ c, part }: Kit): void {
  const { sx, sz } = c.p;
  splitCloth(c, part, () => buildShip({ ...c, p: { ...c.p, variant: 2 } }));
  // straw soldiers shoulder to shoulder along both rails, and a thatched hut where the deck house stands
  part(
    PART.skin,
    () => {
      const n = Math.max(3, Math.round(sx / 1.15));
      for (let i = 0; i < n; i++)
        for (const s of [-1, 1]) {
          const x = -sx / 2 + 1.3 + (i * (sx - 2.6)) / (n - 1);
          const z = s * (sz / 2 - 0.42);
          if (s < 0 && Math.abs(x) < 0.9) continue; // (the gangway)
          // a man of straw: a flared skirt, a bound waist, a broad chest, arms on a cross pole, a hat of plaited rush
          const tall = 1.32 + 0.12 * c.rand();
          const lean = (c.rand() - 0.5) * 0.12;
          c.b.push(trs(x, 0, z, lean, (c.rand() - 0.5) * 0.7, lean));
          surf(c, SURF.thatch);
          const tone = jitter(c, STRAW, 0.12);
          c.b.add(PRIM.cyl(11, 0.55, true), trs(0, 0.33, 0, 0, 0, 0, 0.36, 0.68, 0.34), shade(tone, 0.82));
          c.b.add(PRIM.cyl(11, 1.32, true), trs(0, 0.64 + (tall - 0.62) / 2, 0, 0, 0, 0, 0.21, tall - 0.6, 0.19), tone);
          c.b.add(PRIM.sphere(11, 7), trs(0, tall, 0, 0, 0, 0, 0.27, 0.12, 0.24), shade(tone, 1.05));
          c.b.add(PRIM.sphere(11, 8), trs(0, tall + 0.24, 0, 0, 0, 0, 0.15, 0.18, 0.15), shade(tone, 1.1));
          surf(c, SURF.plain);
          for (const y of [0.64, 0.7]) c.b.add(PRIM.torus(0.13, 4, 12), trs(0, y, 0, Math.PI / 2, 0, 0, 0.215), STRAW_DARK);
          c.b.add(PRIM.torus(0.13, 4, 10), trs(0, tall + 0.09, 0, Math.PI / 2, 0, 0, 0.11), '#8f2a1c');
          surf(c, SURF.thatch);
          for (const q of [-1, 1]) c.b.rod(V(q * 0.14, tall - 0.08, 0), V(q * 0.5, tall - 0.2, s * 0.06), 0.075, shade(tone, 0.95), 7, 0.7);
          c.b.add(PRIM.cone(12), trs(0, tall + 0.4, 0, 0.06, 0, 0.05, 0.31, 0.17, 0.31), shade(STRAW_DARK, 1.25));
          c.b.pop();
          wisps(c, 10, x, 0.12, z, 0.33, 0.1, 0.31, 0.2);
          wisps(c, 10, x, 1.0, z, 0.24, 0.35, 0.22, 0.2);
          for (const q of [-1, 1]) wisps(c, 4, x + q * 0.5, tall - 0.2, z, 0.04, 0.05, 0.05, 0.2);
        }
      const hx = 0.13 * sx;
      const hz = (sz - 2.4) / 2;
      const mx = 0.31 * sx;
      surf(c, SURF.thatch);
      boxWalls(c.b, mx - hx, -hz, mx + hx, hz, [0, 0.8, 1.7], shade(STRAW, 0.7), 1.2, 0.1, STRAW);
      const top = 2.5;
      for (const s of [-1, 1]) {
        c.b.quad(V(mx - hx - 0.25, 1.6, s * (hz + 0.3)), V(mx + hx + 0.25, 1.6, s * (hz + 0.3)), V(mx + hx + 0.25, top, 0), V(mx - hx - 0.25, top, 0), shade(STRAW, s > 0 ? 0.95 : 0.85), true);
        c.b.tri(V(mx + s * hx, 1.7, -hz), V(mx + s * hx, 1.7, hz), V(mx + s * hx, top - 0.05, 0), shade(STRAW, 0.7));
        c.b.tri(V(mx + s * hx, 1.7, hz), V(mx + s * hx, 1.7, -hz), V(mx + s * hx, top - 0.05, 0), shade(STRAW, 0.7));
      }
      wisps(c, 40, mx, 1.7, 0, hx + 0.3, 0.7, hz + 0.3, 0.3);
    },
    true,
  );
}

/** Run a world builder whose cloth burns away while the rest only chars. */
function splitCloth(c: PropCtx, part: Kit['part'], fn: () => void): void {
  const cloth = new GeoBuilder({ extraName: 'aSurf' });
  cloth.push(c.cloth.frame);
  const own = c.cloth;
  part(PART.body, () => {
    c.cloth = cloth;
    fn();
    c.cloth = own;
  });
  if (cloth.isEmpty()) return;
  const g = cloth.build();
  const e = g.getAttribute('aSurf') as THREE.BufferAttribute | undefined;
  part(PART.skin, () => {
    own.push(own.frame.clone().invert());
    // (runs of one surface at a time: the builder carries the surface as a state)
    const n = g.getAttribute('position').count;
    for (let i = 0; i < n; ) {
      const v = e ? e.getX(i) : 0;
      let j = i;
      while (j < n && (e ? e.getX(j) : 0) === v) j += 3;
      own.extra = v;
      own.addRaw(slice(g, i, j), IDENTITY);
      i = j;
    }
    own.pop();
    own.extra = 0;
  });
  g.dispose();
}

function slice(g: THREE.BufferGeometry, from: number, to: number): THREE.BufferGeometry {
  const o = new THREE.BufferGeometry();
  for (const k of ['position', 'normal', 'color']) {
    const a = g.getAttribute(k) as THREE.BufferAttribute;
    if (a) o.setAttribute(k, new THREE.BufferAttribute((a.array as Float32Array).slice(from * 3, to * 3), 3));
  }
  return o;
}

// ── straw ───────────────────────────────────────────────────────────────────
function hay({ c, part }: Kit): void {
  const { sx, sy, sz } = c.p;
  part(PART.fixed, () => {
    surf(c, SURF.woodV);
    c.b.rod(V(0, -0.2, 0), V(0.05, sy + 0.55, 0), 0.05, ARCH.woodDark, 5);
  });
  part(
    PART.skin,
    () => {
      surf(c, SURF.thatch);
      const prof: [number, number][] = [[1.02, -0.06], [1.08, 0.18], [1.03, 0.45], [0.86, 0.68], [0.55, 0.88], [0.2, 0.99], [0.02, 1.02]];
      const g = latheGeo(prof, lowBuildDetail() ? 10 : 22);
      const P = g.getAttribute('position') as THREE.BufferAttribute;
      for (let i = 0; i < P.count; i++) {
        // lumpy: heaped by hand, not turned on a lathe
        const a = Math.atan2(P.getZ(i), P.getX(i));
        const k = 1 + 0.07 * Math.sin(a * 3 + 1) + 0.05 * Math.sin(a * 7 + P.getY(i) * 9);
        P.setX(i, P.getX(i) * k);
        P.setZ(i, P.getZ(i) * k);
      }
      // (round, though the lathe gave it facets)
      const N = g.getAttribute('normal') as THREE.BufferAttribute;
      for (let i = 0; i < P.count; i++) {
        TMP3.set(P.getX(i), Math.max(0, P.getY(i) - 0.25) * 1.5, P.getZ(i)).normalize();
        N.setXYZ(i, TMP3.x, TMP3.y, TMP3.z);
      }
      c.b.addWith(g, trs(0, 0, 0, 0, 0, 0, sx / 2, sy, sz / 2), (_x, y, _z, i) => TMP.copy(LIGHT_STRAW).lerp(DARK_STRAW, (1 - y) * 0.55 + 0.25 * ((i * 7) % 5) * 0.2));
      surf(c, SURF.plain);
      for (const [y, k] of [[0.3, 1.05], [0.62, 0.92]] as const) c.b.add(PRIM.torus(0.03, 3, 14), trs(0, sy * y, 0, Math.PI / 2, 0, 0, (sx / 2) * k * 1.02, (sz / 2) * k * 1.02, 1), STRAW_DARK);
      wisps(c, 80, 0, sy * 0.42, 0, sx / 2, sy * 0.42, sz / 2, 0.34);
      wisps(c, 26, 0, 0.04, 0, sx / 2 + 0.25, 0.02, sz / 2 + 0.25, 0.4);
    },
    true,
  );
  part(PART.wreck, () => ashes(c, sx * 0.55, sz * 0.55));
}
const TMP = new THREE.Color();
const TMP3 = new THREE.Vector3();
const LIGHT_STRAW = new THREE.Color('#d6b066');
const DARK_STRAW = new THREE.Color('#8a6a30');

/** What is left of straw: a low heap of soot with charred stalks in it. */
function ashes(c: PropCtx, rx: number, rz: number): void {
  surf(c, SURF.plain);
  c.b.add(PRIM.dome(10, 3), trs(0, -0.03, 0, 0, 0, 0, rx, 0.2, rz), '#1b1817');
  c.b.add(PRIM.dome(7, 2), trs(rx * 0.3, 0, -rz * 0.2, 0, 0.6, 0, rx * 0.5, 0.26, rz * 0.45), '#2a2624');
  for (let i = 0; i < 9; i++) {
    const a = c.rand() * 6.28;
    c.b.rod(V(Math.cos(a) * rx * 0.3, 0.05, Math.sin(a) * rz * 0.3), V(Math.cos(a) * rx * (0.8 + 0.4 * c.rand()), 0.08 + 0.25 * c.rand(), Math.sin(a) * rz), 0.03, PLANK_BURNT, 4);
  }
}

function strawMan({ c, part }: Kit): void {
  const { sy } = c.p;
  part(PART.fixed, () => {
    surf(c, SURF.woodV);
    c.b.rod(V(0, -0.3, 0), V(0, sy * 0.98, 0), 0.055, ARCH.woodDark, 5);
    c.b.rod(V(-0.62, sy * 0.72, 0), V(0.62, sy * 0.75, 0), 0.04, ARCH.woodDark, 5);
  });
  part(
    PART.skin,
    () => {
      // a stuffed body in a dead man's coat, a hat of plaited straw, a painted face
      sheaf(c, V(0, 0.38, 0), V(0, sy * 0.76, 0), 0.25);
      for (const s of [-1, 1]) sheaf(c, V(s * 0.16, sy * 0.73, 0), V(s * 0.66, sy * 0.72, 0), 0.115);
      surf(c, SURF.cloth);
      c.b.add(PRIM.cyl(8, 0.78, true), trs(0, sy * 0.53, 0, 0, 0, 0, 0.32, sy * 0.36, 0.28), mixCol('#7e3a2c', '#5b4a3a', 0.35));
      c.b.add(PRIM.cyl(8, 1.15, true), trs(0, sy * 0.35, 0, 0, 0, 0, 0.36, 0.22, 0.32), '#5a3428');
      for (const s of [-1, 1]) c.b.rod(V(s * 0.18, sy * 0.74, 0), V(s * 0.5, sy * 0.73, 0), 0.14, '#74382b', 7, 0.9);
      surf(c, SURF.thatch);
      c.b.add(PRIM.sphere(9, 7), trs(0, sy * 0.87, 0, 0, 0, 0, 0.155, 0.185, 0.155), '#d0b174');
      surf(c, SURF.plain);
      for (const s of [-1, 1]) c.b.boxAt(s * 0.06, sy * 0.885, -0.15, 0.045, 0.02, 0.02, '#1d1712');
      c.b.boxAt(0, sy * 0.835, -0.148, 0.08, 0.014, 0.02, '#6f1c14');
      surf(c, SURF.thatch);
      c.b.add(PRIM.cone(10), trs(0, sy * 0.985, 0, 0.08, 0, 0.05, 0.36, 0.2, 0.36), '#b99146');
      wisps(c, 26, 0, sy * 0.36, 0, 0.26, 0.05, 0.22, 0.3);
      for (const s of [-1, 1]) wisps(c, 12, s * 0.66, sy * 0.72, 0, 0.05, 0.1, 0.1, 0.24);
    },
    true,
  );
  part(PART.wreck, () => ashes(c, 0.5, 0.45));
}

// ── fire holders ────────────────────────────────────────────────────────────
function lantern({ c, part, t }: Kit): void {
  const r = Math.max(0.26, t.sx * 0.52);
  // it hangs from a bamboo pole stuck in the ground beside it
  const g = c.groundAt(-1.15, 0);
  part(PART.fixed, () => {
    surf(c, SURF.plain);
    const a = V(-1.15, g - 0.3, 0);
    const b = V(-0.95, r + 0.75, 0);
    const d = V(0, r + 0.62, 0);
    c.b.rod(a, b, 0.05, '#7f8a48', 6, 0.75);
    c.b.rod(b.clone().add(V(-0.12, -0.05, 0)), d, 0.03, '#8d9450', 5, 0.7);
    for (let i = 1; i < 6; i++) c.b.cylAt(-1.15 + (0.2 * i) / 6, g + ((r + 0.75 - g) * i) / 6, 0, 0.058, 0.03, '#59622f', 6);
    c.b.rod(a.clone().lerp(b, 0.72), b.clone().lerp(d, 0.55), 0.018, '#6f7a3c', 4);
  });
  part(PART.swing, () => lanternBody(c, r, false));
  part(PART.wreck, () => {
    surf(c, SURF.plain);
    // on the ground: ribs and a rag of silk
    c.b.push(trs(0, -0.02, 0, 1.3, 0.4, 0.2, 1, 0.7, 1));
    for (let i = 0; i < 6; i++) c.b.add(PRIM.torus(0.03, 3, 9), trs(0, 0, 0, 0, (i / 6) * Math.PI, 0, r * 0.95), PLANK_BURNT);
    c.b.pop();
  });
}

/** The lantern itself, its centre at the origin. */
function lanternBody(c: PropCtx, r: number, off: boolean): void {
  surf(c, SURF.plain);
  const T = new THREE.Color();
  const to = off ? c.b : c.glow;
  to.addWith(PRIM.sphere(12, 8), trs(0, 0, 0, 0, 0, 0, r, r * 1.02, r), (_x, y) => (y < -0.1 ? T.copy(MID).lerp(DIM, Math.min(1, (-0.1 - y) * 0.9)) : T.copy(LIT).lerp(DIM, Math.min(1, (y + 0.1) * 1.05))));
  for (let i = 0; i < 6; i++) c.b.add(PRIM.torus(0.014, 3, 12), trs(0, 0, 0, 0, (i / 6) * Math.PI, 0, r * 1.005, r * 1.03, r * 1.005), '#7c1d13');
  c.b.cylAt(0, r * 0.94, 0, r * 0.5, 0.09, ARCH.gold, 9);
  c.b.cylAt(0, -r * 1.06, 0, r * 0.44, 0.08, ARCH.gold, 9);
  c.b.rod(V(0, r, 0), V(0, r + 0.62, 0), 0.012, ARCH.woodDark, 3);
  c.b.add(PRIM.coneOpen(6), trs(0, -r * 1.1 - 0.22, 0, 0, 0, 0, r * 0.22, 0.4, r * 0.22), '#b8281c');
}
const LIT = new THREE.Color('#ffb868');
const MID = new THREE.Color('#ff7434');
const DIM = new THREE.Color('#b02c14');

function brazier({ c, part }: Kit): void {
  part(PART.body, () => buildBrazierStand(c));
}

// ── jars ────────────────────────────────────────────────────────────────────
function jar(kit: Kit, oil: boolean): void {
  const { c, part } = kit;
  const r = Math.min(c.p.sx, c.p.sz) / 2;
  const h = c.p.sy;
  const clay = oil ? '#4b2f22' : '#6c7466';
  const prof: [number, number][] = oil
    ? [[0.02, 0], [0.62, 0.0], [0.9, 0.25], [1.0, 0.5], [0.86, 0.74], [0.5, 0.88], [0.46, 0.94], [0.56, 1.0]]
    : [[0.02, 0], [0.66, 0.0], [0.92, 0.3], [1.0, 0.62], [0.96, 0.86], [1.04, 0.95], [1.04, 1.0], [0.92, 1.0], [0.88, 0.9]];
  part(PART.whole, () => {
    surf(c, SURF.lacquer);
    c.b.addWith(smooth(prof), trs(0, 0, 0, 0, 0, 0, r, h, r), (_x, y) => TMP.set(clay).multiplyScalar(0.62 + 0.55 * y));
    if (oil) {
      // sealed with red paper and a cord, 油 on its belly
      surf(c, SURF.cloth);
      c.b.add(PRIM.dome(9, 3), trs(0, h * 0.985, 0, 0, 0, 0, r * 0.62, 0.09, r * 0.62), '#a3271a');
      c.b.add(PRIM.cyl(9, 0.86, true), trs(0, h * 0.95, 0, 0, 0, 0, r * 0.68, 0.12, r * 0.68), '#8a1f15');
      surf(c, SURF.plain);
      c.b.add(PRIM.torus(0.07, 3, 10), trs(0, h * 0.955, 0, Math.PI / 2, 0, 0, r * 0.6), ARCH.rope);
      c.b.boxAt(0, h * 0.5, -r * 0.985, r * 0.62, r * 0.62, 0.03, '#a3271a');
      c.b.boxAt(0, h * 0.5, -r * 1.0, r * 0.36, r * 0.05, 0.03, ARCH.gold);
      c.b.boxAt(0, h * 0.5, -r * 1.0, r * 0.05, r * 0.4, 0.03, ARCH.gold);
    } else {
      c.b.add(PRIM.torus(0.05, 4, 16), trs(0, h * 0.62, 0, Math.PI / 2, 0, 0, r * 1.0), shade(clay, 0.8));
      c.b.add(PRIM.torus(0.04, 4, 16), trs(0, h * 0.34, 0, Math.PI / 2, 0, 0, r * 0.95), shade(clay, 0.75));
      surf(c, SURF.glazed);
      c.b.add(PRIM.cyl(12), trs(0, h * 0.88, 0, 0, 0, 0, r * 0.88, 0.02, r * 0.88), '#29586a');
    }
  });
  part(PART.wreck, () => {
    // shards standing around their own foot, and what was in it on the ground
    const g = smooth(prof);
    const P = g.getAttribute('position') as THREE.BufferAttribute;
    surf(c, SURF.lacquer);
    c.b.addWith(clip(g, P, 0.3), trs(0, 0, 0, 0, 0, 0, r, h, r), () => TMP.set(clay).multiplyScalar(0.7));
    for (let i = 0; i < 9; i++) {
      const a = (i / 9) * 6.28 + c.rand();
      const d = r * (1.1 + 1.6 * c.rand());
      const s = r * (0.3 + 0.35 * c.rand());
      const x = Math.cos(a) * d;
      const z = Math.sin(a) * d;
      const y = c.groundAt(x, z);
      c.b.push(trs(x, y + 0.04, z, (c.rand() - 0.5) * 1.2, a, (c.rand() - 0.5) * 1.2, s));
      c.b.quad(V(-1, 0, -0.7), V(0.7, 0.16, -0.9), V(1, 0.1, 0.6), V(-0.5, 0.2, 0.9), shade(clay, 0.7 + 0.5 * c.rand()), true);
      c.b.pop();
    }
    puddle(c, oil ? 3.6 : 3.2, oil ? '#0c0906' : '#26302c');
  });
}
const smooth = (prof: [number, number][]): THREE.BufferGeometry => {
  const g = new THREE.LatheGeometry(prof.map(([x, y]) => new THREE.Vector2(x, y)), lowBuildDetail() ? 9 : 16);
  const n = g.toNonIndexed();
  n.deleteAttribute('uv');
  g.dispose();
  return n;
};
/** Only the triangles below a jagged height. */
function clip(g: THREE.BufferGeometry, P: THREE.BufferAttribute, y: number): THREE.BufferGeometry {
  const N = g.getAttribute('normal') as THREE.BufferAttribute;
  const pos: number[] = [];
  const nrm: number[] = [];
  for (let i = 0; i < P.count; i += 3) {
    const a = Math.atan2(P.getZ(i), P.getX(i));
    if (Math.max(P.getY(i), P.getY(i + 1), P.getY(i + 2)) > y + 0.25 * Math.sin(a * 5)) continue;
    for (let k = i; k < i + 3; k++) {
      pos.push(P.getX(k), P.getY(k), P.getZ(k));
      nrm.push(N.getX(k), N.getY(k), N.getZ(k));
    }
  }
  const o = new THREE.BufferGeometry();
  o.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  o.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
  return o;
}

/** A wet stain that follows the ground. */
function puddle(c: PropCtx, R: number, color: string): void {
  surf(c, SURF.glazed);
  const n = 18;
  const rim = (i: number, k: number): THREE.Vector3 => {
    const a = (i / n) * Math.PI * 2;
    const d = R * k * (0.82 + 0.14 * Math.sin(a * 3 + 2) + 0.1 * Math.sin(a * 5 + 1));
    const x = Math.cos(a) * d;
    const z = Math.sin(a) * d;
    return V(x, c.groundAt(x, z) + 0.05, z);
  };
  const mid = V(0, c.groundAt(0, 0) + 0.05, 0);
  for (let i = 0; i < n; i++) {
    c.b.tri(mid, rim(i + 1, 0.5), rim(i, 0.5), color);
    c.b.quad(rim(i, 0.5), rim(i + 1, 0.5), rim(i + 1, 1), rim(i, 1), color);
  }
}

// ── camp ────────────────────────────────────────────────────────────────────
function crate({ c, part }: Kit): void {
  const { sx, sy, sz } = c.p;
  part(PART.whole, () => buildCrateStack(c));
  part(PART.wreck, () => {
    surf(c, SURF.planks);
    for (let i = 0; i < 16; i++) {
      const a = c.rand() * 6.28;
      const l = 0.5 + c.rand() * sx * 0.4;
      c.b.add(PRIM.box(), trs((c.rand() - 0.5) * sx, 0.06 + 0.3 * c.rand() * sy, (c.rand() - 0.5) * sz, (c.rand() - 0.5) * 0.9, a, (c.rand() - 0.5) * 0.7, l, 0.05, 0.2), mixCol(PLANK_BURNT, ARCH.woodDark, c.rand()));
    }
    ashes(c, sx * 0.45, sz * 0.45);
  });
}

function tent({ c, part }: Kit): void {
  const { sx, sy, sz } = c.p;
  const hx = sx / 2;
  const hz = sz / 2;
  // the frame that is left standing when the cloth has gone
  part(PART.fixed, () => {
    surf(c, SURF.woodV);
    for (const s of [-1, 1]) {
      for (const q of [-1, 1]) c.b.rod(V(s * (hx - 0.12), 0, q * (hz - 0.1)), V(s * (hx - 0.12), sy - 0.06, -q * 0.12), 0.045, ARCH.woodDark, 5);
    }
    c.b.rod(V(-hx, sy - 0.12, 0), V(hx, sy - 0.12, 0), 0.05, ARCH.woodDark, 5);
    for (const q of [-1, 1]) c.b.rod(V(-hx + 0.1, sy * 0.5, q * hz * 0.52), V(hx - 0.1, sy * 0.5, q * hz * 0.52), 0.03, ARCH.woodDark, 4);
    // the bed and the chest somebody left inside
    surf(c, SURF.planks);
    boxMM(c.b, -hx * 0.7, 0, hz * 0.05, hx * 0.1, 0.32, hz * 0.55, '#5a3d26');
    boxMM(c.b, hx * 0.35, 0, -hz * 0.1, hx * 0.7, 0.45, hz * 0.4, '#6e2a1c');
  });
  part(PART.skin, () => buildTent(c));
}

function banner({ c, part }: Kit): void {
  part(PART.fixed, () => buildBannerPole(c));
}

function gong({ c, part }: Kit): void {
  const { sx, sy, sz } = c.p;
  const r = Math.min(sx * 0.36, sy * 0.32);
  part(PART.fixed, () => {
    for (const s of [-1, 1]) {
      pillar(c.b, s * sx * 0.46, 0, 0, 0.07, sy, ARCH.lacquer);
      surf(c, SURF.lacquer);
      boxMM(c.b, s * sx * 0.46 - 0.09, 0, -sz * 0.6, s * sx * 0.46 + 0.09, 0.12, sz * 0.6, ARCH.lacquerDeep);
    }
    paintedBeam(c.b, -sx * 0.6, sx * 0.6, sy - 0.14, sy + 0.06, -0.07, 0.07, 1.1);
    surf(c, SURF.plain);
    for (const s of [-1, 1]) c.b.add(PRIM.cone(5), trs(s * sx * 0.62, sy + 0.05, 0, 0, 0, -s * 1.2, 0.09, 0.3, 0.09), ARCH.gold);
    // the beater leans on the post
    c.b.rod(V(sx * 0.46 - 0.15, 0.1, -0.2), V(sx * 0.46 - 0.05, 1.0, -0.12), 0.022, ARCH.wood, 5);
    c.b.add(PRIM.sphere(7, 5), trs(sx * 0.46 - 0.04, 1.05, -0.11, 0, 0, 0, 0.085), '#b23a24');
  });
  part(PART.swing, () => {
    const y = sy - 0.24 - r;
    surf(c, SURF.plain);
    for (const s of [-1, 1]) c.b.rod(V(s * r * 0.5, sy - 0.12, 0), V(s * r * 0.55, y + r * 0.8, 0), 0.014, ARCH.rope, 4);
    surf(c, SURF.bronze);
    const face: [number, number][] = [[0.0, 0.1], [0.26, 0.1], [0.3, 0.05], [0.84, 0.03], [0.98, -0.02], [1.0, -0.16], [0.94, -0.17], [0.9, -0.06], [0.0, 0.0]];
    c.b.addWith(smooth(face), trs(0, y, 0, -Math.PI / 2, 0, 0, r), (x, _y, z) => TMP.set('#c08a3a').multiplyScalar(0.72 + 0.5 * Math.min(1, Math.hypot(x, z)) * (0.8 + 0.2 * Math.sin(Math.hypot(x, z) * 40))));
  });
}

/** 祭坛: three steps of stone, a great drum on its stand, incense, and the flags of the four winds. */
function altar({ c, part }: Kit): void {
  const { sx, sy, sz } = c.p;
  part(PART.fixed, () => {
    surf(c, SURF.stone);
    for (let i = 0; i < 3; i++) {
      const k = 1.12 - i * 0.06;
      const y0 = i === 0 ? -0.35 : (sy * i) / 3;
      boxWalls(c.b, (-sx / 2) * k, (-sz / 2) * k, (sx / 2) * k, (sz / 2) * k, [y0, (sy * (i + 1)) / 3], shade(ARCH.stone, 0.82), 1.4, 0.1, ARCH.stoneLight);
      surf(c, SURF.paving);
      floorFace(c.b, (-sx / 2) * k, (-sz / 2) * k, (sx / 2) * k, (sz / 2) * k, (sy * (i + 1)) / 3, ARCH.stoneLight, 1.2);
      surf(c, SURF.stone);
    }
    // the eight trigrams cut round the middle, painted red
    surf(c, SURF.plain);
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      for (let l = 0; l < 3; l++) {
        const d = 1.22 + l * 0.13;
        const open = ((i * 5 + l * 3) & 2) !== 0;
        for (const s of open ? [-1, 1] : [0]) c.b.add(PRIM.box(), trs(Math.cos(a) * d - Math.sin(a) * s * 0.15, sy + 0.006, Math.sin(a) * d + Math.cos(a) * s * 0.15, 0, -a, 0, 0.07, 0.012, open ? 0.2 : 0.5), '#8f2a1c');
      }
    }
    c.b.add(PRIM.torus(0.02, 3, 28), trs(0, sy + 0.005, 0, Math.PI / 2, 0, 0, 1.08), '#8f2a1c');
    // incense
    surf(c, SURF.bronze);
    const iz = -sz * 0.36;
    c.b.add(PRIM.cylSmooth(9, 1.25), trs(0, sy + 0.32, iz, 0, 0, 0, 0.17, 0.24, 0.17), ARCH.bronze);
    for (let i = 0; i < 3; i++) c.b.rod(V(Math.cos(i * 2.1) * 0.13, sy, iz + Math.sin(i * 2.1) * 0.13), V(Math.cos(i * 2.1) * 0.12, sy + 0.22, iz + Math.sin(i * 2.1) * 0.12), 0.03, ARCH.bronze, 5);
    surf(c, SURF.plain);
    for (let i = 0; i < 3; i++) {
      c.b.rod(V((i - 1) * 0.06, sy + 0.4, iz), V((i - 1) * 0.08, sy + 0.72, iz), 0.008, '#8a3a26', 3);
      c.glow.add(PRIM.octa(), trs((i - 1) * 0.08, sy + 0.73, iz, 0, 0, 0, 0.018), '#ff6a20');
    }
    // the drum's stand: two crossed frames
    surf(c, SURF.lacquer);
    for (const s of [-1, 1]) {
      c.b.rod(V(s * 0.5, sy, 0.62), V(s * 0.38, sy + 1.02, -0.1), 0.05, ARCH.lacquerDeep, 6);
      c.b.rod(V(s * 0.5, sy, -0.52), V(s * 0.38, sy + 1.02, 0.2), 0.05, ARCH.lacquerDeep, 6);
      c.b.rod(V(s * 0.47, sy + 0.26, 0.46), V(s * 0.47, sy + 0.26, -0.4), 0.035, ARCH.lacquerDeep, 6);
    }
    c.b.rod(V(-0.45, sy + 0.55, 0.28), V(0.45, sy + 0.55, 0.28), 0.035, ARCH.lacquerDeep, 6);
    // four winds, four flags: poles at the corners
    surf(c, SURF.woodV);
    for (const x of [-1, 1]) for (const z of [-1, 1]) c.b.rod(V(x * sx * 0.47, 0, z * sz * 0.47), V(x * sx * 0.47, sy + 2.5, z * sz * 0.47), 0.035, ARCH.woodDark, 5);
  });
  part(PART.swing, () => drum(c, 0, sy + 1.12, 0.05, 0.62));
}

/** A great war drum lying on its side, its skin toward −Z. */
function drum(c: PropCtx, x: number, y: number, z: number, r: number): void {
  surf(c, SURF.lacquer);
  const body: [number, number][] = [[0.86, -0.62], [1.02, -0.3], [1.06, 0], [1.02, 0.3], [0.86, 0.62]];
  c.b.add(smooth(body), trs(x, y, z, -Math.PI / 2, 0, 0, r), '#9c2417');
  surf(c, SURF.plain);
  for (const s of [-1, 1]) {
    c.b.addWith(PRIM.cyl(18), trs(x, y, z + s * r * 0.63, Math.PI / 2, 0, 0, r * 0.87, 0.02, r * 0.87), (px, _y, pz) => TMP.set('#dcc79c').multiplyScalar(Math.hypot(px, pz) < 0.4 ? 0.78 : 1));
    c.b.add(PRIM.torus(0.05, 4, 20), trs(x, y, z + s * r * 0.6, 0, 0, 0, r * 0.88), ARCH.gold);
    if (!lowBuildDetail())
      for (let i = 0; i < 16; i++) {
        const a = (i / 16) * Math.PI * 2;
        c.b.add(PRIM.octa(), trs(x + Math.cos(a) * r * 0.93, y + Math.sin(a) * r * 0.93, z + s * r * 0.54, 0, 0, 0, 0.03), ARCH.goldDark);
      }
  }
}

function qin({ c, part }: Kit): void {
  const { sx, sy } = c.p;
  const L = Math.max(1.1, sx);
  const top = Math.min(0.62, sy);
  part(PART.whole, () => {
    surf(c, SURF.lacquer);
    // a low table with curled ends
    boxMM(c.b, -L / 2, top - 0.1, -0.24, L / 2, top - 0.05, 0.24, '#3c2417');
    for (const s of [-1, 1]) {
      c.b.rod(V(s * (L / 2 - 0.12), 0, -0.18), V(s * (L / 2 - 0.12), top - 0.1, -0.18), 0.03, '#3c2417', 6);
      c.b.rod(V(s * (L / 2 - 0.12), 0, 0.18), V(s * (L / 2 - 0.12), top - 0.1, 0.18), 0.03, '#3c2417', 6);
      c.b.rod(V(s * L * 0.5, top - 0.075, -0.24), V(s * L * 0.5, top - 0.075, 0.24), 0.04, '#4a2c1c', 6);
    }
    // the qin: a long lacquered body, seven strings, thirteen mother-of-pearl marks
    c.b.push(trs(0, top, 0));
    const w = 0.105;
    c.b.quad(V(-L * 0.44, 0.045, w), V(L * 0.44, 0.03, w * 0.8), V(L * 0.44, 0.03, -w * 0.8), V(-L * 0.44, 0.045, -w), '#6b2316');
    boxMM(c.b, -L * 0.44, -0.04, -w, L * 0.44, 0.028, w, '#3d1a10');
    surf(c, SURF.plain);
    for (let i = 0; i < 7; i++) c.b.boxAt(0, 0.055, -0.066 + i * 0.022, L * 0.84, 0.003, 0.003, '#e9dfc4');
    for (let i = 0; i < 13; i++) c.b.boxAt(-L * 0.4 + (L * 0.8 * (i + 0.5)) / 13, 0.046, -w * 0.82, 0.014, 0.006, 0.014, '#efe8d6');
    c.b.boxAt(L * 0.4, 0.05, 0, 0.02, 0.02, 0.17, '#1d120c');
    c.b.pop();
    surf(c, SURF.cloth);
    c.b.add(PRIM.cyl(12), trs(0, 0.06, 0.62, 0, 0, 0, 0.32, 0.12, 0.32), '#7a2a20');
  });
  part(PART.wreck, () => {
    surf(c, SURF.planks);
    for (let i = 0; i < 7; i++) c.b.add(PRIM.box(), trs((c.rand() - 0.5) * L, 0.06, (c.rand() - 0.5) * 0.6, 0, c.rand() * 3, (c.rand() - 0.5) * 0.4, 0.5, 0.04, 0.12), i % 2 ? '#6b2316' : '#3c2417');
  });
}

function gate({ c, part }: Kit): void {
  const { sx, sy, sz } = c.p;
  const w = sx - 0.6;
  part(PART.fixed, () => {
    for (const s of [-1, 1]) pillar(c.b, s * (sx / 2 - 0.15), 0, 0, 0.2, sy + 0.3);
    paintedBeam(c.b, -sx / 2, sx / 2, sy - 0.05, sy + 0.4, -0.22, 0.22, 2.2);
    surf(c, SURF.stone);
    boxMM(c.b, -w / 2, -0.2, -sz * 0.7, w / 2, 0.06, sz * 0.7, ARCH.stoneDark);
  });
  for (const s of [-1, 1] as const)
    part(s < 0 ? PART.leafL : PART.leafR, () => {
      surf(c, SURF.lacquer);
      const x0 = s < 0 ? -w / 2 : 0.02;
      const x1 = s < 0 ? -0.02 : w / 2;
      boxMM(c.b, x0, 0.08, -0.08, x1, sy - 0.08, 0.08, '#7c1f16');
      surf(c, SURF.bronze);
      for (const y of [0.35, sy * 0.5, sy - 0.4]) boxMM(c.b, x0, y - 0.07, -0.1, x1, y + 0.07, 0.1, '#5d5136');
      surf(c, SURF.plain);
      const nx = lowBuildDetail() ? 2 : 4;
      const ny = lowBuildDetail() ? 3 : 6;
      for (let i = 0; i < nx; i++)
        for (let j = 0; j < ny; j++)
          for (const f of [-1, 1]) c.b.add(PRIM.coneOpen(6), trs(x0 + ((i + 0.5) * (x1 - x0)) / nx, 0.5 + ((j + 0.5) * (sy - 0.9)) / ny, f * 0.12, f * (Math.PI / 2), 0, 0, 0.09, 0.09, 0.09), ARCH.gold);
      for (const f of [-1, 1]) c.b.add(PRIM.torus(0.2, 4, 10), trs(s * 0.32, sy * 0.42, f * 0.15, 0, 0, 0, 0.13), ARCH.goldDark);
    });
}

// ── crossings ───────────────────────────────────────────────────────────────
/** 索桥: planks on two carrying ropes, two hand ropes, a stout post at each corner. */
function ropeBridge({ c, part, t }: Kit): void {
  const { sx, sy, sz } = c.p;
  const hx = sx / 2;
  const hz = sz / 2;
  part(PART.fixed, () => {
    surf(c, SURF.woodV);
    for (const s of [-1, 1])
      for (const q of [-1, 1]) {
        c.b.rod(V(s * (hx - 0.25), -1.6, q * (hz + 0.02)), V(s * (hx - 0.1), 1.75, q * (hz + 0.02)), 0.17, ARCH.woodDark, 8, 0.85);
        surf(c, SURF.plain);
        c.b.cylAt(s * (hx - 0.13), 0.96, q * (hz + 0.02), 0.2, 0.2, ARCH.rope, 9);
        c.b.cylAt(s * (hx - 0.17), -0.12, q * (hz + 0.02), 0.22, 0.2, ARCH.rope, 9);
        // the ropes run on, down to a stake in the bank
        c.b.rod(V(s * (hx - 0.1), 1.05, q * (hz + 0.02)), V(s * (hx + 2.4), c.groundAt(s * (hx + 2.4), q * (hz + 0.5)), q * (hz + 0.5)), 0.04, ARCH.rope, 5);
        surf(c, SURF.woodV);
        c.b.cylAt(s * (hx + 2.4), c.groundAt(s * (hx + 2.4), q * (hz + 0.5)) - 0.3, q * (hz + 0.5), 0.09, 0.62, ARCH.woodDark, 6);
      }
    // the piers under it (they are there to be hidden behind)
    for (const lx of bridgePiers({ type: 'bridge', variant: 1, x: t.x, y: t.y, z: t.z, rot: t.rot, sx, sy, sz })) {
      for (const q of [-1, 0, 1]) c.b.rod(V(lx + q * 0.2, -sy, q * (hz - 0.45)), V(lx, -0.52, q * (hz - 0.45)), 0.13, ARCH.woodDark, 6);
      surf(c, SURF.planks);
      c.b.boxAt(lx, -0.62, 0, 0.3, 0.2, sz, ARCH.woodDark);
      surf(c, SURF.woodV);
    }
  });
  part(PART.body, () => {
    surf(c, SURF.planks, Math.PI / 2);
    const n = Math.max(4, Math.round(sx / 0.42));
    for (let i = 0; i < n; i++) {
      const x = -hx + ((i + 0.5) * sx) / n;
      const wide = sz * (0.94 + 0.08 * c.rand());
      c.b.add(PRIM.box(), trs(x, -0.055, (c.rand() - 0.5) * 0.1, (c.rand() - 0.5) * 0.03, (c.rand() - 0.5) * 0.06, (c.rand() - 0.5) * 0.04, sx / n - 0.06, 0.08, wide), jitter(c, i % 9 === 4 ? ARCH.wood : ARCH.woodLight, 0.18));
    }
    surf(c, SURF.plain);
    const seg = Math.max(6, Math.round(sx / 2.2));
    const sag = (x: number): number => 1.0 - 0.28 * (1 - (x / hx) ** 2) * Math.min(1, sx / 20);
    for (const q of [-1, 1]) {
      const z = q * (hz - 0.06);
      for (let i = 0; i < seg; i++) {
        const x0 = -hx + (i * sx) / seg;
        const x1 = -hx + ((i + 1) * sx) / seg;
        c.b.rod(V(x0, sag(x0), z), V(x1, sag(x1), z), 0.042, ARCH.rope, 6);
        c.b.rod(V(x0, -0.14, z * 0.86), V(x1, -0.14, z * 0.86), 0.055, shade(ARCH.rope, 0.8), 5);
        // lashings from the hand rope to the planks, crossed
        c.b.rod(V(x0, sag(x0), z), V((x0 + x1) / 2, -0.06, z), 0.017, ARCH.rope, 4);
        c.b.rod(V(x1, sag(x1), z), V((x0 + x1) / 2, -0.06, z), 0.017, ARCH.rope, 4);
      }
    }
  });
}

function dam({ c, part }: Kit): void {
  const { sx, sy, sz } = c.p;
  const hx = sx / 2;
  const hz = sz / 2;
  part(PART.fixed, () => {
    surf(c, SURF.woodV);
    for (let x = -hx + 0.4; x <= hx; x += 2.4) for (const q of [-1, 1]) c.b.rod(V(x, -0.6, q * hz), V(x, sy + 0.4, q * (hz - 0.25)), 0.16, ARCH.woodDark, 7);
  });
  part(PART.whole, () => {
    surf(c, SURF.planks);
    const n = Math.max(3, Math.round(sy / 0.42));
    for (let i = 0; i < n; i++) {
      const y = ((i + 0.5) * sy) / n;
      for (const q of [-1, 1]) c.b.rod(V(-hx, y, q * (hz - 0.24)), V(hx, y, q * (hz - 0.24)), (sy / n) * 0.52, jitter(c, ARCH.wood, 0.14), 7);
    }
    surf(c, SURF.plain);
    floorFace(c.b, -hx, -hz + 0.2, hx, hz - 0.2, sy - 0.06, ARCH.earth, 1.4, true, 0.12);
    for (let i = 0; i < sx; i++) c.b.add(PRIM.sphere(6, 4), trs(-hx + 0.5 + i, sy + 0.06, (c.rand() - 0.5) * sz * 0.5, 0, c.rand() * 3, 0, 0.5, 0.2, 0.3), jitter(c, '#a58f66', 0.12));
  });
  part(PART.wreck, () => {
    surf(c, SURF.planks);
    for (let i = 0; i < 10; i++) c.b.add(PRIM.cyl(7), trs((c.rand() - 0.5) * sx, 0.2 + c.rand() * 0.5, (c.rand() - 0.5) * sz * 2, 0.3 * c.rand(), c.rand() * 3, Math.PI / 2 + (c.rand() - 0.5) * 0.6, 0.2, 2.6, 0.2), jitter(c, ARCH.wood, 0.2));
  });
}

const BUILD: Record<MapThing['type'], (k: Kit) => void> = {
  boat, strawBoat, strawMan, hay, lantern, brazier,
  waterJar: (k) => jar(k, false),
  oilJar: (k) => jar(k, true),
  crate, tent, banner, ropeBridge, gong, altar, qin, gate, dam,
  chain: () => {}, // drawn by ChainField
};
