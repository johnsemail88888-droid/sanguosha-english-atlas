// Finishing pass over the AI-art bodies, once per model at load. The files come
// with hard normals along every texture seam and few triangles (a shoulder is a
// dozen facets), so up close a hero reads as folded paper. This pass gives them:
//   · smooth normals across the texture seams, keeping real edges (plate rims,
//     hems) crisp — smoothNormals();
//   · a denser close-up mesh: every triangle split in four, the new points
//     pulled out onto the curved surface (Phong tessellation), so outlines are
//     round — the original triangles stay as the middle distance's index;
//   · baked occlusion per vertex (`ao`): under the chin, inside sleeves, between
//     plates, where cape meets back — short rays through a voxel shell.
// Everything is keyed by position, not by vertex: both sides of a texture seam
// move alike, so no crack can open.
import * as THREE from 'three';

/** Neighbouring faces further apart than this (cosine) keep a crisp edge between them. */
export const CREASE_COS = Math.cos((62 * Math.PI) / 180);
/** How far new points move onto the curved surface (1 = all the way). */
export const ROUNDNESS = 0.7;

export interface RefinedBody {
  /** close-up geometry (4× triangles), or the smoothed original when not subdivided */
  near: THREE.BufferGeometry;
  /** the file's own triangles on the same buffers (= near when not subdivided) */
  mid: THREE.BufferGeometry;
}

/** Vertices that share a position → one id each. */
export function weldIds(pos: THREE.BufferAttribute | THREE.InterleavedBufferAttribute): { id: Int32Array; count: number } {
  const n = pos.count;
  const id = new Int32Array(n);
  const map = new Map<number, number[]>();
  const x0 = new Float32Array(3 * n);
  let count = 0;
  for (let i = 0; i < n; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    x0[i * 3] = x;
    x0[i * 3 + 1] = y;
    x0[i * 3 + 2] = z;
    const h = (Math.imul(Math.round(x * 32767), 73856093) ^ Math.imul(Math.round(y * 32767), 19349663) ^ Math.imul(Math.round(z * 32767), 83492791)) | 0;
    let list = map.get(h);
    if (!list) map.set(h, (list = []));
    let hit = -1;
    for (const j of list) if (x0[j * 3] === x0[i * 3] && x0[j * 3 + 1] === x0[i * 3 + 1] && x0[j * 3 + 2] === x0[i * 3 + 2]) hit = id[j];
    if (hit < 0) {
      hit = count++;
      list.push(i);
    }
    id[i] = hit;
  }
  return { id, count };
}

/**
 * Per-vertex normals averaged over the faces around the POSITION, skipping faces
 * across a crease from the vertex's own; plus one fully smooth normal per position.
 */
