// Instanced vegetation and boulders. The plants are painted leaf-card trees
// (world/foliage.ts) on every tier but 极速, which keeps the flat low-poly
// ones below; the boulders here stand in until (or unless) the rock model
// loads. Each (type, style) pair is one batch for
// the whole map; unit geometry (canopy diameter 1, height 1) is scaled per
// instance to the prop's sx/sy/sz. Like the AI-art prop models, the batches are
// culled per instance every frame (view frustum ∪ sun shadow frustum, within
// the draw distance: world/propModels.ts PropCuller) — one whole-map mesh per
// style used to run the vertex shader for every tree on the map, twice with
// shadows (the procedural forests are ~230k triangles).
import * as THREE from 'three';
import type { MapProp } from '../../core/map';
import { GeoBuilder, PRIM, col, mixCol, shade, trs } from '../core/geo';
import { foliageMaterial, fullTwin, liteTwin, worldMaterial } from '../core/materials';
import { hashString, makeRand, valueNoise2 } from '../core/noise';
import { NATURE } from '../palette';
import { beyondWalls } from '../scene/rimShape';
import { paintedFoliageDepthMaterial, paintedFoliageMaterial } from '../core/foliageMaterial';
import { bambooClump, broadleafTree, welcomePine, willowTree } from './foliage';
import { InstanceBatch, PropCuller, type BatchModel, type InstanceArrays } from './propModels';

const V = (x: number, y: number, z: number): THREE.Vector3 => new THREE.Vector3(x, y, z);

/** `lo`: the far LOD (a fraction of the triangles, same silhouette), drawn beyond NATURE_LOD_DIST. */
type Style = { key: string; build: () => THREE.BufferGeometry; lo: () => THREE.BufferGeometry; foliage: boolean };

/**
 * Vegetation / rocks switch to their far LOD beyond this distance (m; scaled
 * by the tier's lodScale). The full models are 100–2 500 triangles (a bamboo
 * clump); the far ones 20–150.
 */
export const NATURE_LOD_DIST = 40;

// ── unit geometries (极速: flat facets, but the same masses and pigments) ────
/** A leaf mass: a squashed ball painted from its cool shaded foot to its gold-lit crown. */
function mass(b: GeoBuilder, prim: THREE.BufferGeometry, x: number, y: number, z: number, r: number, ry: number, turn: number, top: THREE.Color, foot: THREE.Color): void {
  b.addWith(prim, trs(x, y, z, Math.sin(turn * 7) * 0.22, turn, 0, r, ry, r), (_x, ly) => foot.clone().lerp(top, Math.min(1, Math.max(0, 0.5 + ly * 0.62))));
}

/** crown colours of the broadleaf styles: [lit top, shaded foot] */
const CROWN: readonly (readonly [string, string])[] = [
  ['#8fae4e', '#33604a'],
  ['#a3b552', '#3c6a48'],
  ['#f4c3c4', '#a8707e'],
];

function broadleaf(kind: 0 | 1 | 2): THREE.BufferGeometry {
  const b = new GeoBuilder();
  const trunk = col('#6b5140');
  b.rod(V(0, -0.05, 0), V(-0.02, 0.2, 0.01), 0.075, trunk, 6, 0.8);
  b.rod(V(-0.02, 0.18, 0.01), V(0.03, 0.62, 0), 0.055, trunk, 5, 0.45);
  const [top, foot] = [col(CROWN[kind][0]), col(CROWN[kind][1])];
  const tips = kind === 1
    ? [[0.27, 0.48, 0.1, 0.26], [-0.26, 0.54, 0.05, 0.26], [0.02, 0.62, -0.25, 0.25], [-0.02, 0.59, 0.26, 0.25], [0.03, 0.8, 0, 0.3]]
    : [[0.27, 0.48, 0.1, 0.24], [0.12, 0.58, -0.26, 0.24], [-0.24, 0.55, -0.15, 0.24], [-0.18, 0.47, 0.24, 0.23], [0.14, 0.73, 0.11, 0.25], [-0.1, 0.83, -0.03, 0.24]];
  tips.forEach(([x, y, z, r], i) => {
    if (i < 3) b.rod(V(0.01, 0.36, 0), V(x * 0.8, y, z * 0.8), 0.022, trunk, 3, 0.6);
    mass(b, PRIM.sphere(8, 5), x, y, z, r, r * (kind === 1 ? 0.42 : 0.58), i * 1.3, top, foot);
  });
  return b.build();
}

