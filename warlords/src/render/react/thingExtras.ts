// What hangs on the things: arrows standing in straw (one per few rounds it has kept) and the iron chains
// between boats, sagging; the heat of a burning boat creeps along them link by link, and a chain that is shot
// through (or whose boat goes under) falls and hangs from what still holds it.
import * as THREE from 'three';
import { GeoBuilder, trs } from '../core/geo';
import { makeWorldMaterial } from '../core/materials';
import { PRIM } from '../world/propkit';
import { THING_STRIDE, T, type ThingUniforms } from './thingMaterial';

export const MAX_ARROWS = 360;
/** arrows drawn in one straw man / hay stack / boat at most */
export const ARROWS_PER_THING = 64;

/** How many arrows stand in a thing that has kept `rounds` of at most `keeps`. */
export function arrowsShown(rounds: number, keeps: number): number {
  if (rounds <= 0) return 0;
  const cap = Math.min(ARROWS_PER_THING, keeps);
  return Math.max(1, Math.min(cap, Math.round((rounds / Math.max(1, keeps)) * cap)));
}

/** Instanced geometry whose instances carry three rows of a matrix. */
function instanced(src: THREE.BufferGeometry, cap: number): { geo: THREE.InstancedBufferGeometry; m: THREE.InstancedInterleavedBuffer } {
  const geo = new THREE.InstancedBufferGeometry();
  for (const k of ['position', 'normal', 'color']) geo.setAttribute(k, src.getAttribute(k));
  const m = new THREE.InstancedInterleavedBuffer(new Float32Array(cap * 16), 16);
  m.setUsage(THREE.DynamicDrawUsage);
  geo.setAttribute('iR0', new THREE.InterleavedBufferAttribute(m, 4, 0));
  geo.setAttribute('iR1', new THREE.InterleavedBufferAttribute(m, 4, 4));
  geo.setAttribute('iR2', new THREE.InterleavedBufferAttribute(m, 4, 8));
  geo.setAttribute('iX', new THREE.InterleavedBufferAttribute(m, 4, 12));
  geo.instanceCount = 0;
  return { geo, m };
}

const PARS = /* glsl */ `
attribute vec4 iR0;
attribute vec4 iR1;
attribute vec4 iR2;
attribute vec4 iX;
varying float vHot;`;
const PLACE = /* glsl */ `
transformed = vec3(dot(iR0, vec4(position, 1.0)), dot(iR1, vec4(position, 1.0)), dot(iR2, vec4(position, 1.0)));
vHot = iX.x;`;

function material(u: ThingUniforms | null, key: string): THREE.Material {
  const m = makeWorldMaterial(false, false);
  const compile = m.onBeforeCompile;
  const k = m.customProgramCacheKey;
  m.side = THREE.DoubleSide;
  m.onBeforeCompile = (shader, r) => {
    compile.call(m, shader, r);
    if (u) shader.uniforms.uThings = u.uThings;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>${PARS}${u ? ARROW_PARS : ''}`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>${PLACE}${u ? ARROW_MOVE : ''}`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vHot;')
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += mix(vec3(0.0), mix(vec3(0.62, 0.035, 0.006), vec3(1.75, 0.50, 0.075), vHot * vHot), smoothstep(0.05, 0.6, vHot));');
  };
  m.customProgramCacheKey = () => `${k.call(m)}_${key}`;
  return m;
}

