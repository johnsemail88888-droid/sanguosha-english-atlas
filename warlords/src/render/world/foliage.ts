// Painted plants: unit geometries (canopy diameter 1 in x / z, height 1) for
// the foliage material (core/foliageMaterial.ts) — a solid trunk with its
// boughs, and large leaf cards grouped in clumps the way a landscape painter
// builds a crown: separate masses with sky and branches between them, each
// dark at its heart. Every species has a near model of 200–450 triangles and
// a far one of a few dozen with the same masses in the same paint.
import * as THREE from 'three';
import { FOLIAGE_ATLAS_SIZE, FOLIAGE_CELLS, type FoliageCellName } from '../core/foliageAtlas';
import { col, shade, type ColorLike } from '../core/geo';
import { makeRand } from '../core/noise';

const V = (x: number, y: number, z: number): THREE.Vector3 => new THREE.Vector3(x, y, z);

interface CardOptions {
  cell: FoliageCellName;
  /** half width (units of the canopy diameter); the height follows the cell's proportions unless given */
  half: number;
  halfH?: number;
  /** in-plane turn (radians) */
  roll?: number;
  mirror?: boolean;
  /** 1 faces the eye, 0 only turns about the vertical */
  tip?: number;
  /** occlusion (1 open … 0.4 deep inside) and warmth shift of the paint */
  ao: number;
  warm?: number;
  /** hanging curtain: anchored at its top edge, swings by the hem */
  hang?: boolean;
  /** undergrowth: stays green whatever colour the tree is in */
  under?: boolean;
}

/** Collects trunk tubes and leaf cards into one indexed geometry. */
export class PlantBuilder {
  private pos: number[] = [];
  private nrm: number[] = [];
  private uv: number[] = [];
  private clr: number[] = [];
  private card: number[] = [];
  private idx: number[] = [];
  private phase = 0;

  /** height / width of the plants this geometry is stretched to: keeps round things round */
  constructor(readonly aspect: number) {}

  get triangles(): number {
    return this.idx.length / 3;
  }

  private vert(p: THREE.Vector3, n: THREE.Vector3, u: number, v: number, r: number, g: number, b: number, c: readonly [number, number, number, number]): number {
    this.pos.push(p.x, p.y, p.z);
    this.nrm.push(n.x, n.y, n.z);
    this.uv.push(u, v);
    this.clr.push(r, g, b);
    this.card.push(...c);
    return this.pos.length / 3 - 1;
  }

  /**
   * A tapered tube through `pts` (x / z in widths, y in heights), radii in widths.
   * `flare` widens the first ring into root toes.
   */
  tube(pts: readonly THREE.Vector3[], radii: readonly number[], sides: number, color: ColorLike, cell: FoliageCellName, vRepeat = 1, flare = 0): void {
    const c = FOLIAGE_CELLS[cell];
    const N = FOLIAGE_ATLAS_SIZE;
    const base = col(color);
    const rings: number[][] = [];
    for (let i = 0; i < pts.length; i++) {
      const a = pts[Math.max(0, i - 1)];
      const b = pts[Math.min(pts.length - 1, i + 1)];
      const dir = V(b.x - a.x, (b.y - a.y) * this.aspect, b.z - a.z).normalize();
      const sideA = Math.abs(dir.y) > 0.95 ? V(1, 0, 0) : V(0, 1, 0);
      const x = sideA.clone().addScaledVector(dir, -sideA.dot(dir)).normalize();
      const z = new THREE.Vector3().crossVectors(x, dir);
      const t = i / (pts.length - 1);
      const ring: number[] = [];
      for (let s = 0; s <= sides; s++) {
        const an = (s / sides) * Math.PI * 2;
        const toe = i === 0 ? 1 + flare * (0.6 + 0.4 * Math.cos(an * 3 + 0.7)) : 1;
        const o = x.clone().multiplyScalar(Math.cos(an)).addScaledVector(z, Math.sin(an));
        const p = pts[i].clone().add(V(o.x * radii[i] * toe, (o.y * radii[i]) / this.aspect, o.z * radii[i] * toe));
        // the image runs once round and back, so it meets itself without a seam
        const uu = Math.abs((s / sides) * 2 - 1);
        const vv = (t * vRepeat) % 1.0001;
        const k = 0.72 + 0.28 * Math.min(1, t * 1.6);
        ring.push(this.vert(p, V(o.x, o.y / this.aspect, o.z).normalize(), (c.x + 3 + uu * (c.w - 6)) / N, (c.y + 3 + vv * (c.h - 6)) / N, base.r * k, base.g * k, base.b * k, [0, 0, -1, 0]));
      }
      rings.push(ring);
    }
    for (let i = 0; i < rings.length - 1; i++) {
      for (let s = 0; s < sides; s++) {
        const a = rings[i][s];
        const b = rings[i][s + 1];
        const d = rings[i + 1][s];
        const e = rings[i + 1][s + 1];
        this.idx.push(a, d, b, b, d, e);
      }
    }
  }

