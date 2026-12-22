// Procedural geometry toolkit: a triangle accumulator (GeoBuilder) that merges
// transformed primitives into ONE non-indexed BufferGeometry with per-vertex
// colours (and optional rigid skin bone indices / an extra scalar channel).
// Everything static in the world and every character is built with this, so a
// whole building or a whole hero is a single draw call.
import * as THREE from 'three';

export type ColorLike = THREE.ColorRepresentation | THREE.Color;

const colorCache = new Map<string | number, THREE.Color>();

/** Cached THREE.Color (linear working space) for an sRGB hex / css colour. Do not mutate. */
export function col(c: ColorLike): THREE.Color {
  if (c instanceof THREE.Color) return c;
  const key = typeof c === 'number' ? c : String(c);
  let v = colorCache.get(key);
  if (!v) {
    v = new THREE.Color(c as THREE.ColorRepresentation);
    colorCache.set(key, v);
  }
  return v;
}

/** Mix two colours (returns a new Color). */
export function mixCol(a: ColorLike, b: ColorLike, t: number): THREE.Color {
  return col(a).clone().lerp(col(b), t);
}

/** Scale a colour's brightness (returns a new Color). */
export function shade(c: ColorLike, k: number): THREE.Color {
  return col(c).clone().multiplyScalar(k);
}

// ── Primitive templates (unit sized, cached) ────────────────────────────────
const primCache = new Map<string, THREE.BufferGeometry>();

function prim(key: string, make: () => THREE.BufferGeometry): THREE.BufferGeometry {
  let g = primCache.get(key);
  if (!g) {
    g = make();
    const ng = g.index ? g.toNonIndexed() : g;
    if (ng !== g) g.dispose();
    ng.deleteAttribute('uv');
    ng.computeVertexNormals();
    g = ng;
    primCache.set(key, g);
  }
  return g;
}

/** Template that keeps the shape's own smooth normals (surfaces the shader shades round: SURF.lacquer / bronze). */
function primSmooth(key: string, make: () => THREE.BufferGeometry): THREE.BufferGeometry {
  let g = primCache.get(key);
  if (!g) {
    g = make();
    const ng = g.index ? g.toNonIndexed() : g;
    if (ng !== g) g.dispose();
    ng.deleteAttribute('uv');
    g = ng;
    primCache.set(key, g);
  }
  return g;
}

