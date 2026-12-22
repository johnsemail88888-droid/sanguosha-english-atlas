import * as THREE from 'three';
import { afterEach, describe, expect, it } from 'vitest';
import { generateMap } from '../../../src/sim/map/generate';
import type { MapProp } from '../../../src/core/map';
import { FOLIAGE_ALPHA_TEST, FOLIAGE_ATLAS_SIZE, FOLIAGE_CELLS, foliageAtlasLevels, makeFoliageTexture } from '../../../src/render/core/foliageAtlas';
import { paintedFoliageDepthMaterial, paintedFoliageMaterial } from '../../../src/render/core/foliageMaterial';
import { disposeSharedMaterials, foliageMaterial, foliageMaterialLite } from '../../../src/render/core/materials';
import { bambooClump, broadleafTree, welcomePine, willowTree } from '../../../src/render/world/foliage';
import { buildNature, plantLook } from '../../../src/render/world/nature';

afterEach(() => disposeSharedMaterials());

const plant = (type: MapProp['type'], over: Partial<MapProp> = {}): MapProp => ({ type, x: 60, y: 10, z: 60, rot: 0, sx: 5, sy: 7, sz: 5, variant: 0, ...over });

describe('painted foliage: atlas', () => {
  const share = (lv: { data: Uint8Array; width: number }, c: { x: number; y: number; w: number; h: number }): number => {
    const div = FOLIAGE_ATLAS_SIZE / lv.width;
    let n = 0;
    for (let j = c.y / div; j < (c.y + c.h) / div; j++) for (let i = c.x / div; i < (c.x + c.w) / div; i++) if (lv.data[(j * lv.width + i) * 4 + 3] >= FOLIAGE_ALPHA_TEST * 255) n++;
    return (n * div * div) / (c.w * c.h);
  };

  it('paints every cell, inside its borders, and packs them without overlap', () => {
    const cells = Object.values(FOLIAGE_CELLS);
    for (const c of cells) {
      expect(c.x + c.w).toBeLessThanOrEqual(FOLIAGE_ATLAS_SIZE);
      expect(c.y + c.h).toBeLessThanOrEqual(FOLIAGE_ATLAS_SIZE);
      expect(share(foliageAtlasLevels()[0], c)).toBeGreaterThan(0.15);
    }
    for (const a of cells) for (const b of cells) if (a !== b) expect(a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y).toBe(true);
  });

  it('keeps the covered share of each cell down the mip chain (far crowns neither thin out nor clot)', () => {
    const lv = foliageAtlasLevels();
    expect(lv.at(-1)!.width).toBe(1);
    for (const [name, c] of Object.entries(FOLIAGE_CELLS)) {
      const full = share(lv[0], c);
      for (const l of [1, 2, 3, 4]) expect(Math.abs(share(lv[l], c) - full), `${name} mip ${l}`).toBeLessThan(0.07);
    }
    const small = makeFoliageTexture(1);
    expect(small.image.width).toBe(FOLIAGE_ATLAS_SIZE / 2);
    expect(small.mipmaps![0].width).toBe(FOLIAGE_ATLAS_SIZE / 2);
    small.dispose();
  });
});

describe('painted foliage: plants', () => {
  const species = { broad: broadleafTree, willow: willowTree, pine: welcomePine, bamboo: bambooClump };
  const tris = (g: THREE.BufferGeometry): number => g.index!.count / 3;

  it('stays cheap: a few hundred triangles near, a fraction of that far', () => {
    for (const [name, build] of Object.entries(species)) {
      const near = build(false);
      const far = build(true);
      expect(tris(near), name).toBeLessThan(400);
      expect(tris(far), name).toBeLessThan(tris(near) * 0.45);
      near.dispose();
      far.dispose();
    }
  });

  it('keeps the prop extents: trunk at the pivot, crown about one width across and one height tall', () => {
    for (const [name, build] of Object.entries(species)) {
      for (const far of [false, true]) {
        const g = build(far);
        const p = g.getAttribute('position');
        const c = g.getAttribute('aCard');
        let reach = 0;
        let top = 0;
        let foot = 0;
        let nFoot = 0;
        for (let i = 0; i < p.count; i++) {
          if (c.getZ(i) >= 0) {
            reach = Math.max(reach, Math.hypot(p.getX(i), p.getZ(i)));
            top = Math.max(top, p.getY(i));
          } else if (p.getY(i) < 0) {
            foot += p.getX(i);
            nFoot++;
          }
        }
        expect(reach, name).toBeGreaterThan(0.25);
        expect(reach, name).toBeLessThan(0.55);
        expect(top, name).toBeGreaterThan(0.75);
        expect(top, name).toBeLessThan(1.02);
        expect(nFoot, name).toBeGreaterThan(0);
        expect(Math.abs(foot / nFoot), name).toBeLessThan(0.06);
        // the bounds hold every card, however it turns
        expect(g.boundingSphere!.radius, name).toBeGreaterThan(0.6);
        g.dispose();
      }
    }
  });

  it('gives the banks willows and the groves a few accents, the same ones every time', () => {
    expect(plantLook(plant('tree', { y: 3 }), 2)!.species).toBe('willow');
    expect(plantLook(plant('tree', { y: 9 }), 2)!.species).toBe('broad');
    expect(plantLook(plant('pine'), 2)!.species).toBe('pine');
    expect(plantLook(plant('rock'), 2)).toBeNull();
    const map = generateMap(20260924);
    const looks = map.props.filter((p) => p.type === 'tree').map((p) => plantLook(p, map.waterLevel)!);
    const c = new THREE.Color();
    const green = looks.filter((l) => c.set(l.pigment).g > c.r).length;
    expect(green / looks.length).toBeGreaterThan(0.75);
    expect(green).toBeLessThan(looks.length);
    expect(looks).toEqual(map.props.filter((p) => p.type === 'tree').map((p) => plantLook(p, map.waterLevel)!));
  });

  it('draws them with one shared material and its depth twin; the 极速 tier keeps the flat plants', () => {
    const props = [plant('tree'), plant('tree', { x: 20, y: 3 }), plant('pine', { x: 30 }), plant('bamboo', { x: 40 }), plant('rock', { x: 50 })];
    const painted = buildNature(props, { waterLevel: 2 });
    expect(painted.group.batches.map((b) => b.name).sort()).toEqual(['nature_bamboo', 'nature_broad', 'nature_pine', 'nature_rock0', 'nature_willow']);
    for (const b of painted.group.batches) {
      if (b.name.startsWith('nature_rock')) continue;
      expect(b.near.material).toBe(paintedFoliageMaterial());
      // leafy shadows: the cards are placed by the shader, so the shadow pass needs their own depth material
      expect(b.nearShadow.customDepthMaterial).toBe(paintedFoliageDepthMaterial());
    }
    expect(paintedFoliageMaterial().alphaTest).toBe(FOLIAGE_ALPHA_TEST);
    expect(paintedFoliageMaterial().transparent).toBe(false);
    // already diffuse-only: nothing to swap on the lite tiers
    painted.setLite(true);
    expect(painted.group.batches.find((b) => b.name === 'nature_broad')!.near.material).toBe(paintedFoliageMaterial());
    painted.dispose();

    const flat = buildNature(props, { painted: false, waterLevel: 2 });
    const tree = flat.group.batches.find((b) => b.name === 'nature_tree0')!;
    expect(tree.near.material).toBe(foliageMaterial());
    expect(tree.nearShadow.customDepthMaterial).toBeUndefined();
    flat.setLite(true);
    expect(tree.near.material).toBe(foliageMaterialLite());
    flat.dispose();
  });
});
