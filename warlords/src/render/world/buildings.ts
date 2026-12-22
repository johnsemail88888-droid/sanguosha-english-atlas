// Architecture props: walls, gate towers, palace, houses, pavilions, watch
// towers. Proportions follow the collider conventions in sim/map/props.ts so
// what you see is what you collide with.
import * as THREE from 'three';
import { ARCH } from '../palette';
import type { SurfId } from '../core/structureMaterial';
import type { ColorLike } from '../core/geo';
import { hipRoof, copingRoof } from './roof';
import {
  PropCtx,
  SURF,
  boxMM,
  boxWalls,
  brackets,
  col,
  door,
  floorFace,
  inFrame,
  jitter,
  lantern,
  lattice,
  mixCol,
  paintedBeam,
  panel,
  pillar,
  roofExtras,
  shade,
  strip,
  surf,
  trs,
  wallFace,
  wallRows,
  PRIM,
  V,
} from './propkit';
import { lowBuildDetail } from '../core/geo';
import {
  GATE_HALL_H,
  GATE_LINTEL,
  GATE_PIER,
  GATE_PILLAR_INSET,
  PALACE_BASE,
  PARAPET_H,
  PARAPET_T,
  WT_GAP,
  WT_PARAPET_H,
  WT_PARAPET_T,
  WT_POST_H,
  pavilionPillars,
} from '../../sim/map/props';

/**
 * Brick courses on both long faces of a local box — procedural-look detail
 * only: the brick texture paints its own mortar, so the textured material
 * drops these strips (SURF.procDetail).
 */
function courses(c: PropCtx, x0: number, x1: number, y0: number, y1: number, zFront: number, zBack: number, color: ColorLike): void {
  const step = 0.9;
  const prev = c.b.extra;
  surf(c, SURF.procDetail);
  for (let y = y0 + step; y < y1 - 0.2; y += step) {
    panel(c.b, x0, y - 0.025, x1, y + 0.025, zFront - 0.02, color, -1);
    panel(c.b, x0, y - 0.025, x1, y + 0.025, zBack + 0.02, color, 1);
  }
  c.b.extra = prev;
}

/** Merlons along X on top of y0 (crenellated parapet), thickness t at z: weathered light caps, no undersides. */
function merlons(c: PropCtx, x0: number, x1: number, y0: number, z: number, t: number, h: number, color: ColorLike): void {
  const len = x1 - x0;
  const n = Math.max(1, Math.round(len / 2));
  const pitch = len / n;
  const cap = shade(color, 1.18);
  for (let i = 0; i < n; i++) {
    const mx = x0 + pitch * (i + 0.5);
    const hw = pitch * 0.31;
    boxWalls(c.b, mx - hw, z - t / 2, mx + hw, z + t / 2, [y0, y0 + h], color, 9, 0.08, cap);
    floorFace(c.b, mx - hw, z - t / 2, mx + hw, z + t / 2, y0 + h, cap, 9);
  }
}

export function buildWall(c: PropCtx): void {
  const { p, b } = c;
  const { sx, sy, sz } = p;
  const hx = sx / 2;
  const hz = sz / 2;
  switch (p.variant) {
    case 1: {
      // 女墙 parapet: solid lower 60 %, merlons above
      surf(c, SURF.brick);
      const stone = jitter(c, ARCH.brick, 0.05);
      boxWalls(b, -hx, -hz, hx, hz, [0, sy * 0.6], shade(stone, 0.92), 6, 0.08, stone);
      floorFace(b, -hx, -hz, hx, hz, sy * 0.6, stone, 8);
      merlons(c, -hx, hx, sy * 0.6, 0, sz, sy * 0.4, shade(ARCH.brick, 1.02));
      break;
    }
    case 2: {
      // white courtyard wall with a grey tile coping
      const base = Math.min(0.6, sy * 0.2);
      surf(c, SURF.paving);
      boxMM(b, -hx, -0.3, -hz, hx, base, hz, ARCH.stoneDark);
      surf(c, SURF.plaster);
      boxWalls(b, -hx, -hz * 0.92, hx, hz * 0.92, wallRows(base, sy - 0.35), jitter(c, ARCH.wallWhite, 0.03), 3);
      copingRoof(b, 0, sy - 0.35, 0, sx + 0.1, sz + 0.5, 0.45, ARCH.roofTile);
      break;
    }
    case 3: {
      // timber palisade: stakes dark and damp at the foot, bleached tips, two lashed rails
      surf(c, SURF.woodV);
      const n = Math.max(2, Math.round(sx / 0.32));
      const r = Math.min(0.17, sz / 2);
      const seg = 6;
      const tip = col('#c9a36a');
      const t = new THREE.Color();
      for (let i = 0; i < n; i++) {
        const x = -hx + ((i + 0.5) * sx) / n;
        const h = sy * (0.92 + c.rand() * 0.12);
        const wood = jitter(c, mixCol(ARCH.wood, '#7d6a50', c.rand() * 0.6), 0.14);
        b.addWith(PRIM.cyl(seg, 1, true), trs(x, h / 2 - 0.15, 0, 0, c.rand(), 0, r, h + 0.3, r), (_x, ly) => t.copy(wood).multiplyScalar(ly > 0 ? 1.06 : 0.5));
        b.add(PRIM.coneOpen(seg), trs(x, h + 0.18, 0, 0, 0, 0, r, 0.36, r), jitter(c, tip, 0.1));
      }
      surf(c, SURF.planks);
      for (const y of [0.25, 0.7]) {
        boxMM(b, -hx, sy * y, -hz - 0.05, hx, sy * y + 0.2, -hz + 0.1, ARCH.woodDark);
        // rope lashings
        surf(c, SURF.plain);
        if (!lowBuildDetail()) for (let x = -hx + 1.1; x < hx; x += 2.4) strip(b, x - 0.09, sy * y - 0.06, x + 0.09, sy * y + 0.26, -hz - 0.05, 0.03, ARCH.rope);
        surf(c, SURF.planks);
      }
      break;
    }
    default: {
      // rammed earth core with grey brick facing, battered base and coping
      const brick = jitter(c, ARCH.brick, 0.04);
      const foot = Math.min(1.2, sy * 0.15);
      surf(c, SURF.brick);
      boxWalls(b, -hx, -hz, hx, hz, wallRows(foot, sy - 0.12), shade(brick, 0.94), 3, 0.12, shade(brick, 1.06));
      // battered stone foot
      surf(c, SURF.paving);
      boxWalls(b, -hx, -hz - 0.25, hx, hz + 0.25, [-0.5, foot], mixCol(ARCH.stoneDark, '#59604f', 0.35), 3, 0.1, ARCH.stoneDark);
      for (const sgn of [-1, 1]) floorFace(b, -hx, sgn < 0 ? -hz - 0.25 : hz, hx, sgn < 0 ? -hz : hz + 0.25, foot, ARCH.stone, 6);
      surf(c, SURF.brick);
      courses(c, -hx, hx, 0, sy, -hz, hz, shade(ARCH.brick, 0.8));
      surf(c, SURF.paving);
      boxWalls(b, -hx, -hz - 0.12, hx, hz + 0.12, [sy - 0.12, sy + 0.05], ARCH.stone, 6);
      for (const sgn of [-1, 1]) floorFace(b, -hx, sgn < 0 ? -hz - 0.12 : hz, hx, sgn < 0 ? -hz : hz + 0.12, sy - 0.12, ARCH.stoneDark, 12, false);
      // walkway paving
      floorFace(b, -hx, -hz - 0.12, hx, hz + 0.12, sy + 0.05, mixCol(ARCH.stone, ARCH.earth, 0.3), 2.6);
      // drainage spouts along the outer face
      surf(c, SURF.plain);
      for (let x = -hx + 4; x < hx - 2; x += 8) {
        b.boxAt(x, sy - 0.6, -hz - 0.25, 0.25, 0.2, 0.5, ARCH.stoneDark);
        // the wet stain each one leaves
        surf(c, SURF.brick);
        panel(b, x - 0.22, sy - 3.2, x + 0.22, sy - 0.7, -hz - 0.012, shade(brick, 0.86), -1, shade(brick, 0.5));
        surf(c, SURF.plain);
      }
      break;
    }
  }
}