// (arrows ride on their thing: the rigid part of thingMove, no swinging or breaking)
const ARROW_PARS = /* glsl */ `
uniform highp sampler2D uThings;`;
const ARROW_MOVE = /* glsl */ `
{
  int row = int(iX.y + 0.5);
  vec4 a = texelFetch(uThings, ivec2(0, row), 0);
  vec4 b = texelFetch(uThings, ivec2(1, row), 0);
  vec4 q = texelFetch(uThings, ivec2(2, row), 0);
  vec4 d = texelFetch(uThings, ivec2(3, row), 0);
  vec4 s = texelFetch(uThings, ivec2(4, row), 0);
  vec3 l = transformed - a.xyz;
  l = vec3(l.x * b.x - l.z * b.y, l.y, l.x * b.y + l.z * b.x);
  l += 2.0 * cross(q.xyz, cross(q.xyz, l) + q.w * l);
  // its owner's feathers (and the ring painted before them)
  float fc = iX.w;
  if (position.z > 0.47 && position.z < 0.75 && (length(position.xy) > 0.0125)) vColor.rgb *= pow(vec3(floor(fc / 65536.0), floor(mod(fc, 65536.0) / 256.0), mod(fc, 256.0)) / 255.0, vec3(2.2));
  // the straw it stood in has burnt away
  transformed = s.w > 0.45 + 0.4 * iX.z ? vec3(0.0) : a.xyz + d.xyz + vec3(l.x * b.x + l.z * b.y, l.y, -l.x * b.y + l.z * b.x);
}`;

const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _z = new THREE.Vector3(0, 0, 1);
const _p = new THREE.Vector3();
const _d = new THREE.Vector3();
const _s = new THREE.Vector3();

function row(out: Float32Array, i: number, m: THREE.Matrix4, x: number, y: number, z: number, w: number): void {
  const e = m.elements;
  const o = i * 16;
  out[o] = e[0];
  out[o + 1] = e[4];
  out[o + 2] = e[8];
  out[o + 3] = e[12];
  out[o + 4] = e[1];
  out[o + 5] = e[5];
  out[o + 6] = e[9];
  out[o + 7] = e[13];
  out[o + 8] = e[2];
  out[o + 9] = e[6];
  out[o + 10] = e[10];
  out[o + 11] = e[14];
  out[o + 12] = x;
  out[o + 13] = y;
  out[o + 14] = z;
  out[o + 15] = w;
}

/** The arrows in the straw. Rebuilt only when a count changes. */
export class ArrowField {
  readonly mesh: THREE.Mesh;
  private readonly geo: THREE.InstancedBufferGeometry;
  private readonly buf: THREE.InstancedInterleavedBuffer;
  private readonly mat: THREE.Material;
  count = 0;

  constructor(u: ThingUniforms) {
    const b = new GeoBuilder();
    // along +Z: the nock at the end, the head buried at the origin
    b.add(PRIM.cyl(5), trs(0, 0, 0.36, Math.PI / 2, 0, 0, 0.011, 0.78, 0.011), '#8a6a42');
    for (let i = 0; i < 3; i++) {
      // three vanes round the shaft, seen edge on from behind
      b.push(trs(0, 0, 0, 0, 0, (i * Math.PI) / 3));
      b.add(PRIM.quad(), trs(0, 0, 0.62, 0, Math.PI / 2, 0, 0.25, 0.13, 1), i ? '#ffffff' : '#c8c8c8');
      b.pop();
    }
    b.add(PRIM.cyl(5), trs(0, 0, 0.49, Math.PI / 2, 0, 0, 0.0145, 0.035, 0.0145), '#ffffff');
    b.add(PRIM.cyl(5), trs(0, 0, 0.755, Math.PI / 2, 0, 0, 0.015, 0.03, 0.015), '#2a211a');
    const src = b.build();
    const { geo, m } = instanced(src, MAX_ARROWS);
    this.geo = geo;
    this.buf = m;
    this.mat = material(u, 'arrow2');
    this.mesh = new THREE.Mesh(geo, this.mat);
    this.mesh.name = 'thing_arrows';
    this.mesh.frustumCulled = false;
    this.mesh.matrixAutoUpdate = false;
    this.mesh.visible = false;
  }

  begin(): void {
    this.count = 0;
  }

