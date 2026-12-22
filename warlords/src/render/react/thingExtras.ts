// What hangs on the things: arrows standing in straw (one per few rounds it has kept) and the iron chains
// between boats, sagging, glowing when both ends burn, hanging down when one boat has gone under.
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
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += mix(vec3(0.0), mix(vec3(0.9, 0.06, 0.01), vec3(3.2, 1.15, 0.22), vHot), smoothstep(0.05, 0.6, vHot));');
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
  // the straw it stood in has burnt away
  transformed = s.w > 0.45 + 0.4 * iX.z ? vec3(0.0) : a.xyz + d.xyz + vec3(l.x * b.x + l.z * b.y, l.y, -l.x * b.y + l.z * b.x);
}`;

const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _z = new THREE.Vector3(0, 0, 1);
const _p = new THREE.Vector3();
const _d = new THREE.Vector3();
const _s = new THREE.Vector3();

function row(out: Float32Array, i: number, m: THREE.Matrix4, x: number, y: number, z: number): void {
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
    for (let i = 0; i < 3; i++) b.add(PRIM.quad(), trs(0, 0, 0.64, 0, Math.PI / 2, (i * Math.PI) / 3, 0.2, 0.085, 1), i ? '#e4dcc8' : '#b3372a');
    b.add(PRIM.cyl(5), trs(0, 0, 0.755, Math.PI / 2, 0, 0, 0.015, 0.03, 0.015), '#2a211a');
    const src = b.build();
    const { geo, m } = instanced(src, MAX_ARROWS);
    this.geo = geo;
    this.buf = m;
    this.mat = material(u, 'arrow1');
    this.mesh = new THREE.Mesh(geo, this.mat);
    this.mesh.name = 'thing_arrows';
    this.mesh.frustumCulled = false;
    this.mesh.matrixAutoUpdate = false;
    this.mesh.visible = false;
  }

  begin(): void {
    this.count = 0;
  }

  /** `n` arrows of thing `rowI` at the first n of its points (x y z, outward normal; world, at rest). */
  add(rowI: number, points: Float32Array, n: number): void {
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
      row(a, this.count++, _m, 0, rowI, r1);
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

/** one chain: from a point on one boat to a point on the other (both in their boat's own frame) */
interface Chain {
  a: number;
  b: number;
  la: THREE.Vector3;
  lb: THREE.Vector3;
  heat: number;
  /** 0 fast … 1 the loose end hangs in the water */
  loose: number;
}
const LINK = 0.19;
const LINKS = 15;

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

export class ChainField {
  readonly mesh: THREE.Mesh | null = null;
  private readonly chains: Chain[] = [];
  private readonly geo: THREE.InstancedBufferGeometry | null = null;
  private readonly buf: THREE.InstancedInterleavedBuffer | null = null;
  private readonly mat: THREE.Material | null = null;
  private readonly pa = new THREE.Vector3();
  private readonly pb = new THREE.Vector3();
  private readonly prev = new THREE.Vector3();

  /** `links`: pairs of rows with the local points each chain is made fast to. */
  constructor(links: readonly { a: number; b: number; la: THREE.Vector3; lb: THREE.Vector3 }[]) {
    if (!links.length) return;
    for (const l of links) this.chains.push({ ...l, heat: 0, loose: 0 });
    const b = new GeoBuilder();
    // one long iron link along +Z
    b.push(trs(0, 0, 0, 0, Math.PI / 2, 0, 1, 0.62, 1));
    b.add(PRIM.torus(0.24, 5, 9), trs(0, 0, 0, 0, 0, 0, LINK * 0.62, LINK * 0.62, LINK * 0.62), '#55504a');
    b.pop();
    const { geo, m } = instanced(b.build(), this.chains.length * LINKS);
    this.geo = geo;
    this.buf = m;
    this.mat = material(null, 'chain1');
    (this.mat as THREE.MeshStandardMaterial).roughness = 0.5;
    this.mesh = new THREE.Mesh(geo, this.mat);
    this.mesh.name = 'chains';
    this.mesh.frustumCulled = false;
    this.mesh.matrixAutoUpdate = false;
    this.mesh.castShadow = true;
  }

  /** Hottest chain now (0..1): the sizzle, tests. */
  get heat(): number {
    return this.chains.reduce((a, c) => Math.max(a, c.heat), 0);
  }

  update(dt: number, state: Float32Array, water: number): void {
    if (!this.buf || !this.geo) return;
    const out = this.buf.array as Float32Array;
    let n = 0;
    for (const c of this.chains) {
      const oa = c.a * THING_STRIDE;
      const ob = c.b * THING_STRIDE;
      const burnA = state[oa + T.burn];
      const burnB = state[ob + T.burn];
      // iron heats from whichever boat burns, and glows long after
      const want = Math.min(1, burnA * 0.6 + burnB * 0.6);
      c.heat += (want - c.heat) * (1 - Math.exp(-dt / (want > c.heat ? 2.6 : 6)));
      const goneA = state[oa + T.broken] > 0.5;
      const goneB = state[ob + T.broken] > 0.5;
      if (goneA || goneB) c.loose = Math.min(1, c.loose + dt / 0.8);
      if (goneA && goneB && c.loose >= 1) continue;
      thingPoint(state, c.a, c.la, this.pa);
      thingPoint(state, c.b, c.lb, this.pb);
      if (c.loose > 0) {
        // it hangs from the boat still afloat
        const from = goneA && !goneB ? this.pb : this.pa;
        const to = from === this.pa ? this.pb : this.pa;
        _p.set(from.x + (to.x - from.x) * 0.22, water - 0.7, from.z + (to.z - from.z) * 0.22);
        to.lerp(_p, c.loose * c.loose);
      }
      const len = this.pa.distanceTo(this.pb);
      const sag = 0.1 + 0.16 * Math.max(0, 2.6 - len);
      for (let i = 0; i <= LINKS; i++) {
        const t = i / LINKS;
        _p.lerpVectors(this.pa, this.pb, t);
        _p.y -= sag * 4 * t * (1 - t);
        if (i > 0) {
          _d.subVectors(_p, this.prev);
          const l = _d.length();
          _q.setFromUnitVectors(_z, _d.multiplyScalar(1 / Math.max(l, 1e-4)));
          // every other link stands across
          if (i & 1) _q.multiply(QUARTER);
          _m.compose(_s.addVectors(this.prev, _p).multiplyScalar(0.5), _q, _d.set(1, 1, Math.max(0.6, l / LINK)));
          row(out, n++, _m, c.heat * (0.8 + 0.2 * Math.sin(i * 2.7)), 0, 0);
        }
        this.prev.copy(_p);
      }
    }
    this.geo.instanceCount = n;
    this.buf.needsUpdate = true;
  }

  dispose(): void {
    this.geo?.dispose();
    this.mat?.dispose();
  }
}
const QUARTER = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), Math.PI / 2);