/** Layout of one timber-framed wall side, drawn in a frame whose wall plane is z = 0 facing −Z. */
interface WallSide {
  /** half length along X */
  hx: number;
  y0: number;
  y1: number;
  surface: SurfId;
  color: ColorLike;
  /** brick (or stone) wainscot up to this height above y0 */
  dado?: number;
  dadoSurf?: SurfId;
  dadoColor?: ColorLike;
  post: ColorLike;
  postSurf?: SurfId;
  postW?: number;
  /** x of the timber posts, and of the windows [x, y, w, h, lit] */
  posts: readonly number[];
  windows?: readonly (readonly [number, number, number, number, boolean])[];
  frame?: ColorLike;
  /** tie rail height (above y0) */
  rail?: number;
}

/** Timber framing: wainscot, plaster field with its wear and shade rows, posts, rail and lattice windows. */
function wallSide(c: PropCtx, o: WallSide): void {
  const { b } = c;
  const { hx, y0, y1 } = o;
  const dado = o.dado ?? 0;
  const seg = Math.max(1.2, (2 * hx) / Math.max(1, Math.round((2 * hx) / 2.2)));
  if (dado > 0) {
    surf(c, o.dadoSurf ?? SURF.smallBrick);
    const dc = o.dadoColor ?? ARCH.brick;
    wallFace(b, hx, 0, -hx, 0, [y0, y0 + dado], shade(dc, 0.85), seg, 0.08, shade(dc, 1.05));
  }
  surf(c, o.surface);
  // (splashed earth stains the foot of the field)
  wallFace(b, hx, 0, -hx, 0, wallRows(y0 + dado, y1), mixCol(o.color, '#7d6a4c', o.surface === SURF.plaster ? 0.34 : 0.1), seg, 0.05, o.color);
  surf(c, o.postSurf ?? SURF.woodV);
  const pw = (o.postW ?? 0.18) / 2;
  for (const x of o.posts) strip(b, x - pw, y0, x + pw, y1, 0, 0.05, o.post);
  surf(c, o.postSurf ?? SURF.planks);
  if (dado > 0) strip(b, -hx, y0 + dado - 0.05, hx, y0 + dado + 0.07, 0, 0.06, o.post);
  if (o.rail) strip(b, -hx, y0 + o.rail, hx, y0 + o.rail + 0.12, 0, 0.045, o.post);
  surf(c, SURF.plain);
  for (const [x, y, w, h, lit] of o.windows ?? []) lattice(b, x, y, -0.004, w, h, o.frame ?? ARCH.woodDark, -1, ARCH.paperDim, lit ? c.glow : null);
}

/** `fn` once per side of a box centred at (0, cz): frames whose −Z looks outward; hx = half length of that side. */
function fourSides(c: PropCtx, hx: number, hz: number, fn: (side: 0 | 1 | 2 | 3, half: number) => void): void {
  inFrame(c, trs(0, 0, -hz), () => fn(0, hx)); // −Z
  inFrame(c, trs(0, 0, hz, 0, Math.PI, 0), () => fn(1, hx)); // +Z
  inFrame(c, trs(-hx, 0, 0, 0, Math.PI / 2, 0), () => fn(2, hz)); // −X
  inFrame(c, trs(hx, 0, 0, 0, -Math.PI / 2, 0), () => fn(3, hz)); // +X
}

/** n + 1 evenly spaced posts over a side, corners included (inset by half a post). */
function evenPosts(half: number, n: number, inset = 0.09): number[] {
  const out: number[] = [];
  for (let i = 0; i <= n; i++) out.push(-half + inset + (i * 2 * (half - inset)) / n);
  return out;
}

