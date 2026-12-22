import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { bakeAo, refineBody, smoothNormals, weldIds } from '../../../src/render/models/refine';
import { closeBody } from '../../../src/render/entities/lod';

/** A sphere cut along a texture seam into flat-shaded triangles, skinned to two bones by height. */
function facetedBall(): THREE.BufferGeometry {
  const g = new THREE.IcosahedronGeometry(1, 3); // no index: every triangle has its own vertices
  const n = g.getAttribute('position').count;
  const si = new Uint8Array(n * 4);
  const sw = new Float32Array(n * 4);
  for (let i = 0; i < n; i++) {
    const up = (g.getAttribute('position').getY(i) + 1) / 2;
    si.set([0, 1, 0, 0], i * 4);
    sw.set([1 - up, up, 0, 0], i * 4);
  }
  g.setAttribute('skinIndex', new THREE.BufferAttribute(si, 4));
  g.setAttribute('skinWeight', new THREE.BufferAttribute(sw, 4));
  g.setIndex(Array.from({ length: n }, (_, i) => i));
  return g;
}

describe('refineBody', () => {
  it('rounds a faceted ball without opening a crack, and keeps the skinning', () => {
    const src = facetedBall();
    const r = refineBody(src, true)!;
    expect(r.near.getIndex()!.count).toBe(src.getIndex()!.count * 4);
    expect(r.mid.getIndex()!.count).toBe(src.getIndex()!.count);
    const p = r.near.getAttribute('position');
    const nr = r.near.getAttribute('normal');
    const w = r.near.getAttribute('skinWeight');
    const n0 = src.getAttribute('position').count;
    let mean = 0;
    const spots = new Map<string, number>();
    for (let i = 0; i < p.count; i++) {
      const l = Math.hypot(p.getX(i), p.getY(i), p.getZ(i));
      if (i >= n0) mean += l / (p.count - n0);
      // smooth: the normal points out of the ball everywhere, seam or not
      expect((nr.getX(i) * p.getX(i) + nr.getY(i) * p.getY(i) + nr.getZ(i) * p.getZ(i)) / l).toBeGreaterThan(0.98);
      expect(w.getX(i) + w.getY(i) + w.getZ(i) + w.getW(i)).toBeCloseTo(1, 5);
      const k = [p.getX(i), p.getY(i), p.getZ(i)].map((x) => x.toFixed(4)).join();
      spots.set(k, (spots.get(k) ?? 0) + 1);
    }
    // new points moved out towards the sphere (a flat edge midpoint of this ball sits at 0.99)
    expect(mean).toBeGreaterThan(0.994);
    // both sides of every seam moved alike: each new point is met by its twin
    expect([...spots.values()].every((c) => c >= 2)).toBe(true);
  });

  it('keeps the rim of a plate crisp', () => {
    const g = new THREE.BoxGeometry(1, 1, 1);
    const pos = g.getAttribute('position') as THREE.BufferAttribute;
    const { id, count } = weldIds(pos);
    expect(count).toBe(8);
    const s = smoothNormals(pos.array as Float32Array, g.getIndex()!.array, id, count);
    for (let i = 0; i < pos.count; i++) expect(Math.max(...[0, 1, 2].map((d) => Math.abs(s.vertex[i * 3 + d])))).toBeCloseTo(1, 5);
  });

  it('occlusion: open on the outside of a ball, dark between two plates', () => {
    const ball = facetedBall();
    const bp = ball.getAttribute('position') as THREE.BufferAttribute;
    const w = weldIds(bp);
    const s = smoothNormals(bp.array as Float32Array, ball.getIndex()!.array, w.id, w.count);
    const ao = bakeAo(bp.array as Float32Array, s.position, ball.getIndex()!.array, w.id, w.count);
    expect(Math.min(...ao)).toBeGreaterThan(0.8);
    // two facing sheets, a little apart
    const a = new THREE.PlaneGeometry(1, 1, 8, 8);
    const pa = a.getAttribute('position').array as Float32Array;
    const n = pa.length / 3;
    const p = new Float32Array(pa.length * 2);
    p.set(pa);
    for (let i = 0; i < n; i++) p.set([pa[i * 3], pa[i * 3 + 1], 0.06], (n + i) * 3);
    const ia = Array.from(a.getIndex()!.array);
    const idx = [...ia, ...ia.map((_, k) => ia[k - (k % 3) + [0, 2, 1][k % 3]] + n)];
    const weld = Int32Array.from({ length: 2 * n }, (_, i) => i);
    const s2 = smoothNormals(p, idx, weld, 2 * n);
    const mid = bakeAo(p, s2.position, idx, weld, 2 * n)[Math.floor(n / 2)];
    expect(mid).toBeLessThan(0.35);
  });

  it('leaves geometry it cannot finish alone', () => {
    expect(refineBody(new THREE.BoxGeometry(1, 1, 1), true)).toBeNull();
  });

  it('close-up mesh near the camera only, without flicker', () => {
    expect(closeBody(true, 5, 1, false)).toBe(true);
    expect(closeBody(true, 40, 1, true)).toBe(false);
    expect(closeBody(true, 16.3, 1, true)).toBe(true);
    expect(closeBody(true, 15.9, 1, false)).toBe(false);
  });
});