export function smoothNormals(p: Float32Array, idx: ArrayLike<number>, weld: Int32Array, welds: number): { vertex: Float32Array; position: Float32Array } {
  const n = p.length / 3;
  const tris = idx.length / 3;
  const fn = new Float32Array(tris * 3);
  const head = new Int32Array(welds).fill(-1);
  const next = new Int32Array(idx.length);
  const own = new Float32Array(n * 3);
  const position = new Float32Array(welds * 3);
  const ang = new Float32Array(idx.length);
  for (let t = 0; t < tris; t++) {
    const a = idx[t * 3] * 3;
    const b = idx[t * 3 + 1] * 3;
    const c = idx[t * 3 + 2] * 3;
    const ux = p[b] - p[a], uy = p[b + 1] - p[a + 1], uz = p[b + 2] - p[a + 2]; // prettier-ignore
    const vx = p[c] - p[a], vy = p[c + 1] - p[a + 1], vz = p[c + 2] - p[a + 2]; // prettier-ignore
    const wx = p[c] - p[b], wy = p[c + 1] - p[b + 1], wz = p[c + 2] - p[b + 2]; // prettier-ignore
    let nx = uy * vz - uz * vy;
    let ny = uz * vx - ux * vz;
    let nz = ux * vy - uy * vx;
    const l = Math.hypot(nx, ny, nz);
    if (l > 0) {
      nx /= l;
      ny /= l;
      nz /= l;
    }
    fn[t * 3] = nx;
    fn[t * 3 + 1] = ny;
    fn[t * 3 + 2] = nz;
    const lu = Math.hypot(ux, uy, uz) || 1;
    const lv = Math.hypot(vx, vy, vz) || 1;
    const lw = Math.hypot(wx, wy, wz) || 1;
    const A = Math.acos(Math.max(-1, Math.min(1, (ux * vx + uy * vy + uz * vz) / (lu * lv))));
    const B = Math.acos(Math.max(-1, Math.min(1, -(ux * wx + uy * wy + uz * wz) / (lu * lw))));
    const w = [A, B, Math.PI - A - B];
    for (let k = 0; k < 3; k++) {
      const e = t * 3 + k;
      const v = idx[e];
      ang[e] = l > 0 ? w[k] : 0;
      const q = weld[v];
      next[e] = head[q];
      head[q] = e;
      for (let d = 0; d < 3; d++) {
        const f = fn[t * 3 + d] * ang[e];
        own[v * 3 + d] += f;
        position[q * 3 + d] += f;
      }
    }
  }
  const vertex = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    const ox = own[i * 3];
    const oy = own[i * 3 + 1];
    const oz = own[i * 3 + 2];
    const ol = Math.hypot(ox, oy, oz) || 1;
    let x = 0;
    let y = 0;
    let z = 0;
    for (let e = head[weld[i]]; e >= 0; e = next[e]) {
      const f = Math.floor(e / 3) * 3;
      if ((fn[f] * ox + fn[f + 1] * oy + fn[f + 2] * oz) / ol < CREASE_COS) continue;
      x += fn[f] * ang[e];
      y += fn[f + 1] * ang[e];
      z += fn[f + 2] * ang[e];
    }
    const l = Math.hypot(x, y, z);
    if (l > 1e-9) vertex.set([x / l, y / l, z / l], i * 3);
    else vertex.set([ox / ol, oy / ol, oz / ol], i * 3);
  }
  for (let q = 0; q < welds; q++) {
    const l = Math.hypot(position[q * 3], position[q * 3 + 1], position[q * 3 + 2]) || 1;
    for (let d = 0; d < 3; d++) position[q * 3 + d] /= l;
  }
  return { vertex, position };
}

/** Rays of the occlusion bake: a hemisphere in the +Y frame, cosine-weighted. */
const RAYS: readonly (readonly [number, number, number])[] = (() => {
  const out: [number, number, number][] = [];
  const N = 22;
  for (let i = 0; i < N; i++) {
    const r = Math.sqrt((i + 0.5) / N);
    const a = i * 2.399963;
    out.push([r * Math.cos(a), Math.sqrt(1 - r * r), r * Math.sin(a)]);
  }
  return out;
})();
const VOX = 88;
const REACH = 15;