const PINE_TOP = '#6f9a5e';
const PINE_FOOT = '#234c48';
const PINE_BARK = '#74483a';

/** 迎客松: a crooked bole with level pads; kind 0 stands straighter, its pads in tiers. */
function pine(kind: 0 | 1): THREE.BufferGeometry {
  const b = new GeoBuilder();
  const trunk = col(PINE_BARK);
  const k = kind === 0 ? 0.4 : 1;
  const pts = [V(0, -0.05, 0), V(0.05 * k, 0.33, 0), V(-0.04 * k, 0.62, 0.02), V(0.05 * k, 0.9, -0.02)];
  for (let i = 0; i < pts.length - 1; i++) b.rod(pts[i], pts[i + 1], 0.055 - i * 0.012, trunk, 5, 0.8);
  const pads = kind === 0
    ? [[0.13, 0.36, 0.06, 0.44], [-0.12, 0.54, -0.05, 0.39], [0.08, 0.72, -0.04, 0.32], [-0.03, 0.91, 0.02, 0.24]]
    : [[0.26, 0.37, 0.06, 0.36], [-0.26, 0.53, -0.05, 0.33], [0.2, 0.69, 0.1, 0.29], [-0.12, 0.8, -0.08, 0.24], [0.05, 0.94, 0, 0.2]];
  pads.forEach(([x, y, z, r], i) => mass(b, PRIM.sphere(6, 3), x, y, z, r, 0.072, i * 0.9, col(PINE_TOP), col(PINE_FOOT)));
  return b.build();
}

function bamboo(): THREE.BufferGeometry {
  const b = new GeoBuilder();
  const rand = makeRand(99);
  const n = 11;
  for (let i = 0; i < n; i++) {
    const a = rand() * Math.PI * 2;
    const r = Math.sqrt(rand()) * 0.4;
    const x = Math.cos(a) * r;
    const z = Math.sin(a) * r;
    const h = 0.7 + rand() * 0.3;
    const lean = V(x * 0.3 + (rand() - 0.5) * 0.08, 0, z * 0.3 + (rand() - 0.5) * 0.08);
    const top = V(x + lean.x, h, z + lean.z);
    const green = mixCol('#8aa85c', '#c2c673', rand() * 0.7);
    b.rod(V(x, -0.02, z), top, 0.018, green, 5);
    for (let k = 1; k < 6; k++) {
      const p = V(x, 0, z).lerp(top, k / 6);
      b.add(PRIM.cyl(5), trs(p.x, p.y, p.z, 0, 0, 0, 0.022, 0.012, 0.022), shade(green, 0.75));
    }
    for (let k = 0; k < 3; k++) {
      const p = V(x, 0, z).lerp(top, 0.62 + k * 0.14);
      b.add(PRIM.sphere(6, 3), trs(p.x + (rand() - 0.5) * 0.12, p.y, p.z + (rand() - 0.5) * 0.12, rand(), rand() * 3, rand(), 0.12, 0.03, 0.05), mixCol('#4d8456', '#93b355', rand()));
    }
  }
  return b.build();
}

function rock(kind: number, detail = 1): THREE.BufferGeometry {
  const b = new GeoBuilder();
  const base = new THREE.IcosahedronGeometry(0.5, detail);
  const pos = base.getAttribute('position') as THREE.BufferAttribute;
  const seed = kind * 13.7;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const n = valueNoise2(x * 3 + seed, z * 3 + y * 2 + seed) * 0.35 + 0.8;
    let ny = y * n;
    if (kind === 1) ny = Math.min(ny, 0.18); // flat-topped slab
    if (kind === 2) ny *= 1.25; // tall stone
    pos.setXYZ(i, x * n, ny + 0.3, z * n * (kind === 3 ? 0.7 : 1));
  }
  const ng = base.index ? base.toNonIndexed() : base;
  if (ng !== base) base.dispose();
  ng.computeVertexNormals();
  // normalise to unit box: x,z in [-0.5, 0.5], y from ~-0.2 to 1
  ng.computeBoundingBox();
  const bb = ng.boundingBox!;
  const sx = 1 / (bb.max.x - bb.min.x);
  const sy = 1.2 / (bb.max.y - bb.min.y);
  const sz = 1 / (bb.max.z - bb.min.z);
  ng.translate(-(bb.max.x + bb.min.x) / 2, -bb.min.y, -(bb.max.z + bb.min.z) / 2);
  ng.scale(sx, sy, sz);
  ng.translate(0, -0.2, 0);
  ng.computeVertexNormals();
  const nrm = ng.getAttribute('normal');
  // mineral washes: ochre at the foot, ink-grey body, a malachite cap where it lies open to the sky
  b.addWith(ng, new THREE.Matrix4(), (_x, y, _z, i) => {
    const t = Math.min(1, Math.max(0, y));
    if (nrm.getY(i) > 0.72) return col('#6b8f62');
    return mixCol('#84674a', '#78786c', Math.min(1, t * 2.2));
  });
  ng.dispose();
  return b.build();
}