  /** One leaf card centred on `at`, shaded with normal `n`. */
  leaves(at: THREE.Vector3, n: THREE.Vector3, o: CardOptions): void {
    const c = FOLIAGE_CELLS[o.cell];
    const N = FOLIAGE_ATLAS_SIZE;
    const hw = o.half;
    const hh = o.halfH ?? (o.half * c.h) / c.w;
    const roll = o.roll ?? 0;
    this.phase = (this.phase + 0.37) % 1;
    const w = this.phase * 0.98 + (o.hang ? 1 : o.under ? 2 : 0);
    // normals live in the stretched space of the instance: hand them over as if the plant were round
    const nn = V(n.x, n.y * this.aspect, n.z).normalize();
    const corners: number[] = [];
    for (const [sx, sy] of [
      [-1, -1],
      [1, -1],
      [1, 1],
      [-1, 1],
    ]) {
      const lx = sx * hw;
      const ly = o.hang ? (sy - 1) * hh : sy * hh;
      const x = lx * Math.cos(roll) - ly * Math.sin(roll);
      const y = lx * Math.sin(roll) + ly * Math.cos(roll);
      const u = (c.x + (o.mirror ? (1 - sx) / 2 : (1 + sx) / 2) * c.w) / N;
      const v = (c.y + ((1 + sy) / 2) * c.h) / N;
      // the lower half of a card lies under the leaves above it
      const ao = o.ao * (sy < 0 && !o.hang ? 0.86 : 1);
      corners.push(this.vert(at, nn, u, v, ao, o.warm ?? 0, (o.mirror ? (1 - sx) / 2 : (1 + sx) / 2) + (1 + sy), [x, y, o.tip ?? 1, w]));
    }
    const [a, b, d, e] = corners;
    this.idx.push(a, b, d, a, d, e);
  }

  build(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nrm, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.clr, 3));
    g.setAttribute('aCard', new THREE.Float32BufferAttribute(this.card, 4));
    g.setIndex(this.idx);
    // bounds with every card at its widest
    const bb = new THREE.Box3();
    const p = new THREE.Vector3();
    for (let i = 0; i < this.pos.length / 3; i++) {
      const r = Math.hypot(this.card[i * 4], this.card[i * 4 + 1]);
      p.set(this.pos[i * 3], this.pos[i * 3 + 1], this.pos[i * 3 + 2]);
      bb.expandByPoint(p.clone().addScalar(r));
      bb.expandByPoint(p.addScalar(-r));
    }
    g.boundingBox = bb;
    g.boundingSphere = bb.getBoundingSphere(new THREE.Sphere());
    return g;
  }
}

/** One mass of leaves in a crown: centre (x, z in widths; y in heights) and radius in widths. */
interface Clump {
  x: number;
  y: number;
  z: number;
  r: number;
}

/** Canopy normal and depth: blends the clump's own round with the whole crown's. */
function crownNormal(p: THREE.Vector3, c: Clump, mid: THREE.Vector3, aspect: number): THREE.Vector3 {
  const own = V((p.x - c.x) / c.r, ((p.y - c.y) * aspect) / c.r, (p.z - c.z) / c.r);
  const all = V(p.x - mid.x, (p.y - mid.y) * aspect, p.z - mid.z).multiplyScalar(2);
  return own.multiplyScalar(0.75).add(all).add(V(0, 0.25, 0)).normalize();
}