export function buildGateTower(c: PropCtx): void {
  const { p, b } = c;
  const { sx, sy, sz } = p;
  const hx = sx / 2;
  const hz = sz / 2;
  const passage = Math.max(0, sx - 2 * GATE_PIER);
  const brick = jitter(c, ARCH.brick, 0.04);
  const under = sy - GATE_LINTEL;
  // piers: outer faces, then the passage walls with vertices along their depth
  // (the shade deepens towards the middle of the passage)
  const rows = wallRows(1, sy);
  const foot = [-0.5, 1];
  const stone = mixCol(ARCH.stoneDark, '#59604f', 0.25);
  for (const sgn of [-1, 1]) {
    const x0 = sgn < 0 ? -hx : hx - GATE_PIER;
    const x1 = x0 + GATE_PIER;
    for (const [ys, sf, cc] of [
      [foot, SURF.paving, stone],
      [rows, SURF.brick, brick],
    ] as const) {
      surf(c, sf);
      wallFace(b, x1, -hz, x0, -hz, ys, cc, 1.6, 0.1);
      wallFace(b, x0, hz, x1, hz, ys, cc, 1.6, 0.1);
      const inner = sgn < 0 ? x1 : x0;
      if (sgn < 0) wallFace(b, inner, hz, inner, -hz, ys, cc, 1.0, 0.08);
      else wallFace(b, inner, -hz, inner, hz, ys, cc, 1.0, 0.08);
      const outer = sgn < 0 ? x0 : x1;
      if (sgn < 0) wallFace(b, outer, -hz, outer, hz, ys, cc, 3);
      else wallFace(b, outer, hz, outer, -hz, ys, cc, 3);
    }
    surf(c, SURF.brick);
    courses(c, x0, x1, 0, sy, -hz, hz, shade(ARCH.brick, 0.8));
  }
  // lintel deck over the passage (+ an arch face on both sides)
  const lint = shade(ARCH.brick, 0.95);
  wallFace(b, passage / 2, -hz, -passage / 2, -hz, [under, sy], lint, 2);
  wallFace(b, -passage / 2, hz, passage / 2, hz, [under, sy], lint, 2);
  surf(c, SURF.planks);
  floorFace(b, -passage / 2, -hz, passage / 2, hz, under, ARCH.wood, 1.2, false);
  surf(c, SURF.paving);
  floorFace(b, -hx, -hz, hx, hz, sy, mixCol(ARCH.stone, ARCH.earth, 0.2), 1.8);
  // a segmental arch springing from the piers, its spandrels closed up to the lintel
  // (all of it well over head height)
  const segs = lowBuildDetail() ? 7 : 11;
  const r = passage / 2;
  const rise = Math.min(1.25, r * 0.32);
  const arch = (u: number): [number, number] => {
    const a = (0.13 + 0.74 * u) * Math.PI;
    const s0 = Math.sin(0.13 * Math.PI);
    return [(-Math.cos(a) / Math.cos(0.13 * Math.PI)) * r, under - 0.12 - rise + (rise * (Math.sin(a) - s0)) / (1 - s0)];
  };
  const span = shade(ARCH.brick, 0.9);
  const intr = col(shade(ARCH.stoneLight, 0.55));
  for (const zs of [-1, 1]) {
    const z = zs * hz;
    const zi = zs * (hz - 0.45);
    for (let i = 0; i < segs; i++) {
      const [x0, y0] = arch(i / segs);
      const [x1, y1] = arch((i + 1) / segs);
      surf(c, SURF.brick);
      if (zs < 0) b.quadC(x1, y1, z, x0, y0, z, x0, under, z, x1, under, z, span, span, span, span);
      else b.quadC(x0, y0, z, x1, y1, z, x1, under, z, x0, under, z, span, span, span, span);
      // the arch's inner side (intrados)
      surf(c, SURF.paving);
      if (zs < 0) b.quadC(x0, y0, zi, x0, y0, z, x1, y1, z, x1, y1, zi, intr, intr, intr, intr);
      else b.quadC(x0, y0, z, x0, y0, zi, x1, y1, zi, x1, y1, z, intr, intr, intr, intr);
      // voussoirs, the keystone proud and gilded
      const key = i === (segs - 1) / 2;
      b.add(PRIM.box(), trs((x0 + x1) / 2, (y0 + y1) / 2 + 0.17, z + zs * 0.02, 0, 0, Math.atan2(y1 - y0, x1 - x0), Math.hypot(x1 - x0, y1 - y0) - 0.015, key ? 0.52 : 0.38, key ? 0.18 : 0.12), key ? mixCol(ARCH.stoneLight, ARCH.gold, 0.4) : i % 2 ? ARCH.stoneLight : shade(ARCH.stoneLight, 0.84));
    }
  }
  // open door leaves, recessed against the passage walls: iron-bound lacquer with rows of gilt nails
  const dh = Math.max(2.5, under - 0.16 - rise);
  const dw = Math.min(passage / 2 - 0.1, 2 * hz - 0.9);
  const dz = -hz + 0.5 + dw / 2;
  for (const sgn of [-1, 1]) {
    surf(c, SURF.woodV);
    b.boxAt(sgn * (passage / 2 - 0.12), dh / 2, dz, 0.14, dh, dw, ARCH.lacquerDeep);
    inFrame(c, trs(sgn * (passage / 2 - 0.19), 0, dz, 0, (sgn * Math.PI) / 2, 0), () => {
      surf(c, SURF.plain);
      for (const y of [0.08, 0.5, 0.92]) strip(b, -dw / 2 + 0.05, dh * y - 0.07, dw / 2 - 0.05, dh * y + 0.07, 0, 0.02, mixCol(ARCH.bronze, ARCH.ink, 0.35));
      if (lowBuildDetail()) return;
      for (let r = 0; r < 6; r++) {
        for (let k = 0; k < 5; k++) b.add(PRIM.coneOpen(4), trs(-dw / 2 + ((k + 0.5) * dw) / 5, dh * (0.17 + (r > 2 ? r * 0.133 + 0.03 : r * 0.133)), -0.02, -Math.PI / 2, 0, 0, 0.075, 0.07, 0.075), ARCH.gold);
      }
    });
  }
  // front breastwork (crenellated)
  surf(c, SURF.brick);
  const pTop = sy + PARAPET_H * 0.6;
  boxWalls(b, -hx, -hz, hx, -hz + PARAPET_T, [sy, pTop], brick, 4);
  floorFace(b, -hx, -hz, hx, -hz + PARAPET_T, pTop, brick, 8);
  merlons(c, -hx, hx, pTop, -hz + PARAPET_T / 2, PARAPET_T, PARAPET_H * 0.4, shade(ARCH.brick, 1.05));
  // hall on top
  const top = sy;
  const px = hx - GATE_PILLAR_INSET;
  const pz = hz - GATE_PILLAR_INSET;
  for (const lx of [-px, px]) for (const lz of [-pz, pz]) pillar(b, lx, top, lz, 0.3, GATE_HALL_H);
  // inner hall (set back): red posts, plaster bays, lamp-lit lattice windows
  const iw = Math.max(2, sx - 5);
  const idp = Math.max(1.5, sz - 2.4);
  const hallTop = top + GATE_HALL_H - 0.4;
  c.ao.push(0, (top + hallTop) / 2, 0, iw / 2, (hallTop - top) / 2, idp / 2);
  fourSides(c, iw / 2, idp / 2, (side, half) => {
    const n = side < 2 ? Math.max(1, Math.round(iw / 2)) : 1;
    const windows: [number, number, number, number, boolean][] = [];
    for (let i = 0; i < n; i++) windows.push([-half + ((i + 0.5) * 2 * half) / n, top + 1.7, Math.min(1.25, (2 * half) / n - 0.5), 1.5, i % 3 !== 1]);
    wallSide(c, { hx: half, y0: top, y1: hallTop, surface: SURF.plaster, color: ARCH.wallPlaster, dado: 0.7, dadoSurf: SURF.lacquer, dadoColor: ARCH.lacquerDeep, post: ARCH.lacquer, postSurf: SURF.lacquer, posts: evenPosts(half, n), windows, frame: ARCH.lacquerDeep });
  });
  // painted tie beams + brackets under the eave
  surf(c, SURF.lacquer);
  paintedBeam(b, -hx, hx, hallTop, top + GATE_HALL_H, -hz + 0.05, -hz + 0.5, 3.5);
  paintedBeam(b, -hx, hx, hallTop, top + GATE_HALL_H, hz - 0.5, hz - 0.05, 3.5);
  inFrame(c, trs(0, 0, 0, 0, Math.PI / 2, 0), () => {
    paintedBeam(b, -hz + 0.5, hz - 0.5, hallTop, top + GATE_HALL_H, -hx + 0.05, -hx + 0.45, 4);
    paintedBeam(b, -hz + 0.5, hz - 0.5, hallTop, top + GATE_HALL_H, hx - 0.45, hx - 0.05, 4);
  });
  // double-eave roof (重檐)
  const roofY = top + GATE_HALL_H;
  const v1 = p.variant === 1;
  const uw = sx * 0.72;
  const ud = sz * 0.72;
  hipRoof(b, 0, roofY, 0, sx + 0.2, sz + 0.2, 1.4, { ...roofExtras(c), color: ARCH.roofTile, overhang: 0.9, ridge: 0.9, upturn: 0.55, plain: true, inner: [uw / 2 - 0.05, ud / 2 - 0.05], fascia: ARCH.lacquerDeep, rafters: 0.62, rafterColor: ARCH.malachite, rafterLen: 1.2 });
  // the drum between the two eaves: a painted frieze with brackets
  c.ao.push(0, roofY + 1.0, 0, uw / 2 - 0.05, 0.5, ud / 2 - 0.05);
  surf(c, SURF.lacquer);
  fourSides(c, uw / 2 - 0.05, ud / 2 - 0.05, (_side, half) => {
    wallFace(b, half, 0, -half, 0, [roofY + 0.45, roofY + 1.35], ARCH.lacquer, 4, 0.03);
    brackets(b, -half + 0.2, half - 0.2, roofY + 0.92, 0, 0.38, -1, 1.25);
  });
  hipRoof(b, 0, roofY + 1.3, 0, uw, ud, v1 ? 3.2 : 2.6, { ...roofExtras(c), color: ARCH.roofTile, overhang: 0.8, ridge: 0.7, upturn: 0.6, fascia: ARCH.lacquerDeep });
  // plaque (匾额) on the front
  surf(c, SURF.lacquer);
  b.boxAt(0, roofY - 0.1, -hz - 0.1, 2.3, 0.86, 0.08, ARCH.gold);
  panel(b, -1.05, roofY - 0.43, 1.05, roofY + 0.23, -hz - 0.15, '#152c4a', -1, '#1f4268');
  if (!lowBuildDetail()) for (const x of [-0.6, 0, 0.6]) panel(b, x - 0.17, roofY - 0.29, x + 0.17, roofY + 0.09, -hz - 0.156, ARCH.gold); // gilt characters, too far up to read
  // lanterns flanking the gate
  lantern(c, -passage / 2 - 0.6, under - 0.8, -hz - 0.5, 0.3);
  lantern(c, passage / 2 + 0.6, under - 0.8, -hz - 0.5, 0.3);
}

