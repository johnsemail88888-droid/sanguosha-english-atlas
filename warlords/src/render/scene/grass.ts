// Painterly meadow around the camera (quality-scaled): dense clumps of bent
// blades with seed heads and small wildflowers, coloured from the ground they
// grow on, dark at the root and gold where the low sun shines through, with
// wind rolling over them in waves. One draw call.
//
// The scatter is fixed to the world in square tiles: a tile's clumps are made
// once (a fraction of a millisecond, a few per frame, ahead of the fade-in
// distance) and kept while the camera is near; the draw buffer is re-packed
// from the ready tiles in view — a memory copy — when the camera has moved or
// turned far enough. Every clump fades out at its own distance, so the meadow
// thins into the painted ground without a visible edge.
//
// Fairness: nothing stands taller than MAX_HEIGHT (a downed hero is 0.6 m, a
// crouching one 1.1 m), and grass never grows on roads, in the city's lanes or
// through colliders.
import * as THREE from 'three';
import { GROUND, GROUND_CELL, terrainHeight, type GroundGrid, type MapData } from '../../core/map';
import { sharedUniforms } from '../core/materials';
import { hash2, makeRand } from '../core/noise';
import { applySkyArtFog, skyArtFogKey } from '../core/skyArtFog';
import type { PickWorld } from '../camera/pick';
import { SUN_DIR } from './lights';
import { CONTACT_TINT, GRASS_DRY as DRY, GRASS_LUSH as LUSH, GRASS_SAT, currentGroundArt, currentGroundBake, onGroundArt, terrainColor } from './terrain';
import { groundMapAt, ROAD_LATERAL_M, splatAt } from './terrainSplat';
import { WIND_GLSL, bindWind } from '../react/wind';
import { GROUND_FX_GLSL, bindGroundFx, groundFxKey } from '../react/groundState';

/** Tallest stalk (m), seed heads included. */
export const MAX_HEIGHT = 0.44;
const TILE = 6;
const BLADES = 13;
/** Per clump: position + turn (4 floats) and colour, kind, height, normal x / z, rank (8 bytes). */
const PACK = 8;
/** ms a frame may spend growing tiles while the camera walks. */
const GROW_BUDGET_MS = 1.2;

/** Radius (m) of the meadow and clumps per m² for a tier's `grass` value. */
export function grassSpec(density: number): { radius: number; perM2: number } {
  if (density <= 0) return { radius: 0, perM2: 0 };
  return { radius: 15 + 15 * Math.min(1.4, density), perM2: 1.1 + 2.9 * Math.min(1.4, density) };
}

interface Tile {
  i: number;
  j: number;
  /** clumps sorted by rank, longest-lived first: a far tile draws only its head */
  n: number;
  pos: Float32Array;
  pack: Uint8Array;
}