function clumpCards(b: PlantBuilder, c: Clump, mid: THREE.Vector3, rand: () => number, n: number, cells: readonly FoliageCellName[], lowest: number): void {
  const a = b.aspect;
  // the clump's dark heart
  b.leaves(V(c.x, c.y - (c.r * 0.1) / a, c.z), crownNormal(V(c.x, c.y + 0.02, c.z), c, mid, a), { cell: cells[0], half: c.r * 0.86, halfH: c.r * 0.6, roll: (rand() - 0.5) * 0.5, ao: 0.5, warm: -0.35 });
  for (let i = 0; i < n; i++) {
    const t = (i + 0.5) / n;
    const an = i * 2.39996 + c.x * 9 + c.z * 5;
    // a level cushion: a ring of boughs reaching out, the last ones piled on top
    const out = c.r * 0.72 * Math.sqrt(1 - t * 0.85);
    const p = V(c.x + Math.cos(an) * out, c.y + (c.r * (-0.12 + 0.62 * t * t + (rand() - 0.5) * 0.16)) / a, c.z + Math.sin(an) * out);
    const low = Math.min(1, Math.max(0, (p.y - lowest) / (1 - lowest)));
    b.leaves(p, crownNormal(p, c, mid, a), {
      cell: cells[i % cells.length],
      half: c.r * (0.62 + rand() * 0.16),
      roll: (rand() - 0.5) * 1.2,
      mirror: rand() > 0.5,
      ao: 0.7 + 0.2 * t + 0.16 * low,
      warm: -0.14 + 0.12 * t + 0.22 * low,
    });
  }
}

const BARK = '#7d6650';

/** 槐 — also the maples and blossom trees, by tint: a spreading crown of separate leaf masses on a gnarled fork. */
export function broadleafTree(far: boolean): THREE.BufferGeometry {
  const b = new PlantBuilder(1.35);
  const rand = makeRand(31);
  // level masses in three storeys, sky between them
  const clumps: Clump[] = [
    { x: 0.34, y: 0.49, z: 0.12, r: 0.185 },
    { x: 0.17, y: 0.59, z: -0.31, r: 0.18 },
    { x: -0.24, y: 0.57, z: -0.26, r: 0.175 },
    { x: -0.35, y: 0.44, z: 0.11, r: 0.175 },
    { x: -0.04, y: 0.5, z: 0.35, r: 0.185 },
    { x: 0.23, y: 0.73, z: 0.03, r: 0.185 },
    { x: -0.17, y: 0.75, z: 0.1, r: 0.19 },
    { x: 0.05, y: 0.87, z: -0.09, r: 0.175 },
  ];
  const mid = V(0, 0.6, 0);
  const fork = V(0.035, 0.3, 0.01);
  if (!far) {
    b.tube([V(0, -0.05, 0), V(-0.025, 0.09, 0.015), V(0.02, 0.2, -0.01), fork, V(0.035, 0.37, 0.01)], [0.1, 0.084, 0.076, 0.066, 0.012], 7, BARK, 'bark', 1, 0.95);
    clumps.forEach((c, i) => {
      if (i === 5) return;
      const m = V(fork.x + (c.x - fork.x) * 0.5 + (rand() - 0.5) * 0.05, fork.y + (c.y - fork.y) * 0.38, fork.z + (c.z - fork.z) * 0.5 + (rand() - 0.5) * 0.05);
      b.tube([V(fork.x * 0.7, fork.y - 0.09, fork.z), m, V(c.x, c.y - 0.03, c.z)], [0.05, 0.027, 0.009], 4, shade(BARK, 0.85), 'bark', 0.7);
    });
    // a low bough on one side, undergrowth about the foot
    const low: Clump = { x: 0.31, y: 0.345, z: -0.19, r: 0.13 };
    b.tube([V(0, 0.17, 0), V(low.x * 0.5, 0.29, low.z * 0.5), V(low.x, low.y - 0.01, low.z)], [0.036, 0.02, 0.008], 4, shade(BARK, 0.85), 'bark', 0.7);
    clumpCards(b, low, mid, rand, 4, ['broadB', 'broadA'], 0.3);
    for (const [x, y, z, r] of [
      [0.12, 0.035, 0.08, 0.075],
      [-0.1, 0.03, -0.09, 0.07],
      [-0.07, 0.03, 0.12, 0.06],
    ])
      b.leaves(V(x, y, z), V(x * 4, 0.6, z * 4).normalize(), { cell: 'broadB', half: r, roll: rand() * 6, ao: 0.7, warm: 0, under: true });
    for (const c of clumps) clumpCards(b, c, mid, rand, 7, ['broadA', 'broadB'], 0.35);
  } else {
    b.tube([V(0, -0.05, 0), V(0.02, 0.31, 0), V(0.0, 0.62, 0)], [0.13, 0.076, 0.03], 4, BARK, 'bark');
    b.leaves(V(0, 0.6, 0), V(0, 1, 0), { cell: 'broadB', half: 0.3, ao: 0.5, warm: -0.35 });
    for (const c of clumps) {
      const low = (c.y - 0.35) / 0.65;
      b.leaves(V(c.x, c.y, c.z), crownNormal(V(c.x * 1.1, c.y + 0.05, c.z * 1.1), c, mid, b.aspect), { cell: 'broadB', half: c.r * 1.36, halfH: c.r * 1.08, roll: (rand() - 0.5) * 0.6, mirror: rand() > 0.5, ao: 0.74 + 0.22 * low, warm: -0.12 + 0.3 * low });
    }
  }
  return b.build();
}