export function buildPalace(c: PropCtx): void {
  const { p, b } = c;
  const { sx, sy, sz } = p;
  const base = PALACE_BASE;
  const hallH = 0.4 * (sy - base);
  const hx = sx / 2;
  const hz = sz / 2;
  // 须弥座 terrace: stone courses between a dark plinth and a marble lip
  surf(c, SURF.paving);
  boxWalls(b, -hx, -hz, hx, hz, [-1, 0.22, base - 0.32], ARCH.stoneLight, 2.5, 0.08, mixCol(ARCH.stoneLight, ARCH.marble, 0.4));
  floorFace(b, -hx, -hz, hx, hz, base, mixCol(ARCH.stoneLight, ARCH.marble, 0.35), 1.6);
  surf(c, SURF.marble);
  boxWalls(b, -hx - 0.06, -hz - 0.06, hx + 0.06, hz + 0.06, [base - 0.32, base - 0.17], ARCH.marbleShade, 5);
  boxWalls(b, -hx - 0.1, -hz - 0.1, hx + 0.1, hz + 0.1, [base - 0.15, base + 0.004], ARCH.marble, 5);
  for (const [x0, z0, x1, z1] of [
    [-hx - 0.1, -hz - 0.1, hx + 0.1, -hz + 0.3],
    [-hx - 0.1, hz - 0.3, hx + 0.1, hz + 0.1],
    [-hx - 0.1, -hz + 0.3, -hx + 0.3, hz - 0.3],
    [hx - 0.3, -hz + 0.3, hx + 0.1, hz - 0.3],
  ])
    floorFace(b, x0, z0, x1, z1, base + 0.004, ARCH.marble, 5);
  // white marble balustrade: posts with lotus-bud heads, one moulded rail
  // (open over the full width of the front stairs: the flight is a third of the terrace)
  const gap = sx * 0.17;
  const nPost = Math.max(1, Math.round((hx - 0.3 - gap) / 1.6));
  for (let k = -nPost - 1; k <= nPost; k++) {
    const x = k < 0 ? -(gap + ((-k - 1) * (hx - 0.3 - gap)) / nPost) : gap + (k * (hx - 0.3 - gap)) / nPost;
    const m = shade(ARCH.marble, 0.94 + 0.12 * c.rand());
    boxWalls(b, x - 0.09, -hz + 0.06, x + 0.09, -hz + 0.24, [base, base + 0.35, base + 0.86], shade(m, 0.78), 9, 0.04, m);
    b.add(PRIM.octa(), trs(x, base + 0.93, -hz + 0.15, 0, 0, 0, 0.12, 0.15, 0.12), m);
  }
  for (const [x0, x1] of [
    [-hx + 0.2, -gap],
    [gap, hx - 0.2],
  ]) {
    boxMM(b, x0, base + 0.6, -hz + 0.1, x1, base + 0.72, -hz + 0.2, ARCH.marble);
    if (!lowBuildDetail()) strip(b, x0, base + 0.63, x1, base + 0.69, -hz + 0.1, 0.02, ARCH.marbleShade);
  }
  // hall body
  const hw = 0.7 * sx;
  const hd = 0.55 * sz;
  const wallTop = base + hallH;
  fourSides(c, hw / 2, hd / 2, (side, half) => {
    if (side === 0) {
      // front: 隔扇 lattice doors between the wall posts
      const nDoors = Math.max(3, Math.round(hw / 2.4));
      surf(c, SURF.lacquer);
      wallFace(b, half, 0, -half, 0, wallRows(base, wallTop), ARCH.lacquerDeep, hw / nDoors, 0.03);
      for (let i = 0; i < nDoors; i++) screenDoor(c, -hw / 2 + (i + 0.5) * (hw / nDoors), base, hw / nDoors - 0.35, hallH * 0.86, i % 2 === 0);
      return;
    }
    const n = side === 1 ? 7 : 3;
    wallSide(c, {
      hx: half,
      y0: base,
      y1: wallTop,
      surface: SURF.plaster,
      color: '#a8382a',
      dado: 1.0,
      dadoSurf: SURF.smallBrick,
      dadoColor: mixCol(ARCH.brick, ARCH.stoneLight, 0.4),
      post: ARCH.lacquer,
      postSurf: SURF.lacquer,
      postW: 0.42,
      posts: evenPosts(half, n, 0.21),
      windows: side === 1 ? [] : [[0, base + 2.55, (2 * half) / n - 0.9, 1.7, true]],
      frame: ARCH.goldDark,
    });
    surf(c, SURF.lacquer);
    paintedBeam(b, -half, half, wallTop - 0.75, wallTop - 0.2, -0.12, 0, (2 * half) / n, 'front');
  });
  // colonnade
  const cz = -(0.275 * sz + 1.3);
  for (let i = 0; i < 6; i++) pillar(b, -0.3 * sx + i * 0.12 * sx, base, cz, 0.35, hallH);
  surf(c, SURF.lacquer);
  paintedBeam(b, -0.33 * sx, 0.33 * sx, wallTop - 0.62, wallTop, cz - 0.25, cz + 0.25, 0.132 * sx);
  // brackets stepping out from the beam to the eave
  surf(c, SURF.lacquer);
  brackets(b, -0.33 * sx + 0.3, 0.33 * sx - 0.3, wallTop - 0.12, cz - 0.25, 0.42, -1, 1.2);
  // lower eave roof (overhangs the colonnade) + upper main roof (glazed tiles)
  const lowerY = wallTop;
  hipRoof(b, 0, lowerY, 0, 0.84 * sx, 0.8 * sz, 1.4, {
    ...roofExtras(c),
    color: ARCH.roofGlazed,
    surface: SURF.glazed,
    overhang: 1.2,
    ridge: 0.95,
    upturn: 0.7,
    plain: true,
    inner: [0.3 * sx, 0.225 * sz],
    nu: 8,
    underside: '#33584c',
    fascia: ARCH.malachite,
    rafters: 0.55,
    rafterColor: ARCH.azurite,
    rafterLen: 2.0,
  });
  // the storey between the eaves: red posts, painted frieze, brackets
  const uw = 0.6 * sx;
  const ud = 0.45 * sz;
  c.ao.push(0, lowerY + 1.1, 0, uw / 2, 0.55, ud / 2);
  surf(c, SURF.lacquer);
  fourSides(c, uw / 2, ud / 2, (_side, half) => {
    wallFace(b, half, 0, -half, 0, [lowerY + 0.5, lowerY + 1.05, lowerY + 1.7], '#8f2a20', 3, 0.03);
    paintedBeam(b, -half, half, lowerY + 0.98, lowerY + 1.3, -0.06, 0, 2.6, 'front');
    brackets(b, -half + 0.2, half - 0.2, lowerY + 1.28, -0.02, 0.36, -1, 1.15);
  });
  hipRoof(b, 0, lowerY + 1.6, 0, uw, ud, Math.max(2, sy - lowerY - 1.6), {
    ...roofExtras(c),
    color: ARCH.roofGlazed,
    surface: SURF.glazed,
    overhang: 1.3,
    ridge: 0.7,
    upturn: 0.9,
    ornate: true,
    nu: 8,
    ridgeColor: '#3f7d5f',
    underside: '#33584c',
    fascia: ARCH.malachite,
    rafters: 0.55,
    rafterColor: ARCH.azurite,
  });
  // bronze cauldrons before the hall, a lantern in every bay of the colonnade
  for (const sgn of [-1, 1]) {
    const x = sgn * 0.3 * sx;
    surf(c, SURF.marble);
    b.cylAt(x, base, -hz + 1.6, 0.52, 0.16, ARCH.marbleShade, 8, 0.9);
    cauldron(c, x, base + 0.12, -hz + 1.6, 0.6, 0.95);
  }
  for (let i = 0; i < 5; i++) lantern(c, (i - 2) * 0.12 * sx, wallTop - 1.15, cz, i === 2 ? 0.36 : 0.28);
}