/** One clump, unit height: blades (type 0), a stalk (1) and its head (2). */
function clumpGeometry(): THREE.InstancedBufferGeometry {
  const pos: number[] = [];
  const side: number[] = [];
  const kind: number[] = [];
  const idx: number[] = [];
  const rand = makeRand(4711);
  for (let b = 0; b < BLADES; b++) {
    // blades spread over a disc and lean outward, bending more toward the tip
    const a = b * 2.399963 + rand() * 0.6;
    const r = 0.36 * Math.sqrt((b + 0.4) / BLADES);
    const cx = Math.cos(a) * r;
    const cz = Math.sin(a) * r;
    const la = a + (rand() - 0.5) * 1.6;
    const lean = 0.10 + 0.30 * rand() * (0.5 + r * 2);
    const h = b < 3 ? 0.82 + 0.18 * rand() : 0.46 + 0.5 * rand();
    const w = 0.013 + 0.011 * rand();
    // the blade's flat side: across its lean, a little twisted
    const ta = la + Math.PI / 2 + (rand() - 0.5) * 0.9;
    const sx = Math.cos(ta) * w;
    const sz = Math.sin(ta) * w;
    const base = pos.length / 3;
    const rank = b / BLADES;
    const at = (t: number, s: number, k: number): void => {
      pos.push(cx + Math.cos(la) * lean * t * t, h * t * (1 - 0.12 * t), cz + Math.sin(la) * lean * t * t);
      side.push(sx * s * k, sz * s * k);
      kind.push(0, rank);
    };
    at(0, -1, 0.75);
    at(0, 1, 0.75);
    at(0.5, -1, 1);
    at(0.5, 1, 1);
    at(1, 0, 0);
    idx.push(base, base + 1, base + 2, base + 1, base + 3, base + 2, base + 2, base + 3, base + 4);
  }
  // the stalk (a sliver) and its head
  const s0 = pos.length / 3;
  for (const [y, sx] of [[0, -0.004], [0, 0.004], [0.9, 0]] as const) {
    pos.push(0.05 * y * y, y, 0.03 * y * y);
    side.push(sx, 0);
    kind.push(1, 0);
  }
  idx.push(s0, s0 + 1, s0 + 2);
  // (a fan of six around a centre, turned to the camera by the shader; aKind.y: 1 = the centre)
  const q = pos.length / 3;
  for (let k = 0; k < 7; k++) {
    pos.push(0.041, 0.9, 0.024);
    const a = (k / 6) * Math.PI * 2;
    side.push(k ? Math.cos(a) : 0, k ? Math.sin(a) : 0);
    kind.push(2, k ? 0 : 1);
    if (k) idx.push(q, q + k, q + (k % 6) + 1);
  }
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('aSide', new THREE.Float32BufferAttribute(side, 2));
  g.setAttribute('aKind', new THREE.Float32BufferAttribute(kind, 2));
  // (three shades a geometry without normals flat: the real ones come out of the vertex shader)
  g.setAttribute('normal', new THREE.Float32BufferAttribute(new Float32Array(pos.length), 3));
  g.setIndex(idx);
  return g;
}

const VERT_PARS = /* glsl */ `
#include <common>
attribute vec2 aSide;
attribute vec2 aKind;
attribute vec4 iPos;
attribute vec4 iCol;
attribute vec4 iMisc;
uniform float uTime;
uniform float uGrassR;
varying vec3 vGrass;
${WIND_GLSL}
${GROUND_FX_GLSL}
const vec3 G_SUN = vec3(${SUN_DIR.x.toFixed(4)}, ${SUN_DIR.y.toFixed(4)}, ${SUN_DIR.z.toFixed(4)});
vec3 gPos;`;