/** Open sky per position, 0..1 (1 = nothing near): short rays through the model's voxel shell. */
export function bakeAo(p: Float32Array, nrm: Float32Array, idx: ArrayLike<number>, weld: Int32Array, welds: number): Float32Array {
  const lo = [Infinity, Infinity, Infinity];
  const hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < p.length; i++) {
    if (p[i] < lo[i % 3]) lo[i % 3] = p[i];
    if (p[i] > hi[i % 3]) hi[i % 3] = p[i];
  }
  const s = Math.max(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]) / VOX || 1;
  const dim = [0, 1, 2].map((d) => Math.ceil((hi[d] - lo[d]) / s) + 3);
  const grid = new Uint8Array(dim[0] * dim[1] * dim[2]);
  const at = (x: number, y: number, z: number): number => (z * dim[1] + y) * dim[0] + x;
  // the shell: points over every triangle, finer than a cell
  for (let t = 0; t < idx.length; t += 3) {
    const a = idx[t] * 3;
    const b = idx[t + 1] * 3;
    const c = idx[t + 2] * 3;
    const e = Math.max(Math.hypot(p[b] - p[a], p[b + 1] - p[a + 1], p[b + 2] - p[a + 2]), Math.hypot(p[c] - p[a], p[c + 1] - p[a + 1], p[c + 2] - p[a + 2]));
    const k = Math.min(24, Math.max(1, Math.ceil(e / (s * 0.8))));
    for (let i = 0; i <= k; i++)
      for (let j = 0; j <= k - i; j++) {
        const u = i / k;
        const v = j / k;
        const g = [0, 1, 2].map((d) => Math.floor((p[a + d] * (1 - u - v) + p[b + d] * u + p[c + d] * v - lo[d]) / s) + 1);
        grid[at(g[0], g[1], g[2])] = 1;
      }
  }
  const out = new Float32Array(welds).fill(-1);
  const n = p.length / 3;
  for (let i = 0; i < n; i++) {
    const q = weld[i];
    if (out[q] >= 0) continue;
    const nx = nrm[q * 3];
    const ny = nrm[q * 3 + 1];
    const nz = nrm[q * 3 + 2];
    // tangent frame
    const sx = Math.abs(ny) < 0.9 ? 0 : 1;
    const sy = 1 - sx;
    let tx = sy * nz;
    let ty = -sx * nz;
    let tz = sx * ny - sy * nx;
    const tl = Math.hypot(tx, ty, tz) || 1;
    tx /= tl;
    ty /= tl;
    tz /= tl;
    const bx = ny * tz - nz * ty;
    const by = nz * tx - nx * tz;
    const bz = nx * ty - ny * tx;
    const ox = (p[i * 3] - lo[0]) / s + 1 + nx * 1.7;
    const oy = (p[i * 3 + 1] - lo[1]) / s + 1 + ny * 1.7;
    const oz = (p[i * 3 + 2] - lo[2]) / s + 1 + nz * 1.7;
    let open = 0;
    for (const [rx, ry, rz] of RAYS) {
      const dx = tx * rx + nx * ry + bx * rz;
      const dy = ty * rx + ny * ry + by * rz;
      const dz = tz * rx + nz * ry + bz * rz;
      let o = 1;
      for (let k = 0; k < REACH; k++) {
        const x = Math.floor(ox + dx * k);
        const y = Math.floor(oy + dy * k);
        const z = Math.floor(oz + dz * k);
        if (x < 0 || y < 0 || z < 0 || x >= dim[0] || y >= dim[1] || z >= dim[2]) break;
        if (grid[at(x, y, z)]) {
          // near blockers close the sky, far ones only dim it
          o = (k / REACH) * (k / REACH);
          break;
        }
      }
      open += o;
    }
    out[q] = open / RAYS.length;
  }
  return out;
}

const floats = (a: THREE.BufferAttribute | THREE.InterleavedBufferAttribute, size: number): Float32Array => {
  const out = new Float32Array(a.count * size);
  for (let i = 0; i < a.count; i++) for (let c = 0; c < size; c++) out[i * size + c] = a.getComponent(i, c);
  return out;
};

/** How far the surface is moved out (share of the body's height: ~5 mm). */
export const THICKEN = 0.003;