/** One bay of palace doors: two leaves with lamp-lit lattice above, gilt waist panel, red skirt with a gold lozenge. */
function screenDoor(c: PropCtx, x: number, y0: number, w: number, h: number, lit: boolean): void {
  const { b } = c;
  const leaf = w / 2;
  surf(c, SURF.lacquer);
  for (const sgn of [-1, 1]) {
    const cx = x + (sgn * leaf) / 2;
    const a0 = cx - leaf / 2 + 0.05;
    const a1 = cx + leaf / 2 - 0.05;
    // skirt and waist
    panel(b, a0, y0 + 0.12, a1, y0 + h * 0.3, -0.03, shade(ARCH.lacquer, 0.8), -1, ARCH.lacquer);
    panel(b, a0, y0 + h * 0.31, a1, y0 + h * 0.385, -0.032, ARCH.goldDark, -1, ARCH.gold);
    if (!lowBuildDetail()) {
      const g = col(ARCH.gold);
      const my = y0 + 0.12 + (h * 0.3 - 0.12) / 2;
      const rx = leaf * 0.27;
      const ry = h * 0.095;
      b.quadC(cx, my - ry, -0.036, cx - rx, my, -0.036, cx, my + ry, -0.036, cx + rx, my, -0.036, g, g, g, g);
      const r = col(ARCH.lacquerDeep);
      const k = 0.66;
      b.quadC(cx, my - ry * k, -0.04, cx - rx * k, my, -0.04, cx, my + ry * k, -0.04, cx + rx * k, my, -0.04, r, r, r, r);
    }
    lattice(b, cx, y0 + h * 0.7, -0.01, leaf - 0.2, h * 0.56, ARCH.goldDark, -1, '#b98a4c', lit ? c.glow : null, 0.21);
    surf(c, SURF.lacquer);
  }
}

/** 鼎 bowl on three legs: lathe-turned, round-shaded bronze with a cast band and verdigris in the hollows. `r` = rim radius, `h` = height to the rim. */
export function cauldron(c: PropCtx, x: number, y: number, z: number, r: number, h: number): void {
  const { b } = c;
  surf(c, SURF.bronze);
  const metal = col('#7d6433');
  const green = col('#47907a');
  const dark = col('#2f3a2e');
  const t = new THREE.Color();
  const k = h / 0.95;
  const legH = 0.42 * k;
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * Math.PI * 2 + Math.PI / 2;
    const lx = x + Math.cos(a) * r * 0.62;
    const lz = z + Math.sin(a) * r * 0.62;
    b.addWith(PRIM.cylSmooth(6, 1.5), trs(lx, y + legH / 2, lz, 0, 0, 0, r * 0.12, legH, r * 0.12), (_x, ly) => t.copy(ly > 0 ? metal : green).multiplyScalar(ly > 0 ? 0.9 : 0.7));
  }
  const s = r / 0.6;
  b.addWith(cauldronBody(), trs(x, y + legH * 0.72, z, 0, 0, 0, s, (h - legH * 0.72) / 0.66, s), (lx, ly, lz) => {
    // cast band round the shoulder, polished rim, verdigris running down from it
    const a = Math.atan2(lz, lx);
    const n = 0.5 + 0.5 * Math.sin(a * 5 + ly * 9);
    if (ly > 0.6) return t.copy(metal).lerp(col(ARCH.gold), 0.35);
    if (ly > 0.36 && ly < 0.52) return t.copy(Math.cos(a * 8 + 0.01) > 0 ? metal : dark).multiplyScalar(ly > 0.48 ? 1.25 : 0.85);
    return t.copy(metal).lerp(green, 0.25 + 0.6 * n).multiplyScalar(0.55 + 0.6 * ly);
  });
  // cast bosses round the band
  if (!lowBuildDetail()) {
    const bossR = 0.575 * s;
    const by = y + legH * 0.72 + ((h - legH * 0.72) / 0.66) * 0.44;
    for (let i = 0; i < 8; i++) {
      const a = ((i + 0.5) / 8) * Math.PI * 2;
      b.push(trs(x + Math.cos(a) * bossR, by, z + Math.sin(a) * bossR, 0, -a, 0));
      b.add(PRIM.coneOpen(4), trs(0.02 * s, 0, 0, 0, 0, -Math.PI / 2, 0.075 * s, 0.07 * s, 0.075 * s), mixCol(metal, ARCH.gold, 0.35));
      b.pop();
    }
  }
  // upright ears
  for (const sgn of [-1, 1]) {
    const ex = x + sgn * r * 0.86;
    const ey = y + h - 0.02;
    const ew = r * 0.3;
    const eh = r * 0.42;
    const et = r * 0.09;
    for (const s2 of [-1, 1]) b.boxAt(ex, ey + eh / 2, z + s2 * ew * 0.42, et, eh, et, metal);
    b.boxAt(ex, ey + eh, z, et * 1.15, et * 1.1, ew * 0.84 + et * 1.4, mixCol(metal, ARCH.gold, 0.3));
  }
}