/** 垂柳: a leaning bole, a small crown and curtains of hanging whips. */
export function willowTree(far: boolean): THREE.BufferGeometry {
  const b = new PlantBuilder(1.35);
  const rand = makeRand(77);
  const fork = V(0.07, 0.42, 0.02);
  const mid = V(0.03, 0.66, 0);
  if (!far) b.tube([V(0, -0.05, 0), V(-0.03, 0.12, 0.01), V(0.03, 0.27, -0.01), fork], [0.085, 0.07, 0.06, 0.058], 7, BARK, 'bark', 1, 0.75);
  else b.tube([V(0, -0.05, 0), V(0.02, 0.27, 0), V(0.05, 0.72, 0)], [0.095, 0.06, 0.03], 4, BARK, 'bark');
  const arms = 6;
  for (let i = 0; i < arms; i++) {
    const a = (i / arms) * Math.PI * 2 + rand() * 0.5;
    const r = 0.27 + rand() * 0.07;
    const top = V(fork.x + Math.cos(a) * r * 0.55, 0.82 + rand() * 0.08, fork.z + Math.sin(a) * r * 0.55);
    const end = V(fork.x * 0.5 + Math.cos(a) * r, 0.76 + rand() * 0.05, Math.sin(a) * r);
    if (!far) b.tube([V(fork.x * 0.9, fork.y - 0.04, fork.z), top, end], [0.04, 0.02, 0.006], 4, shade(BARK, 0.85), 'bark', 0.8);
    const c: Clump = { x: top.x, y: top.y, z: top.z, r: 0.17 };
    b.leaves(V(c.x, c.y, c.z), crownNormal(V(c.x * 1.2, c.y + 0.03, c.z * 1.2), c, mid, b.aspect), { cell: 'broadB', half: far ? 0.2 : 0.16, roll: rand() * 6, ao: 0.86, warm: 0.12 });
  }
  const curtains = far ? 9 : 24;
  for (let i = 0; i < curtains; i++) {
    const ring = i % 3 === 0 ? 0.18 : i % 3 === 1 ? 0.3 : 0.4;
    const a = i * 2.39996;
    const p = V(0.03 + Math.cos(a) * ring, 0.93 - ring * 0.38 + rand() * 0.04, Math.sin(a) * ring);
    const n = V(Math.cos(a) * (0.5 + ring), 0.42, Math.sin(a) * (0.5 + ring)).normalize();
    const hh = (0.25 + rand() * 0.07 + (0.4 - ring) * 0.1) * (far ? 1.05 : 1);
    b.leaves(p, n, { cell: i % 2 ? 'willowA' : 'willowB', half: far ? 0.2 : 0.125, halfH: hh, tip: 0.15, mirror: rand() > 0.5, ao: 0.62 + ring * 0.85, warm: -0.2 + ring * 0.9, hang: true });
  }
  return b.build();
}