export const PRIM = {
  /** 1×1×1 box centred at origin. */
  box: (): THREE.BufferGeometry => prim('box', () => new THREE.BoxGeometry(1, 1, 1)),
  /** unit cylinder (radius 1, height 1, centred) with `seg` sides; top radius ratio `top`. */
  cyl: (seg = 8, top = 1, open = false): THREE.BufferGeometry => {
    const n = detailSegs(seg);
    return prim(`cyl${n}_${top}_${open}`, () => new THREE.CylinderGeometry(top, 1, 1, n, 1, open));
  },
  /** unit cone (radius 1, height 1, centred, apex +Y). */
  cone: (seg = 8): THREE.BufferGeometry => {
    const n = detailSegs(seg);
    return prim(`cone${n}`, () => new THREE.ConeGeometry(1, 1, n));
  },
  /** cone without its base disc (tips that sit on something). */
  coneOpen: (seg = 8): THREE.BufferGeometry => {
    const n = detailSegs(seg);
    return prim(`coneo${n}`, () => new THREE.ConeGeometry(1, 1, n, 1, true));
  },
  /** open cylinder with smooth normals. */
  cylSmooth: (seg = 8, top = 1): THREE.BufferGeometry => {
    const n = detailSegs(seg);
    return primSmooth(`cyls${n}_${top}`, () => new THREE.CylinderGeometry(top, 1, 1, n, 1, true));
  },
  /** unit sphere with smooth normals. */
  sphereSmooth: (w = 8, h = 6): THREE.BufferGeometry => {
    const [a, b] = [detailSegs(w), lowDetail ? Math.max(2, Math.ceil(h / 2)) : h];
    return primSmooth(`sphs${a}_${b}`, () => new THREE.SphereGeometry(1, a, b));
  },
  /** unit sphere (radius 1). */
  sphere: (w = 8, h = 6): THREE.BufferGeometry => {
    const [a, b] = [detailSegs(w), lowDetail ? Math.max(2, Math.ceil(h / 2)) : h];
    return prim(`sph${a}_${b}`, () => new THREE.SphereGeometry(1, a, b));
  },
  /** upper hemisphere (radius 1). */
  dome: (w = 10, h = 4): THREE.BufferGeometry => {
    const [a, b] = [detailSegs(w), lowDetail ? Math.max(2, Math.ceil(h / 2)) : h];
    return prim(`dome${a}_${b}`, () => new THREE.SphereGeometry(1, a, b, 0, Math.PI * 2, 0, Math.PI / 2));
  },
  /** unit icosahedron. */
  ico: (detail = 0): THREE.BufferGeometry => prim(`ico${detail}`, () => new THREE.IcosahedronGeometry(1, detail)),
  /** unit octahedron. */
  octa: (): THREE.BufferGeometry => prim('octa', () => new THREE.OctahedronGeometry(1, 0)),
  /** torus: ring radius 1, tube radius `tube`. */
  torus: (tube = 0.2, rseg = 6, tseg = 12, arc = Math.PI * 2): THREE.BufferGeometry =>
    prim(`tor${tube}_${rseg}_${tseg}_${arc.toFixed(3)}`, () => new THREE.TorusGeometry(1, tube, rseg, tseg, arc)),
  /** triangular prism: triangle in XY (base y=-0.5 from x=-0.5..0.5, apex (0,0.5)), extruded along Z (depth 1). */
  prism: (): THREE.BufferGeometry =>
    prim('prism', () => {
      const s = new THREE.Shape();
      s.moveTo(-0.5, -0.5);
      s.lineTo(0.5, -0.5);
      s.lineTo(0, 0.5);
      s.lineTo(-0.5, -0.5);
      const g = new THREE.ExtrudeGeometry(s, { depth: 1, bevelEnabled: false });
      g.translate(0, 0, -0.5);
      return g;
    }),
  /** wedge / ramp: rises from y=-0.5 at z=+0.5 to y=+0.5 at z=-0.5 (slope faces +Z/up). */
  wedge: (): THREE.BufferGeometry =>
    prim('wedge', () => {
      const s = new THREE.Shape();
      s.moveTo(-0.5, -0.5);
      s.lineTo(0.5, -0.5);
      s.lineTo(-0.5, 0.5);
      s.lineTo(-0.5, -0.5);
      const g = new THREE.ExtrudeGeometry(s, { depth: 1, bevelEnabled: false });
      g.translate(0, 0, -0.5);
      // shape is in XY with the slope going from (+x,bottom) to (-x,top); rotate so run is along Z
      g.rotateY(-Math.PI / 2);
      return g;
    }),
  /** flat quad in XY (1×1), facing +Z, double-sided when built twice. */
  quad: (): THREE.BufferGeometry => prim('quad', () => new THREE.PlaneGeometry(1, 1)),
};

// ── Matrix helpers ──────────────────────────────────────────────────────────
const _m = new THREE.Matrix4();
const _p = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _s = new THREE.Vector3();
const _e = new THREE.Euler();

/**
 * Compose a TRS matrix (Euler order YXZ: yaw first, then pitch, then roll).
 * Returns a shared temp matrix — consume immediately (GeoBuilder.add copies).
 */
export function trs(
  x: number,
  y: number,
  z: number,
  rx = 0,
  ry = 0,
  rz = 0,
  sx = 1,
  sy = sx,
  sz = sx,
): THREE.Matrix4 {
  _e.set(rx, ry, rz, 'YXZ');
  _q.setFromEuler(_e);
  _p.set(x, y, z);
  _s.set(sx, sy, sz);
  return _m.compose(_p, _q, _s);
}

/** Matrix orienting local +Y along the segment a→b (for limbs, poles, ropes), with given radius scale. */
export function segmentMatrix(a: THREE.Vector3, b: THREE.Vector3, rx: number, rz = rx): THREE.Matrix4 {
  const dir = _p.subVectors(b, a);
  const len = dir.length();
  if (len < 1e-6) return trs(a.x, a.y, a.z, 0, 0, 0, rx, 1e-4, rz);
  dir.divideScalar(len);
  _q.setFromUnitVectors(UP, dir);
  const mid = new THREE.Vector3().addVectors(a, b).multiplyScalar(0.5);
  _s.set(rx, len, rz);
  return _m.compose(mid, _q, _s);
}
const UP = new THREE.Vector3(0, 1, 0);