let cauldronGeo: THREE.BufferGeometry | null = null;
let cauldronGeoLow: THREE.BufferGeometry | null = null;
/** Unit bowl profile (rim radius 0.6, height 0.66), smooth normals. */
function cauldronBody(): THREE.BufferGeometry {
  const low = lowBuildDetail();
  const have = low ? cauldronGeoLow : cauldronGeo;
  if (have) return have;
  const prof: [number, number][] = low
    ? [
        [0.02, 0],
        [0.45, 0.14],
        [0.56, 0.4],
        [0.62, 0.66],
        [0.5, 0.64],
        [0.02, 0.5],
      ]
    : [
        [0.02, 0],
        [0.3, 0.035],
        [0.48, 0.15],
        [0.565, 0.33],
        [0.585, 0.37],
        [0.575, 0.5],
        [0.545, 0.56],
        [0.62, 0.625],
        [0.62, 0.66],
        [0.53, 0.655],
        [0.02, 0.5],
      ];
  const g = new THREE.LatheGeometry(prof.map(([r, y]) => new THREE.Vector2(r, y)), low ? 8 : 16);
  const ng = g.toNonIndexed();
  g.dispose();
  ng.deleteAttribute('uv');
  if (low) cauldronGeoLow = ng;
  else cauldronGeo = ng;
  return ng;
}