// Everything is worked out once, before three's own chunks need the normal.
const VERT_NORMAL = /* glsl */ `
vec3 gN;
{
  vec3 toCam = cameraPosition - iPos.xyz;
  float dist = length(toCam);
  // each clump leaves at its own distance; none crosses the camera
  float q = iMisc.w;
  float live = (1.0 - smoothstep(uGrassR * (0.32 + 0.52 * q), uGrassR * (0.46 + 0.54 * q), dist)) * smoothstep(0.35, 1.1, dist);
  // what the fire has done here: curling, then gone to stubble
  vec4 fx = groundFx(iPos.xz);
  float burnt = smoothstep(0.25, 0.75, fx.b + fx.g * 0.4);
  float H = iMisc.x * ${MAX_HEIGHT.toFixed(3)} * live * (1.0 - 0.35 * fx.r) * (1.0 - 0.86 * burnt);
  float y = position.y;
  float cs = cos(iPos.w), sn = sin(iPos.w);
  mat2 rot = mat2(cs, sn, -sn, cs);
  vec2 off = rot * position.xz;
  // far blades: fewer pixels each, so a little wider
  vec2 side = rot * aSide * (1.0 + dist * 0.055) * live;
  float kind = floor(iCol.w * 8.0 + 0.5); // 0 none, 1 seed head, 2.. flowers
  float headH = 0.0;
  if (aKind.x > 0.5) {
    if (kind < 0.5) { side = vec2(0.0); y = 0.0; }
    else if (aKind.x > 1.5) {
      vec2 hs = (kind < 1.5 ? vec2(0.012, 0.055) : vec2(0.030, 0.026)) * (1.0 + dist * 0.035) * live;
      side = normalize(vec2(toCam.z, -toCam.x) + 1e-4) * aSide.x * hs.x;
      headH = aSide.y * hs.y;
    }
  }
  // wind: long fronts rolling over the meadow, a quick shiver on top
  vec4 wind = windAt(iPos.xz);
  float along = dot(iPos.xz, wind.xy);
  float front = wind.w * min(wind.z, 1.4);
  float sway = min((0.10 + 0.55 * wind.w) * wind.z + 0.07 * sin(uTime * 6.3 + iPos.w * 5.0 + along), 1.25) * y * y;
  gPos = iPos.xyz + vec3(off.x, 0.0, off.y) * (0.45 + 0.55 * live);
  gPos.xz += side + wind.xy * sway * H * 0.85;
  gPos.y += y * H * (1.0 - 0.30 * sway) + headH;
  vec3 up = vec3(iMisc.y * 2.0 - 1.0, 0.0, iMisc.z * 2.0 - 1.0);
  up.y = sqrt(max(0.05, 1.0 - dot(up.xz, up.xz)));
  gN = normalize(up + vec3(off.x, 0.0, off.y) * 0.9);
  // colour: the ground's own at the root and darker, fresher and paler toward the tip
  vec3 ground = iCol.rgb * iCol.rgb;
  vec3 tip = ground * vec3(1.42, 1.34, 1.0) + vec3(0.012, 0.018, 0.0);
  // (far clumps melt into the painting: no dark roots, no speckle)
  float far = smoothstep(0.25, 0.85, dist / uGrassR);
  vec3 c = mix(ground * mix(vec3(0.42, 0.50, 0.58), vec3(0.9), far), mix(tip, ground * 1.12, far * 0.75), smoothstep(0.0, 0.9, y));
  // bent blades turn their pale backs: the wind fronts can be seen running
  c *= 1.0 + (0.50 * front - 0.10) * y;
  // against the light the thin tips glow gold
  float back = max(0.0, -dot(toCam, G_SUN) / max(dist, 0.001) + 0.12);
  c += (ground + 0.03) * vec3(5.4, 3.1, 0.30) * back * back * y * y * live;
  if (aKind.x > 1.5) {
    c = kind < 1.5 ? mix(ground * 1.3, vec3(0.62, 0.45, 0.18), 0.85)
      : kind < 2.5 ? vec3(0.80, 0.78, 0.68)
      : kind < 3.5 ? vec3(0.16, 0.27, 0.72)
      : kind < 4.5 ? vec3(0.85, 0.52, 0.06)
      : vec3(0.66, 0.10, 0.09);
    if (kind > 1.5) c = mix(c, kind > 2.5 && kind < 4.5 ? c * 0.6 : vec3(0.75, 0.42, 0.04), aKind.y);
    c *= 0.9 + 0.6 * back;
  }
  c = mix(c, c * vec3(0.34, 0.24, 0.16), max(fx.r, fx.g) * 0.8);
  c = mix(c, vec3(0.012, 0.011, 0.012), burnt);
  c += vec3(1.5, 0.42, 0.05) * (fx.r * 0.5 + fx.g) * (1.0 - y) * step(aKind.x, 0.5) * live;
  vGrass = c;
}
vec3 objectNormal = gN;`;

/** Half the diagonal field of view (radians); everything around without a camera. */
function viewHalfAngle(camera?: THREE.PerspectiveCamera): number {
  return camera ? Math.atan(Math.tan((camera.fov * Math.PI) / 360) * Math.hypot(1, camera.aspect)) : Math.PI;
}

export class GrassField {
  readonly mesh: THREE.Mesh;
  private readonly map: MapData;
  private readonly pick: PickWorld;
  private density = 0;
  private radius = 0;
  /** clump cells per tile side */
  private cells = 0;
  private readonly tiles = new Map<number, Tile>();
  private readonly geo: THREE.InstancedBufferGeometry;
  private readonly mat: THREE.MeshLambertMaterial;
  private readonly uR = { value: 1 };
  private readonly unsubArt: () => void;
  private readonly splatTmp = new Float32Array(4);
  private readonly colTmp = new THREE.Color();
  private posBuf: THREE.InstancedBufferAttribute | null = null;
  private packBuf: THREE.InstancedInterleavedBuffer | null = null;
  private capacity = 0;
  private readonly packedAt = new THREE.Vector3(1e9, 0, 0);
  private readonly packedDir = new THREE.Vector3();
  private packedHalf = 0;
  private readonly dir = new THREE.Vector3();
  private dirty = true;