// ── far LODs: the same masses with a handful of faces ───────────────────────
function broadleafLo(kind: 0 | 1 | 2): THREE.BufferGeometry {
  const b = new GeoBuilder();
  b.rod(V(0, -0.05, 0), V(0.02, 0.62, 0), 0.07, col('#6b5140'), 4, 0.5);
  const [top, foot] = [col(CROWN[kind][0]), col(CROWN[kind][1])];
  for (const [x, y, z, r] of [[0.24, 0.54, 0.1, 0.28], [-0.22, 0.58, -0.08, 0.29], [0.02, 0.79, 0, 0.27]]) mass(b, PRIM.sphere(6, 3), x, y, z, r, r * 0.6, x * 5, top, foot);
  return b.build();
}

function pineLo(kind: 0 | 1): THREE.BufferGeometry {
  const b = new GeoBuilder();
  b.rod(V(0, -0.05, 0), V(kind === 0 ? 0 : 0.05, 0.86, 0), 0.05, col(PINE_BARK), 4, 0.5);
  const pads = kind === 0
    ? [[0.08, 0.4, 0, 0.44], [-0.07, 0.64, 0, 0.35], [0.02, 0.87, 0, 0.25]]
    : [[0.22, 0.4, 0.05, 0.38], [-0.24, 0.62, -0.02, 0.33], [0.05, 0.88, 0.04, 0.25]];
  for (const [x, y, z, r] of pads) mass(b, PRIM.sphere(5, 2), x, y, z, r, 0.085, x * 4, col(PINE_TOP), col(PINE_FOOT));
  return b.build();
}

function bambooLo(): THREE.BufferGeometry {
  const b = new GeoBuilder();
  const rand = makeRand(99);
  // every other stalk of the full clump (same random sequence), no node rings, one leaf tuft each
  for (let i = 0; i < 11; i++) {
    const a = rand() * Math.PI * 2;
    const r = Math.sqrt(rand()) * 0.4;
    const x = Math.cos(a) * r;
    const z = Math.sin(a) * r;
    const h = 0.7 + rand() * 0.3;
    const lean = V(x * 0.3 + (rand() - 0.5) * 0.08, 0, z * 0.3 + (rand() - 0.5) * 0.08);
    const top = V(x + lean.x, h, z + lean.z);
    const green = mixCol('#8aa85c', '#c2c673', rand() * 0.7);
    // (the full clump's three leaf tufts draw six numbers each: keep the sequence in step)
    for (let k = 0; k < 18; k++) rand();
    if (i % 2) continue;
    b.rod(V(x, -0.02, z), top, 0.024, green, 3);
    const p = V(x, 0, z).lerp(top, 0.78);
    b.add(PRIM.ico(0), trs(p.x, p.y, p.z, 0, i, 0, 0.16, 0.1, 0.1), mixCol('#4d8456', '#93b355', 0.5));
  }
  return b.build();
}

const STYLES: Record<string, Style> = {
  tree0: { key: 'tree0', build: () => broadleaf(0), lo: () => broadleafLo(0), foliage: true },
  tree1: { key: 'tree1', build: () => broadleaf(1), lo: () => broadleafLo(1), foliage: true },
  tree2: { key: 'tree2', build: () => broadleaf(2), lo: () => broadleafLo(2), foliage: true },
  pine0: { key: 'pine0', build: () => pine(0), lo: () => pineLo(0), foliage: true },
  pine1: { key: 'pine1', build: () => pine(1), lo: () => pineLo(1), foliage: true },
  bamboo: { key: 'bamboo', build: () => bamboo(), lo: () => bambooLo(), foliage: true },
  rock0: { key: 'rock0', build: () => rock(0), lo: () => rock(0, 0), foliage: false },
  rock1: { key: 'rock1', build: () => rock(1), lo: () => rock(1, 0), foliage: false },
  rock2: { key: 'rock2', build: () => rock(2), lo: () => rock(2, 0), foliage: false },
  rock3: { key: 'rock3', build: () => rock(3), lo: () => rock(3, 0), foliage: false },
};