export function buildHouse(c: PropCtx): void {
  const { p, b } = c;
  const { sx, sy, sz } = p;
  const wallH = 0.58 * sy;
  const hx = sx / 2;
  const hz = sz / 2;
  const v = p.variant;
  const thatch = v === 3;
  const wallCol = v === 1 ? jitter(c, ARCH.woodLight, 0.1) : thatch ? jitter(c, ARCH.mudWall, 0.08) : jitter(c, mixCol(ARCH.wallWhite, '#d8c3a0', c.rand() * 0.35), 0.03);
  const y0 = 0.35;
  // foundation plinth down into the ground
  surf(c, SURF.paving);
  const deep = Math.min(-0.5, c.groundAt(0, 0) - 0.5);
  boxWalls(b, -hx - 0.1, -hz - 0.1, hx + 0.1, hz + 0.1, [deep, y0], shade(ARCH.stoneDark, 0.9), 3, 0.1, ARCH.stone);
  for (const [ax, az, bx, bz] of [
    [-hx - 0.1, -hz - 0.1, hx + 0.1, -hz],
    [-hx - 0.1, hz, hx + 0.1, hz + 0.1],
    [-hx - 0.1, -hz, -hx, hz],
    [hx, -hz, hx + 0.1, hz],
  ])
    floorFace(b, ax, az, bx, bz, y0, ARCH.stone, 9);
  const wallSurf = v === 1 ? SURF.planks : SURF.plaster;
  const frame = v === 1 ? ARCH.woodDark : ARCH.wood;
  const dh = Math.min(2.4, wallH - 0.7);
  const dw = Math.min(1.5, sx * 0.3);
  const f1 = wallH * 0.52; // two-storey hall / shop: top of the ground floor
  const storey = v === 2 ? f1 : wallH;
  const doorH = v === 2 ? Math.min(dh, f1 - y0 - 0.35) : dh;
  // (one household in two has its lamps lit; huts and lofts mostly dark)
  const home = c.rand() < (thatch ? 0.35 : 0.6);
  fourSides(c, hx, hz, (side, half) => {
    const windows: [number, number, number, number, boolean][] = [];
    const wy = y0 + Math.min(doorH * 0.64, storey - y0 - 0.75);
    const lit = (): boolean => home && c.rand() < 0.75;
    let posts: number[];
    if (side === 0) {
      const wing = half - dw / 2 - 0.3;
      const n = Math.max(1, Math.round(wing / 2.2));
      posts = [];
      for (const s of [-1, 1]) {
        for (let i = 0; i <= n; i++) posts.push(s * (dw / 2 + 0.33 + (i * (wing - 0.12)) / n));
        if (wing > 1.25 && sx > 4.5) windows.push([s * (dw / 2 + 0.33 + (wing - 0.12) / n / 2), wy, Math.min(1.1, wing / n - 0.45), 0.8, lit()]);
      }
    } else {
      const n = Math.max(1, Math.round((2 * half) / 2.0)) | 1; // odd: the middle bay is free for a window
      posts = evenPosts(half, n, 0.12);
      if (side > 1) windows.push([0, wy, Math.min(1.2, (2 * half) / n - 0.4), 0.8, lit()]);
      else if (v !== 1 && !thatch && n >= 3) for (const s of [-1, 1]) windows.push([(s * (2 * half)) / n, wy, 0.9, 0.7, lit()]);
    }
    wallSide(c, {
      hx: half,
      y0,
      y1: storey,
      surface: wallSurf,
      color: wallCol,
      dado: v === 1 ? 0 : thatch ? 0.45 : 0.62,
      dadoSurf: thatch ? SURF.stone : SURF.smallBrick,
      dadoColor: thatch ? ARCH.stone : mixCol(ARCH.brick, ARCH.stoneLight, 0.25),
      post: frame,
      posts,
      windows,
      rail: storey - y0 > 2.6 && v !== 1 ? wy - y0 + 0.62 : undefined,
    });
    // horizontal cladding battens on the timber house
    if (v === 1) {
      surf(c, SURF.planks);
      for (let y = 0.8; y < wallH - 0.3; y += lowBuildDetail() ? 0.9 : 0.45) panel(b, -half, y - 0.02, half, y + 0.02, -0.012, ARCH.woodDark);
    }
    if (side === 0) door(b, 0, y0, 0, dw, doorH, thatch ? ARCH.wood : ARCH.lacquerDeep);
    // top beam
    surf(c, SURF.planks);
    strip(b, -half - 0.05, storey - 0.25, half + 0.05, storey, 0, 0.06, frame);
  });
  // corner posts
  surf(c, SURF.woodV);
  for (const x of [-hx, hx]) for (const z of [-hz, hz]) boxWalls(b, x - 0.13, z - 0.13, x + 0.13, z + 0.13, [y0 - 0.02, y0 + 0.5, storey], frame, 9, 0.06);
  const tile = jitter(c, v === 1 ? ARCH.roofTileDark : ARCH.roofTile, 0.05);
  if (v === 2) {
    // mid eave (a skirt round the upper floor), upper floor with a run of windows
    hipRoof(b, 0, f1, 0, sx, sz, 0.9, { ...roofExtras(c), color: tile, overhang: 0.7, ridge: 1, upturn: 0.3, plain: true, inner: [hx * 0.9, hz * 0.9], rafters: 0.7, rafterColor: ARCH.woodLight });
    const uy = f1 + 0.2;
    c.ao.push(0, (uy + wallH) / 2, 0, hx * 0.9, (wallH - uy) / 2, hz * 0.9);
    fourSides(c, hx * 0.9, hz * 0.9, (side, half) => {
      const n = Math.max(1, Math.round((2 * half) / 1.8));
      const w = (2 * half) / n;
      const windows: [number, number, number, number, boolean][] = [];
      for (let i = 0; i < n; i++) if (side === 0 || (side === 1 ? i % 2 === 0 : i === n >> 1)) windows.push([-half + (i + 0.5) * w, f1 + (wallH - f1) * 0.58, Math.min(1.15, w - 0.4), 0.85, home && c.rand() < 0.6]);
      wallSide(c, { hx: half, y0: uy, y1: wallH, surface: wallSurf, color: wallCol, post: frame, posts: evenPosts(half, n), windows, frame: ARCH.lacquerDeep });
      surf(c, SURF.lacquer);
      // painted sill board
      strip(b, -half, uy + 0.22, half, uy + 0.38, 0, 0.05, ARCH.lacquerDeep);
      surf(c, SURF.planks);
      strip(b, -half - 0.05, wallH - 0.22, half + 0.05, wallH, 0, 0.06, frame);
    });
    // shop sign
    c.cloth.add(PRIM.box(), trs(hx - 0.8, f1 - 1.1, -hz - 0.35, 0, 0, 0, 0.5, 1.6, 0.02), '#a8281c');
    panel(c.cloth, hx - 0.92, f1 - 1.65, hx - 0.68, f1 - 0.55, -hz - 0.365, ARCH.gold, -1);
  }
  // roof
  const roofH = sy - wallH;
  if (thatch) {
    // thatch: steep, no upturn, laid in thick courses with a ragged lip
    hipRoof(b, 0, wallH, 0, sx, sz, roofH, {
      ...roofExtras(c),
      color: jitter(c, mixCol(ARCH.thatch, '#8d8468', c.rand() * 0.4), 0.06),
      overhang: 0.6,
      ridge: 0.8,
      curve: 1.05,
      upturn: 0,
      stripes: false,
      plain: true,
      nu: 5,
      underside: ARCH.thatchDark,
      fascia: ARCH.thatchDark,
      rafters: 0.8,
      rafterColor: ARCH.wood,
      thickness: 0.3,
      surface: SURF.thatch,
    });
    // rolled straw ridge pinned by crossed bamboo
    const L = Math.max(0.5, sx - sz) * 0.8 + 0.5;
    surf(c, SURF.thatch);
    b.add(PRIM.cyl(7), trs(0, sy - 0.02, 0, 0, 0, Math.PI / 2, 0.19, L, 0.24), shade(ARCH.thatch, 0.78));
    surf(c, SURF.plain);
    if (!lowBuildDetail()) {
      const n = Math.max(2, Math.round(L / 0.7));
      for (let i = 0; i < n; i++) {
        const x = -L / 2 + ((i + 0.5) * L) / n;
        for (const s of [-1, 1]) b.pole(V(x, sy - 0.32, s * 0.42), V(x + 0.04 * s, sy + 0.42, -s * 0.2), 0.032, '#9a8248', 4);
      }
      // the harvest hung to dry under the eave
      for (const s of [-1, 1]) {
        const x = s * (dw / 2 + 0.5);
        const red = c.rand() < 0.5;
        for (let k = 0; k < 3; k++) b.add(PRIM.coneOpen(5), trs(x, wallH - 0.42 - k * 0.2, -hz - 0.16, Math.PI, 0, 0, 0.09, 0.26, 0.09), red ? '#a8301c' : '#d0a040');
      }
    }
  } else {
    const wide = v === 4;
    hipRoof(b, 0, wallH, 0, sx, sz, roofH, {
      ...roofExtras(c),
      color: tile,
      overhang: wide ? 0.9 : 0.6,
      ridge: 0.75,
      upturn: wide ? 0.35 : 0.45,
      curve: 1.6,
      rafters: 0.7,
      rafterColor: ARCH.woodLight,
    });
  }
  // eave lanterns on city houses
  if ((v === 0 || v === 2) && c.rand() < 0.5) {
    // under the main eaves: over the heads of people at the door, whom they must not hide
    const ly = wallH - 0.45;
    lantern(c, -dw / 2 - 0.5, ly, -hz - 0.45, 0.2);
    lantern(c, dw / 2 + 0.5, ly, -hz - 0.45, 0.2);
  }
}

export function buildPavilion(c: PropCtx): void {
  const { p, b } = c;
  const { sx, sy, sz } = p;
  const pillarTop = 0.3 + 0.55 * sy;
  surf(c, SURF.paving);
  boxWalls(b, -sx / 2, -sz / 2, sx / 2, sz / 2, [-0.6, 0.3], shade(ARCH.stoneLight, 0.85), 3, 0.08, ARCH.stoneLight);
  floorFace(b, -sx / 2, -sz / 2, sx / 2, sz / 2, 0.3, mixCol(ARCH.stoneLight, ARCH.marble, 0.5), 0.9);
  surf(c, SURF.plain);
  const pillars = pavilionPillars(p);
  for (const pp of pillars) pillar(b, pp.lx, 0.3, pp.lz, 0.22, pillarTop - 0.3);
  // painted beams around the top, a fretwork frieze (挂落) under them, benches (美人靠) on three sides
  const bx = sx / 2 - 0.35;
  const bz = sz / 2 - 0.35;
  surf(c, SURF.lacquer);
  fourSides(c, bx, bz, (_side, half) => {
    paintedBeam(b, -half, half, pillarTop - 0.45, pillarTop, -0.12, 0.12, 2.6);
    if (lowBuildDetail()) return;
    const y1 = pillarTop - 0.45;
    const y0 = y1 - 0.26;
    for (const f of [-1, 1]) {
      panel(b, -half + 0.2, y0, half - 0.2, y0 + 0.04, f * 0.02, ARCH.lacquerDeep, f);
      const n = Math.max(4, Math.round((2 * half) / 0.3));
      for (let i = 1; i < n; i++) panel(b, -half + (i * 2 * half) / n - 0.018, i % 2 ? y0 : y0 + 0.1, -half + (i * 2 * half) / n + 0.018, y1, f * 0.02, ARCH.lacquerDeep, f);
    }
  });
  const seat = shade(ARCH.pillarRedDark, 1.2);
  boxMM(b, -bx, 0.3, bz - 0.2, bx, 0.75, bz + 0.05, seat);
  boxMM(b, -bx - 0.05, 0.3, -bz * 0.6, -bx + 0.2, 0.75, bz, seat);
  boxMM(b, bx - 0.2, 0.3, -bz * 0.6, bx + 0.05, 0.75, bz, seat);
  // stone table
  surf(c, SURF.marble);
  b.cylAt(0, 0.3, 0, 0.18, 0.6, ARCH.marbleShade, 6, 0.7);
  b.cylAt(0, 0.9, 0, 0.55, 0.08, ARCH.marble, 10);
  // roof: pyramid for squarish plans, hip for long ones
  const square = Math.abs(sx - sz) < 1.5;
  hipRoof(b, 0, pillarTop, 0, sx + 0.2, sz + 0.2, sy - pillarTop, {
    ...roofExtras(c),
    color: p.variant % 2 === 1 ? ARCH.roofGreen : ARCH.roofTile,
    overhang: 0.6,
    ridge: square ? 0 : 0.6,
    upturn: 0.65,
    curve: 1.9,
    ornate: true,
    fascia: ARCH.lacquerDeep,
    underside: '#33584c',
    rafters: 0.5,
    rafterColor: ARCH.azurite,
    rafterLen: 1.6,
  });
  lantern(c, 0, pillarTop - 0.6, -bz, 0.22);
}