/** Finish a skinned body's geometry (see the head of the file). Null when it lacks what the pass needs. */
export function refineBody(geo: THREE.BufferGeometry, subdivide: boolean): RefinedBody | null {
  const index = geo.getIndex();
  const pos = geo.getAttribute('position');
  const uv = geo.getAttribute('uv');
  const si = geo.getAttribute('skinIndex');
  const sw = geo.getAttribute('skinWeight');
  if (!index || !pos || !uv || !si || !sw || index.count < 300) return null;
  const n = pos.count;
  const idx = index.array;
  const tris = index.count / 3;
  const p = floats(pos, 3);
  const { id, count } = weldIds(pos);
  const nr = smoothNormals(p, idx, id, count);
  const aoW = bakeAo(p, nr.position, idx, id, count);

  // one new vertex per edge and texture side; its place depends on the welded edge only
  const edges = new Map<number, number>();
  const ea: number[] = [];
  const eb: number[] = [];
  const faceOf = new Map<number, number>();
  const sharp = new Set<number>();
  const fine = subdivide ? new Uint32Array(index.count * 4) : null;
  if (fine) {
    const mid = (a: number, b: number): number => {
      const k = a < b ? a * n + b : b * n + a;
      let m = edges.get(k);
      if (m === undefined) {
        m = n + ea.length;
        edges.set(k, m);
        ea.push(a);
        eb.push(b);
      }
      return m;
    };
    for (let t = 0; t < tris; t++) {
      const v = [idx[t * 3], idx[t * 3 + 1], idx[t * 3 + 2]];
      const m = [mid(v[0], v[1]), mid(v[1], v[2]), mid(v[2], v[0])];
      fine.set([v[0], m[0], m[2], m[0], v[1], m[1], m[2], m[1], v[2], m[0], m[1], m[2]], t * 12);
      // crisp edges and open rims stay straight: remember who shares each welded edge
      for (let e = 0; e < 3; e++) {
        const a = id[v[e]];
        const b = id[v[(e + 1) % 3]];
        const k = a < b ? a * count + b : b * count + a;
        const o = faceOf.get(k);
        if (o === undefined) faceOf.set(k, t);
        else {
          const d = faceDot(p, idx, o, t);
          if (d < 0.3) sharp.add(k);
          faceOf.set(k, -1);
        }
      }
    }
    for (const [k, t] of faceOf) if (t >= 0) sharp.add(k);
  }
  const total = n + ea.length;
  // capes and skirts are two sheets millimetres apart that cut through each other in motion (the
  // shaded lining came out as torn dark shards): every surface moves out a little, the sheets apart
  if (!geo.boundingBox) geo.computeBoundingBox();
  const thick = geo.boundingBox!.getSize(new THREE.Vector3()).y * THICKEN;
  const P = new Float32Array(total * 3);
  P.set(p);
  const N = new Int8Array(total * 4);
  const T = new Float32Array(total * 2);
  T.set(floats(uv, 2));
  const SI = new Uint8Array(total * 4);
  const SW = new Uint8Array(total * 4);
  const AO = new Uint8Array(total);
  const putN = (i: number, x: number, y: number, z: number): void => {
    const l = 127 / (Math.hypot(x, y, z) || 1);
    N[i * 4] = Math.round(x * l);
    N[i * 4 + 1] = Math.round(y * l);
    N[i * 4 + 2] = Math.round(z * l);
  };
  for (let i = 0; i < n; i++) {
    putN(i, nr.vertex[i * 3], nr.vertex[i * 3 + 1], nr.vertex[i * 3 + 2]);
    let big = 0;
    let left = 255;
    for (let c = 0; c < 4; c++) {
      SI[i * 4 + c] = si.getComponent(i, c);
      SW[i * 4 + c] = Math.round(sw.getComponent(i, c) * 255);
      left -= SW[i * 4 + c];
      if (SW[i * 4 + c] > SW[i * 4 + big]) big = c;
    }
    SW[i * 4 + big] += left;
    AO[i] = Math.round(aoW[id[i]] * 255);
  }
  const bi = new Int32Array(8);
  const bw = new Float32Array(8);
  for (let e = 0; e < ea.length; e++) {
    const a = ea[e];
    const b = eb[e];
    const i = n + e;
    const qa = id[a];
    const qb = id[b];
    const mx = (p[a * 3] + p[b * 3]) / 2;
    const my = (p[a * 3 + 1] + p[b * 3 + 1]) / 2;
    const mz = (p[a * 3 + 2] + p[b * 3 + 2]) / 2;
    let ox = 0;
    let oy = 0;
    let oz = 0;
    const k = qa < qb ? qa * count + qb : qb * count + qa;
    if (!sharp.has(k)) {
      // the midpoint's distance to the tangent plane of each end, half each
      for (const [q, v] of [[qa, a], [qb, b]]) { // prettier-ignore
        const nx = nr.position[q * 3];
        const ny = nr.position[q * 3 + 1];
        const nz = nr.position[q * 3 + 2];
        const d = (mx - p[v * 3]) * nx + (my - p[v * 3 + 1]) * ny + (mz - p[v * 3 + 2]) * nz;
        ox -= d * nx * 0.5;
        oy -= d * ny * 0.5;
        oz -= d * nz * 0.5;
      }
      // never more than a sixth of the edge: thin folds stay folds
      const len = Math.hypot(p[a * 3] - p[b * 3], p[a * 3 + 1] - p[b * 3 + 1], p[a * 3 + 2] - p[b * 3 + 2]);
      const off = Math.hypot(ox, oy, oz) * ROUNDNESS;
      const lim = off > len / 6 ? (len / 6 / off) * ROUNDNESS : ROUNDNESS;
      ox *= lim;
      oy *= lim;
      oz *= lim;
    }
    P[i * 3] = mx + ox + (nr.position[qa * 3] + nr.position[qb * 3]) * 0.5 * thick;
    P[i * 3 + 1] = my + oy + (nr.position[qa * 3 + 1] + nr.position[qb * 3 + 1]) * 0.5 * thick;
    P[i * 3 + 2] = mz + oz + (nr.position[qa * 3 + 2] + nr.position[qb * 3 + 2]) * 0.5 * thick;
    putN(i, nr.vertex[a * 3] + nr.vertex[b * 3], nr.vertex[a * 3 + 1] + nr.vertex[b * 3 + 1], nr.vertex[a * 3 + 2] + nr.vertex[b * 3 + 2]);
    T[i * 2] = (T[a * 2] + T[b * 2]) / 2;
    T[i * 2 + 1] = (T[a * 2 + 1] + T[b * 2 + 1]) / 2;
    AO[i] = (AO[a] + AO[b]) >> 1;
    // both ends' bones, the strongest four
    let m = 0;
    for (const v of [a, b])
      for (let c = 0; c < 4; c++) {
        const w = SW[v * 4 + c];
        if (!w) continue;
        let j = 0;
        while (j < m && bi[j] !== SI[v * 4 + c]) j++;
        if (j === m) {
          bi[m] = SI[v * 4 + c];
          bw[m++] = 0;
        }
        bw[j] += w;
      }
    let sum = 0;
    for (let c = 0; c < Math.min(4, m); c++) {
      let best = c;
      for (let j = c + 1; j < m; j++) if (bw[j] > bw[best]) best = j;
      const ti = bi[c];
      const tw = bw[c];
      bi[c] = bi[best];
      bw[c] = bw[best];
      bi[best] = ti;
      bw[best] = tw;
      sum += bw[c];
    }
    let left = 255;
    for (let c = 0; c < Math.min(4, m); c++) {
      SI[i * 4 + c] = bi[c];
      SW[i * 4 + c] = Math.floor((bw[c] / sum) * 255);
      left -= SW[i * 4 + c];
    }
    SW[i * 4] += left;
  }
  // (the files' own vertices last: the midpoints were measured from where they stood)
  for (let i = 0; i < n; i++) for (let c = 0; c < 3; c++) P[i * 3 + c] = p[i * 3 + c] + nr.position[id[i] * 3 + c] * thick;
  const make = (index: THREE.BufferAttribute): THREE.BufferGeometry => {
    const g = new THREE.BufferGeometry();
    for (const [k, a] of Object.entries(attrs)) g.setAttribute(k, a);
    g.setIndex(index);
    g.boundingBox = geo.boundingBox;
    g.boundingSphere = geo.boundingSphere;
    g.name = geo.name;
    return g;
  };
  const attrs: Record<string, THREE.BufferAttribute> = {
    position: new THREE.BufferAttribute(P, 3),
    normal: new THREE.BufferAttribute(N, 4, true),
    uv: new THREE.BufferAttribute(T, 2),
    skinIndex: new THREE.BufferAttribute(SI, 4),
    skinWeight: new THREE.BufferAttribute(SW, 4, true),
    ao: new THREE.BufferAttribute(AO, 1, true),
  };
  const mid = make(index as THREE.BufferAttribute);
  if (!fine) return { near: mid, mid };
  return { near: make(new THREE.BufferAttribute(total < 65536 ? Uint16Array.from(fine) : fine, 1)), mid };
}