// ── GeoBuilder ──────────────────────────────────────────────────────────────
class FloatBuf {
  a: Float32Array;
  n = 0;
  constructor(cap: number) {
    this.a = new Float32Array(cap);
  }
  ensure(extra: number): void {
    if (this.n + extra <= this.a.length) return;
    let cap = this.a.length * 2;
    while (cap < this.n + extra) cap *= 2;
    const b = new Float32Array(cap);
    b.set(this.a.subarray(0, this.n));
    this.a = b;
  }
  view(): Float32Array {
    return this.a.slice(0, this.n);
  }
}

export interface GeoBuilderOptions {
  /** write rigid skinning attributes (skinIndex/skinWeight) using `bone` */
  skinned?: boolean;
  /** write an extra float attribute named `extraName` using `extra` */
  extraName?: string;
  /** vertices to make room for up front (big merged chunks: fewer regrow copies) */
  capacity?: number;
}

const _v = new THREE.Vector3();
const WHITE = new THREE.Color(1, 1, 1);
const _n = new THREE.Vector3();
const _nm = new THREE.Matrix3();
const _mm = new THREE.Matrix4();
const FLIP_ORDER = [0, 2, 1] as const;

/**
 * Triangle soup accumulator with a transform stack. All `add*` helpers take a
 * matrix in the current local frame (see `push`). Output is non-indexed so
 * flat-shaded low-poly faces stay crisp.
 */
// Build detail of the procedural world (the 极速 tier builds its match world
// coarser: a software rasteriser pays for every triangle of it each frame).
// Low detail keeps every silhouette and collider-sized mass and drops the small
// repeated bits: door studs and rings, window lattice bars, roof tessellation,
// half the sides of the round primitives (PRIM cyl / cone / sphere / dome). Only on inside withBuildDetail (buildWorld's
// synchronous prop loop): characters, weapons and VFX are never affected.
let lowDetail = false;

/** True while buildWorld builds the low-detail world. */
export function lowBuildDetail(): boolean {
  return lowDetail;
}

/** Run `fn` with the build detail set (restored afterwards). */
export function withBuildDetail<T>(low: boolean, fn: () => T): T {
  const prev = lowDetail;
  lowDetail = low;
  try {
    return fn();
  } finally {
    lowDetail = prev;
  }
}

/** Sides of a round part at the current build detail (low: half, at least 3). */
export function detailSegs(seg: number): number {
  return lowDetail ? Math.max(3, Math.ceil(seg / 2)) : seg;
}

export class GeoBuilder {
  private pos: FloatBuf;
  private nrm: FloatBuf;
  private clr: FloatBuf;
  private skin: FloatBuf | null;
  private ext: FloatBuf | null;
  private stack: THREE.Matrix4[] = [new THREE.Matrix4()];
  /** current bone index for skinned output */
  bone = 0;
  /** current extra channel value */
  extra = 0;
  readonly extraName: string | null;

  constructor(opts: GeoBuilderOptions = {}) {
    const cap = opts.capacity ?? 1024;
    this.pos = new FloatBuf(3 * cap);
    this.nrm = new FloatBuf(3 * cap);
    this.clr = new FloatBuf(3 * cap);
    this.skin = opts.skinned ? new FloatBuf(cap) : null;
    this.ext = opts.extraName ? new FloatBuf(cap) : null;
    this.extraName = opts.extraName ?? null;
  }

  get vertexCount(): number {
    return this.pos.n / 3;
  }

  /** Push a local frame (multiplied onto the current one). */
  push(m: THREE.Matrix4): this {
    const top = this.stack[this.stack.length - 1];
    this.stack.push(new THREE.Matrix4().multiplyMatrices(top, m));
    return this;
  }

  pop(): this {
    if (this.stack.length > 1) this.stack.pop();
    return this;
  }

  /** The current local frame (read-only: do not mutate). */
  get frame(): THREE.Matrix4 {
    return this.stack[this.stack.length - 1];
  }

  /** Append a (non-indexed, normal-bearing) template geometry transformed by m. */
  add(src: THREE.BufferGeometry, m: THREE.Matrix4, color: ColorLike): this {
    return this.addPlain(src, m, col(color), null);
  }

