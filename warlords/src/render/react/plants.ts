// The tall stuff that hides you and burns: reed beds (a hero can stand in one unseen) and dry grass, drawn
// on every tier because they are part of the fight, not decoration. Real blades, no cut-out textures: crisp
// on a phone and no overdraw. Each clump reads the wind and the state of its cell (react/groundState.ts):
// it leans and gusts, curls and browns when it is about to burn, glows from the foot while it does, and
// leaves black stubble.
//
// Per kind: one draw call near the camera and one, with a fraction of the blades, further out.
import * as THREE from 'three';
import { GROUND, GROUND_CELL, terrainHeight, type MapData } from '../../core/map';
import { sharedUniforms } from '../core/materials';
import { hash2, makeRand } from '../core/noise';
import { applySkyArtFog, skyArtFogKey } from '../core/skyArtFog';
import { SUN_DIR } from '../scene/lights';
import { GROUND_FX_GLSL, bindGroundFx, groundFxKey } from './groundState';
import { WIND_GLSL, bindWind } from './wind';

export type PlantKind = 'reed' | 'dry';

/** Heights (m) of the tallest plant of each kind. Reeds hide a standing hero, dry grass at most one who crawls. */
export const PLANT_HEIGHT: Record<PlantKind, number> = { reed: 2.5, dry: 0.62 };
/** clumps per 3 m cell on the best tiers */
const PER_CELL: Record<PlantKind, number> = { reed: 14, dry: 13 };
/** near clumps are drawn whole up to here (m), far ones from here to the kind's reach */
const NEAR: Record<PlantKind, number> = { reed: 26, dry: 17 };
const REACH: Record<PlantKind, number> = { reed: 150, dry: 62 };
/** cells per side of a block that is shown or hidden as one */
const BLOCK = 5;
/** heroes who push the plants aside as they walk */
export const PARTERS = 4;

const F = 8; // x y z turn | height rank hue lean

interface Block {
  x: number;
  y: number;
  z: number;
  r: number;
  n: number;
  data: Float32Array;
}

/** One clump of reeds, unit height: stalks with long arching leaves and a plume; `far`: three broad stalks. */
function reedGeometry(far: boolean): THREE.BufferGeometry {
  const b = new Blades();
  const rand = makeRand(far ? 91 : 17);
  const stalks = far ? 3 : 5;
  for (let s = 0; s < stalks; s++) {
    const a = s * 2.4 + rand() * 0.8;
    const r = (far ? 0.12 : 0.17) * Math.sqrt((s + 0.3) / stalks);
    const h = s === 0 ? 1 : 0.72 + 0.26 * rand();
    const lean = 0.03 + 0.06 * rand();
    const foot = [Math.cos(a) * r, Math.sin(a) * r] as const;
    b.blade(foot, a, lean, h * 0.9, far ? 0.016 : 0.0065, 2, 0);
    // plume: a soft feather that hangs to one side
    const top: [number, number] = [foot[0] + Math.cos(a) * lean * 0.8, foot[1] + Math.sin(a) * lean * 0.8];
    if (far) b.blade(top, a + 0.4, 0.07, 0.2, 0.017, 2, 1, h * 0.84);
    else for (let q = 0; q < 4; q++) b.blade(top, a + 0.5 * (q - 1.5), 0.03 + 0.035 * q, 0.2 - 0.028 * q, 0.0068, 2, 1, h * (0.86 - 0.012 * q));
    if (!far || s === 0)
      for (let l = 0; l < (far ? 2 : 3); l++) {
        const la = a + 1.7 + l * 2.2 + rand();
        const at = 0.18 + 0.2 * l + 0.1 * rand();
        b.leaf([foot[0] + Math.cos(a) * lean * at, foot[1] + Math.sin(a) * lean * at], la, h * at, 0.2 + 0.1 * rand(), 0.2 + 0.09 * rand(), far ? 0.02 : 0.011);
      }
  }
  return b.build();
}