/** 迎客松: a crooked red-brown bole carrying level clouds of needles, one long bough held out in welcome. */
export function welcomePine(far: boolean): THREE.BufferGeometry {
  const b = new PlantBuilder(1.6);
  const rand = makeRand(5);
  const bark = '#8a5a44';
  const spine = [V(0, -0.05, 0), V(0.05, 0.16, 0.02), V(-0.03, 0.36, -0.02), V(0.07, 0.56, 0.02), V(0.0, 0.74, 0.0), V(0.05, 0.9, 0.0)];
  const radii = [0.074, 0.055, 0.047, 0.037, 0.026, 0.012];
  if (!far) b.tube(spine, radii, 6, bark, 'bark', 1, 0.6);
  else b.tube([spine[0], spine[2], V(0.03, 0.84, 0)], [0.08, 0.048, 0.016], 4, bark, 'bark');
  // bough tips: the pads (x, y, z, half width)
  const pads: [number, number, number, number, number][] = [
    [0.36, 0.34, 0.12, 0.28, 1],
    [-0.31, 0.45, -0.1, 0.26, 2],
    [0.06, 0.48, -0.31, 0.23, 2],
    [-0.07, 0.59, 0.28, 0.24, 3],
    [0.27, 0.69, -0.06, 0.25, 3],
    [-0.2, 0.78, 0.02, 0.24, 4],
    [0.07, 0.92, 0.0, 0.22, 5],
  ];
  pads.forEach(([x, y, z, r, k], i) => {
    const from = spine[k];
    if (!far) b.tube([V(from.x, from.y - 0.02, from.z), V((from.x + x) * 0.5, (from.y + y) * 0.5 + 0.012, (from.z + z) * 0.5), V(x, y - 0.012, z)], [0.026, 0.018, 0.006], 4, shade(bark, 0.85), 'bark', 0.6);
    const up = 0.55 + 0.45 * ((y - 0.36) / 0.56);
    const cards = far ? 1 : 4;
    for (let j = 0; j < cards; j++) {
      const a = j * 1.9 + i;
      const off = far ? 0 : r * 0.34;
      const p = V(x + Math.cos(a) * off, y + (far ? 0.01 : (j - 1.5) * 0.012), z + Math.sin(a) * off);
      const n = V(Math.cos(a) * 0.45 + x * 0.6, 1, Math.sin(a) * 0.45 + z * 0.6).normalize();
      b.leaves(p, n, { cell: (i + j) % 2 ? 'pineA' : 'pineB', half: r * (far ? 1.24 : 0.8 + rand() * 0.2), tip: 0.45, mirror: rand() > 0.5, roll: (rand() - 0.5) * 0.12, ao: (far ? 0.84 : 0.68 + 0.1 * j) * (0.8 + 0.25 * up), warm: -0.2 + 0.25 * up + (far ? 0 : 0.06 * j) });
    }
  });
  return b.build();
}

/** A bamboo clump: slender jointed culms, bowed at the top under sprays of hanging blades. */
export function bambooClump(far: boolean): THREE.BufferGeometry {
  const b = new PlantBuilder(3);
  const rand = makeRand(99);
  const n = 14;
  for (let i = 0; i < n; i++) {
    const a = i * 2.39996 + rand() * 0.6;
    const r = Math.sqrt((i + 0.4) / n) * 0.3;
    const x = Math.cos(a) * r;
    const z = Math.sin(a) * r;
    const h = 0.74 + rand() * 0.24;
    const bow = 0.06 + rand() * 0.1;
    const top = V(x * 1.35 + Math.cos(a) * bow, h, z * 1.35 + Math.sin(a) * bow);
    const midP = V(x * 1.06, h * 0.55, z * 1.06);
    const tone = 0.8 + rand() * 0.35;
    const green = col('#d3d183').clone().lerp(col('#8fbb74'), rand()).multiplyScalar(tone);
    b.tube(far ? [V(x, -0.03, z), V(top.x, h * 0.9, top.z)] : [V(x, -0.03, z), midP, top], far ? [0.032, 0.012] : [0.027, 0.023, 0.005], far ? 3 : 4, green, 'culm');
    const sprays = far ? 1 + (i % 2) : i % 4 === 3 ? 2 : 3;
    for (let k = 0; k < sprays; k++) {
      const t = far ? 0.96 - k * 0.24 : sprays === 2 ? 0.7 + k * 0.24 : 0.58 + k * 0.19;
      const p = midP.clone().lerp(top, Math.max(0, (t - 0.55) / 0.45));
      const side = a + (k - 1) * 1.9;
      p.x += Math.cos(side) * 0.09;
      p.z += Math.sin(side) * 0.09;
      const hi = Math.min(1, p.y);
      b.leaves(p, V(p.x * 1.6, 0.5, p.z * 1.6).normalize(), { cell: (i + k) % 2 ? 'bambooA' : 'bambooB', half: far ? 0.3 : 0.2 + rand() * 0.05, tip: 0.5, mirror: rand() > 0.5, roll: (rand() - 0.5) * 0.4, ao: 0.62 + 0.36 * hi, warm: -0.2 + 0.4 * hi });
    }
  }
  // young shoots about the foot, blades up
  for (let i = 0; i < (far ? 3 : 6); i++) {
    const a = i * (far ? 2.1 : 1.05) + 0.4;
    b.leaves(V(Math.cos(a) * 0.27, 0.045 + rand() * 0.03, Math.sin(a) * 0.27), V(Math.cos(a) * 0.5, 0.8, Math.sin(a) * 0.5).normalize(), { cell: i % 2 ? 'bambooA' : 'bambooB', half: (far ? 0.2 : 0.15) + rand() * 0.04, roll: Math.PI + (rand() - 0.5) * 0.5, tip: 0.2, mirror: rand() > 0.5, ao: 0.66, warm: 0 });
  }
  return b.build();
}
