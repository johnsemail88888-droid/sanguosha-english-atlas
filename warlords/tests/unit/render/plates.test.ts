import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { plateAside } from '../../../src/render/entities/nameplate';
import { cropHeights, farmLook } from '../../../src/render/world/farmFields';
import type { MapData } from '../../../src/core/map';

describe('plateAside', () => {
  const cam = new THREE.Vector3(0, 2, 0);
  const dir = new THREE.Vector3(0, 0, -1);
  const at = (x: number, z: number): number => plateAside(new THREE.Vector3(x, 2, z), cam, dir, Math.hypot(x, z));
  it('keeps near plates and the one looked at full size, and steps the far crowd back', () => {
    expect(at(6, -8)).toBe(0);
    expect(at(0.5, -40)).toBe(0);
    expect(at(15, -40)).toBe(1);
    expect(plateAside(new THREE.Vector3(15, 2, -40), cam, null, 42)).toBe(0);
  });
});

describe('cropHeights', () => {
  it('is the crop height inside a field, nothing outside', () => {
    const map = { props: [{ type: 'farmField', x: 10, y: 0, z: 0, sx: 12, sy: 1, sz: 8, rot: Math.PI / 2, variant: 0 }] } as unknown as MapData;
    const h = cropHeights(map);
    expect(h(10, 0)).toBeCloseTo(farmLook(0).ridge * 0.4, 5);
    expect(h(10, 5.5)).toBeGreaterThan(0); // turned: long side along z
    expect(h(15.5, 0)).toBe(0);
  });
});