/** Which instanced style a prop uses (null = not a nature prop). */
export function natureStyle(p: MapProp): string | null {
  switch (p.type) {
    case 'tree':
      // blossom trees (style 2) are an accent: roughly one in six
      return `tree${p.variant % 6 === 5 ? 2 : p.variant % 2}`;
    case 'pine':
      return `pine${p.variant % 2}`;
    case 'bamboo':
      return 'bamboo';
    case 'rock':
      return `rock${p.variant % 4}`;
    default:
      return null;
  }
}

// ── painted plants (every tier but 极速) ─────────────────────────────────────
type Species = 'broad' | 'willow' | 'pine' | 'bamboo';

const PAINTED: Record<Species, { build: (far: boolean) => THREE.BufferGeometry; lodDistance: number }> = {
  broad: { build: broadleafTree, lodDistance: 42 },
  willow: { build: willowTree, lodDistance: 42 },
  pine: { build: welcomePine, lodDistance: 42 },
  bamboo: { build: bambooClump, lodDistance: 42 },
};

/** Leaf pigments (sRGB): the tint each plant multiplies its paint with. */
export const LEAF_PIGMENT = {
  /** 槐: jade to olive */
  scholar: ['#68935a', '#578a62', '#7d9850'],
  willow: ['#93ae66', '#86a868'],
  maple: ['#c8623a', '#d6883c'],
  ginkgo: ['#dcb548'],
  blossom: ['#f3bcc0', '#efaab6'],
  pine: ['#568a66', '#66935a', '#4f8272'],
  bamboo: ['#7fa856', '#6fa06a'],
} as const;

/** Trees this close above the water are willows. */
const WILLOW_BANK_M = 2.6;

/** Species and leaf pigment of a plant prop; groves share an accent (a maple or two, never confetti). */
export function plantLook(p: MapProp, waterLevel: number): { species: Species; pigment: string } | null {
  const h = hashString(`${p.x.toFixed(2)},${p.z.toFixed(2)}`);
  const of = (list: readonly string[]): string => list[(h >>> 4) % list.length];
  if (p.type === 'pine') return { species: 'pine', pigment: of(LEAF_PIGMENT.pine) };
  if (p.type === 'bamboo') return { species: 'bamboo', pigment: of(LEAF_PIGMENT.bamboo) };
  if (p.type !== 'tree') return null;
  if (p.y < waterLevel + WILLOW_BANK_M) return { species: 'willow', pigment: of(LEAF_PIGMENT.willow) };
  // the pair before the palace of 洛阳 stands in blossom
  const court = Math.abs(p.x) < 6 && p.z > 10 && p.z < 25;
  const k = court ? 10 : h % 100;
  const accent = k < 6 ? LEAF_PIGMENT.maple : k < 9 ? LEAF_PIGMENT.ginkgo : k < 14 ? LEAF_PIGMENT.blossom : LEAF_PIGMENT.scholar;
  return { species: 'broad', pigment: of(accent) };
}

/** A plant's scale: its prop's width, the height capped so no crown is stretched into a pole. */
function plantScale(species: Species, p: MapProp, out: THREE.Vector3): void {
  if (species === 'pine') out.set(p.sx * 1.1, Math.min(p.sy * 0.95, p.sx * 1.75), p.sx * 1.1);
  else if (species !== 'bamboo') out.y = Math.min(p.sy, p.sx * 1.35);
}

export interface NatureOptions {
  /** painted leaf-card plants (default); false: the flat-shaded low-poly ones of the 极速 tier */
  painted?: boolean;
  /** water surface height: trees on the banks become willows */
  waterLevel?: number;
  /** the boundary walls' rim distance (scene/rimShape.ts): plants beyond them are drawn smaller */
  rim?: number;
}

export interface NatureMeshes {
  /** a PropCuller: set its maxDistance to the draw distance */
  group: PropCuller;
  count: number;
  /** Hide (and free) every instanced style of these prop types — prop models took them over. */
  removeTypes(types: ReadonlySet<string>): void;
  /** Diffuse-only materials (the 极速 tier), swapped in place. */
  setLite(on: boolean): void;
  dispose(): void;
}

