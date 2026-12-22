// Chinese curved roofs (庑殿 hip roofs / 攒尖 pyramids) with concave slopes,
// upturned corner eaves, tile-row striping, a dark underside and ridge
// ornaments. Built into a GeoBuilder in the current local frame.
import * as THREE from 'three';
import { GeoBuilder, PRIM, col, lowBuildDetail, shade, trs, type ColorLike } from '../core/geo';
import { SURF, packSurf, type SurfId } from '../core/structureMaterial';
import type { CamOccluderSink } from '../camera/camOccluders';
import { ARCH } from '../palette';

const _n = new THREE.Vector3();
const _ab = new THREE.Vector3();
const _ac = new THREE.Vector3();

/** Quad with automatic winding: its normal points along `outward` (dot > 0). */
export function face(
  b: GeoBuilder,
  a: THREE.Vector3,
  bb: THREE.Vector3,
  c: THREE.Vector3,
  d: THREE.Vector3,
  color: ColorLike,
  outward: THREE.Vector3,
): void {
  _ab.subVectors(bb, a);
  _ac.subVectors(c, a);
  _n.crossVectors(_ab, _ac);
  if (_n.dot(outward) >= 0) b.quad(a, bb, c, d, color);
  else b.quad(a, d, c, bb, color);
}

/** Triangle with automatic winding. */
export function tri(b: GeoBuilder, a: THREE.Vector3, bb: THREE.Vector3, c: THREE.Vector3, color: ColorLike, outward: THREE.Vector3): void {
  _ab.subVectors(bb, a);
  _ac.subVectors(c, a);
  _n.crossVectors(_ab, _ac);
  if (_n.dot(outward) >= 0) b.tri(a, bb, c, color);
  else b.tri(a, c, bb, color);
}

export interface RoofOptions {
  /** eave overhang beyond the footprint (m) */
  overhang?: number;
  /** ridge length as a fraction of (width - depth); 0 = pyramid */
  ridge?: number;
  /** concavity exponent (1 = straight) */
  curve?: number;
  /** corner upturn height (m) */
  upturn?: number;
  /** roof thickness at the eave (m) */
  thickness?: number;
  color: ColorLike;
  underside?: ColorLike;
  ridgeColor?: ColorLike;
  /** gold finial / ridge beasts */
  ornate?: boolean;
  /** tile-row striping */
  stripes?: boolean;
  /** omit the ridge ornaments (thatch) */
  plain?: boolean;
  nu?: number;
  nv?: number;
  /** texture layer of the roof surface in AI-art mode (default roof tiles; thatch / cloth: plain) */
  surface?: SurfId;
  /**
   * builder for the roof shell (tiles, fascia, underside) in the same frame as
   * `b` — the double-sided one, so a camera inside the shell never looks at
   * culled / black faces (default: `b`). It must carry the 'aSurf' channel too
   * (world.ts gives the cloth builders one), so the shell keeps its AI-art
   * roof-tile texture: the double-sided structure material draws it.
   */
  shell?: GeoBuilder;
  /** register the roof volume (eave underside → ridge, overhang included) as a camera occluder */
  occ?: CamOccluderSink | null;
  /** baked-occlusion boxes of the prop (world/structAo.ts): the roof adds its overhanging eave */
  ao?: number[] | null;
  /**
   * half extents (x, z) of the storey standing on a skirt roof: the slopes stop
   * just inside it instead of running on, hidden, to the ridge
   */
  inner?: readonly [number, number];
  /** painted board under the drip edge (default: a darker roof colour) */
  fascia?: ColorLike;
  /** painted rafters (椽子) under the overhang, one every this many metres (full detail only) */
  rafters?: number;
  rafterColor?: ColorLike;
  /** how far in the rafters run (m from the eave edge; default the overhang) */
  rafterLen?: number;
}

/** Camera occluder tiers of a roof, as fractions of its height (eave → ridge). */
const OCC_CUTS = [0, 0.12, 0.26, 0.42, 0.6, 0.8, 1] as const;

/**
 * Hip roof over a w×d footprint centred at (cx, cz), eave at y0, ridge at y0+h.
 * The ridge runs along X (the longer side should be w).
 */
export function hipRoof(b: GeoBuilder, cx: number, y0: number, cz: number, w: number, d: number, h: number, o: RoofOptions): void {
  const sb = o.shell ?? b;
  const prev = b.extra;
  const prevShell = sb.extra;
  try {
    hipRoofRaw(b, sb, cx, y0, cz, w, d, h, o);
  } finally {
    sb.extra = prevShell;
    b.extra = prev;
  }
}