function faceDot(p: Float32Array, idx: ArrayLike<number>, s: number, t: number): number {
  const n = [0, 0, 0, 0, 0, 0];
  [s, t].forEach((f, k) => {
    const a = idx[f * 3] * 3;
    const b = idx[f * 3 + 1] * 3;
    const c = idx[f * 3 + 2] * 3;
    const ux = p[b] - p[a], uy = p[b + 1] - p[a + 1], uz = p[b + 2] - p[a + 2]; // prettier-ignore
    const vx = p[c] - p[a], vy = p[c + 1] - p[a + 1], vz = p[c + 2] - p[a + 2]; // prettier-ignore
    const x = uy * vz - uz * vy, y = uz * vx - ux * vz, z = ux * vy - uy * vx; // prettier-ignore
    const l = Math.hypot(x, y, z) || 1;
    n[k * 3] = x / l;
    n[k * 3 + 1] = y / l;
    n[k * 3 + 2] = z / l;
  });
  return n[0] * n[3] + n[1] * n[4] + n[2] * n[5];
}

/** A closed hand in its bone's own frame: which way the fingers point, which way the palm faces, and the middle of the hollow a handle sits in (bone units from the wrist). */
export interface HandFrame {
  axis: THREE.Vector3;
  palm: THREE.Vector3;
  hollow: THREE.Vector3;
}