  /** One colour `c` for the whole template, or its own `colors` (rgb per vertex). */
  private addPlain(src: THREE.BufferGeometry, m: THREE.Matrix4, c: THREE.Color, colors: Float32Array | null): this {
    const P = src.getAttribute('position') as THREE.BufferAttribute;
    const N = src.getAttribute('normal') as THREE.BufferAttribute | undefined;
    // (plain float attributes only: every PRIM template; anything else takes the generic path)
    if (!N || !(P.array instanceof Float32Array) || !(N.array instanceof Float32Array) || P.array.length !== P.count * 3 || N.array.length !== P.count * 3) {
      const tmp = new THREE.Color();
      return this.addWith(src, m, (_x, _y, _z, i) => (colors ? tmp.setRGB(colors[i * 3], colors[i * 3 + 1], colors[i * 3 + 2]) : c));
    }
    const count = P.count;
    const world = _mm.multiplyMatrices(this.stack[this.stack.length - 1], m);
    _nm.getNormalMatrix(world);
    const e = world.elements;
    const q = _nm.elements;
    const flip = world.determinant() < 0;
    this.pos.ensure(count * 3);
    this.nrm.ensure(count * 3);
    this.clr.ensure(count * 3);
    const pa = this.pos.a;
    const na = this.nrm.a;
    const ca = this.clr.a;
    const sp = P.array;
    const sn = N.array;
    const { r, g, b } = c;
    let o = this.pos.n;
    // flat templates repeat one normal over a triangle: transform it once
    let lnx = NaN;
    let lny = 0;
    let lnz = 0;
    let wx = 0;
    let wy = 0;
    let wz = 0;
    for (let i = 0; i < count; i++) {
      const j = (flip ? i - (i % 3) + FLIP_ORDER[i % 3] : i) * 3;
      const x = sp[j];
      const y = sp[j + 1];
      const z = sp[j + 2];
      pa[o] = e[0] * x + e[4] * y + e[8] * z + e[12];
      pa[o + 1] = e[1] * x + e[5] * y + e[9] * z + e[13];
      pa[o + 2] = e[2] * x + e[6] * y + e[10] * z + e[14];
      const nx = sn[j];
      const ny = sn[j + 1];
      const nz = sn[j + 2];
      if (nx !== lnx || ny !== lny || nz !== lnz) {
        lnx = nx;
        lny = ny;
        lnz = nz;
        wx = q[0] * nx + q[3] * ny + q[6] * nz;
        wy = q[1] * nx + q[4] * ny + q[7] * nz;
        wz = q[2] * nx + q[5] * ny + q[8] * nz;
        const k = 1 / (Math.sqrt(wx * wx + wy * wy + wz * wz) || 1);
        wx *= k;
        wy *= k;
        wz *= k;
      }
      na[o] = wx;
      na[o + 1] = wy;
      na[o + 2] = wz;
      if (colors) {
        ca[o] = colors[j];
        ca[o + 1] = colors[j + 1];
        ca[o + 2] = colors[j + 2];
      } else {
        ca[o] = r;
        ca[o + 1] = g;
        ca[o + 2] = b;
      }
      o += 3;
    }
    this.pos.n = this.nrm.n = this.clr.n = o;
    this.fillChannels(count);
    return this;
  }

  /** Skin / extra channel values of the last `count` vertices. */
  private fillChannels(count: number): void {
    if (this.skin) {
      this.skin.ensure(count);
      this.skin.a.fill(this.bone, this.skin.n, this.skin.n + count);
      this.skin.n += count;
    }
    if (this.ext) {
      this.ext.ensure(count);
      this.ext.a.fill(this.extra, this.ext.n, this.ext.n + count);
      this.ext.n += count;
    }
  }

  /** The live vertex arrays (positions / normals / colours / extra), for in-place passes over what was just added. */
  arrays(): { pos: Float32Array; nrm: Float32Array; clr: Float32Array; ext: Float32Array | null } {
    return { pos: this.pos.a, nrm: this.nrm.a, clr: this.clr.a, ext: this.ext?.a ?? null };
  }