const _c = [new THREE.Color(), new THREE.Color(), new THREE.Color(), new THREE.Color()];

/** Quad with a colour per corner and automatic winding (as face()). */
function faceC(b: GeoBuilder, p0: THREE.Vector3, p1: THREE.Vector3, p2: THREE.Vector3, p3: THREE.Vector3, c0: THREE.Color, c1: THREE.Color, c2: THREE.Color, c3: THREE.Color, outward: THREE.Vector3): void {
  _ab.subVectors(p1, p0);
  _ac.subVectors(p2, p0);
  _n.crossVectors(_ab, _ac);
  if (_n.dot(outward) >= 0) b.quadC(p0.x, p0.y, p0.z, p1.x, p1.y, p1.z, p2.x, p2.y, p2.z, p3.x, p3.y, p3.z, c0, c1, c2, c3);
  else b.quadC(p0.x, p0.y, p0.z, p3.x, p3.y, p3.z, p2.x, p2.y, p2.z, p1.x, p1.y, p1.z, c0, c3, c2, c1);
}

/**
 * 鸱吻: the fish-tailed beast that swallows the end of the main ridge — a flat
 * silhouette curling back over the roof, `dir` = the way out along the ridge.
 */
const CHIWEN: readonly (readonly [number, number])[] = [
  [-0.34, -0.12],
  [0.2, -0.12],
  [0.27, 0.3],
  [0.16, 0.66],
  [-0.12, 0.9],
  [-0.4, 0.84],
  [-0.14, 0.62],
  [-0.1, 0.36],
  [-0.34, 0.24],
];
const CHIWEN_LOW: readonly (readonly [number, number])[] = [
  [-0.3, -0.12],
  [0.22, -0.12],
  [0.16, 0.66],
  [-0.36, 0.86],
  [-0.08, 0.4],
];
function chiwen(b: GeoBuilder, x: number, y: number, z: number, dir: number, s: number, color: ColorLike, tip: ColorLike): void {
  const pts = lowBuildDetail() ? CHIWEN_LOW : CHIWEN;
  const t = 0.11 * s;
  const lo = col(color);
  const hi = col(tip);
  const P = (i: number, sz: number): THREE.Vector3 => new THREE.Vector3(x + pts[i][0] * dir * s, y + pts[i][1] * s, z + sz * t);
  const C = (i: number): THREE.Color => (pts[i][1] > 0.5 ? hi : lo);
  const n = pts.length;
  // the two flanks, fanned as strips between the outer and the inner curve
  for (const sz of [-1, 1]) {
    const out = new THREE.Vector3(0, 0, sz);
    for (let i = 0, j = n - 1; j - i >= 2; ) {
      if (j - i >= 3) {
        faceC(b, P(i, sz), P(i + 1, sz), P(j - 1, sz), P(j, sz), C(i), C(i + 1), C(j - 1), C(j), out);
        i++;
        j--;
      } else {
        tri(b, P(i, sz), P(i + 1, sz), P(j, sz), C(i + 1), out);
        break;
      }
    }
  }
  // the edge (the bottom sits on the ridge: skipped)
  for (let i = 1; i < n; i++) {
    const j = (i + 1) % n;
    const ex = (pts[j][0] - pts[i][0]) * dir;
    const ey = pts[j][1] - pts[i][1];
    faceC(b, P(i, -1), P(j, -1), P(j, 1), P(i, 1), C(i), C(j), C(j), C(i), new THREE.Vector3(ey * dir, -ex * dir, 0));
  }
}