/** How far the fingers curl (rad, knuckles to tips): a hand closed round a grip, not a fist. */
export const FINGER_CURL = 2.0;
/** A hand, thumb out: half its breadth, and its length from the wrist (m). */
const HAND_HALF = 0.085;
const HAND_LONG = 0.24;

/**
 * Close the hands. The rig stops at the wrist (no finger bones) and the files
 * were modelled with flat open palms, so every gun lay on a tray. Once per
 * model, in the rest pose: everything past the knuckles is bent round towards
 * the palm. Returns the vertices moved; `frames` receives where each closed
 * hand holds things (the support hand is laid round the foregrip with it).
 */
export function curlFingers(mesh: THREE.SkinnedMesh, curl = FINGER_CURL, frames?: Partial<Record<'Left' | 'Right', HandFrame>>): number {
  const geo = mesh.geometry;
  const pos = geo.getAttribute('position');
  const si = geo.getAttribute('skinIndex');
  const sw = geo.getAttribute('skinWeight');
  if (!pos || !si || !sw) return 0;
  const bones = mesh.skeleton.bones;
  let top: THREE.Object3D = mesh;
  while (top.parent) top = top.parent;
  top.updateMatrixWorld(true);
  const joint = (n: string): THREE.Vector3 | null => {
    const b = bones.find((x) => x.name === n);
    return b ? new THREE.Vector3().setFromMatrixPosition(b.matrixWorld) : null;
  };
  let moved = 0;
  for (const side of ['Left', 'Right'] as const) {
    const h = bones.findIndex((b) => b.name === `${side}Hand`);
    const wrist = joint(`${side}Hand`);
    const elbow = joint(`${side}ForeArm`);
    const hips = joint('Hips');
    if (h < 0 || !wrist || !elbow || !hips) continue;
    // rest pose: every bone sits at its bind transform, so one matrix places the whole mesh
    const place = new THREE.Matrix4()
      .multiplyMatrices(mesh.matrixWorld, mesh.bindMatrixInverse)
      .multiply(bones[h].matrixWorld)
      .multiply(mesh.skeleton.boneInverses[h])
      .multiply(mesh.bindMatrix);
    const back = place.clone().invert();
    const own: number[] = [];
    const at: THREE.Vector3[] = [];
    const c = new THREE.Vector3();
    for (let i = 0; i < pos.count; i++) {
      let w = 0;
      for (let k = 0; k < 4; k++) if (si.getComponent(i, k) === h) w += sw.getComponent(i, k);
      if (w < 0.5) continue;
      const v = new THREE.Vector3().fromBufferAttribute(pos, i).applyMatrix4(place);
      own.push(i);
      at.push(v);
      c.add(v);
    }
    if (own.length < 40) continue;
    c.divideScalar(own.length);
    // ribbons and tassels tied to the wrist are weighted to the hand too: only what lies along it is hand
    const line = c.clone().sub(wrist).normalize();
    for (let k = own.length - 1; k >= 0; k--) {
      const d = at[k].clone().sub(wrist);
      const s = d.dot(line);
      if (d.addScaledVector(line, -s).length() <= HAND_HALF && s <= HAND_LONG) continue;
      own.splice(k, 1);
      at.splice(k, 1);
    }
    if (own.length < 40) continue;
    c.set(0, 0, 0);
    for (const p of at) c.add(p);
    c.divideScalar(own.length);
    const axis = c.clone().sub(wrist).normalize();
    if (!(axis.dot(wrist.clone().sub(elbow).normalize()) > 0.5)) continue;
    // the hand is a slab: its thin direction is the palm's normal (least spread across the finger axis)
    const e1 = new THREE.Vector3(0, 0, 1).addScaledVector(axis, -axis.z).normalize();
    const e2 = new THREE.Vector3().crossVectors(axis, e1);
    let xx = 0;
    let yy = 0;
    let xy = 0;
    for (const v of at) {
      const a = v.clone().sub(c);
      const x = a.dot(e1);
      const y = a.dot(e2);
      xx += x * x;
      yy += y * y;
      xy += x * y;
    }
    const ang = 0.5 * Math.atan2(2 * xy, xx - yy) + Math.PI / 2;
    const palm = e1.multiplyScalar(Math.cos(ang)).addScaledVector(e2, Math.sin(ang)).normalize();
    // arms held out: palms look down and in, towards the body
    const inward = hips.clone().sub(wrist);
    inward.addScaledVector(axis, -inward.dot(axis));
    if (palm.dot(inward) < 0) palm.negate();
    const reach = at.map((v) => v.clone().sub(wrist).dot(axis)).sort((a, b) => a - b);
    const L = reach[Math.floor(reach.length * 0.985)];
    const L0 = L * 0.52;
    const R = (L - L0) / curl;
    const mid = c.clone().sub(wrist).dot(palm);
    if (frames) {
      const toBone = bones[h].matrixWorld.clone().invert();
      const hollow = wrist.clone().addScaledVector(axis, L0).addScaledVector(palm, mid + R);
      frames[side] = { axis: axis.clone().transformDirection(toBone), palm: palm.clone().transformDirection(toBone), hollow: hollow.applyMatrix4(toBone) };
    }
    for (let k = 0; k < own.length; k++) {
      const d = at[k].clone().sub(wrist);
      const s = d.dot(axis) - L0;
      if (s <= 0) continue;
      const t = Math.min(s / R, curl * 1.1);
      const y = d.dot(palm) - mid;
      const r = R - Math.min(y, R * 0.8);
      const p = at[k].clone().addScaledVector(axis, -s).addScaledVector(palm, -y);
      p.addScaledVector(axis, r * Math.sin(t)).addScaledVector(palm, R - r * Math.cos(t)).applyMatrix4(back);
      pos.setXYZ(own[k], p.x, p.y, p.z);
      moved++;
    }
  }
  if (moved) pos.needsUpdate = true;
  return moved;
}
