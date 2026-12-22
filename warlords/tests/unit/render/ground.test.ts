// The painted ground: baked contact shade / road profile, the meadow's scatter
// (height cap, nothing on roads or inside colliders, small re-pack cost), the
// water's shoreline distance and the skirt's outer ranges. Pure logic.
import { afterEach, describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { generateMap } from '../../../src/sim/map/generate';
import { terrainHeight } from '../../../src/core/map';
import { PickWorld } from '../../../src/render/camera/pick';
import { displayMap } from '../../../src/render/scene/rimShape';
import { GrassField, grassSpec, MAX_HEIGHT } from '../../../src/render/scene/grass';
import { buildTerrain, currentGroundBake, rangeHeight, skirtLines, type TerrainMeshes } from '../../../src/render/scene/terrain';
import { bakeGroundMap, contactAt, contactShapes, groundMapAt, groundStamps, splatAt } from '../../../src/render/scene/terrainSplat';
import { shoreDistance } from '../../../src/render/scene/water';
import { QUALITY_PRESETS } from '../../../src/render/quality';

const map = generateMap(20260924);

describe('ground map', () => {
  const g = bakeGroundMap(map);

  it('is deterministic', () => {
    expect(Buffer.from(bakeGroundMap(map).data.buffer).equals(Buffer.from(g.data.buffer))).toBe(true);
  });

  it('darkens the foot of walls, trees and rocks and leaves open ground clean', () => {
    const shade = (x: number, z: number): number => groundMapAt(g, x, z, 0);
    for (const type of ['wall', 'house', 'rock', 'tree', 'pine'] as const) {
      const ps = map.props.filter((p) => p.type === type);
      expect(ps.length).toBeGreaterThan(0);
      for (const p of ps) expect(shade(p.x, p.z), `${type} at ${p.x},${p.z}`).toBeGreaterThan(0.3);
    }
    let clean = 0;
    for (let k = 0; k < g.data.length; k += 4) if (g.data[k] === 0) clean++;
    expect(clean / (g.n * g.n)).toBeGreaterThan(0.55);
  });

  it('shade falls off smoothly and is wider under big things', () => {
    const shapes = contactShapes(map);
    for (const s of shapes.slice(0, 200)) {
      expect(contactAt(s, s.x, s.z)).toBeLessThanOrEqual(1);
      expect(contactAt(s, s.x + Math.hypot(s.hx, s.hz) + s.reach * 1.3, s.z)).toBe(0);
    }
    const wall = map.props.find((p) => p.type === 'wall')!;
    const crate = map.props.find((p) => p.type === 'crateStack')!;
    const at = (p: typeof wall): number => shapes.find((s) => s.x === p.x && s.z === p.z)!.reach;
    expect(at(wall)).toBeGreaterThan(at(crate));
  });

  it('knows the distance to a road’s centre line', () => {
    const road = groundStamps(map).find((s) => s.road && Math.hypot(s.bx - s.ax, s.bz - s.az) > 40)!;
    const len = Math.hypot(road.bx - road.ax, road.bz - road.az);
    const nx = -(road.bz - road.az) / len;
    const nz = (road.bx - road.ax) / len;
    const mx = road.ax + (road.bx - road.ax) * 0.3;
    const mz = road.az + (road.bz - road.az) * 0.3;
    const lat = (d: number): number => groundMapAt(g, mx + nx * d, mz + nz * d, 3);
    expect(lat(0)).toBeLessThan(lat(1.5));
    expect(lat(1.5)).toBeLessThan(lat(3));
  });
});

describe('meadow', () => {
  let terrain: TerrainMeshes | null = null;
  let field: GrassField | null = null;
  afterEach(() => {
    field?.dispose();
    terrain?.dispose();
    field = terrain = null;
  });
  const camera = (x: number, z: number): THREE.PerspectiveCamera => {
    const c = new THREE.PerspectiveCamera(70, 16 / 9);
    c.position.set(x, terrainHeight(map, x, z) + 1.6, z);
    c.updateMatrixWorld();
    return c;
  };
  const grow = (x: number, z: number, density = 1): Float32Array => {
    terrain = buildTerrain(map);
    const pick = new PickWorld(map);
    field = new GrassField(displayMap(map), pick);
    field.setDensity(density);
    const c = camera(x, z);
    field.update(c.position, c);
    return (field.mesh.geometry.getAttribute('iPos') as THREE.InstancedBufferAttribute).array as Float32Array;
  };

  it('never stands taller than a downed hero', () => {
    expect(MAX_HEIGHT).toBeLessThanOrEqual(0.45);
    const p = grow(-46, 40);
    expect(field!.count).toBeGreaterThan(500);
    // unit clump: nothing above 1 (the head's own half height is added on top of 0.9)
    const pos = field!.mesh.geometry.getAttribute('position');
    for (let i = 0; i < pos.count; i++) expect(pos.getY(i)).toBeLessThanOrEqual(1);
    for (let i = 0; i < field!.count; i++) expect(Math.abs(p[i * 4 + 1] - terrainHeight(displayMap(map), p[i * 4], p[i * 4 + 2]))).toBeLessThan(0.05);
  });

  it('stays off paving, out of colliders and out of the water', () => {
    const p = grow(6, 34);
    const pick = new PickWorld(map);
    const sp = [0, 0, 0, 0];
    for (let i = 0; i < field!.count; i++) {
      const [x, y, z] = [p[i * 4], p[i * 4 + 1], p[i * 4 + 2]];
      splatAt(currentGroundBake()!.splat, x, z, sp);
      expect(sp[1]).toBeLessThan(0.75);
      expect(pick.pointInCollider(x, y + 0.2, z)).toBe(false);
      expect(y).toBeGreaterThan(map.waterLevel);
    }
  });

  it('draws only what the view can see, and nothing on tiers without grass', () => {
    grow(-46, 40);
    const ahead = field!.count;
    const s = grassSpec(1);
    expect(ahead).toBeLessThan(Math.PI * s.radius * s.radius * s.perM2 * 0.6);
    field!.setDensity(0);
    expect(field!.mesh.visible).toBe(false);
    expect(field!.count).toBe(0);
    expect(grassSpec(QUALITY_PRESETS.medium.grass).perM2).toBeLessThan(s.perM2);
    expect(grassSpec(QUALITY_PRESETS.medium.grass).radius).toBeLessThan(s.radius);
  });

  it('keeps every clump where it is when the camera walks', () => {
    const p = grow(-46, 40);
    const at = (): Set<string> => {
      const out = new Set<string>();
      for (let i = 0; i < field!.count; i++) if (Math.hypot(p[i * 4] + 46, p[i * 4 + 2] - 32) < 6) out.add(`${p[i * 4].toFixed(3)},${p[i * 4 + 2].toFixed(3)}`);
      return out;
    };
    const before = at();
    const c = camera(-46, 40);
    for (let i = 0; i < 40; i++) {
      c.position.x += 0.1;
      field!.update(c.position, c);
    }
    expect(before.size).toBeGreaterThan(20);
    expect(at()).toEqual(before);
  });
});

describe('water and outer ranges', () => {
  it('measures the distance to the shoreline, positive in the water', () => {
    const d = shoreDistance(map);
    let wet = 0;
    for (let k = 0; k < d.length; k++) {
      expect(Math.abs(d[k])).toBeLessThanOrEqual(6);
      if (map.heights[k] < map.waterLevel) {
        wet++;
        expect(d[k]).toBeGreaterThanOrEqual(0);
      } else if (map.heights[k] > map.waterLevel) expect(d[k]).toBeLessThanOrEqual(0);
    }
    expect(wet).toBeGreaterThan(500);
  });

  it('skirt grid: symmetric, has the map’s edges on it, and stays smaller than the old even one', () => {
    const l = skirtLines(160, 1400);
    expect(l).toContain(160);
    expect(l).toContain(-160);
    expect(l[0]).toBe(-1400);
    expect(l[l.length - 1]).toBe(1400);
    for (let i = 1; i < l.length; i++) expect(l[i]).toBeGreaterThan(l[i - 1]);
    expect(l.length).toBeLessThanOrEqual(141);
  });

  it('outer peaks stay under the rim’s ceiling', () => {
    for (let i = 0; i < 4000; i++) {
      const x = 160 + (i % 80) * 7;
      const z = (Math.floor(i / 80) - 25) * 11;
      expect(rangeHeight(x, z, x - 160)).toBeLessThanOrEqual(166);
    }
  });
});
