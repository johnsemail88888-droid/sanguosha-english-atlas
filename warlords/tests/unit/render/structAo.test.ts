import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import type { MapProp } from '../../../src/core/map';
import { GeoBuilder } from '../../../src/render/core/geo';
import { generateMap } from '../../../src/sim/map/generate';
import { buildPropGeometry, buildWorld } from '../../../src/render/world/world';
import { AO_FLOOR, aoOcclusion, aoTint, bakeStructAo } from '../../../src/render/world/structAo';

const wall = Float64Array.from([0, 5, 0, 10, 5, 1]); // 20 × 10 × 2 m, front face at z = −1
const none = new Float64Array(0);

describe('baked structure occlusion', () => {
  it('leaves open faces alone and closes in at the foot, in corners and under eaves', () => {
    // a wall does not shade its own open face
    expect(aoOcclusion(wall, 0, 6, -1, 0, 0, -1, 0)).toBe(0);
    // its foot does darken, more so the lower down
    const foot = aoOcclusion(wall, 0, 0, -1, 0, 0, -1, 0);
    const knee = aoOcclusion(wall, 0, 0.6, -1, 0, 0, -1, 0);
    expect(foot).toBeGreaterThan(0.9);
    expect(knee).toBeGreaterThan(0);
    expect(knee).toBeLessThan(foot);
    // the ground beside it is occluded by the wall, the ground far away is not
    expect(aoOcclusion(wall, 0, 0, -1.1, 0, 1, 0, 0)).toBeGreaterThan(0.5);
    expect(aoOcclusion(wall, 0, 0, -8, 0, 1, 0, 0)).toBe(0);
    // under an overhanging eave
    const eave = Float64Array.from([...wall, 0, 8, 0, 11, 0.01, 2]);
    expect(aoOcclusion(eave, 0, 7.8, -1, 0, 0, -1, 0)).toBeGreaterThan(0.2);
    // open sky
    expect(aoOcclusion(none, 0, 3, 0, 0, 1, 0, 0)).toBe(0);
  });

  it('tints shade ink blue: red falls first, blue last', () => {
    const t = { r: 0, g: 0, b: 0 };
    aoTint(1, t);
    expect([t.r, t.g, t.b]).toEqual([1, 1, 1]);
    aoTint(0.5, t);
    expect(t.r).toBeLessThan(t.g);
    expect(t.g).toBeLessThan(t.b);
  });

  it('only touches the vertices added since `from`, and never below the floor', () => {
    const b = new GeoBuilder();
    b.boxAt(0, 0.5, 0, 1, 1, 1, '#ffffff');
    const from = b.vertexCount;
    b.boxAt(0, 0.5, 0, 1, 1, 1, '#ffffff');
    bakeStructAo(b, from, { x: 0, y: 0, z: 0, rot: 0, ground: [0, 0, 0, 0], hx: 1, hz: 1, boxes: none, strength: 1, skyOpen: false });
    const c = b.build().getAttribute('color');
    let min = 1;
    for (let i = 0; i < c.count; i++) {
      if (i < from) expect(c.getX(i)).toBe(1);
      else min = Math.min(min, c.getY(i));
    }
    expect(min).toBeLessThan(0.6);
    expect(min).toBeGreaterThanOrEqual(AO_FLOOR * 0.999);
  });

  it('bakes a real house at any yaw without a bad colour (0 … 1.3, finite)', () => {
    const map = generateMap(20260924);
    for (const rot of [0, 0.7, Math.PI / 2]) {
      const p: MapProp = { type: 'house', variant: 0, x: 60, y: 60, z: 0, rot, sx: 9, sy: 6, sz: 6 };
      const g = buildPropGeometry(p, map)!;
      expect(g.opaque.getAttribute('position').count).toBeGreaterThan(0);
      const c = g.opaque.getAttribute('color');
      for (let i = 0; i < c.count; i++) {
        expect(c.getX(i)).toBeGreaterThanOrEqual(0);
        expect(c.getX(i)).toBeLessThan(1.3);
      }
    }
  });

  it('the bake adds no meshes: opaque and cloth per chunk plus one glow', () => {
    const w = buildWorld(generateMap(20260924), { art: false });
    const kinds = new Map<string, number>();
    w.group.traverse((o) => {
      const m = /^chunk_.*_(\w+)$/.exec(o.name);
      if ((o as THREE.Mesh).isMesh && m) kinds.set(m[1], (kinds.get(m[1]) ?? 0) + 1);
    });
    expect(kinds.get('glow')).toBe(1);
    expect(kinds.get('opaque')).toBeLessThanOrEqual(w.stats.chunks);
    expect(kinds.get('cloth') ?? 0).toBeLessThanOrEqual(w.stats.chunks);
    w.dispose();
  });
});