  constructor(map: MapData, pick: PickWorld) {
    this.map = map;
    this.pick = pick;
    this.geo = clumpGeometry();
    this.geo.instanceCount = 0;
    const m = new THREE.MeshLambertMaterial({ side: THREE.DoubleSide });
    m.name = 'grass';
    m.onBeforeCompile = (shader) => {
      applySkyArtFog(shader, m);
      shader.uniforms.uTime = sharedUniforms.uTime;
      bindWind(shader);
      bindGroundFx(shader);
      shader.uniforms.uGrassR = this.uR;
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', VERT_PARS)
        .replace('#include <beginnormal_vertex>', VERT_NORMAL)
        .replace('#include <begin_vertex>', 'vec3 transformed = gPos;');
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vGrass;')
        .replace('#include <color_fragment>', 'diffuseColor.rgb = vGrass;')
        // both faces are lit like the ground they stand on
        .replace('#include <normal_fragment_begin>', 'float faceDirection = 1.0;\nvec3 normal = normalize(vNormal);\nvec3 nonPerturbedNormal = normal;');
    };
    m.customProgramCacheKey = () => `meadow_v2${groundFxKey()}${skyArtFogKey()}`;
    this.mat = m;
    this.mesh = new THREE.Mesh(this.geo, m);
    this.mesh.name = 'grass';
    this.mesh.castShadow = false;
    this.mesh.receiveShadow = true;
    this.mesh.frustumCulled = false;
    this.mesh.matrixAutoUpdate = false;
    this.mesh.visible = false;
    // textured ground: clumps avoid roads / plazas / mud and take the painted grass's colour
    this.unsubArt = onGroundArt(() => this.clear());
  }

  /** Clumps drawn right now (stats / tests). */
  get count(): number {
    return this.geo.instanceCount;
  }

  setDensity(d: number): void {
    if (d === this.density) return;
    this.density = d;
    this.mesh.visible = d > 0;
    const s = grassSpec(d);
    this.radius = s.radius;
    this.uR.value = Math.max(1, s.radius);
    this.cells = Math.round(TILE * Math.sqrt(s.perM2));
    this.clear();
    if (d > 0) this.allocate();
    else this.geo.instanceCount = 0;
  }

  private clear(): void {
    this.tiles.clear();
    this.dirty = true;
  }

  private allocate(): void {
    const r = this.radius + TILE;
    // (the view cone holds under half of the disc, but a camera looking down sees all of it)
    const cap = Math.ceil(((Math.PI * r * r) / (TILE * TILE)) * this.cells * this.cells * 0.7);
    if (cap <= this.capacity) return;
    this.capacity = cap;
    // (a bigger buffer: the geometry frees the old ones with it)
    this.geo.dispose();
    this.posBuf = new THREE.InstancedBufferAttribute(new Float32Array(cap * 4), 4);
    this.packBuf = new THREE.InstancedInterleavedBuffer(new Uint8Array(cap * PACK), PACK);
    this.posBuf.setUsage(THREE.DynamicDrawUsage);
    this.packBuf.setUsage(THREE.DynamicDrawUsage);
    this.geo.setAttribute('iPos', this.posBuf);
    this.geo.setAttribute('iCol', new THREE.InterleavedBufferAttribute(this.packBuf, 4, 0, true));
    this.geo.setAttribute('iMisc', new THREE.InterleavedBufferAttribute(this.packBuf, 4, 4, true));
  }

  update(cam: THREE.Vector3, camera?: THREE.PerspectiveCamera): void {
    if (this.density <= 0) return;
    const grown = this.grow(cam);
    if (camera) camera.getWorldDirection(this.dir);
    else this.dir.set(0, -1, 0);
    // re-pack when new tiles arrived or the view moved out of the margins of the last packing
    const moved = this.packedAt.distanceToSquared(cam) > 1.5 * 1.5;
    const turned = this.packedDir.dot(this.dir) < 0.992;
    // (leaving a scope or widening the window opens the view without moving it)
    const wider = viewHalfAngle(camera) > this.packedHalf + 0.02;
    if (!this.dirty && !grown && !moved && !turned && !wider) return;
    this.pack(cam, camera);
  }