  /** Four corners in the current frame, one colour each: a-b-c, a-c-d (counter-clockwise = front). */
  quadC(
    ax: number, ay: number, az: number,
    bx: number, by: number, bz: number,
    cx: number, cy: number, cz: number,
    dx: number, dy: number, dz: number,
    ca: THREE.Color, cb: THREE.Color, cc: THREE.Color, cd: THREE.Color,
  ): this {
    const e = this.stack[this.stack.length - 1].elements;
    const Ax = e[0] * ax + e[4] * ay + e[8] * az + e[12];
    const Ay = e[1] * ax + e[5] * ay + e[9] * az + e[13];
    const Az = e[2] * ax + e[6] * ay + e[10] * az + e[14];
    const Bx = e[0] * bx + e[4] * by + e[8] * bz + e[12];
    const By = e[1] * bx + e[5] * by + e[9] * bz + e[13];
    const Bz = e[2] * bx + e[6] * by + e[10] * bz + e[14];
    const Cx = e[0] * cx + e[4] * cy + e[8] * cz + e[12];
    const Cy = e[1] * cx + e[5] * cy + e[9] * cz + e[13];
    const Cz = e[2] * cx + e[6] * cy + e[10] * cz + e[14];
    const Dx = e[0] * dx + e[4] * dy + e[8] * dz + e[12];
    const Dy = e[1] * dx + e[5] * dy + e[9] * dz + e[13];
    const Dz = e[2] * dx + e[6] * dy + e[10] * dz + e[14];
    this.put3(Ax, Ay, Az, Bx, By, Bz, Cx, Cy, Cz, ca, cb, cc);
    this.put3(Ax, Ay, Az, Cx, Cy, Cz, Dx, Dy, Dz, ca, cc, cd);
    return this;
  }

  /** One world-space triangle with corner colours (flat normal). */
  private put3(
    Ax: number, Ay: number, Az: number,
    Bx: number, By: number, Bz: number,
    Cx: number, Cy: number, Cz: number,
    ca: THREE.Color, cb: THREE.Color, cc: THREE.Color,
  ): void {
    const ux = Bx - Ax;
    const uy = By - Ay;
    const uz = Bz - Az;
    const vx = Cx - Ax;
    const vy = Cy - Ay;
    const vz = Cz - Az;
    let nx = uy * vz - uz * vy;
    let ny = uz * vx - ux * vz;
    let nz = ux * vy - uy * vx;
    const l = Math.sqrt(nx * nx + ny * ny + nz * nz);
    if (l > 0) {
      nx /= l;
      ny /= l;
      nz /= l;
    }
    this.pos.ensure(9);
    this.nrm.ensure(9);
    this.clr.ensure(9);
    const o = this.pos.n;
    const p = this.pos.a;
    const n = this.nrm.a;
    const c = this.clr.a;
    p[o] = Ax;
    p[o + 1] = Ay;
    p[o + 2] = Az;
    p[o + 3] = Bx;
    p[o + 4] = By;
    p[o + 5] = Bz;
    p[o + 6] = Cx;
    p[o + 7] = Cy;
    p[o + 8] = Cz;
    n[o] = n[o + 3] = n[o + 6] = nx;
    n[o + 1] = n[o + 4] = n[o + 7] = ny;
    n[o + 2] = n[o + 5] = n[o + 8] = nz;
    c[o] = ca.r;
    c[o + 1] = ca.g;
    c[o + 2] = ca.b;
    c[o + 3] = cb.r;
    c[o + 4] = cb.g;
    c[o + 5] = cb.b;
    c[o + 6] = cc.r;
    c[o + 7] = cc.g;
    c[o + 8] = cc.b;
    this.pos.n = this.nrm.n = this.clr.n = o + 9;
    this.fillChannels(3);
  }

  /** Append with a per-vertex colour function receiving the LOCAL template position. */
  addWith(
    src: THREE.BufferGeometry,
    m: THREE.Matrix4,
    colorAt: (x: number, y: number, z: number, index: number) => THREE.Color,
  ): this {
    const P = src.getAttribute('position') as THREE.BufferAttribute;
    const N = src.getAttribute('normal') as THREE.BufferAttribute | undefined;
    const count = P.count;
    const world = _mm.multiplyMatrices(this.stack[this.stack.length - 1], m);
    _nm.getNormalMatrix(world);
    const flip = world.determinant() < 0;
    this.pos.ensure(count * 3);
    this.nrm.ensure(count * 3);
    this.clr.ensure(count * 3);
    this.skin?.ensure(count);
    this.ext?.ensure(count);
    const pa = this.pos.a;
    const na = this.nrm.a;
    const ca = this.clr.a;
    // mirrored transforms flip the winding: swap vertices 1 and 2 of each triangle
    for (let i = 0; i < count; i++) {
      const j = flip ? i - (i % 3) + FLIP_ORDER[i % 3] : i;
      const lx = P.getX(j);
      const ly = P.getY(j);
      const lz = P.getZ(j);
      _v.set(lx, ly, lz).applyMatrix4(world);
      const o = this.pos.n;
      pa[o] = _v.x;
      pa[o + 1] = _v.y;
      pa[o + 2] = _v.z;
      if (N) _n.set(N.getX(j), N.getY(j), N.getZ(j)).applyMatrix3(_nm).normalize();
      else _n.set(0, 1, 0);
      na[o] = _n.x;
      na[o + 1] = _n.y;
      na[o + 2] = _n.z;
      const cc = colorAt(lx, ly, lz, j);
      ca[o] = cc.r;
      ca[o + 1] = cc.g;
      ca[o + 2] = cc.b;
      this.pos.n += 3;
      this.nrm.n += 3;
      this.clr.n += 3;
      if (this.skin) this.skin.a[this.skin.n++] = this.bone;
      if (this.ext) this.ext.a[this.ext.n++] = this.extra;
    }
    return this;
  }