/** One tuft of dry grass, unit height: stiff bent blades and a few seed heads. */
function dryGeometry(far: boolean): THREE.BufferGeometry {
  const b = new Blades();
  const rand = makeRand(far ? 7 : 23);
  const n = far ? 5 : 12;
  for (let i = 0; i < n; i++) {
    const a = i * 2.399963 + rand() * 0.6;
    const r = 0.42 * Math.sqrt((i + 0.4) / n);
    const h = i < 3 ? 0.86 + 0.14 * rand() : 0.5 + 0.45 * rand();
    b.blade([Math.cos(a) * r, Math.sin(a) * r], a + (rand() - 0.5) * 1.5, 0.18 + 0.4 * rand(), h, far ? 0.05 : 0.021, 2, 0);
    if (!far && i % 3 === 0) b.blade([Math.cos(a) * r, Math.sin(a) * r], a, 0.26, 0.16, 0.026, 1, 1, h * 0.88);
  }
  return b.build();
}

/** Accumulates blades: position (unit clump), the side vector the shader widens along, and what the vertex is. */
class Blades {
  private readonly pos: number[] = [];
  private readonly side: number[] = [];
  /** x: 0 blade, 1 plume / seed head; y: phase */
  private readonly kind: number[] = [];
  private readonly idx: number[] = [];
  private n = 0;

  /** A blade from `foot`, leaning toward `dir`, `segs` bends; plumes start at height y0. */
  blade(foot: readonly [number, number], dir: number, lean: number, h: number, w: number, segs: number, kind: number, y0 = 0): void {
    const base = this.pos.length / 3;
    const cx = Math.cos(dir);
    const cz = Math.sin(dir);
    const tx = -cz * w;
    const tz = cx * w;
    const ph = (this.n++ * 0.618) % 1;
    for (let i = 0; i <= segs; i++) {
      const t = i / segs;
      const k = kind ? Math.sin(Math.PI * (0.18 + 0.82 * t)) + 0.05 : 1 - 0.55 * t;
      for (const s of i === segs ? [0] : [-1, 1]) {
        this.pos.push(foot[0] + cx * lean * t * t, y0 + h * t, foot[1] + cz * lean * t * t);
        this.side.push(tx * s * k, tz * s * k);
        this.kind.push(kind, ph);
      }
    }
    this.strip(base, segs);
  }

  /** A long leaf that rises from a stalk and arches over. */
  leaf(at: readonly [number, number], dir: number, y: number, out: number, up: number, w: number): void {
    const base = this.pos.length / 3;
    const cx = Math.cos(dir);
    const cz = Math.sin(dir);
    const ph = (this.n++ * 0.618) % 1;
    const pts = [[0, 0, 0.5], [0.45, 1, 1], [1, 0.62, 0]] as const;
    pts.forEach(([o, u, k], i) => {
      for (const s of i === 2 ? [0] : [-1, 1]) {
        this.pos.push(at[0] + cx * out * o, y + up * u, at[1] + cz * out * o);
        this.side.push(-cz * w * s * k, cx * w * s * k);
        this.kind.push(0, ph);
      }
    });
    this.strip(base, 2);
  }

  private strip(base: number, segs: number): void {
    for (let i = 0; i < segs; i++) {
      const a = base + i * 2;
      if (i === segs - 1) this.idx.push(a, a + 1, a + 2);
      else this.idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
  }

  build(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('aSide', new THREE.Float32BufferAttribute(this.side, 2));
    g.setAttribute('aKind', new THREE.Float32BufferAttribute(this.kind, 2));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(new Float32Array(this.pos.length), 3));
    g.setIndex(this.idx);
    return g;
  }
}

const VERT_PARS = /* glsl */ `
#include <common>
attribute vec2 aSide;
attribute vec2 aKind;
attribute vec4 iPos;  // foot, turn
attribute vec4 iMisc; // height (m), rank, hue, own lean
uniform float uTime;
uniform vec4 uReach;  // fades in over x..y, out over z..w (m from the camera)
uniform vec4 uPart[${PARTERS}]; // heroes: xyz, how strongly they part the plants
uniform vec3 uRoot;
uniform vec3 uTip;
uniform vec3 uPlume;
${WIND_GLSL}
${GROUND_FX_GLSL}
varying vec3 vPlant;
varying vec3 vPlantGlow;
vec3 pPos;`;