  /** Grow missing tiles, nearest first, within the frame's budget (everything on the first call). */
  private grow(cam: THREE.Vector3): boolean {
    const R = this.radius + TILE;
    const ci = Math.floor(cam.x / TILE);
    const cj = Math.floor(cam.z / TILE);
    const span = Math.ceil(R / TILE);
    const first = this.tiles.size === 0;
    let missing: { i: number; j: number; d: number }[] | null = null;
    for (let j = cj - span; j <= cj + span; j++)
      for (let i = ci - span; i <= ci + span; i++) {
        const d = tileDistance(i, j, cam);
        if (d > R || this.tiles.has(key(i, j))) continue;
        (missing ??= []).push({ i, j, d });
      }
    if (!missing) return false;
    missing.sort((a, b) => a.d - b.d);
    // a jump (spectating, a teleport) catches up over a few frames instead of stalling one
    const budget = first ? Infinity : missing[0].d < this.radius * 0.4 ? 5 : GROW_BUDGET_MS;
    const t0 = performance.now();
    let near = false;
    for (const t of missing) {
      this.tiles.set(key(t.i, t.j), this.growTile(t.i, t.j));
      if (t.d < this.radius) near = true;
      if (performance.now() - t0 > budget) break;
    }
    // forget what the camera left behind
    if (this.tiles.size > 4 * (span + 1) * (span + 1) * 1.6) for (const [k, t] of this.tiles) if (tileDistance(t.i, t.j, cam) > R + 3 * TILE) this.tiles.delete(k);
    return near;
  }