  /** Raw triangle in the current frame (counter-clockwise = front). */
  tri(a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, color: ColorLike): this {
    const e = this.stack[this.stack.length - 1].elements;
    const cc = col(color);
    this.put3(
      e[0] * a.x + e[4] * a.y + e[8] * a.z + e[12],
      e[1] * a.x + e[5] * a.y + e[9] * a.z + e[13],
      e[2] * a.x + e[6] * a.y + e[10] * a.z + e[14],
      e[0] * b.x + e[4] * b.y + e[8] * b.z + e[12],
      e[1] * b.x + e[5] * b.y + e[9] * b.z + e[13],
      e[2] * b.x + e[6] * b.y + e[10] * b.z + e[14],
      e[0] * c.x + e[4] * c.y + e[8] * c.z + e[12],
      e[1] * c.x + e[5] * c.y + e[9] * c.z + e[13],
      e[2] * c.x + e[6] * c.y + e[10] * c.z + e[14],
      cc,
      cc,
      cc,
    );
    return this;
  }

  /** Quad a-b-c-d (counter-clockwise). */
  quad(a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, d: THREE.Vector3, color: ColorLike, doubleSided = false): this {
    this.tri(a, b, c, color).tri(a, c, d, color);
    if (doubleSided) this.tri(a, c, b, color).tri(a, d, c, color);
    return this;
  }

  // Convenience primitives (all centred on the matrix origin unless noted).
  box(m: THREE.Matrix4, color: ColorLike): this {
    return this.add(PRIM.box(), m, color);
  }

  /** Axis-aligned box from its size + centre (in the current frame). */
  boxAt(x: number, y: number, z: number, sx: number, sy: number, sz: number, color: ColorLike, ry = 0): this {
    return this.add(PRIM.box(), trs(x, y, z, 0, ry, 0, sx, sy, sz), color);
  }

  /** Vertical cylinder standing on (x, y0, z). */
  cylAt(x: number, y0: number, z: number, r: number, h: number, color: ColorLike, seg = 8, top = 1): this {
    return this.add(PRIM.cyl(seg, top), trs(x, y0 + h / 2, z, 0, 0, 0, r, h, r), color);
  }

  /** Cylinder between two points. */
  rod(a: THREE.Vector3, b: THREE.Vector3, r: number, color: ColorLike, seg = 6, top = 1): this {
    return this.add(PRIM.cyl(seg, top), segmentMatrix(a, b, r), color);
  }

  /** Cylinder between two points without end caps (rails, ropes, stakes whose ends are buried or tiny). */
  pole(a: THREE.Vector3, b: THREE.Vector3, r: number, color: ColorLike, seg = 6, top = 1): this {
    return this.add(PRIM.cyl(seg, top, true), segmentMatrix(a, b, r), color);
  }

  /** Append another builder's output (already in world space of that builder) transformed by m. */
  merge(other: GeoBuilder, m?: THREE.Matrix4): this {
    const g = other.build();
    this.addRaw(g, m ?? new THREE.Matrix4());
    g.dispose();
    return this;
  }