const VERT_NORMAL = /* glsl */ `
vec3 pN;
{
  vec3 toCam = cameraPosition - iPos.xyz;
  float dist = length(toCam);
  // clumps come and go one by one at the ends of the reach, and none stands on the lens
  float q = iMisc.y;
  float live = smoothstep(uReach.x - 2.0 + 4.0 * q, uReach.x + 1.0 + 4.0 * q, dist + 0.001)
    * (1.0 - smoothstep(uReach.z + (uReach.w - uReach.z) * q * 0.8, uReach.z + (uReach.w - uReach.z) * (0.2 + q * 0.8), dist));
  live *= smoothstep(0.5, 1.25, length(toCam.xz) + max(-toCam.y - 1.0, 0.0));
  vec4 fx = groundFx(iPos.xz);
  // each clump goes at its own moment of the cell's fire
  float burnt = smoothstep(0.30 + 0.3 * q, 0.62 + 0.3 * q, fx.b);
  float curl = max(fx.r, min(fx.g * 1.5, 1.0) * (1.0 - burnt));
  float y = position.y;
  float H = iMisc.x * live * mix(1.0, 0.10 + 0.10 * q, burnt);
  float cs = cos(iPos.w), sn = sin(iPos.w);
  mat2 rot = mat2(cs, sn, -sn, cs);
  float W = iMisc.x * live;
  vec2 off = rot * position.xz * W * (1.0 + 0.5 * curl * y);
  vec2 side = rot * aSide * W * (1.0 + dist * 0.022) * (1.0 - 0.45 * curl);
  vec4 wind = windAt(iPos.xz);
  // bend about the foot: the steady lean, the gust running through, a shiver of its own, the curl of the heat
  float shiver = sin(uTime * (3.2 + 2.0 * wind.z) + iPos.w * 7.0 + aKind.y * 6.28) * 0.05 * (0.4 + wind.z);
  float bend = min((0.10 + 0.34 * wind.w) * wind.z + shiver, 0.85) * (1.0 - 0.6 * burnt);
  vec2 lean = wind.xy * bend + vec2(cos(iPos.w), sin(iPos.w)) * (iMisc.w + 0.35 * curl);
  for (int i = 0; i < ${PARTERS}; i++) {
    vec2 d = iPos.xz - uPart[i].xz;
    float l = length(d);
    lean += d / max(l, 0.05) * (1.0 - smoothstep(0.25, 1.35, l)) * uPart[i].w * step(abs(iPos.y - uPart[i].y), 2.4) * 0.95;
  }
  float ll = length(lean);
  lean *= min(1.0, 1.15 / max(ll, 1e-3));
  ll = min(ll, 1.15);
  float t = y * y * (0.55 + 0.45 * y);
  pPos = iPos.xyz + vec3(off.x + side.x, 0.0, off.y + side.y);
  pPos.xz += lean * t * H;
  pPos.y += y * H * (1.0 - 0.36 * ll * ll * y) - curl * y * y * H * 0.16;
  pN = normalize(vec3(off.x, 0.0, off.y) * 1.4 / max(iMisc.x, 0.1) + vec3(lean.x, 1.0, lean.y) * vec3(0.4, 1.0, 0.4));
  // colour: dark wet roots, sun-bleached tips, each clump its own shade; the bent ones show their pale backs
  float plume = aKind.x;
  vec3 c = mix(uRoot, uTip, smoothstep(0.02, 0.85, y)) * (0.80 + 0.42 * iMisc.z);
  c = mix(c, uPlume * (0.82 + 0.3 * iMisc.z), plume);
  c *= 1.0 + (0.42 * wind.w * min(wind.z, 1.4) - 0.08) * y;
  float back = max(0.0, -dot(toCam, vec3(${SUN_DIR.x.toFixed(4)}, ${SUN_DIR.y.toFixed(4)}, ${SUN_DIR.z.toFixed(4)})) / max(dist, 0.001) + 0.15);
  c += (c + 0.02) * vec3(3.4, 2.2, 0.5) * back * back * y;
  // heat: brown, then black from the foot up; char
  float black = clamp(curl * 1.7 - y * 0.75 + 0.1 * sin(aKind.y * 40.0), 0.0, 1.0) * step(0.001, curl);
  c = mix(c, c * vec3(0.52, 0.34, 0.20), curl * 0.85);
  c = mix(c, vec3(0.014, 0.012, 0.012), max(black * 0.85, burnt));
  vPlant = c;
  // a red thread climbs the blade ahead of the flame
  float line = 1.0 - smoothstep(0.0, 0.16, abs(y - (fx.r * 0.55 + fx.g * 0.9)));
  vPlantGlow = (vec3(2.4, 0.62, 0.07) * line * max(fx.r, fx.g) * (1.0 - burnt)
    + vec3(1.0, 0.34, 0.06) * fx.g * (1.0 - y) * 0.7 + c * vec3(1.9, 0.8, 0.2) * fx.a) * live;
}
vec3 objectNormal = pN;`;