  private growTile(ti: number, tj: number): Tile {
    const C = this.cells;
    const map = this.map;
    const s = TILE / C;
    const half = map.size / 2 - 6;
    const wl = map.waterLevel;
    const art = currentGroundArt();
    const ground = currentGroundBake();
    const bake = ground?.map;
    const sp = this.splatTmp;
    const c = this.colTmp;
    const list: { rank: number; x: number; y: number; z: number; turn: number; h: number; nx: number; nz: number; kind: number; r: number; g: number; b: number }[] = [];
    for (let v = 0; v < C; v++)
      for (let u = 0; u < C; u++) {
        const i = ti * C + u;
        const j = tj * C + v;
        const x = (i + hash2(i + 91, j - 17)) * s;
        const z = (j + hash2(i - 33, j + 57)) * s;
        if (Math.abs(x) > half || Math.abs(z) > half) continue;
        const y = terrainHeight(map, x, z);
        if (y < wl + 0.55) continue;
        const gx = (terrainHeight(map, x + 1, z) - terrainHeight(map, x - 1, z)) / 2;
        const gz = (terrainHeight(map, x, z + 1) - terrainHeight(map, x, z - 1)) / 2;
        const slope = Math.hypot(gx, gz);
        if (slope > 0.95) continue;
        const h0 = hash2(i, j);
        const edge = bake ? groundMapAt(bake, x, z, 1) - 0.5 : 0;
        const broad = bake ? groundMapAt(bake, x, z, 2) : 0.5;
        const shade = bake ? groundMapAt(bake, x, z, 0) : 0;
        let bare = 0;
        let dry = 0.4;
        if (ground) {
          splatAt(ground.splat, x, z, sp);
          bare = Math.max(sp[0] * 1.2 + edge * 0.95, sp[1] * 1.25 + edge * 0.55, sp[2] + edge * 0.6);
          dry = sp[3];
          // the crown of a country road keeps a low mane of grass between the ruts
          if (bake && sp[0] > 0.6 && sp[1] < 0.2 && groundMapAt(bake, x, z, 3) * ROAD_LATERAL_M + edge * 0.7 < 0.35 && edge > 0.12) bare = Math.min(bare, 0.4);
        }
        if (bare > 0.22 + h0 * 0.2) continue;
        if (this.pick.pointInCollider(x, y + 0.2, z)) continue;
        if (art) {
          // the ground shader's own grass colour at this spot
          const w = Math.min(1, Math.max(0, dry + (broad - 0.5) * 0.9));
          c.copy(art.grassAvg);
          const l = c.r * 0.3 + c.g * 0.59 + c.b * 0.11;
          c.r = (l + (c.r - l) * GRASS_SAT) * mix(LUSH[0], DRY[0], w);
          c.g = (l + (c.g - l) * GRASS_SAT) * mix(LUSH[1], DRY[1], w);
          c.b = (l + (c.b - l) * GRASS_SAT) * mix(LUSH[2], DRY[2], w);
        } else {
          terrainColor(y, (1 - 1 / Math.hypot(1, slope)) * 2.2, x, z, wl, c);
          // skip dirt / rock coloured ground (greenness test)
          if (c.g < c.r * 0.92) continue;
        }
        const use = map.ground ? GROUND[map.ground.mat[cellIndex(map, x + (h0 - 0.5) * 2, z + (hash2(i + 7, j) - 0.5) * 2)]] : null;
        if (use === 'dryGrass' || use === 'straw' || use === 'crop') {
          // (the terrain shader's own straw: react/groundState.ts)
          const l = (c.r * 0.3 + c.g * 0.59 + c.b * 0.11) * 1.9 + 0.3;
          c.setRGB(0.70 * l, 0.50 * l, 0.205 * l);
          dry = 1;
        }
        const k = (0.84 + 0.32 * broad) * (0.9 + 0.2 * hash2(i, j + 9));
        c.r *= k * (1 - shade * (1 - CONTACT_TINT[0]));
        c.g *= k * (1 - shade * (1 - CONTACT_TINT[1]));
        c.b *= k * (1 - shade * (1 - CONTACT_TINT[2]));
        // meadow: tall flocks and short turf, lower at the edges of bare ground and on slopes
        const patch = Math.min(1, Math.max(0, (edge + 0.5 - 0.36) * 2.6 + (broad - 0.5) * 0.8));
        let h = 0.36 + 0.5 * patch + 0.24 * hash2(i + 5, j);
        h *= (1 - 0.6 * Math.max(0, Math.min(1, bare / 0.5))) * (1 - 0.55 * slope);
        // seed heads stand in the tall dry flocks, flowers in drifts of one colour
        const e1 = hash2(i + 19, j - 71);
        let kind = 0;
        if (h > 0.72 && e1 < 0.12 + 0.3 * dry) kind = 1;
        else {
          const di = Math.floor(x / 7);
          const dj = Math.floor(z / 7);
          const drift = hash2(di + 401, dj - 203);
          const cx = (di + 0.25 + 0.5 * hash2(di, dj + 5)) * 7;
          const cz = (dj + 0.25 + 0.5 * hash2(di + 5, dj)) * 7;
          const near = 1 - Math.hypot(x - cx, z - cz) / 3.4;
          if (drift < 0.62 && near > 0 && e1 < near * 0.55) kind = 2 + (Math.floor(drift * 97) % 9 < 4 ? 0 : Math.floor(drift * 97) % 9 < 6 ? 1 : Math.floor(drift * 97) % 9 < 8 ? 2 : 3);
          if (kind) h = Math.max(h, 0.5);
        }
        const nl = Math.hypot(gx, 1, gz);
        list.push({ rank: hash2(i + 3, j - 41), x, y: y - 0.02, z, turn: hash2(i + 1, j + 1) * Math.PI * 2, h: Math.min(1, h), nx: -gx / nl, nz: -gz / nl, kind, r: c.r, g: c.g, b: c.b });
      }
    list.sort((a, b) => b.rank - a.rank);
    const pos = new Float32Array(list.length * 4);
    const pack = new Uint8Array(list.length * PACK);
    const b8 = (v: number): number => Math.max(0, Math.min(255, Math.round(v * 255)));
    list.forEach((e, k) => {
      pos.set([e.x, e.y, e.z, e.turn], k * 4);
      // (square-root encoded colour: 8 bits are plenty)
      pack.set([b8(Math.sqrt(e.r)), b8(Math.sqrt(e.g)), b8(Math.sqrt(e.b)), b8(e.kind / 8), b8(e.h), b8(e.nx * 0.5 + 0.5), b8(e.nz * 0.5 + 0.5), b8(e.rank)], k * PACK);
    });
    return { i: ti, j: tj, n: list.length, pos, pack };
  }