export function buildNature(props: readonly MapProp[], opts: NatureOptions = {}): NatureMeshes {
  const painted = opts.painted !== false;
  const waterLevel = opts.waterLevel ?? -Infinity;
  const group = new PropCuller();
  group.name = 'nature';
  const buckets = new Map<string, MapProp[]>();
  for (const p of props) {
    const look = painted ? plantLook(p, waterLevel) : null;
    const s = look ? look.species : natureStyle(p);
    if (!s) continue;
    let arr = buckets.get(s);
    if (!arr) buckets.set(s, (arr = []));
    arr.push(p);
  }
  const geos: THREE.BufferGeometry[] = [];
  const byType = new Map<string, { batch: InstanceBatch; geo: THREE.BufferGeometry; lo: THREE.BufferGeometry }[]>();
  const m4 = new THREE.Matrix4();
  const sphere = new THREE.Sphere();
  const q = new THREE.Quaternion();
  const e = new THREE.Euler();
  const pos = new THREE.Vector3();
  const scl = new THREE.Vector3();
  const tint = new THREE.Color();
  let count = 0;
  for (const [key, list] of buckets) {
    const plant = painted && key in PAINTED ? PAINTED[key as Species] : null;
    const style = STYLES[key];
    const geo = plant ? plant.build(false) : style.build();
    const lo = plant ? plant.build(true) : style.lo();
    geos.push(geo, lo);
    if (!geo.boundingSphere) geo.computeBoundingSphere();
    const n = list.length;
    const inst: InstanceArrays = { mats: new Float32Array(n * 16), cols: new Float32Array(n * 3), spheres: new Float32Array(n * 4) };
    list.forEach((p, i) => {
      const h = hashString(`${p.x.toFixed(2)},${p.z.toFixed(2)}`);
      const yawJ = p.type === 'rock' ? 0 : ((h % 628) / 100) * 1;
      e.set(0, p.rot + yawJ, 0);
      q.setFromEuler(e);
      pos.set(p.x, p.y, p.z);
      const sz = p.type === 'tree' || p.type === 'pine' || p.type === 'bamboo' ? p.sx : p.sz;
      scl.set(p.sx, p.sy, sz);
      if (plant) plantScale(key as Species, p, scl);
      // on the unreachable rim a pine is a small brush mark that gives the peaks their size
      if (plant && opts.rim !== undefined && beyondWalls(p.x, p.z, opts.rim) > 2) scl.multiplyScalar(0.5);
      m4.compose(pos, q, scl);
      m4.toArray(inst.mats, i * 16);
      const jitter = 0.88 + ((h >>> 8) % 100) / 400;
      const look = plant ? plantLook(p, waterLevel) : null;
      if (look) tint.set(look.pigment).multiplyScalar(0.9 + ((h >>> 8) % 100) / 500);
      else if (p.color) tint.set(p.color).lerp(new THREE.Color(1, 1, 1), 0.35).multiplyScalar(jitter);
      else tint.setRGB(jitter, jitter * (0.97 + ((h >>> 16) % 10) / 200), jitter);
      tint.toArray(inst.cols, i * 3);
      sphere.copy(geo.boundingSphere!).applyMatrix4(m4);
      inst.spheres[i * 4] = sphere.center.x;
      inst.spheres[i * 4 + 1] = sphere.center.y;
      inst.spheres[i * 4 + 2] = sphere.center.z;
      inst.spheres[i * 4 + 3] = sphere.radius;
    });
    const model: BatchModel = plant
      ? { name: `nature_${key}`, geometry: geo, lod: lo, lodDistance: plant.lodDistance, material: paintedFoliageMaterial(), depthMaterial: paintedFoliageDepthMaterial() }
      : { name: `nature_${key}`, geometry: geo, lod: lo, lodDistance: NATURE_LOD_DIST, material: style.foliage ? foliageMaterial() : worldMaterial() };
    const batch = new InstanceBatch(model, inst);
    group.addBatch(batch);
    count += n;
    const t = list[0].type;
    let arr = byType.get(t);
    if (!arr) byType.set(t, (arr = []));
    arr.push({ batch, geo, lo });
  }
  return {
    group,
    count,
    removeTypes(types: ReadonlySet<string>): void {
      for (const t of types) {
        for (const { batch, geo, lo } of byType.get(t) ?? []) {
          group.removeBatch(batch);
          batch.dispose();
          for (const g of [geo, lo]) {
            g.dispose();
            const i = geos.indexOf(g);
            if (i >= 0) geos.splice(i, 1);
          }
          count -= batch.count;
        }
        byType.delete(t);
      }
    },
    setLite(on: boolean): void {
      for (const b of group.batches) for (const m of b.meshes()) m.material = on ? liteTwin(m.material as THREE.Material) : fullTwin(m.material as THREE.Material);
    },
    dispose(): void {
      for (const g of geos) g.dispose();
      group.dispose();
    },
  };
}