const COLORS: Record<PlantKind, [string, string, string]> = {
  reed: ['#2b3a1e', '#83894a', '#a98f68'],
  dry: ['#6d5528', '#c2a456', '#cdb372'],
};

/** Reeds or dry grass over the whole map. */
class PlantBed {
  readonly near: THREE.Mesh;
  readonly far: THREE.Mesh;
  private readonly blocks: Block[] = [];
  private readonly nearBuf: THREE.InstancedInterleavedBuffer;
  private readonly farBuf: THREE.InstancedInterleavedBuffer;
  private readonly geos: THREE.InstancedBufferGeometry[] = [];
  private readonly mats: THREE.MeshLambertMaterial[] = [];
  readonly total: number;
  private readonly at = new THREE.Vector3(1e9, 0, 0);
  private readonly dir = new THREE.Vector3();
  private readonly wasDir = new THREE.Vector3();
  private density = 1;
  private shown = 1;
  private readonly reach: number;

  constructor(
    readonly kind: PlantKind,
    map: MapData,
    part: { value: THREE.Vector4[] },
  ) {
    this.reach = REACH[kind];
    this.scatter(map);
    let total = 0;
    for (const b of this.blocks) total += b.n;
    this.total = total;
    const nearCap = Math.min(total, Math.ceil(((Math.PI * (NEAR[kind] + 12) ** 2) / GROUND_CELL ** 2) * PER_CELL[kind]));
    this.nearBuf = new THREE.InstancedInterleavedBuffer(new Float32Array(Math.max(1, nearCap) * F), F);
    this.farBuf = new THREE.InstancedInterleavedBuffer(new Float32Array(Math.max(1, total) * F), F);
    const n = NEAR[kind];
    this.near = this.mesh(kind === 'reed' ? reedGeometry(false) : dryGeometry(false), this.nearBuf, new THREE.Vector4(-9, 0, n, n + 8), part, 'near');
    this.far = this.mesh(kind === 'reed' ? reedGeometry(true) : dryGeometry(true), this.farBuf, new THREE.Vector4(n, 0, this.reach * 0.75, this.reach), part, 'far');
  }

  private mesh(geo: THREE.BufferGeometry, buf: THREE.InstancedInterleavedBuffer, reach: THREE.Vector4, part: { value: THREE.Vector4[] }, lod: string): THREE.Mesh {
    const g = new THREE.InstancedBufferGeometry();
    for (const k of Object.keys(geo.attributes)) g.setAttribute(k, geo.getAttribute(k));
    g.setIndex(geo.getIndex());
    buf.setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('iPos', new THREE.InterleavedBufferAttribute(buf, 4, 0));
    g.setAttribute('iMisc', new THREE.InterleavedBufferAttribute(buf, 4, 4));
    g.instanceCount = 0;
    const m = new THREE.MeshLambertMaterial({ side: THREE.DoubleSide });
    m.name = `plant_${this.kind}`;
    const [root, tip, plume] = COLORS[this.kind].map((c) => ({ value: new THREE.Color(c) }));
    m.onBeforeCompile = (shader) => {
      applySkyArtFog(shader, m);
      Object.assign(shader.uniforms, { uTime: sharedUniforms.uTime, uReach: { value: reach }, uPart: part, uRoot: root, uTip: tip, uPlume: plume });
      bindWind(shader);
      bindGroundFx(shader);
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', VERT_PARS)
        .replace('#include <beginnormal_vertex>', VERT_NORMAL)
        .replace('#include <begin_vertex>', 'vec3 transformed = pPos;');
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vPlant;\nvarying vec3 vPlantGlow;')
        .replace('#include <color_fragment>', 'diffuseColor.rgb = vPlant;')
        .replace('#include <normal_fragment_begin>', 'float faceDirection = 1.0;\nvec3 normal = normalize(vNormal);\nvec3 nonPerturbedNormal = normal;')
        .replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance += vPlantGlow;');
    };
    m.customProgramCacheKey = () => `plants_v1${groundFxKey()}${skyArtFogKey()}`;
    const mesh = new THREE.Mesh(g, m);
    mesh.name = `plants_${this.kind}_${lod}`;
    mesh.receiveShadow = true;
    mesh.frustumCulled = false;
    mesh.matrixAutoUpdate = false;
    this.geos.push(g);
    this.mats.push(m);
    return mesh;
  }