  /** Copy the clumps of the tiles in view (with a margin for the frames until the next packing) into the draw buffer. */
  private pack(cam: THREE.Vector3, camera?: THREE.PerspectiveCamera): void {
    if (!this.posBuf || !this.packBuf) return;
    const pos = this.posBuf.array as Float32Array;
    const pack = this.packBuf.array as Uint8Array;
    this.dirty = false;
    this.packedAt.copy(cam);
    this.packedDir.copy(this.dir);
    // half the diagonal field of view plus the turn margin (≈ 7°) and the tile's own size
    this.packedHalf = viewHalfAngle(camera);
    const half = camera ? this.packedHalf + 0.16 : Math.PI;
    const r0 = TILE * 0.71 + 2;
    let n = 0;
    for (const tile of this.tiles.values()) {
      if (!tile.n) continue;
      const near = tileDistance(tile.i, tile.j, cam);
      if (near > this.radius) continue;
      if (camera) {
        const dx = (tile.i + 0.5) * TILE - cam.x;
        const dz = (tile.j + 0.5) * TILE - cam.z;
        const dy = terrainHeight(this.map, (tile.i + 0.5) * TILE, (tile.j + 0.5) * TILE) - cam.y;
        const d = Math.hypot(dx, dy, dz);
        if (d > r0 * 1.2) {
          const a = Math.acos(Math.max(-1, Math.min(1, (dx * this.dir.x + dy * this.dir.y + dz * this.dir.z) / d)));
          if (a > half + Math.asin(Math.min(1, r0 / d))) continue;
        }
      }
      // ranks still alive at the tile's near edge (VERT_NORMAL: gone at R (0.46 + 0.54 rank)), margin included
      const dead = (Math.max(0, near - 1.5) / this.radius - 0.46) / 0.54;
      let m = tile.n;
      if (dead > 0) {
        let lo = 0;
        const min = dead * 255;
        while (lo < m) {
          const mid = (lo + m) >> 1;
          if (tile.pack[mid * PACK + 7] >= min) lo = mid + 1;
          else m = mid;
        }
      }
      m = Math.min(m, this.capacity - n);
      if (m <= 0) continue;
      pos.set(m === tile.n ? tile.pos : tile.pos.subarray(0, m * 4), n * 4);
      pack.set(m === tile.n ? tile.pack : tile.pack.subarray(0, m * PACK), n * PACK);
      n += m;
    }
    this.geo.instanceCount = n;
    if (n > 0)
      for (const [b, size] of [[this.posBuf, 4], [this.packBuf, PACK]] as const) {
        b.clearUpdateRanges();
        b.addUpdateRange(0, n * size);
        b.needsUpdate = true;
      }
  }

  dispose(): void {
    this.unsubArt();
    this.tiles.clear();
    this.geo.dispose();
    this.mat.dispose();
  }
}

/** Index of the ground cell at (x, z), clamped to the grid. */
function cellIndex(map: MapData, x: number, z: number): number {
  const g = map.ground as GroundGrid;
  const c = Math.min(g.cols - 1, Math.max(0, Math.floor((x + map.size / 2) / GROUND_CELL)));
  return Math.min(g.rows - 1, Math.max(0, Math.floor((z + map.size / 2) / GROUND_CELL))) * g.cols + c;
}

const mix = (a: number, b: number, t: number): number => a + (b - a) * t;
const key = (i: number, j: number): number => (i + 512) * 1024 + (j + 512);

/** Horizontal distance from the camera to the nearest point of a tile. */
function tileDistance(i: number, j: number, cam: THREE.Vector3): number {
  const dx = Math.max(i * TILE - cam.x, cam.x - (i + 1) * TILE, 0);
  const dz = Math.max(j * TILE - cam.z, cam.z - (j + 1) * TILE, 0);
  return Math.hypot(dx, dz);
}