  /** Append a built geometry that already carries a colour attribute. */
  addRaw(g: THREE.BufferGeometry, m: THREE.Matrix4): this {
    const ng = g.index ? g.toNonIndexed() : g;
    const cAttr = ng.getAttribute('color') as THREE.BufferAttribute | undefined;
    if (ng === g && cAttr && cAttr.array instanceof Float32Array && cAttr.array.length === cAttr.count * 3) return this.addPlain(ng, m, WHITE, cAttr.array);
    const tmp = new THREE.Color(1, 1, 1);
    this.addWith(ng, m, (_x, _y, _z, i) => (cAttr ? tmp.setRGB(cAttr.getX(i), cAttr.getY(i), cAttr.getZ(i)) : tmp));
    if (ng !== g) ng.dispose();
    return this;
  }

  /** Forget the triangles (and the frame), keep the buffers: one builder can serve chunk after chunk. */
  reset(): this {
    this.pos.n = this.nrm.n = this.clr.n = 0;
    if (this.skin) this.skin.n = 0;
    if (this.ext) this.ext.n = 0;
    this.stack.length = 1;
    this.extra = 0;
    this.bone = 0;
    return this;
  }

  isEmpty(): boolean {
    return this.pos.n === 0;
  }

  build(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.pos.view(), 3));
    g.setAttribute('normal', new THREE.BufferAttribute(this.nrm.view(), 3));
    g.setAttribute('color', new THREE.BufferAttribute(this.clr.view(), 3));
    if (this.skin) {
      const n = this.skin.n;
      const idx = new Uint16Array(n * 4);
      const w = new Float32Array(n * 4);
      for (let i = 0; i < n; i++) {
        idx[i * 4] = this.skin.a[i];
        w[i * 4] = 1;
      }
      g.setAttribute('skinIndex', new THREE.BufferAttribute(idx, 4));
      g.setAttribute('skinWeight', new THREE.BufferAttribute(w, 4));
    }
    if (this.ext && this.extraName) g.setAttribute(this.extraName, new THREE.BufferAttribute(this.ext.view(), 1));
    setBounds(g, this.pos.a, this.pos.n);
    return g;
  }
}

/** Bounding box + sphere in two plain passes (as BufferGeometry computes them, without its per-vertex calls). */
function setBounds(g: THREE.BufferGeometry, p: Float32Array, n: number): void {
  let x0 = Infinity;
  let y0 = Infinity;
  let z0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  let z1 = -Infinity;
  for (let i = 0; i < n; i += 3) {
    const x = p[i];
    const y = p[i + 1];
    const z = p[i + 2];
    if (x < x0) x0 = x;
    if (x > x1) x1 = x;
    if (y < y0) y0 = y;
    if (y > y1) y1 = y;
    if (z < z0) z0 = z;
    if (z > z1) z1 = z;
  }
  const box = new THREE.Box3(new THREE.Vector3(x0, y0, z0), new THREE.Vector3(x1, y1, z1));
  const c = box.getCenter(new THREE.Vector3());
  let r2 = 0;
  for (let i = 0; i < n; i += 3) {
    const dx = p[i] - c.x;
    const dy = p[i + 1] - c.y;
    const dz = p[i + 2] - c.z;
    const d = dx * dx + dy * dy + dz * dz;
    if (d > r2) r2 = d;
  }
  g.boundingBox = box;
  g.boundingSphere = new THREE.Sphere(c, Math.sqrt(r2));
}

/** Lathe helper: revolve a profile (radius, y) pairs around Y into a template geometry. */
export function latheGeo(profile: [number, number][], seg = 10): THREE.BufferGeometry {
  const pts = profile.map(([r, y]) => new THREE.Vector2(Math.max(0.0001, r), y));
  const g = new THREE.LatheGeometry(pts, seg);
  const ng = g.toNonIndexed();
  g.dispose();
  ng.deleteAttribute('uv');
  ng.computeVertexNormals();
  return ng;
}

/** Extrude a 2D polygon (XY) by depth along Z (centred) into a template geometry. */
export function extrudeGeo(points: [number, number][], depth: number, bevel = 0): THREE.BufferGeometry {
  const s = new THREE.Shape(points.map(([x, y]) => new THREE.Vector2(x, y)));
  const g = new THREE.ExtrudeGeometry(s, {
    depth,
    bevelEnabled: bevel > 0,
    bevelSize: bevel,
    bevelThickness: bevel,
    bevelSegments: 1,
  });
  g.translate(0, 0, -depth / 2);
  const ng = g.index ? g.toNonIndexed() : g;
  if (ng !== g) g.dispose();
  ng.deleteAttribute('uv');
  ng.computeVertexNormals();
  return ng;
}