  /** `n` arrows of thing `rowI` at the first n of its points (x y z, outward normal; world, at rest), fletched in `feather` (0xrrggbb). */
  add(rowI: number, points: Float32Array, n: number, feather = 0xe4dcc8): void {
    const a = this.buf.array as Float32Array;
    for (let i = 0; i < n && this.count < MAX_ARROWS; i++) {
      const o = (i % (points.length / 6)) * 6;
      const h = Math.sin(i * 91.7 + rowI * 7.1) * 43758.5;
      const r1 = h - Math.floor(h);
      // shot from far away: they come in nearly level, scattered a little
      _d.set(points[o + 3], points[o + 4] * 0.3 + 0.12 + 0.2 * r1, points[o + 5]);
      _d.x += (r1 - 0.5) * 0.7;
      _d.z += (((h * 7) % 1) - 0.5) * 0.7;
      _q.setFromUnitVectors(_z, _d.normalize());
      const k = 0.85 + 0.3 * r1;
      _m.compose(_p.set(points[o], points[o + 1], points[o + 2]).addScaledVector(_d, -0.14 * r1), _q, _s.set(k, k, k));
      row(a, this.count++, _m, 0, rowI, r1, feather);
    }
  }

  end(): void {
    this.geo.instanceCount = this.count;
    this.mesh.visible = this.count > 0;
    this.buf.needsUpdate = true;
  }

  dispose(): void {
    this.geo.dispose();
    this.mat.dispose();
  }
}

/** One strand of iron: from a point on one boat to a point on the other (both in their boat's own frame). */
export interface ChainEnds {
  /** rows of the two boats, and of the 'chain' thing itself (−1: a map without one) */
  a: number;
  b: number;
  row: number;
  la: THREE.Vector3;
  lb: THREE.Vector3;
}
interface Strand extends ChainEnds {
  /** how far the heat has crept from either end (0..1 of the way) */
  fromA: number;
  fromB: number;
  /** heat of the whole of it as it cools (0..1) */
  heat: number;
  /** link at which it has parted (−1: whole) and whether an end has let go */
  cut: number;
  looseA: boolean;
  looseB: boolean;
  /** seconds since it parted: it is worked out as a rope until it lies still */
  t: number;
  /** length of one link's step when it parted (m) */
  seg: number;
  readonly p: Float32Array;
  readonly q: Float32Array;
}
const LINK = 0.19;
const LINKS = 17;
/** seconds the heat takes along one chain while the boat it hangs from burns */
export const CHAIN_CREEP = 3.2;

/** Where point `l` (local) of a thing is now, by the rigid part of its state row. */
export function thingPoint(state: Float32Array, rowI: number, l: THREE.Vector3, out: THREE.Vector3): THREE.Vector3 {
  const o = rowI * THING_STRIDE;
  _q.set(state[o + T.qx], state[o + T.qy], state[o + T.qz], state[o + T.qw]);
  out.copy(l);
  // (the broken back of a hull lifts its ends)
  const sp = state[o + T.split];
  if (sp) out.y += Math.abs(out.x) * Math.sin(sp);
  out.applyQuaternion(_q);
  const c = state[o + T.cos];
  const s = state[o + T.sin];
  const x = out.x * c + out.z * s;
  const z = -out.x * s + out.z * c;
  return out.set(state[o + T.x] + state[o + T.dx] + x, state[o + T.y] + state[o + T.dy] + out.y, state[o + T.z] + state[o + T.dz] + z);
}

/** How hot link `t` (0..1 along the chain) is: dull red behind, the brightest where the heat has just come to. */
export function linkHeat(t: number, fromA: number, fromB: number, body: number): number {
  const one = (d: number, front: number): number => {
    if (front <= 0.01) return 0;
    const back = front * 1.12 - d;
    if (back <= -0.04) return 0;
    return Math.min(1, (back + 0.04) / 0.05) * (0.42 + 0.58 * Math.exp(-Math.max(0, back) * 5));
  };
  return Math.max(one(t, fromA), one(1 - t, fromB)) * body;
}

export class ChainField {
  readonly mesh: THREE.Mesh | null = null;
  readonly strands: Strand[] = [];
  private readonly geo: THREE.InstancedBufferGeometry | null = null;
  private readonly buf: THREE.InstancedInterleavedBuffer | null = null;
  private readonly mat: THREE.Material | null = null;
  private readonly pa = new THREE.Vector3();
  private readonly pb = new THREE.Vector3();
  private readonly prev = new THREE.Vector3();