function hipRoofRaw(b: GeoBuilder, sb: GeoBuilder, cx: number, y0: number, cz: number, w: number, d: number, h: number, o: RoofOptions): void {
  const surface = o.surface ?? SURF.roof;
  const tileSurf = packSurf(surface);
  const oh = o.overhang ?? 0.6;
  const W = w + oh * 2;
  const D = d + oh * 2;
  const ridgeFrac = o.ridge ?? 0.6;
  const R = Math.max(0, (W - D) * ridgeFrac + (w > d ? 0 : 0));
  const curve = o.curve ?? 1.7;
  const up = o.upturn ?? Math.min(0.8, 0.12 * Math.min(W, D));
  const th = o.thickness ?? 0.18;
  // (low detail: half the tessellation — the curve reads as facets, the silhouette stays)
  const low = lowBuildDetail();
  let vTop = 1;
  if (o.inner) {
    const vx = (W / 2 - o.inner[0]) / Math.max(0.01, W / 2 - R / 2);
    const vz = 1 - o.inner[1] / (D / 2);
    vTop = Math.min(1, Math.max(vx, vz) + 0.05);
  }
  const nu = low ? Math.max(2, Math.ceil((o.nu ?? 6) / 2)) : (o.nu ?? 6);
  const nv0 = low ? Math.max(2, Math.ceil((o.nv ?? 4) / 2)) : (o.nv ?? 4);
  const nv = vTop < 1 ? Math.max(low ? 1 : 2, Math.ceil(nv0 * vTop - 0.01)) : nv0;
  const base = col(o.color);
  const under = o.underside ? col(o.underside) : shade('#4a3222', 1);
  const stripes = o.stripes !== false;
  if (o.occ) {
    // stepped boxes hugging the concave roof, eave overhang included (the sim's
    // colliders stop at the wall footprint): tier i spans [cut i, cut i+1] of the
    // height, its extent taken at the tier bottom for the eave tier (the part the
    // camera boom meets first) and 35 % up the tier above it
    for (let i = 0; i + 1 < OCC_CUTS.length; i++) {
      const f0 = OCC_CUTS[i];
      const f1 = OCC_CUTS[i + 1];
      const v = i === 0 ? 0 : Math.pow(f0 + 0.35 * (f1 - f0), 1 / curve);
      const hzT = (D / 2) * (1 - v);
      const hxT = (W / 2) * (1 - v) + (R / 2) * v;
      const yb = y0 + h * f0 - (i === 0 ? th + 0.05 : 0);
      const yt = y0 + h * f1;
      o.occ.addLocalBox(b.frame, cx, (yb + yt) / 2, cz, hxT, (yt - yb) / 2, hzT);
    }
  }
  // the overhang shades what is under it (a thin sheet at the drip edge: the
  // roof's own slopes and soffit stand clear of it)
  o.ao?.push(cx, y0 + 0.005, cz, W / 2, 0.005, D / 2);
  // surface point: side s ∈ {front(-Z), back(+Z), left(-X), right(+X)}; u across [0..1], v eave→ridge [0..1]
  const pt = (side: number, u: number, v: number, lift: number): THREE.Vector3 => {
    const hv = h * Math.pow(v, curve);
    const corner = Math.pow(Math.abs(2 * u - 1), 3) * Math.pow(1 - v, 2);
    const y = y0 + hv + up * corner + lift;
    if (side === 0 || side === 1) {
      const sgn = side === 0 ? -1 : 1;
      const halfLen = (W / 2) * (1 - v) + (R / 2) * v;
      const x = -halfLen + 2 * halfLen * u;
      const z = sgn * (D / 2) * (1 - v);
      return new THREE.Vector3(cx + x, y, cz + z);
    }
    const sgn = side === 2 ? -1 : 1;
    const halfLen = (D / 2) * (1 - v);
    const z = -halfLen + 2 * halfLen * u;
    const x = sgn * ((W / 2) * (1 - v) + (R / 2) * v);
    return new THREE.Vector3(cx + x, y, cz + z);
  };
  const outward = [new THREE.Vector3(0, 1, -1), new THREE.Vector3(0, 1, 1), new THREE.Vector3(-1, 1, 0), new THREE.Vector3(1, 1, 0)];
  // (coarser across than the tiles, but not on the already coarse low-detail grid:
  // its chords would cut up through the curling corners)
  const underNu = low ? nu : Math.max(2, Math.floor(nu / 2));
  // painted slopes: the tiles pale toward the dry ridge and darken to a damp drip
  // edge; thatch is laid in courses, each one's lower lip catching the light
  const thatch = surface === SURF.thatch;
  const tone = (out: THREE.Color, i: number, v: number, lip: boolean): THREE.Color => {
    const wear = (thatch ? 0.98 : 0.94) + (thatch ? 0.04 : 0.12) * (((i * 7 + Math.round(v * 8) * 3) % 5) / 4);
    const k = thatch ? (lip ? 1.05 : 0.86) * wear : stripes ? (0.86 + 0.26 * v) * wear : 0.86 + 0.2 * v;
    return out.copy(base).multiplyScalar(k);
  };
  const lip = o.fascia ? col(o.fascia) : shade(o.color, 0.5);
  const drip = shade(o.color, thatch ? 0.9 : 0.72);
  const underIn = shade(under, 0.6);
  // grid rows shared by the slopes and the soffit
  const rows: number[] = [];
  for (let j = 0; j <= nv; j++) rows.push((j / nv) * vTop);
  for (let side = 0; side < 4; side++) {
    const out = outward[side];
    const down = out.clone().setY(-1);
    const flat = out.clone().setY(0);
    // the shell (tiles + fascia, then the underside) goes into `sb`: its surface id
    sb.extra = tileSurf;
    let prev: THREE.Vector3[] = rows.map((v) => pt(side, 0, v, 0));
    for (let i = 0; i < nu; i++) {
      const u1 = (i + 1) / nu;
      const next = rows.map((v) => pt(side, u1, v, 0));
      for (let j = 0; j < nv; j++) {
        faceC(sb, prev[j], next[j], next[j + 1], prev[j + 1], tone(_c[0], i, rows[j], true), tone(_c[1], i + 1, rows[j], true), tone(_c[2], i + 1, rows[j + 1], false), tone(_c[3], i, rows[j + 1], false), out);
      }
      // eave edge: tile ends above, painted board below
      const a0 = prev[0].clone();
      const a1 = next[0].clone();
      a0.y -= th;
      a1.y -= th;
      if (!thatch) sb.extra = SURF.plain;
      faceC(sb, prev[0], next[0], a1, a0, drip, drip, lip, lip, flat);
      sb.extra = tileSurf;
      prev = next;
    }
    // underside follows the same curved grid (coarser across) so it never pokes through the top
    sb.extra = SURF.plain;
    for (let i = 0; i < underNu; i++) {
      const u0 = i / underNu;
      const u1 = (i + 1) / underNu;
      for (let j = 0; j < nv; j++) {
        faceC(sb, pt(side, u0, rows[j], -th), pt(side, u1, rows[j], -th), pt(side, u1, rows[j + 1], -th), pt(side, u0, rows[j + 1], -th), under, under, underIn, underIn, down);
      }
    }
    // painted rafters: flat ribbons just under the soffit, one end at the drip edge
    if (o.rafters && !low) {
      const lenSide = side < 2 ? W : D;
      const n = Math.max(2, Math.round((lenSide - 0.6) / o.rafters));
      const vi = Math.min(vTop, (2 * (o.rafterLen ?? oh)) / D);
      const half = 0.055;
      const rcol = col(o.rafterColor ?? ARCH.woodLight);
      const rin = shade(rcol, 0.55);
      for (let i = 0; i <= n; i++) {
        const x = -lenSide / 2 + 0.3 + (i * (lenSide - 0.6)) / n;
        const at = (xx: number, v: number, lift: number): THREE.Vector3 => {
          // u of a constant offset along the eave (rafters run straight in)
          const half0 = side < 2 ? (W / 2) * (1 - v) + (R / 2) * v : (D / 2) * (1 - v);
          return pt(side, Math.min(1, Math.max(0, 0.5 + xx / (2 * half0))), v, lift);
        };
        if (Math.abs(x) > (side < 2 ? (W / 2) * (1 - vi) + (R / 2) * vi : (D / 2) * (1 - vi)) - 0.05) continue; // (the hips keep clear)
        faceC(sb, at(x - half, 0.012, -th - 0.05), at(x + half, 0.012, -th - 0.05), at(x + half, vi, -th - 0.05), at(x - half, vi, -th - 0.05), rcol, rcol, rin, rin, down);
      }
    }
  }
  b.extra = SURF.plain;
  if (o.plain) return;
  const glazed = surface === SURF.glazed;
  b.extra = glazed ? packSurf(SURF.lacquer) : SURF.plain;
  // ridge beam + corner ridges
  const rc = col(o.ridgeColor ?? shade(o.color, 0.7));
  const rcHi = shade(rc, 1.35);
  const orn = o.ornate ? col('#d8ac4c') : shade(rc, 1.5);
  const top = y0 + h;
  if (R > 0.2) {
    // 正脊: a tall ridge course under a lighter cap
    const hx = (R + 0.2) / 2;
    for (const sz of [-1, 1]) {
      const z = cz + sz * 0.13;
      faceC(b, new THREE.Vector3(cx - hx, top - 0.08, z), new THREE.Vector3(cx + hx, top - 0.08, z), new THREE.Vector3(cx + hx, top + 0.24, z), new THREE.Vector3(cx - hx, top + 0.24, z), rc, rc, rcHi, rcHi, new THREE.Vector3(0, 0, sz));
    }
    b.boxAt(cx, top + 0.27, cz, R + 0.24, 0.08, 0.34, rcHi);
  } else b.boxAt(cx, top + 0.1, cz, 0.35, 0.3, 0.35, rc);
  // hip ridges from ridge ends to the corners
  for (const [sx, sz] of [
    [-1, -1],
    [1, -1],
    [-1, 1],
    [1, 1],
  ]) {
    const a = new THREE.Vector3(cx + (sx * R) / 2, top + 0.05, cz);
    const c = pt(sz < 0 ? 0 : 1, sx < 0 ? 0 : 1, 0, 0.05);
    const mid = pt(sz < 0 ? 0 : 1, sx < 0 ? 0 : 1, 0.5, 0.08);
    b.pole(a, mid, 0.11, rc, 4);
    b.pole(mid, c, 0.11, rc, 4);
    // 翘角: the corner tip sweeps up and out in two steps
    const t1 = new THREE.Vector3(c.x + sx * 0.2, c.y + 0.16, c.z + sz * 0.2);
    const t2 = new THREE.Vector3(c.x + sx * 0.3, c.y + 0.44, c.z + sz * 0.3);
    // (each step starts a little inside the one before: no gap at the bend)
    const c0 = c.clone().addScaledVector(mid.clone().sub(c).normalize(), 0.12);
    const t0 = t1.clone().lerp(c, 0.35);
    if (low) b.pole(c0, t2, 0.07, rc, 4);
    else {
      b.pole(c0, t1, 0.115, rc, 4, 0.75);
      b.pole(t0, t2, 0.085, orn, 4, 0.25);
      // 走兽: small beasts riding the lower hip
      if (o.ornate)
        for (let k = 0; k < 3; k++) {
          const f = 0.14 + k * 0.16;
          b.add(PRIM.octa(), trs(c.x + (mid.x - c.x) * f, c.y + (mid.y - c.y) * f + 0.2, c.z + (mid.z - c.z) * f, 0, 0, 0, 0.08, 0.15, 0.08), orn);
        }
    }
  }
  // ridge-end ornaments (鸱吻)
  if (R > 0.2) {
    const s = Math.min(1.25, 0.62 + 0.09 * h) * (o.ornate ? 1.15 : 1);
    for (const sx of [-1, 1]) chiwen(b, cx + (sx * R) / 2, top + 0.2, cz, sx, s, o.ornate ? '#b98a30' : rc, orn);
  } else {
    // pyramid finial (宝顶)
    b.extra = packSurf(SURF.lacquer);
    b.cylAt(cx, top, cz, 0.18, 0.35, orn, 8);
    b.add(PRIM.sphereSmooth(8, 6), trs(cx, top + 0.55, cz, 0, 0, 0, 0.26), orn);
  }
}


