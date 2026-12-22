// The "ink and gold" effect building blocks: painted atlas, ground decals and
// contact shadows inside the particle pools, impact surfaces, the air around
// the braziers per tier, the characters' painted light.
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { ATLAS_CELL, ATLAS_COLS, ATLAS_ROWS, SEAL_CELL0, paintBrush, paintInkAtlas } from '../../../src/render/core/inkAtlas';
import { PT } from '../../../src/render/core/textures';
import { DECAL_SLOTS, ParticleSpawn, ParticleSystem } from '../../../src/render/vfx/particles';
import { BeamSystem } from '../../../src/render/vfx/beams';
import { Effects } from '../../../src/render/vfx/effects';
import { surfaceAt } from '../../../src/render/vfx/surfaces';
import { AIR_MOTES, AIR_PETALS, EMBERS_PER_FIRE, FireSystem, WISPS_PER_FIRE } from '../../../src/render/world/fires';
import { QUALITY_PRESETS } from '../../../src/render/quality';
import { WHITE_KNEE, WHITE_ROLL } from '../../../src/render/core/characterLook';
import { characterMaterial } from '../../../src/render/core/materials';
import type { MapData } from '../../../src/core/map';

describe('ink atlas', () => {
  const px = paintInkAtlas(() => null);
  const W = ATLAS_COLS * ATLAS_CELL;
  it('paints every cell, keeps ink off the cell borders (mips must not bleed)', () => {
    expect(Math.max(...Object.values(PT))).toBeLessThan(ATLAS_COLS * ATLAS_ROWS);
    for (let c = 0; c < ATLAS_COLS * ATLAS_ROWS; c++) {
      const ox = (c % ATLAS_COLS) * ATLAS_CELL;
      const oy = Math.floor(c / ATLAS_COLS) * ATLAS_CELL;
      let ink = 0;
      let border = 0;
      for (let y = 0; y < ATLAS_CELL; y++)
        for (let x = 0; x < ATLAS_CELL; x++) {
          const a = px[((oy + y) * W + ox + x) * 4 + 3];
          ink += a / 255;
          if (x === 0 || y === 0 || x === ATLAS_CELL - 1 || y === ATLAS_CELL - 1) border = Math.max(border, a);
        }
      expect(ink / ATLAS_CELL ** 2, `cell ${c}`).toBeGreaterThan(0.01);
      expect(ink / ATLAS_CELL ** 2, `cell ${c}`).toBeLessThan(0.75);
      expect(border, `cell ${c}`).toBeLessThan(24);
    }
  });
  it('a seal is struck from the glyph it is given, even without a glyph it has its frame', () => {
    const full = paintInkAtlas((_ch, n) => new Float32Array(n * n).fill(1));
    const mid = ((3 * ATLAS_CELL + 64) * W + (SEAL_CELL0 % ATLAS_COLS) * ATLAS_CELL + 64) * 4 + 3;
    expect(px[mid]).toBe(0);
    expect(full[mid]).toBeGreaterThan(80);
  });
  it('the bristle texture tiles along the stroke', () => {
    const b = paintBrush();
    let seam = 0;
    for (let j = 0; j < 64; j++) seam = Math.max(seam, Math.abs(b[j * 256 * 4] - b[(j * 256 + 255) * 4]));
    expect(seam).toBeLessThan(40);
  });
});

describe('particle pool: marks on the ground', () => {
  const spawn = (over: Partial<ParticleSpawn>): ParticleSpawn => Object.assign(new ParticleSpawn(), { life: 2 }, over);
  const inst = (p: ParticleSystem): { n: number; vel: ArrayLike<number>; pos: ArrayLike<number> } => {
    const g = p.mesh.geometry as THREE.InstancedBufferGeometry;
    return { n: g.instanceCount, vel: g.getAttribute('iVel').array, pos: g.getAttribute('iPos').array };
  };
  it('decals lie still, are drawn before the smoke, and only recycle each other', () => {
    const p = new ParticleSystem(200, false);
    p.spawn(spawn({ x: 5, vy: 3 }));
    p.spawn(spawn({ x: 9, vy: 1, stretch: -1, gravity: 9 }));
    p.update(0.5);
    let i = inst(p);
    expect(i.n).toBe(2);
    expect(i.vel[3]).toBe(-1); // the decal first
    expect(i.pos[1]).toBe(0); // its "velocity" is the surface normal: it does not move
    expect(i.pos[5]).toBeGreaterThan(1);
    for (let k = 0; k < DECAL_SLOTS * 3; k++) p.spawn(spawn({ vy: 1, stretch: -1 }));
    p.update(0.01);
    expect(p.liveCount).toBe(DECAL_SLOTS + 1);
    i = inst(p);
    expect(i.n).toBe(DECAL_SLOTS + 1);
    p.dispose();
  });
  it('contact shadows last one frame, need no particle slot and do not count as particles', () => {
    const p = new ParticleSystem(200, false);
    p.stamp(1, 0, 2, 0, 1, 0, 1.7, 0.6);
    p.update(0.016);
    expect(inst(p).n).toBe(1);
    expect(p.liveCount).toBe(0);
    expect(p.mesh.visible).toBe(true);
    p.update(0.016);
    expect(p.mesh.visible).toBe(false);
    p.dispose();
  });
});