  constructor(ends: readonly ChainEnds[]) {
    if (!ends.length) return;
    for (const l of ends)
      this.strands.push({ ...l, fromA: 0, fromB: 0, heat: 0, cut: -1, looseA: false, looseB: false, t: 0, seg: LINK, p: new Float32Array((LINKS + 1) * 3), q: new Float32Array((LINKS + 1) * 3) });
    const b = new GeoBuilder();
    // one long iron link along +Z
    b.push(trs(0, 0, 0, 0, Math.PI / 2, 0, 1, 0.62, 1));
    b.add(PRIM.torus(0.26, 5, 9), trs(0, 0, 0, 0, 0, 0, LINK * 0.66, LINK * 0.66, LINK * 0.66), '#55504a');
    b.pop();
    const { geo, m } = instanced(b.build(), this.strands.length * LINKS);
    this.geo = geo;
    this.buf = m;
    this.mat = material(null, 'chain2');
    (this.mat as THREE.MeshStandardMaterial).roughness = 0.5;
    this.mesh = new THREE.Mesh(geo, this.mat);
    this.mesh.name = 'chains';
    this.mesh.frustumCulled = false;
    this.mesh.matrixAutoUpdate = false;
    this.mesh.castShadow = true;
  }

  /** Hottest chain now (0..1): the sizzle, tests. */
  get heat(): number {
    return this.strands.reduce((a, c) => Math.max(a, c.heat), 0);
  }

  /** The chain of row `row` has parted near `x, z` (world), or in the middle; `still`: long ago. */
  cut(row: number, x?: number, z?: number, still = false): void {
    for (const c of this.strands) {
      if (c.row !== row || c.cut >= 0) continue;
      let k = Math.floor(LINKS / 2);
      if (x !== undefined && z !== undefined) {
        let bd = Infinity;
        for (let i = 3; i < LINKS - 3; i++) {
          const d = (c.p[i * 3] - x) ** 2 + (c.p[i * 3 + 2] - z) ** 2;
          if (d < bd) {
            bd = d;
            k = i;
          }
        }
      }
      c.cut = k;
      c.t = 0;
      if (still) for (let i = 0; i < 150; i++) this.fall(c, 1 / 60, -1e3);
    }
  }

  /** …and hangs whole again. */
  mend(row: number): void {
    for (const c of this.strands) if (c.row === row) Object.assign(c, { fromA: 0, fromB: 0, heat: 0, cut: -1, looseA: false, looseB: false, t: 0 });
  }