/** Simple gable-like coping roof along X on top of a wall (w×d at y0). */
export function copingRoof(b: GeoBuilder, cx: number, y0: number, cz: number, w: number, d: number, h: number, color: ColorLike): void {
  const hw = w / 2;
  const hd = d / 2;
  const v = (x: number, y: number, z: number): THREE.Vector3 => new THREE.Vector3(cx + x, y, cz + z);
  const prev = b.extra;
  b.extra = packSurf(SURF.roof);
  face(b, v(-hw, y0, -hd), v(hw, y0, -hd), v(hw, y0 + h, 0), v(-hw, y0 + h, 0), color, new THREE.Vector3(0, 1, -1));
  face(b, v(-hw, y0, hd), v(hw, y0, hd), v(hw, y0 + h, 0), v(-hw, y0 + h, 0), shade(color, 0.9), new THREE.Vector3(0, 1, 1));
  tri(b, v(-hw, y0, -hd), v(-hw, y0, hd), v(-hw, y0 + h, 0), shade(color, 0.8), new THREE.Vector3(-1, 0, 0));
  tri(b, v(hw, y0, -hd), v(hw, y0, hd), v(hw, y0 + h, 0), shade(color, 0.8), new THREE.Vector3(1, 0, 0));
  b.extra = SURF.plain;
  face(b, v(-hw, y0, -hd), v(hw, y0, -hd), v(hw, y0, hd), v(-hw, y0, hd), shade(color, 0.5), new THREE.Vector3(0, -1, 0));
  b.boxAt(cx, y0 + h, cz, w, 0.08, 0.1, shade(color, 0.75));
  b.extra = prev;
}