describe('beams', () => {
  it('are drawn from both sides (single-sided the view-facing ribbon was always culled)', () => {
    const b = new BeamSystem(4);
    expect((b.mesh.material as THREE.Material).side).toBe(THREE.DoubleSide);
    expect((b.mesh.material as THREE.Material).forceSinglePass).toBe(true); // still one draw call
    b.dispose();
  });
});

describe('effects', () => {
  it('no event spawns more than its share: a fire explosion stays under 80 particles, a shot under 8', () => {
    const fx = new Effects(new THREE.Scene(), 1);
    const live = (): number => fx.add.liveCount + fx.alpha.liveCount;
    fx.explosion(new THREE.Vector3(0, 0.5, 0), 3, 'fire');
    fx.update(1e-3);
    expect(live()).toBeLessThan(80);
    fx.update(6);
    fx.muzzleFlash(new THREE.Vector3(), new THREE.Vector3(0, 0, -1), 'rifle', false);
    fx.update(1e-3);
    expect(live()).toBeLessThan(8);
    fx.update(0.07);
    expect(fx.add.liveCount).toBeLessThanOrEqual(2); // the flash itself is gone within a few frames
    fx.dispose();
  });
  it('impacts read the surface from the map', () => {
    const map = { props: [
      { type: 'crateStack', x: 0, y: 0, z: 0, rot: 0, sx: 2, sy: 1, sz: 1, variant: 0 },
      { type: 'wall', x: 20, y: 0, z: 0, rot: Math.PI / 2, sx: 10, sy: 6, sz: 1, variant: 0 },
      { type: 'pine', x: 40, y: 0, z: 0, rot: 0, sx: 1, sy: 8, sz: 1, variant: 0 },
    ] } as unknown as MapData;
    expect(surfaceAt(map, 0.5, 0.02, 0.4, 0)).toBe('earth');
    expect(surfaceAt(map, 1, 0.6, 0.2, 0)).toBe('wood');
    expect(surfaceAt(map, 19.5, 2, 4, 0)).toBe('stone');
    expect(surfaceAt(map, 40.3, 2, 0, 0)).toBe('leaf');
  });
});

describe('the air', () => {
  it('is part of the fires’ one mesh, scales with the particle budget and is empty on 极速', () => {
    const scene = new THREE.Scene();
    const f = new FireSystem(scene, [{ pos: new THREE.Vector3(), size: 1 }, { pos: new THREE.Vector3(9, 0, 0), size: 1 }]);
    const n = (): number => (f.mesh!.geometry as THREE.InstancedBufferGeometry).instanceCount;
    f.setAmbient(QUALITY_PRESETS.potato.particles);
    expect(n()).toBe(2);
    f.setAmbient(QUALITY_PRESETS.low.particles);
    const low = n();
    f.setAmbient(QUALITY_PRESETS.high.particles);
    expect(low).toBeGreaterThan(2);
    expect(n()).toBeGreaterThan(low);
    expect(n()).toBe(2 * (1 + EMBERS_PER_FIRE + WISPS_PER_FIRE) + AIR_MOTES + AIR_PETALS);
    expect(scene.children.filter((o) => (o as THREE.Mesh).isMesh)).toHaveLength(1);
    f.dispose();
  });
});

describe('painted light on characters', () => {
  it('holds whites below paper white and keeps dark cloth as it is', () => {
    const roll = (l: number): number => l / (1 + Math.max(l - WHITE_KNEE, 0) * WHITE_ROLL);
    expect(roll(0.85)).toBeLessThan(0.45);
    expect(roll(0.85)).toBeGreaterThan(roll(0.4));
    expect(roll(0.12)).toBe(0.12);
    const m = characterMaterial();
    const shader = { uniforms: {}, vertexShader: THREE.ShaderLib.standard.vertexShader, fragmentShader: THREE.ShaderLib.standard.fragmentShader };
    m.onBeforeCompile(shader as unknown as THREE.WebGLProgramParametersWithUniforms, undefined as unknown as THREE.WebGLRenderer);
    // only lights the program already has: no new uniforms, no textures
    expect(Object.keys(shader.uniforms)).toHaveLength(0);
    expect(shader.fragmentShader).toContain('directionalLights[0].direction');
    m.dispose();
  });
});