export function buildWatchtower(c: PropCtx): void {
  const { p, b } = c;
  const { sx, sy, sz } = p;
  const hx = sx / 2;
  const hz = sz / 2;
  const top = sy;
  const timber = p.variant === 1;
  if (timber) {
    // timber-clad block with corner legs and cross bracing
    surf(c, SURF.planks);
    boxWalls(b, -hx + 0.1, -hz + 0.1, hx - 0.1, hz - 0.1, wallRows(-0.4, top - 0.2), shade(jitter(c, ARCH.woodLight, 0.08), 0.9), 2, 0.12);
    surf(c, SURF.woodV);
    for (const [x, z] of [
      [-hx, -hz],
      [hx, -hz],
      [-hx, hz],
      [hx, hz],
    ])
      b.boxAt(x * 0.95, top / 2 - 0.2, z * 0.95, 0.35, top + 0.4, 0.35, ARCH.woodDark);
    for (let y = 1.5; y < top - 0.5; y += 2.2) {
      b.add(PRIM.box(), trs(0, y + 1, -hz - 0.02, 0, 0, Math.atan2(2.2, sx), Math.hypot(sx, 2.2), 0.14, 0.08), ARCH.woodDark);
      b.add(PRIM.box(), trs(0, y + 1, hz + 0.02, 0, 0, -Math.atan2(2.2, sx), Math.hypot(sx, 2.2), 0.14, 0.08), ARCH.woodDark);
    }
    surf(c, SURF.planks);
    boxWalls(b, -hx - 0.1, -hz - 0.1, hx + 0.1, hz + 0.1, [top - 0.25, top], ARCH.woodDark, 6);
    floorFace(b, -hx - 0.1, -hz - 0.1, hx + 0.1, hz + 0.1, top, ARCH.wood, 1.2);
  } else {
    const brick = jitter(c, ARCH.brick, 0.04);
    surf(c, SURF.brick);
    boxWalls(b, -hx, -hz, hx, hz, wallRows(0.9, top - 0.2), shade(brick, 0.94), 2, 0.12, shade(brick, 1.06));
    courses(c, -hx, hx, 0, top, -hz, hz, shade(ARCH.brick, 0.8));
    surf(c, SURF.paving);
    boxWalls(b, -hx, -hz, hx, hz, [-0.5, 0.9], mixCol(ARCH.stoneDark, '#59604f', 0.35), 3, 0.1, ARCH.stoneDark);
    boxWalls(b, -hx - 0.15, -hz - 0.15, hx + 0.15, hz + 0.15, [top - 0.2, top], ARCH.stone, 6);
    floorFace(b, -hx - 0.15, -hz - 0.15, hx + 0.15, hz + 0.15, top, mixCol(ARCH.stone, ARCH.earth, 0.2), 1.2);
    // arrow slits
    surf(c, SURF.plain);
    for (let y = 2.5; y < top - 1; y += 3) b.boxAt(0, y, -hz - 0.02, 0.25, 1.0, 0.04, '#1a1410');
  }
  // parapets on the platform (back gap for the stairs)
  const pt = WT_PARAPET_T;
  const ph = WT_PARAPET_H;
  const pc = timber ? ARCH.wood : ARCH.brick;
  surf(c, timber ? SURF.planks : SURF.brick);
  boxMM(b, -hx, top, -hz, hx, top + ph, -hz + pt, pc);
  boxMM(b, -hx, top, -hz, -hx + pt, top + ph, hz, pc);
  boxMM(b, hx - pt, top, -hz, hx, top + ph, hz, pc);
  const seg = (sx - WT_GAP) / 2;
  boxMM(b, -hx, top, hz - pt, -hx + seg, top + ph, hz, pc);
  boxMM(b, hx - seg, top, hz - pt, hx, top + ph, hz, pc);
  if (!timber) merlons(c, -hx, hx, top + ph, -hz + pt / 2, pt, 0.35, ARCH.brick);
  // corner posts + roof
  surf(c, timber ? SURF.woodV : SURF.plain);
  for (const lx of [-(hx - 0.18), hx - 0.18]) for (const lz of [-(hz - 0.18), hz - 0.18]) b.cylAt(lx, top + ph * 0.5, lz, 0.18, WT_POST_H - ph * 0.5, timber ? ARCH.woodDark : ARCH.lacquer, 6);
  if (!timber) {
    surf(c, SURF.lacquer);
    fourSides(c, hx - 0.18, hz - 0.18, (_side, half) => paintedBeam(b, -half, half, top + WT_POST_H - 0.38, top + WT_POST_H, -0.1, 0.1, 2.8));
  }
  hipRoof(b, 0, top + WT_POST_H, 0, sx + 0.6, sz + 0.6, 1.6, { ...roofExtras(c),
    color: timber ? '#94804f' : ARCH.roofTile,
    overhang: 0.6,
    ridge: 0.2,
    upturn: timber ? 0.1 : 0.45,
    stripes: !timber,
    surface: timber ? SURF.thatch : SURF.roof,
    fascia: timber ? ARCH.thatchDark : ARCH.lacquerDeep,
    rafters: 0.62,
    rafterColor: timber ? ARCH.woodLight : ARCH.malachite,
    rafterLen: 1.1,
  });
  // signal flag
  surf(c, SURF.woodV);
  c.b.rod(V(hx - 0.3, top + WT_POST_H + 1, hz - 0.3), V(hx - 0.3, top + WT_POST_H + 3.2, hz - 0.3), 0.05, ARCH.woodDark, 4);
}

export { GATE_LINTEL };