  update(dt: number, state: Float32Array, water: number): void {
    if (!this.buf || !this.geo) return;
    const out = this.buf.array as Float32Array;
    let n = 0;
    for (const c of this.strands) {
      const oa = c.a * THING_STRIDE;
      const ob = c.b * THING_STRIDE;
      const burnA = state[oa + T.burn];
      const burnB = state[ob + T.burn];
      const goneA = state[oa + T.broken] > 0.5;
      const goneB = state[ob + T.broken] > 0.5;
      // the iron heats from the boat that burns, link by link toward the next; it glows on long after
      const cut = c.cut >= 0;
      const endA = cut ? c.cut / LINKS : 1;
      const endB = cut ? 1 - c.cut / LINKS : 1;
      if (burnA > 0.35) c.fromA = Math.min(endA, c.fromA + dt / CHAIN_CREEP);
      if (burnB > 0.35) c.fromB = Math.min(endB, c.fromB + dt / CHAIN_CREEP);
      const hot = Math.max(burnA, burnB) > 0.35;
      c.heat += ((hot ? 1 : 0) - c.heat) * (1 - Math.exp(-dt / (hot ? 0.8 : 5)));
      if (c.heat < 0.02) c.fromA = c.fromB = 0;
      thingPoint(state, c.a, c.la, this.pa);
      thingPoint(state, c.b, c.lb, this.pb);
      const span = this.pa.distanceTo(this.pb);
      // a boat that goes under tears it off her own ring
      if (goneA && !c.looseA && (cut || span > 1.5 * LINKS * c.seg || this.pa.y < water - 0.4)) c.looseA = true;
      if (goneB && !c.looseB && (cut || span > 1.5 * LINKS * c.seg || this.pb.y < water - 0.4)) c.looseB = true;
      const rope = cut || c.looseA || c.looseB;
      if (rope) {
        if (c.looseA && c.looseB && c.t > 4) continue; // (both boats lie on the bottom, and it with them)
        this.pin(c);
        for (let left = Math.min(dt, 0.1); left > 1e-5; left -= 1 / 60) this.fall(c, Math.min(left, 1 / 60), water);
      } else {
        const sag = 0.16 + 0.12 * Math.max(0, 2.6 - span);
        for (let i = 0; i <= LINKS; i++) {
          const t = i / LINKS;
          _p.lerpVectors(this.pa, this.pb, t);
          _p.y -= sag * 4 * t * (1 - t);
          const o = i * 3;
          c.p[o] = c.q[o] = _p.x;
          c.p[o + 1] = c.q[o + 1] = _p.y;
          c.p[o + 2] = c.q[o + 2] = _p.z;
        }
        c.seg = Math.max(0.06, Math.hypot(c.p[3] - c.p[0], c.p[4] - c.p[1], c.p[5] - c.p[2]) * 0.98);
      }
      for (let i = 0; i <= LINKS; i++) {
        _p.fromArray(c.p, i * 3);
        if (i > 0 && i - 1 !== c.cut) {
          _d.subVectors(_p, this.prev);
          const l = _d.length();
          _q.setFromUnitVectors(_z, _d.multiplyScalar(1 / Math.max(l, 1e-4)));
          // every other link stands across
          if (i & 1) _q.multiply(QUARTER);
          _m.compose(_s.addVectors(this.prev, _p).multiplyScalar(0.5), _q, _d.set(1, 1, Math.max(0.6, l / LINK)));
          const wet = _s.y < water ? 0 : 1;
          row(out, n++, _m, wet * linkHeat((i - 0.5) / LINKS, c.fromA, c.fromB, c.heat), 0, 0, 0);
        }
        this.prev.copy(_p);
      }
    }
    this.geo.instanceCount = n;
    this.buf.needsUpdate = true;
  }

  /** The ends that still hold are where their boats are. */
  private pin(c: Strand): void {
    if (!c.looseA) this.pa.toArray(c.p, 0);
    if (!c.looseB) this.pb.toArray(c.p, LINKS * 3);
  }

  /** One step of the loose iron: heavy, quick to come to rest, slow under water. */
  private fall(c: Strand, dt: number, water: number): void {
    const { p, q, seg } = c;
    c.t += dt;
    for (let i = 0; i <= LINKS; i++) {
      if ((i === 0 && !c.looseA) || (i === LINKS && !c.looseB)) continue;
      const o = i * 3;
      const wet = p[o + 1] < water;
      const keep = wet ? 0.86 : 0.992;
      for (let k = 0; k < 3; k++) {
        const v = (p[o + k] - q[o + k]) * keep;
        q[o + k] = p[o + k];
        p[o + k] += v + (k === 1 ? (wet ? -4 : -9.8) * dt * dt : 0);
      }
      if (p[o + 1] < water - 1.1) p[o + 1] = water - 1.1;
    }
    for (let it = 0; it < 7; it++)
      for (let i = 0; i < LINKS; i++) {
        if (i === c.cut) continue;
        const a = i * 3;
        const b = a + 3;
        const dx = p[b] - p[a];
        const dy = p[b + 1] - p[a + 1];
        const dz = p[b + 2] - p[a + 2];
        const l = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1e-4;
        const holdA = i === 0 && !c.looseA;
        const holdB = i + 1 === LINKS && !c.looseB;
        if (holdA && holdB) continue;
        const f = (l - seg) / l;
        const fa = holdA ? 0 : holdB ? 1 : 0.5;
        const fb = holdB ? 0 : holdA ? 1 : 0.5;
        p[a] += dx * f * fa;
        p[a + 1] += dy * f * fa;
        p[a + 2] += dz * f * fa;
        p[b] -= dx * f * fb;
        p[b + 1] -= dy * f * fb;
        p[b + 2] -= dz * f * fb;
      }
  }

  dispose(): void {
    this.geo?.dispose();
    this.mat?.dispose();
  }
}
const QUARTER = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), Math.PI / 2);