  /** Clumps of every cell of this kind, by blocks, sorted so that a prefix is an even thinning. */
  private scatter(map: MapData): void {
    const g = map.ground;
    if (!g) return;
    const want = new Set(this.kind === 'reed' ? ['reed'] : ['dryGrass', 'straw', 'crop']);
    const per = PER_CELL[this.kind];
    const hMax = PLANT_HEIGHT[this.kind];
    const tmp: number[][] = [];
    const is = (c: number, r: number): boolean => c >= 0 && r >= 0 && c < g.cols && r < g.rows && want.has(GROUND[g.mat[r * g.cols + c]]);
    for (let br = 0; br < g.rows; br += BLOCK)
      for (let bc = 0; bc < g.cols; bc += BLOCK) {
        tmp.length = 0;
        for (let r = br; r < Math.min(g.rows, br + BLOCK); r++)
          for (let c = bc; c < Math.min(g.cols, bc + BLOCK); c++) {
            if (!is(c, r)) continue;
            for (let k = 0; k < per; k++) {
              const s = r * g.cols + c;
              // (a little over the cell's edge: beds have soft outlines)
              const x = -map.size / 2 + (c + 0.5 + (hash2(s, k * 7 + 1) - 0.5) * 1.25) * GROUND_CELL;
              const z = -map.size / 2 + (r + 0.5 + (hash2(s, k * 7 + 2) - 0.5) * 1.25) * GROUND_CELL;
              if (Math.abs(x) > map.size / 2 - 1 || Math.abs(z) > map.size / 2 - 1) continue;
              const y = terrainHeight(map, x, z);
              // reeds wade to their knees; grass keeps its feet dry
              if (y < map.waterLevel - (this.kind === 'reed' ? 0.75 : -0.25)) continue;
              if (inThing(map, x, z)) continue;
              // lower towards the edge of the bed
              const rim = [[1, 0], [-1, 0], [0, 1], [0, -1]].reduce((a, [dx, dz]) => a + (is(c + dx, r + dz) ? 0 : 1), 0);
              const h = hMax * (0.74 + 0.26 * hash2(s, k * 7 + 3)) * (1 - 0.1 * rim);
              tmp.push([x, y - 0.03, z, hash2(s, k * 7 + 4) * 6.283, h, hash2(s, k * 7 + 5), hash2(s, k * 7 + 6), 0.05 + 0.12 * hash2(s, k * 7 + 7)]);
            }
          }
        if (!tmp.length) continue;
        tmp.sort((a, b) => b[5] - a[5]);
        const data = new Float32Array(tmp.length * F);
        let y = 0;
        tmp.forEach((t, i) => {
          data.set(t, i * F);
          y += t[1];
        });
        const w = BLOCK * GROUND_CELL;
        this.blocks.push({ x: -map.size / 2 + (bc / BLOCK + 0.5) * w, y: y / tmp.length, z: -map.size / 2 + (br / BLOCK + 0.5) * w, r: w * 0.75 + hMax, n: tmp.length, data });
      }
  }

  /** 0.3 (极速) … 1: how many of the clumps are drawn; the ones left grow a little broader in the far view. */
  setDensity(d: number): void {
    this.density = Math.max(0.25, Math.min(1, d));
    this.at.x = 1e9;
  }

  get drawn(): number {
    return this.geos[0].instanceCount + this.geos[1].instanceCount;
  }

  /** Vertices submitted (stats). */
  get triangles(): number {
    return this.geos.reduce((a, g) => a + ((g.getIndex()?.count ?? 0) / 3) * g.instanceCount, 0);
  }

  update(cam: THREE.Vector3, camera?: THREE.PerspectiveCamera): void {
    if (!this.total) return;
    if (camera) camera.getWorldDirection(this.dir);
    const half = camera ? Math.atan(Math.tan((camera.fov * Math.PI) / 360) * Math.hypot(1, camera.aspect)) + 0.2 : Math.PI;
    if (this.at.distanceToSquared(cam) < 2 && this.wasDir.dot(this.dir) > 0.99 && Math.abs(half - this.shown) < 0.02) return;
    this.at.copy(cam);
    this.wasDir.copy(this.dir);
    this.shown = half;
    const nearR = NEAR[this.kind] + 8;
    const a = this.nearBuf.array as Float32Array;
    const b = this.farBuf.array as Float32Array;
    let n = 0;
    let m = 0;
    for (const k of this.blocks) {
      const dx = k.x - cam.x;
      const dy = k.y - cam.y;
      const dz = k.z - cam.z;
      const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
      if (d - k.r > this.reach) continue;
      if (d > k.r && Math.acos(Math.max(-1, Math.min(1, (dx * this.dir.x + dy * this.dir.y + dz * this.dir.z) / d))) > half + Math.asin(Math.min(1, k.r / d))) continue;
      const c = Math.ceil(k.n * this.density);
      if (d - k.r < nearR) n += copy(k.data, a, n, Math.min(c, (a.length / F - n) | 0));
      if (d + k.r > NEAR[this.kind]) {
        // (far away a thinner bed reads the same: the shader has let most of it go)
        const gone = Math.max(0, Math.min(1, (d - k.r - this.reach * 0.75) / (this.reach * 0.25)));
        m += copy(k.data, b, m, Math.ceil(c * (1 - gone * 0.7)));
      }
    }
    this.put(0, this.nearBuf, n);
    this.put(1, this.farBuf, m);
  }

  private put(i: number, buf: THREE.InstancedInterleavedBuffer, n: number): void {
    this.geos[i].instanceCount = n;
    (i ? this.far : this.near).visible = n > 0;
    if (!n) return;
    buf.clearUpdateRanges();
    buf.addUpdateRange(0, n * F);
    buf.needsUpdate = true;
  }

  dispose(): void {
    for (const g of this.geos) g.dispose();
    for (const m of this.mats) m.dispose();
  }
}

function copy(from: Float32Array, to: Float32Array, at: number, n: number): number {
  if (n <= 0) return 0;
  const len = n * F;
  if (len >= from.length) to.set(from, at * F);
  else for (let i = 0, o = at * F; i < len; i++) to[o + i] = from[i];
  return n;
}

/** Nothing grows through a deck, a hay stack or a tent. */
function inThing(map: MapData, x: number, z: number): boolean {
  for (const t of map.things ?? []) {
    if (t.type === 'lantern' || t.type === 'banner') continue;
    const c = Math.cos(t.rot);
    const s = Math.sin(t.rot);
    const dx = x - t.x;
    const dz = z - t.z;
    if (Math.abs(dx * c - dz * s) < t.sx / 2 + 0.15 && Math.abs(dx * s + dz * c) < t.sz / 2 + 0.15) return true;
  }
  return false;
}

export class Plants {
  readonly group = new THREE.Group();
  readonly beds: PlantBed[] = [];
  private readonly part = { value: Array.from({ length: PARTERS }, () => new THREE.Vector4()) };

  constructor(map: MapData) {
    this.group.name = 'plants';
    for (const kind of ['reed', 'dry'] as const) {
      const b = new PlantBed(kind, map, this.part);
      if (!b.total) {
        b.dispose();
        continue;
      }
      this.beds.push(b);
      this.group.add(b.near, b.far);
    }
  }

  setDensity(d: number): void {
    for (const b of this.beds) b.setDensity(d);
  }

  /** Somebody stands / walks here (slot 0..PARTERS−1); strength 0 frees the slot. */
  setParter(i: number, x: number, y: number, z: number, strength: number): void {
    this.part.value[i].set(x, y, z, strength);
  }

  update(cam: THREE.Vector3, camera?: THREE.PerspectiveCamera): void {
    for (const b of this.beds) b.update(cam, camera);
  }

  dispose(): void {
    for (const b of this.beds) b.dispose();
    this.group.removeFromParent();
  }
}
