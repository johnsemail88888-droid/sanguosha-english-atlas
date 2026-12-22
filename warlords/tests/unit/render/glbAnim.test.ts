// GLB character pipeline: clip retargeting / mirroring / grounding (pure track
// math), the state → weights blend, the two-bone reach, model-path mapping and
// scale normalisation — plus a synthetic-rig integration test of GlbBody +
// GlbAnimator (no asset files needed).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import type { HandFrame } from '../../../src/render/models/refine';
import { clone as skeletonClone } from 'three/addons/utils/SkeletonUtils.js';
import {
  VF_AIRBORNE,
  VF_DEAD,
  VF_DODGING,
  VF_DOWNED,
  VF_FIRING,
  VF_FROZEN,
  VF_RELOADING,
  VF_SPRINTING,
  VF_STUNNED,
} from '../../../src/core/types';
import {
  UPPER_BONES,
  analyseGait,
  applyRootPolicy,
  groundLift,
  layerTracks,
  mirrorBoneName,
  mirrorClip,
  modelHipsTrack,
  prepareClip,
  sampleLegs,
  trackBone,
  windowTrack,
  type LegSample,
  type PreparedClip,
} from '../../../src/render/anim/glbRetarget';
import {
  BACK_ENTER,
  BACK_EXIT,
  CLOTH_FOLLOW,
  GLB_HOLD_POSES,
  L,
  U,
  WARP_MAX,
  glbBlend,
  glbCast,
  glbHit,
  glbHoldTarget,
  glbMelee,
  newGlbBlend,
  newGlbMemory,
  type GlbAnimInput,
  type GlbFrameInput,
} from '../../../src/render/anim/glbAnimator';
import { alignFrames, limbJoints, slideToReach, twoBoneReach } from '../../../src/render/anim/ik';
import { RIDE_POSE, SADDLE_HIP } from '../../../src/render/models/mounts';
import { DRAW_WRIST } from '../../../src/render/models/glbBody';
import { CLIP_IDS, setClipsForTests, type ClipId } from '../../../src/render/anim/glbClips';
import {
  CLOTH_BONES,
  blurFields,
  buildLod,
  canonicaliseHips,
  distToChain,
  evictUnusedTemplates,
  normalizeScale,
  releaseTemplate,
  remapClothWeights,
  retainTemplate,
  topInfluences,
  troopModelPath,
  type CharTemplate,
} from '../../../src/render/models/glb';
import { GlbBody } from '../../../src/render/models/glbBody';
import { cloneKeepingDefines, heldWeaponMaterial, weaponMaterial } from '../../../src/render/models/weapons';
import { WEAPON_GLB_CAL, loadWeaponArt, prepareWeaponArt, resetWeaponArtForTests, setWeaponArtForTests, weaponModelPath, type WeaponArt } from '../../../src/render/models/weaponGlb';
import { registerModelGlb, resetGlbCacheForTests } from '../../../src/render/models/glb';
import { boxGlbUrl } from './glbFixtures';
import { skyArtFogMaterialCount, useSkyArtFog } from '../../../src/render/core/skyArtFog';
import { CHARACTER_FOG_MAX } from '../../../src/render/core/materials';
import { matchModelPaths } from '../../../src/render/models/preload';
import { CharacterRig } from '../../../src/render/models/character';
import { CharacterView } from '../../../src/render/entities/characterView';
import type { ViewEntity } from '../../../src/core/types';
import { heroSpec } from '../../../src/render/models';
import { setAssetListForTests } from '../../../src/game/assets';

const q = (x: number, y: number, z: number, w: number): THREE.Quaternion => new THREE.Quaternion(x, y, z, w).normalize();
const angleBetween = (a: THREE.Quaternion, b: THREE.Quaternion): number => 2 * Math.acos(Math.min(1, Math.abs(a.dot(b))));

// ── retargeting ─────────────────────────────────────────────────────────────

describe('clip retargeting (canonical Hips frame)', () => {
  const H = q(0.46, -0.4, 0.56, 0.56); // an arbitrary auto-rig Hips rest frame
  const hipsAt = (t: number): THREE.Quaternion => new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), t).multiply(H);
  const child = q(0.2, 0.1, -0.3, 0.9);
  const src = (): Parameters<typeof prepareClip>[0] => {
    const times = [0, 0.5, 1];
    const hv: number[] = [];
    const cv: number[] = [];
    for (const t of times) {
      hv.push(...hipsAt(t).toArray());
      cv.push(...child.toArray());
    }
    const clip = new THREE.AnimationClip('t', 1, [
      new THREE.QuaternionKeyframeTrack('Hips.quaternion', times, hv),
      new THREE.QuaternionKeyframeTrack('Spine02.quaternion', times, cv),
      new THREE.QuaternionKeyframeTrack('LeftArm.quaternion', times, cv),
      new THREE.VectorKeyframeTrack('Hips.position', times, [1, 100, 2, 5, 104, 30, 9, 98, 60]),
      new THREE.VectorKeyframeTrack('Hips.scale', times, [1.18, 1.18, 1.18, 1.18, 1.18, 1.18, 1.18, 1.18, 1.18]),
      new THREE.VectorKeyframeTrack('LeftArm.position', times, [0, 15, 0, 0, 15, 0, 0, 15, 0]),
    ]);
    return { clip, hipsRestQ: H.clone(), hipsRestP: new THREE.Vector3(0, 100, 0), hipsChildren: ['Spine02', 'LeftUpLeg', 'RightUpLeg'] };
  };

  it('keeps only rotations + the Hips translation, rest Hips becomes identity, child world rotations unchanged', () => {
    const c = prepareClip(src(), 'loco');
    expect(c.rot.map((t) => t.name).sort()).toEqual(['Hips.quaternion', 'LeftArm.quaternion', 'Spine02.quaternion']);
    expect(c.hips?.name).toBe('Hips.position');
    const hq = c.rot.find((t) => t.name === 'Hips.quaternion')!;
    const cq = c.rot.find((t) => t.name === 'Spine02.quaternion')!;
    // t = 0: the source is at its rest frame → canonical identity
    expect(angleBetween(new THREE.Quaternion().fromArray(hq.values, 0), new THREE.Quaternion())).toBeLessThan(3e-3);
    for (let k = 0; k < 3; k++) {
      const before = hipsAt(k * 0.5).multiply(child);
      const after = new THREE.Quaternion().fromArray(hq.values, k * 4).multiply(new THREE.Quaternion().fromArray(cq.values, k * 4));
      expect(angleBetween(before, after)).toBeLessThan(3e-3); // float32 track values
    }
    // non-children of the Hips are untouched
    const arm = c.rot.find((t) => t.name === 'LeftArm.quaternion')!;
    expect(angleBetween(new THREE.Quaternion().fromArray(arm.values, 0), child)).toBeLessThan(3e-3);
  });

  it('canonicaliseHips re-orients a model without moving its joints', () => {
    const arm = new THREE.Group();
    arm.scale.setScalar(0.01);
    const hips = new THREE.Bone();
    hips.name = 'Hips';
    hips.position.set(0, 95, 0);
    hips.quaternion.copy(H);
    const sp = new THREE.Bone();
    sp.name = 'Spine02';
    sp.position.set(3, 10, -4);
    sp.quaternion.copy(child);
    hips.add(sp);
    arm.add(hips);
    arm.updateMatrixWorld(true);
    const skel = new THREE.Skeleton([hips, sp]);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute([0, 95, 0, 0, 105, 0], 3));
    geo.setAttribute('skinIndex', new THREE.Uint16BufferAttribute([0, 0, 0, 0, 1, 0, 0, 0], 4));
    geo.setAttribute('skinWeight', new THREE.Float32BufferAttribute([1, 0, 0, 0, 1, 0, 0, 0], 4));
    const mesh = new THREE.SkinnedMesh(geo, new THREE.MeshBasicMaterial());
    arm.add(mesh);
    mesh.bind(skel);
    arm.updateMatrixWorld(true);
    const spBefore = new THREE.Vector3().setFromMatrixPosition(sp.matrixWorld);
    const spQBefore = sp.getWorldQuaternion(new THREE.Quaternion());
    const skinned = (i: number): THREE.Vector3 => mesh.getVertexPosition(i, new THREE.Vector3()).applyMatrix4(mesh.matrixWorld);
    const v0 = skinned(0);
    canonicaliseHips(mesh);
    arm.updateMatrixWorld(true);
    skel.update();
    expect(hips.quaternion.w).toBeCloseTo(1, 6);
    expect(new THREE.Vector3().setFromMatrixPosition(sp.matrixWorld).distanceTo(spBefore)).toBeLessThan(1e-6);
    expect(angleBetween(sp.getWorldQuaternion(new THREE.Quaternion()), spQBefore)).toBeLessThan(1e-5);
    // the Hips-weighted vertex stays where it was
    expect(skinned(0).distanceTo(v0)).toBeLessThan(1e-5);
  });

  it('root policies: loco centres the sway, noXZ / none pin the ground position', () => {
    const mk = (): THREE.VectorKeyframeTrack => new THREE.VectorKeyframeTrack('Hips.position', [0, 1, 2], [10, 100, 0, 20, 110, 40, 30, 90, 80]);
    const rest = new THREE.Vector3(1, 99, 2);
    const a = mk();
    applyRootPolicy(a, 'loco', rest);
    expect(Array.from(a.values)).toEqual([-9, 100, -38, 1, 110, 2, 11, 90, 42]);
    const b = mk();
    applyRootPolicy(b, 'noXZ', rest);
    expect(Array.from(b.values)).toEqual([1, 100, 2, 1, 110, 2, 1, 90, 2]);
    const c = mk();
    applyRootPolicy(c, 'none', rest);
    expect(Array.from(c.values)).toEqual([1, 99, 2, 1, 99, 2, 1, 99, 2]);
  });

  it('windows a track: starts at 0, interpolated ends', () => {
    const t = new THREE.NumberKeyframeTrack('x.v', [0, 1, 2, 3], [0, 10, 20, 30]);
    const w = windowTrack(t, 0.5, 2.5);
    expect(Array.from(w.times)).toEqual([0, 0.5, 1.5, 2]);
    expect(Array.from(w.values)).toEqual([5, 10, 20, 25]);
  });

  it('mirrors left ↔ right: names swapped, rotations reflected, hips x negated', () => {
    const c = prepareClip(src(), 'loco');
    const m = mirrorClip(c, 'mirror');
    expect(m.rot.some((t) => t.name === 'RightArm.quaternion')).toBe(true);
    expect(m.rot.some((t) => t.name === 'LeftArm.quaternion')).toBe(false);
    const a0 = c.rot.find((t) => t.name === 'LeftArm.quaternion')!.values;
    const b0 = m.rot.find((t) => t.name === 'RightArm.quaternion')!.values;
    expect([b0[0], b0[1], b0[2], b0[3]]).toEqual([a0[0], -a0[1], -a0[2], a0[3]]);
    expect(m.hips!.values[0]).toBe(-c.hips!.values[0]);
    expect(m.hips!.values[1]).toBe(c.hips!.values[1]);
    expect(mirrorBoneName('LeftToeBase')).toBe('RightToeBase');
    expect(mirrorBoneName('RightHand')).toBe('LeftHand');
    expect(mirrorBoneName('Spine01')).toBe('Spine01');
  });

  it('splits upper / lower layers without overlap', () => {
    const names = ['Hips', 'LeftUpLeg', 'RightToeBase', 'Spine02', 'Spine', 'neck', 'Head', 'LeftArm', 'RightHand'];
    const rot = names.map((n) => new THREE.QuaternionKeyframeTrack(`${n}.quaternion`, [0], [0, 0, 0, 1]));
    const up = layerTracks(rot, true).map((t) => trackBone(t.name));
    const lo = layerTracks(rot, false).map((t) => trackBone(t.name));
    expect(up.length + lo.length).toBe(names.length);
    expect(lo.sort()).toEqual(['Hips', 'LeftUpLeg', 'RightToeBase']);
    for (const n of up) expect(UPPER_BONES.has(n)).toBe(true);
  });

  it('maps the Hips track onto a model: relative motion scaled by hip height, plus the ground lift', () => {
    const c: PreparedClip = {
      name: 'x',
      duration: 1,
      rot: [],
      hips: new THREE.VectorKeyframeTrack('Hips.position', [0, 1], [0, 100, 0, 10, 110, 0]),
      hipsRest: new THREE.Vector3(0, 100, 0),
    };
    const t = modelHipsTrack(c, new THREE.Vector3(1, 80, 2), -3)!;
    expect(Array.from(t.values)).toEqual([1, 77, 2, 9, 85, 2]);
  });
});

// ── grounding / gait ───────────────────────────────────────────────────────

describe('foot contact FK', () => {
  const rest = new Map<string, { p: THREE.Vector3; q: THREE.Quaternion }>();
  const put = (n: string, x: number, y: number, z: number): void => void rest.set(n, { p: new THREE.Vector3(x, y, z), q: new THREE.Quaternion() });
  put('Hips', 0, 100, 0);
  for (const [s, sx] of [
    ['Left', 1],
    ['Right', -1],
  ] as const) {
    put(`${s}UpLeg`, 10 * sx, -5, 0);
    put(`${s}Leg`, 0, -45, 0);
    put(`${s}Foot`, 0, -42, 0);
    put(`${s}ToeBase`, 0, -6, 12);
  }

  it('rest pose FK and ground lift of a floating clip', () => {
    const r = sampleLegs([], null, rest, 0, 0)[0];
    expect(r.footL.y).toBeCloseTo(8, 6);
    expect(r.toeL.y).toBeCloseTo(2, 6);
    // a clip whose hips float 7 units above the rest height must be lowered by 7
    const hips = new THREE.VectorKeyframeTrack('Hips.position', [0, 1], [0, 107, 0, 0, 108, 0]);
    const s = sampleLegs([], hips, rest, 1, 10);
    expect(groundLift(s, r)).toBeCloseTo(-7, 6);
  });

  it('measures the authored speed, direction and cycles of an in-place gait', () => {
    // synthetic samples: one foot planted at a time, sliding backwards (−z) at 150 units/s
    const r = sampleLegs([], null, rest, 0, 0)[0];
    const samples: LegSample[] = [];
    const n = 40;
    for (let i = 0; i <= n; i++) {
      const t = i / n;
      const leftDown = t < 0.5 || i === n;
      const ph = leftDown ? t : t - 0.5;
      const zPlant = 37.5 - 150 * ph;
      const mk = (planted: boolean): { f: THREE.Vector3; toe: THREE.Vector3 } => ({
        f: new THREE.Vector3(0, planted ? r.footL.y : r.footL.y + 12, planted ? zPlant : 0),
        toe: new THREE.Vector3(0, planted ? r.toeL.y : r.toeL.y + 12, planted ? zPlant + 12 : 12),
      });
      const Lp = mk(leftDown);
      const Rp = mk(!leftDown);
      samples.push({ t, hips: new THREE.Vector3(0, 100, 0), footL: Lp.f, toeL: Lp.toe, footR: Rp.f, toeR: Rp.toe });
    }
    const g = analyseGait(samples, r, 2)!;
    expect(g.speed).toBeCloseTo(150, 0);
    expect(g.dirZ).toBeCloseTo(1, 3);
    expect(g.cycles).toBe(1);
  });
});

// ── state → weights ────────────────────────────────────────────────────────

describe('glbBlend (state → layer weights)', () => {
  const all = new Set<ClipId>(CLIP_IDS);
  const input = (o: Partial<GlbAnimInput> = {}): GlbAnimInput => ({
    dt: 1 / 60,
    speed: 0,
    moveX: 0,
    moveZ: 0,
    pitch: 0,
    flags: 0,
    hold: 'rifle',
    mounted: false,
    meleeStyle: 'thrust',
    has: (id) => all.has(id),
    natSpeed: (slot) => (slot === 'run' ? 6.3 : slot === 'sprint' ? 7 : slot === 'walkBack' ? 1 : 0),
    crawlHeading: Math.PI,
    ...o,
  });
  const sum = (a: Float32Array): number => a.reduce((s, v) => s + v, 0);

  it('idle with a rifle: idle legs, aimed upper body, weapon shown', () => {
    const m = newGlbMemory();
    const b = newGlbBlend();
    glbBlend(input(), m, b);
    expect(b.lower[L.idle]).toBe(1);
    expect(sum(b.lower)).toBeCloseTo(1, 6);
    expect(b.upper[U.aim]).toBe(1);
    expect(b.base).toBe(0);
    expect(b.aim).toBe(1);
    expect(b.weaponVisible).toBe(true);
    expect(b.leftHandIk).toBe(true);
    // a pistol's support hand cups the grip; akimbo's holds its own gun, a sword's stays free
    glbBlend(input({ hold: 'pistol' }), newGlbMemory(), b);
    expect(b.leftHandIk).toBe(true);
    glbBlend(input({ hold: 'akimbo' }), newGlbMemory(), b);
    expect(b.leftHandIk).toBe(false);
    glbBlend(input({ hold: 'sword' }), newGlbMemory(), b);
    expect(b.leftHandIk).toBe(false);
  });

  it('unarmed: the lower clips drive the whole body', () => {
    const b = newGlbBlend();
    glbBlend(input({ hold: 'none' }), newGlbMemory(), b);
    expect(sum(b.upper)).toBe(0);
    expect(b.base).toBe(1);
    expect(b.weaponVisible).toBe(false);
  });

  it('runs forward at full stride from ~80 % of the authored speed, shorter strides below', () => {
    const b = newGlbBlend();
    glbBlend(input({ speed: 5, moveZ: 1 }), newGlbMemory(), b);
    expect(b.lower[L.run]).toBeCloseTo(1, 3);
    expect(b.warp).toBe(0);
    glbBlend(input({ speed: 3, moveZ: 1 }), newGlbMemory(), b);
    expect(b.lower[L.run]).toBeGreaterThan(0.4);
    expect(b.lower[L.run]).toBeLessThan(0.8);
    // the rest of the stride goes to the run's mean pose, not to the idle stance
    expect(b.lower[L.run] + b.lower[L.stride]).toBeCloseTo(1, 6);
    expect(b.lower[L.idle]).toBeCloseTo(0, 6);
    // without the mean pose: toward idle
    glbBlend(input({ speed: 3, moveZ: 1, has: (id) => id !== 'runMean' }), newGlbMemory(), b);
    expect(b.lower[L.run] + b.lower[L.idle]).toBeCloseTo(1, 6);
  });

  it('strafes by turning the hips (clamped), backpedals in reverse with hysteresis', () => {
    const m = newGlbMemory();
    const b = newGlbBlend();
    glbBlend(input({ speed: 5, moveX: 1 }), m, b);
    expect(b.lower[L.run]).toBeGreaterThan(0.9);
    expect(b.warp).toBeCloseTo(WARP_MAX, 6);
    const back = (deg: number): void => {
      const a = (deg * Math.PI) / 180;
      glbBlend(input({ speed: 4.25, moveX: Math.sin(a), moveZ: Math.cos(a) }), m, b);
    };
    back(180);
    expect(m.back).toBe(true);
    expect(b.lower[L.runRev]).toBeGreaterThan(0.9);
    expect(b.warp).toBeCloseTo(0, 6);
    back(135);
    expect(b.warp).toBeCloseTo(-Math.PI / 4, 5); // back-right: hips turn left, legs run backwards
    // between the thresholds the sector sticks
    back(((BACK_ENTER + BACK_EXIT) / 2) * (180 / Math.PI));
    expect(m.back).toBe(true);
    back(60);
    expect(m.back).toBe(false);
    // slow backwards: the walking backpedal clip
    glbBlend(input({ speed: 1.2, moveZ: -1 }), (() => {
      const mm = newGlbMemory();
      mm.back = true;
      return mm;
    })(), b);
    expect(b.lower[L.walkBack]).toBeGreaterThan(0.5);
  });

  it('sprints with the weapon lowered', () => {
    const b = newGlbBlend();
    glbBlend(input({ speed: 7.5, moveZ: 1, flags: VF_SPRINTING }), newGlbMemory(), b);
    expect(b.lower[L.sprint]).toBeGreaterThan(0.9);
    expect(b.lowered).toBe(1);
    expect(b.upper[U.aim]).toBe(1);
  });

  it('death plays once (start bit on the first frame only), full body, no weapon', () => {
    const m = newGlbMemory();
    const b = newGlbBlend();
    glbBlend(input({ flags: VF_DEAD }), m, b);
    expect(b.lower[L.death]).toBe(1);
    expect(b.start & (1 << L.death)).not.toBe(0);
    expect(b.base).toBe(1);
    expect(b.weaponVisible).toBe(false);
    glbBlend(input({ flags: VF_DEAD }), m, b);
    expect(b.start & (1 << L.death)).toBe(0);
  });

  it('downed: knockdown pose, crawl when moving (turned to the travel), fallbacks when clips are missing', () => {
    const b = newGlbBlend();
    glbBlend(input({ flags: VF_DOWNED }), newGlbMemory(), b);
    expect(b.lower[L.knockdown]).toBe(1);
    const dm = newGlbMemory();
    glbBlend(input({ flags: VF_DOWNED, speed: 1.2, moveZ: 1 }), dm, b);
    expect(b.lower[L.crawl]).toBe(1);
    // the backwards crawl clip plays reversed: its heading (π) turned by π → no turn for a forward crawl
    expect(Math.abs(b.bodyYaw)).toBeCloseTo(0, 5);
    // stays prone once crawling, even when stopping
    glbBlend(input({ flags: VF_DOWNED }), dm, b);
    expect(b.lower[L.crawl]).toBe(1);
    const noKnock = (id: ClipId): boolean => id !== 'knockdown' && id !== 'crawl';
    glbBlend(input({ flags: VF_DOWNED, speed: 1.2, moveZ: 1, has: noKnock }), newGlbMemory(), b);
    expect(b.lower[L.death]).toBe(1);
  });

  it('finished off while downed: the death clip (a fall from standing) never restarts — the corpse stays prone', () => {
    const m = newGlbMemory();
    const b = newGlbBlend();
    glbBlend(input({ flags: VF_DOWNED, speed: 1.2, moveZ: 1 }), m, b);
    expect(b.lower[L.crawl]).toBe(1);
    glbBlend(input({ flags: VF_DEAD }), m, b);
    expect(b.start & (1 << L.death)).toBe(0);
    expect(b.lower[L.crawl]).toBe(1);
    expect(b.lower[L.death]).toBe(0);
    // lying still after a knockdown (no crawl): the knockdown's last frame holds
    const k = newGlbMemory();
    glbBlend(input({ flags: VF_DOWNED }), k, b);
    glbBlend(input({ flags: VF_DEAD }), k, b);
    expect(b.start & (1 << L.death)).toBe(0);
    expect(b.lower[L.knockdown]).toBe(1);
    // a new life: a later death from standing falls again
    glbBlend(input({ flags: 0 }), k, b);
    glbBlend(input({ flags: VF_DEAD }), k, b);
    expect(b.start & (1 << L.death)).not.toBe(0);
  });

  it('dodge: roll starts on the rising edge and finishes after the flag drops', () => {
    const m = newGlbMemory();
    const b = newGlbBlend();
    glbBlend(input({ flags: VF_DODGING, speed: 12, moveX: 1 }), m, b);
    expect(b.start & (1 << L.roll)).not.toBe(0);
    expect(b.lower[L.roll]).toBe(1);
    expect(b.bodyYaw).toBeCloseTo(Math.PI / 2, 5);
    for (let i = 0; i < 10; i++) glbBlend(input({ speed: 0 }), m, b);
    expect(b.lower[L.roll]).toBe(1); // still rolling after the 0.35 s dodge
    for (let i = 0; i < 40; i++) glbBlend(input({ speed: 0 }), m, b);
    expect(b.lower[L.roll]).toBe(0);
    expect(b.lower[L.idle]).toBe(1);
  });

  it('upper-body one-shots: reload, cast, melee (style + fallback), hit flinch', () => {
    const b = newGlbBlend();
    glbBlend(input({ flags: VF_RELOADING }), newGlbMemory(), b);
    expect(b.upper[U.reload]).toBe(1);
    expect(b.aim).toBe(0);
    const m = newGlbMemory();
    glbCast(m);
    glbBlend(input(), m, b);
    expect(b.upper[U.cast]).toBe(1);
    expect(b.start & (1 << (16 + U.cast))).not.toBe(0);
    const m2 = newGlbMemory();
    glbMelee(m2, 'heavy');
    glbBlend(input({ hold: 'pole' }), m2, b);
    expect(b.upper[U.meleeHeavy]).toBe(1);
    const m3 = newGlbMemory();
    glbMelee(m3, 'heavy');
    glbBlend(input({ has: (id) => id !== 'meleeHeavy' }), m3, b);
    expect(b.upper[U.meleeThrust]).toBe(1);
    const m4 = newGlbMemory();
    glbHit(m4);
    glbBlend(input(), m4, b);
    expect(b.upper[U.hit]).toBeGreaterThan(0.3);
    expect(b.upper[U.aim]).toBe(1);
    expect(b.flinch).toBeGreaterThan(0.9);
  });

  it('bow, mount, airborne, frozen / stunned, synthesised recoil', () => {
    const b = newGlbBlend();
    glbBlend(input({ hold: 'bow' }), newGlbMemory(), b);
    expect(b.upper[U.bow]).toBe(1);
    glbBlend(input({ hold: 'bow', has: (id) => id !== 'bow' }), newGlbMemory(), b);
    expect(b.upper[U.aim]).toBe(1);
    glbBlend(input({ mounted: true, speed: 6, moveZ: 1 }), newGlbMemory(), b);
    expect(b.lower[L.sit]).toBe(1);
    expect(b.upper[U.aim]).toBe(1);
    glbBlend(input({ flags: VF_AIRBORNE }), newGlbMemory(), b);
    expect(b.lower[L.jump]).toBe(1);
    glbBlend(input({ flags: VF_FROZEN }), newGlbMemory(), b);
    expect(b.timeScale).toBe(0);
    glbBlend(input({ flags: VF_STUNNED }), newGlbMemory(), b);
    expect(b.timeScale).toBeGreaterThan(0);
    expect(b.timeScale).toBeLessThan(1);
    const m = newGlbMemory();
    glbBlend(input({ flags: VF_FIRING }), m, b);
    expect(b.recoil).toBeGreaterThan(0.3);
  });
});

// ── two-bone reach ─────────────────────────────────────────────────────────

describe('twoBoneReach', () => {
  const apply = (a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, root: THREE.Quaternion, mid: THREE.Quaternion): THREE.Vector3 => {
    const c1 = c.clone().sub(b).applyQuaternion(mid).add(b);
    return c1.sub(a).applyQuaternion(root).add(a);
  };
  it('puts the end effector on a reachable target', () => {
    const a = new THREE.Vector3(0, 0, 0);
    const b = new THREE.Vector3(0.3, -0.05, 0.02);
    const c = new THREE.Vector3(0.55, 0.05, 0.1);
    const t = new THREE.Vector3(0.2, 0.25, 0.3);
    const r = new THREE.Quaternion();
    const m = new THREE.Quaternion();
    expect(twoBoneReach(a, b, c, t, r, m)).toBe(true);
    expect(apply(a, b, c, r, m).distanceTo(t)).toBeLessThan(1e-4);
  });
  it('points the extended arm at an unreachable target', () => {
    const a = new THREE.Vector3(0, 0, 0);
    const b = new THREE.Vector3(0, -0.3, 0);
    const c = new THREE.Vector3(0.1, -0.5, 0);
    const t = new THREE.Vector3(2, 0, 0);
    const r = new THREE.Quaternion();
    const m = new THREE.Quaternion();
    expect(twoBoneReach(a, b, c, t, r, m)).toBe(false);
    const end = apply(a, b, c, r, m);
    expect(end.clone().normalize().dot(new THREE.Vector3(1, 0, 0))).toBeGreaterThan(0.999);
  });
});

describe('limb IK helpers (legs astride, hold arms)', () => {
  it('alignFrames turns a direction onto another with its bend plane turned along', () => {
    const u0 = new THREE.Vector3(0, 0, 1);
    const n0 = new THREE.Vector3(1, 0, 0);
    const u1 = new THREE.Vector3(0.3, -0.6, 0.7).normalize();
    const n1 = new THREE.Vector3(1, 0.2, 0).normalize();
    const qr = alignFrames(u0, n0, u1, n1, new THREE.Quaternion());
    expect(u0.clone().applyQuaternion(qr).distanceTo(u1)).toBeLessThan(1e-5);
    // the normal lands on n1's part perpendicular to u1
    const n1p = n1.clone().addScaledVector(u1, -n1.dot(u1)).normalize();
    expect(n0.clone().applyQuaternion(qr).distanceTo(n1p)).toBeLessThan(1e-5);
    // a straight limb (no plane): the shortest arc
    const qs = alignFrames(u0, new THREE.Vector3(), u1, n1, new THREE.Quaternion());
    expect(u0.clone().applyQuaternion(qs).distanceTo(u1)).toBeLessThan(1e-5);
  });

  it('limbJoints keeps the segment lengths, ends on a reachable target, bends toward the pole', () => {
    const a = new THREE.Vector3(0.1, 1.3, 0);
    const t = new THREE.Vector3(0.22, 0.85, 0.05);
    const pole = new THREE.Vector3(0.9, -0.3, 0.8);
    const mid = new THREE.Vector3();
    const end = new THREE.Vector3();
    expect(limbJoints(a, t, pole, 0.45, 0.43, mid, end)).toBe(true);
    expect(end.distanceTo(t)).toBeLessThan(1e-4);
    expect(mid.distanceTo(a)).toBeCloseTo(0.45, 4);
    expect(mid.distanceTo(end)).toBeCloseTo(0.43, 4);
    // the knee goes forward and out (toward the pole's side of the hip → ankle line)
    expect(mid.z).toBeGreaterThan(0.15);
    expect(mid.x).toBeGreaterThan(0.2);
    // out of reach: straight toward the target
    expect(limbJoints(a, new THREE.Vector3(0.1, -1, 0), pole, 0.45, 0.43, mid, end)).toBe(false);
    expect(end.distanceTo(a)).toBeCloseTo(0.88, 3);
    expect(end.x).toBeCloseTo(0.1, 3);
  });

  it('slideToReach: the support hand takes the foregrip in reach, else slides back along the weapon to the farthest reachable point', () => {
    const s = new THREE.Vector3(0.15, 1.4, 0);
    const g = new THREE.Vector3(-0.15, 1.1, 0.15);
    const out = new THREE.Vector3();
    // in reach: the foregrip itself
    const near = new THREE.Vector3(-0.1, 1.15, 0.3);
    expect(slideToReach(s, g, near, 0.5, out)).toBe(1);
    expect(out.distanceTo(near)).toBeLessThan(1e-9);
    // a foregrip 0.6 m ahead: on the grip → foregrip line, exactly at the reach, as far forward as that goes
    const far = new THREE.Vector3(-0.15, 1.1, 0.75);
    const t = slideToReach(s, g, far, 0.5, out);
    expect(t).toBeGreaterThan(0.1);
    expect(t).toBeLessThan(1);
    expect(out.distanceTo(s)).toBeCloseTo(0.5, 6);
    expect(out.x).toBeCloseTo(-0.15, 6);
    expect(out.y).toBeCloseTo(1.1, 6);
    expect(out.z).toBeCloseTo(0.15 + 0.6 * t, 6);
    // (in place: `out` may be the foregrip vector itself)
    const alias = far.clone();
    slideToReach(s, g, alias, 0.5, alias);
    expect(alias.distanceTo(out)).toBeLessThan(1e-9);
    // nothing in reach: the weapon's point nearest the shoulder
    expect(slideToReach(s, g, far, 0.2, out)).toBe(0);
    expect(out.distanceTo(g)).toBeLessThan(1e-9);
  });
});

describe('hold poses (GLB_HOLD_POSES)', () => {
  const hand = new THREE.Vector3();
  const hand2 = new THREE.Vector3();
  const dir = new THREE.Vector3();
  it('akimbo: both guns forward, side by side 0.3–0.4 m apart; pistol: on the midline, arms out', () => {
    const ak = GLB_HOLD_POSES.akimbo!;
    glbHoldTarget(ak, 0, 0, 1, hand, dir);
    glbHoldTarget(ak, 0, 0, -1, hand2, dir);
    // armature axes: +X = the model's left, +Z forward
    expect(hand.x).toBeLessThan(0);
    expect(hand2.x).toBeGreaterThan(0);
    const apart = hand.distanceTo(hand2);
    expect(apart).toBeGreaterThanOrEqual(0.3);
    expect(apart).toBeLessThanOrEqual(0.4);
    expect(hand.z).toBeCloseTo(hand2.z, 6);
    expect(hand.y).toBeCloseTo(hand2.y, 6);
    expect(hand.z).toBeGreaterThan(0.35);
    const pi = GLB_HOLD_POSES.pistol!;
    glbHoldTarget(pi, 0, 0, 1, hand, dir);
    expect(Math.abs(hand.x)).toBeLessThan(0.1);
    expect(hand.z).toBeGreaterThan(0.35);
    expect(dir.z).toBeCloseTo(1, 6);
  });

  it('hip / launcher / staff: at the hip, on the shoulder, mid-shaft with the tip up', () => {
    glbHoldTarget(GLB_HOLD_POSES.hip!, 0, 0, 1, hand, dir);
    expect(hand.y).toBeLessThan(-0.25);
    // two-handed holds blade the chest (the left shoulder forward: the support hand reaches the foregrip)
    for (const h of ['hip', 'launcher', 'pole'] as const) expect(GLB_HOLD_POSES[h]!.blade, h).toBeGreaterThan(0.4);
    glbHoldTarget(GLB_HOLD_POSES.launcher!, 0, 0, 1, hand, dir);
    expect(Math.abs(hand.y)).toBeLessThan(0.1);
    expect(hand.x).toBeLessThan(-0.15);
    const pole = GLB_HOLD_POSES.pole!;
    glbHoldTarget(pole, 0, 0, 1, hand, dir);
    expect(hand.y).toBeLessThan(-0.2);
    expect(Math.asin(dir.y)).toBeCloseTo(pole.tilt, 6);
    // rifles and bows keep the aimed clip's own arms
    expect(GLB_HOLD_POSES.rifle).toBeUndefined();
    expect(GLB_HOLD_POSES.bow).toBeUndefined();
  });

  it('aiming up swings the hands about the shoulders (by the hold’s share) and the weapon by the whole pitch', () => {
    for (const [name, pose] of Object.entries(GLB_HOLD_POSES)) {
      glbHoldTarget(pose!, 0, 0, 1, hand, dir);
      glbHoldTarget(pose!, 0.6, 0, 1, hand2, dir);
      expect(hand2.length(), name).toBeCloseTo(hand.length(), 6);
      expect(hand2.y, name).toBeGreaterThan(hand.y);
      expect(Math.asin(dir.y), name).toBeCloseTo(0.6 + pose!.tilt, 6);
      expect(dir.x).toBe(0);
      // lowered (sprint carry / showcase): the hold's own carry, whatever the aim
      glbHoldTarget(pose!, 0.6, 1, 1, hand2, dir);
      expect(hand2.y, name).toBeCloseTo(pose!.low.hand[1], 6);
      expect(Math.asin(dir.y), name).toBeCloseTo(pose!.low.pitch, 6);
      // guns / flamers / launchers point down, staves are carried tip up
      if (name === 'pole') expect(dir.y).toBeGreaterThan(0.3);
      else expect(dir.y).toBeLessThan(-0.2);
    }
  });
});

// ── assets / scale ─────────────────────────────────────────────────────────

describe('model paths and scale', () => {
  it('maps troops and NPCs to their model files', () => {
    expect(troopModelPath({ kingdom: 'wei' })).toBe('assets/models/troops/wei.glb');
    expect(troopModelPath({ kingdom: undefined })).toBe('assets/models/troops/qun.glb');
    expect(troopModelPath({ headgear: 'turban', kingdom: 'qun' })).toBe('assets/models/troops/npc_yellowTurban.glb');
    expect(troopModelPath({ headgear: 'featherCrown' })).toBe('assets/models/troops/npc_barbarian.glb');
    const paths = matchModelPaths(['guanyu', 'nobody']);
    expect(paths).toContain('assets/models/heroes/guanyu.glb');
    expect(paths.some((p) => p.includes('nobody'))).toBe(false);
    for (const k of ['shu', 'wei', 'wu', 'qun', 'npc_yellowTurban', 'npc_barbarian']) expect(paths).toContain(`assets/models/troops/${k}.glb`);
    // quality tiers: low preloads the heroes only, 'none' nothing
    expect(matchModelPaths(['guanyu'], 'heroes')).toEqual(['assets/models/heroes/guanyu.glb']);
    expect(matchModelPaths(['guanyu'], 'none')).toEqual([]);
  });

  it('builds a far LOD that shares the vertex buffers with fewer triangles', async () => {
    const geo = new THREE.SphereGeometry(1, 64, 48);
    const lod = await buildLod(geo, 0.25);
    expect(lod).not.toBeNull();
    expect(lod!.getAttribute('position')).toBe(geo.getAttribute('position'));
    expect(lod!.index!.count).toBeLessThan(geo.index!.count * 0.5);
    expect(lod!.index!.count % 3).toBe(0);
  });

  it('normalises by the median of box / head / hips estimates', () => {
    // a typical model: every estimate agrees
    expect(normalizeScale({ bboxH: 1.7, hipsY: 0.925, headY: 1.516, headTopY: 1.7 }, 1.8)).toBeCloseTo(1.8 / 1.7, 2);
    // a tall plume inflates the box: the joints win
    const plumed = normalizeScale({ bboxH: 1.7, hipsY: 0.8, headY: 1.216, headTopY: 1.37 }, 1.8);
    expect(plumed).toBeGreaterThan(1.2);
    // a misplaced neck joint alone does not blow the scale up
    const neck = normalizeScale({ bboxH: 1.7, hipsY: 0.968, headY: 1.1, headTopY: 1.7 }, 1.8);
    expect(neck).toBeLessThan(1.1);
  });
});

// ── synthetic rig: GlbBody + GlbAnimator ────────────────────────────────────

interface ExtraVertex {
  /** bind position (armature units = cm) */
  p: [number, number, number];
  bone: string;
}

function syntheticTemplate(opts: { extra?: ExtraVertex[]; cloth?: boolean } = {}): CharTemplate {
  const defs: [string, string | null, number, number, number][] = [
    ['Hips', null, 0, 95, 0],
    ['Spine02', 'Hips', 0, 12, 0],
    ['Spine01', 'Spine02', 0, 13, 0],
    ['Spine', 'Spine01', 0, 13, 0],
    ['neck', 'Spine', 0, 12, 0],
    ['Head', 'neck', 0, 7, 0],
    ['head_end', 'Head', 0, 15, 0],
    ['headfront', 'Head', 0, 5, 8],
  ];
  for (const [s, sx] of [
    ['Left', 1],
    ['Right', -1],
  ] as const) {
    defs.push([`${s}Shoulder`, 'Spine', 4 * sx, 10, 0], [`${s}Arm`, `${s}Shoulder`, 12 * sx, 0, 0], [`${s}ForeArm`, `${s}Arm`, 26 * sx, 0, 0], [`${s}Hand`, `${s}ForeArm`, 24 * sx, 0, 0]);
    defs.push([`${s}UpLeg`, 'Hips', 10 * sx, -5, 0], [`${s}Leg`, `${s}UpLeg`, 0, -42, 0], [`${s}Foot`, `${s}Leg`, 0, -40, 0], [`${s}ToeBase`, `${s}Foot`, 0, -6, 12]);
  }
  const bones = new Map<string, THREE.Bone>();
  for (const [n, p, x, y, z] of defs) {
    const b = new THREE.Bone();
    b.name = n;
    b.position.set(x, y, z);
    bones.set(n, b);
    if (p) bones.get(p)!.add(b);
  }
  const scene = new THREE.Group();
  const armature = new THREE.Group();
  armature.name = 'Armature';
  armature.scale.setScalar(0.01);
  scene.add(armature);
  armature.add(bones.get('Hips')!);
  const list = [...bones.values()];
  const pos: number[] = [];
  const si: number[] = [];
  const sw: number[] = [];
  armature.updateMatrixWorld(true);
  list.forEach((b, i) => {
    const w = new THREE.Vector3().setFromMatrixPosition(b.matrixWorld).divideScalar(0.01);
    pos.push(w.x, w.y, w.z);
    si.push(i, 0, 0, 0);
    sw.push(1, 0, 0, 0);
  });
  for (const e of opts.extra ?? []) {
    pos.push(...e.p);
    si.push(list.findIndex((b) => b.name === e.bone), 0, 0, 0);
    sw.push(1, 0, 0, 0);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(si, 4));
  geo.setAttribute('skinWeight', new THREE.Float32BufferAttribute(sw, 4));
  const material = new THREE.MeshStandardMaterial();
  // as models/glb.ts prepare(): characters clamp their fog
  material.defines = { FOG_MAX: CHARACTER_FOG_MAX.toFixed(2) };
  const mesh = new THREE.SkinnedMesh(geo, material);
  armature.add(mesh);
  mesh.bind(new THREE.Skeleton(list));
  if (opts.cloth) remapClothWeights(mesh, 1);
  const rest = new Map<string, { p: THREE.Vector3; q: THREE.Quaternion }>();
  for (const b of mesh.skeleton.bones) rest.set(b.name, { p: b.position.clone(), q: b.quaternion.clone() });
  return {
    url: 'test',
    scene,
    mesh,
    material,
    rest,
    unit: 0.01,
    landmarks: { bboxH: 1.7, hipsY: 0.95, headY: 1.52, headTopY: 1.67 },
    cloneScene: (o) => skeletonClone(o),
    lod: null,
  };
}

function syntheticClips(): Partial<Record<ClipId, PreparedClip>> {
  const still = (name: string, extra: THREE.QuaternionKeyframeTrack[] = []): PreparedClip => ({
    name,
    duration: 1,
    rot: extra,
    hips: new THREE.VectorKeyframeTrack('Hips.position', [0, 1], [0, 95, 0, 0, 95, 0]),
    hipsRest: new THREE.Vector3(0, 95, 0),
  });
  // aimed pose: right hand at the chest, left hand forward (the gun line points forward-left)
  const fwd = (deg: number): number[] => new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), (deg * Math.PI) / 180).toArray();
  const aim = still('aim', [
    new THREE.QuaternionKeyframeTrack('LeftArm.quaternion', [0, 1], [...fwd(-80), ...fwd(-80)]),
    new THREE.QuaternionKeyframeTrack('RightArm.quaternion', [0, 1], [...fwd(60), ...fwd(60)]),
  ]);
  const swing = (a: number): number[] => new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), a).toArray();
  const run = still('run', [
    new THREE.QuaternionKeyframeTrack('LeftUpLeg.quaternion', [0, 0.5, 1], [...swing(-0.5), ...swing(0.5), ...swing(-0.5)]),
    new THREE.QuaternionKeyframeTrack('RightUpLeg.quaternion', [0, 0.5, 1], [...swing(0.5), ...swing(-0.5), ...swing(0.5)]),
  ]);
  return { idle: still('idle'), aim, run, sprint: run, death: still('death'), sit: still('sit'), reload: still('reload') };
}

describe('GlbBody + GlbAnimator on a synthetic rig', () => {
  afterEach(() => setClipsForTests(null));

  it('holds the weapon in the right hand, aims it along the pitch, stays finite, disposes', () => {
    setClipsForTests(syntheticClips());
    const tpl = syntheticTemplate();
    const body = new GlbBody(tpl, 1.8);
    const root = new THREE.Group();
    root.add(body.group);
    body.setWeapon('carbine', 'rifle', false);
    const fi = { dt: 1 / 30, speed: 0, moveX: 0, moveZ: 0, pitch: 0.4, flags: 0, hold: 'rifle' as const, mounted: false, meleeStyle: 'thrust' as const, mountHip: 0, mountBob: 0, reloadTime: 2 };
    for (let i = 0; i < 30; i++) body.update(fi);
    root.updateMatrixWorld(true);
    const muzzle = new THREE.Vector3();
    expect(body.muzzleWorld(muzzle)).toBe(true);
    const hand = new THREE.Vector3();
    expect(body.boneWorld('RightHand', hand)).toBe(true);
    const dir = muzzle.clone().sub(hand).normalize();
    // the game's forward is −Z; aiming 0.4 rad up
    expect(dir.z).toBeLessThan(-0.7);
    expect(Math.asin(dir.y)).toBeGreaterThan(0.25);
    expect(Math.asin(dir.y)).toBeLessThan(0.55);
    // running + dying never produce NaNs, the corpse keeps no weapon
    for (let i = 0; i < 20; i++) body.update({ ...fi, speed: 5, moveX: 0.6, moveZ: 0.8 });
    for (let i = 0; i < 20; i++) body.update({ ...fi, flags: VF_DEAD });
    root.traverse((o) => {
      if ((o as THREE.Bone).isBone) for (const v of o.quaternion.toArray()) expect(Number.isFinite(v)).toBe(true);
    });
    expect(body.muzzleWorld(muzzle)).toBe(false);
    // sensible scale: ~1.8 m tall
    expect(body.headTop()).toBeGreaterThan(1.6);
    expect(body.headTop()).toBeLessThan(2);
    body.dispose();
    expect(body.group.parent).toBeNull();
    // the instance released its template (nothing loaded through the cache here, so nothing to evict)
    retainTemplate(tpl);
    releaseTemplate(tpl);
    expect(evictUnusedTemplates()).toBe(0);
  });

  it('lays the support hand round the gun: the hollow of the closed hand sits on the barrel line, not the wrist', () => {
    setClipsForTests(syntheticClips());
    const tpl = syntheticTemplate();
    // hands as refine.ts measures them: fingers along the arm, palms down, the hollow 10 cm out
    const hand = (sx: number): HandFrame => ({ axis: new THREE.Vector3(sx, 0, 0), palm: new THREE.Vector3(0, -1, 0), hollow: new THREE.Vector3(10 * sx, -4, 0) });
    const body = new GlbBody({ ...tpl, hands: { Left: hand(1), Right: hand(-1) } }, 1.8);
    const root = new THREE.Group();
    root.add(body.group);
    body.setWeapon('carbine', 'rifle', false);
    const fi = { dt: 1 / 30, speed: 0, moveX: 0, moveZ: 0, pitch: 0, flags: 0, hold: 'rifle' as const, mounted: false, meleeStyle: 'thrust' as const, mountHip: 0, mountBob: 0, reloadTime: 2 };
    for (let i = 0; i < 40; i++) body.update(fi);
    root.updateMatrixWorld(true);
    let gun: THREE.Object3D | null = null;
    let left: THREE.Object3D | null = null;
    let right: THREE.Object3D | null = null;
    root.traverse((o) => {
      if (o.name.startsWith('weapon_carbine')) gun = o;
      if (o.name === 'LeftHand') left = o;
      if (o.name === 'RightHand') right = o;
    });
    const inGun = (h: THREE.Object3D, v: THREE.Vector3): THREE.Vector3 => gun!.worldToLocal(h.localToWorld(v));
    const hollow = inGun(left!, new THREE.Vector3(10, -4, 0));
    const wrist = inGun(left!, new THREE.Vector3());
    expect(Math.hypot(hollow.x, hollow.y)).toBeLessThan(0.09);
    expect(hollow.z).toBeLessThan(-0.05);
    // the wrist is off to the shooter's left, the palm under the gun
    expect(wrist.x).toBeLessThan(hollow.x - 0.04);
    // and the weapon hand's hollow is on the pistol grip
    const grip = inGun(right!, new THREE.Vector3(-10, -4, 0));
    expect(Math.hypot(grip.x, grip.y + 0.045, grip.z + 0.03)).toBeLessThan(0.02);
    body.dispose();
  });

  it('keeps the character fog clamp (FOG_MAX) on the instance, its weapon and their faded variants', () => {
    setClipsForTests(syntheticClips());
    const tpl = syntheticTemplate();
    const body = new GlbBody(tpl, 1.8);
    body.setWeapon('carbine', 'rifle', false);
    const fogMax = CHARACTER_FOG_MAX.toFixed(2);
    // three's MeshStandardMaterial.copy() resets defines: the clone must restore them
    expect(body.material).not.toBe(tpl.material);
    expect(body.material.defines?.FOG_MAX).toBe(fogMax);
    const weapons: THREE.Mesh[] = [];
    body.group.traverse((o) => {
      if (o.name.startsWith('weapon_carbine')) weapons.push(o as THREE.Mesh);
    });
    expect(weapons.length).toBe(1);
    const wm = (): THREE.MeshStandardMaterial => weapons[0].material as THREE.MeshStandardMaterial;
    expect(wm().defines?.FOG_MAX).toBe(fogMax);
    // the shared world weapon material (pickups, racks) is not clamped
    expect(weaponMaterial().defines?.FOG_MAX).toBeUndefined();
    body.setOpacity(0.4);
    expect(wm().transparent).toBe(true);
    expect(wm().defines?.FOG_MAX).toBe(fogMax);
    expect(body.material.defines?.FOG_MAX).toBe(fogMax);
    body.setOpacity(1);
    expect(wm()).toBe(heldWeaponMaterial());
    body.dispose();
  });

  it('cloneKeepingDefines keeps custom shader switches', () => {
    const m = new THREE.MeshStandardMaterial();
    m.defines = { FOG_MAX: '0.45', X: '' };
    expect(m.clone().defines?.FOG_MAX).toBeUndefined(); // the three behaviour this guards against
    const c = cloneKeepingDefines(m);
    expect(c.defines).toEqual({ FOG_MAX: '0.45', X: '' });
    expect(c.defines).not.toBe(m.defines);
  });

  it('painted-sky fog hook survives the clone and registers the clone, not its source', () => {
    const m = new THREE.MeshStandardMaterial();
    useSkyArtFog(m, 'glbCharacter');
    const c = cloneKeepingDefines(m);
    expect(c.customProgramCacheKey()).toBe('glbCharacter');
    const before = skyArtFogMaterialCount();
    const shader = { uniforms: {}, fragmentShader: 'void main() {}', vertexShader: '' };
    c.onBeforeCompile(shader as unknown as THREE.WebGLProgramParametersWithUniforms, null as unknown as THREE.WebGLRenderer);
    expect(skyArtFogMaterialCount()).toBe(before + 1);
    // a disposed per-instance clone is forgotten (no growth over a match)
    c.dispose();
    expect(skyArtFogMaterialCount()).toBe(before);
    // the held-weapon material carries the hook too
    expect(heldWeaponMaterial().customProgramCacheKey()).toMatch(/^weaponHeld/);
  });

  it('CharacterRig stays procedural when the deploy ships no model (and never throws)', async () => {
    setAssetListForTests([]);
    setClipsForTests(syntheticClips());
    const rig = new CharacterRig(heroSpec('guanyu'));
    rig.setWeapon('qinglong');
    expect(rig.usesGlb).toBe(false);
    // no listing / file in unit tests: stays procedural and never throws
    rig.useGlb('assets/models/heroes/guanyu.glb');
    await new Promise((r) => setTimeout(r, 10));
    rig.update(1 / 30, 0, { speed: 0, moveX: 0, moveZ: 0, pitch: 0, flags: 0 });
    expect(rig.usesGlb).toBe(false);
    expect(rig.mesh.visible).toBe(true);
    rig.dispose();
    setAssetListForTests(null);
  });
});

// ── AI-art weapons in a GLB body's hands ────────────────────────────────────

/** Calibrated art for a weapon from a textured box "gun" (1.0 long along +Z, like the shipped files). */
function boxArt(id: string, size: [number, number, number] = [0.1, 0.3, 1.0]): WeaponArt {
  const scene = new THREE.Group();
  scene.add(new THREE.Mesh(new THREE.BoxGeometry(...size), new THREE.MeshStandardMaterial({ map: new THREE.DataTexture(new Uint8Array(4), 1, 1) })));
  const art = prepareWeaponArt(id, WEAPON_GLB_CAL[id], scene)!;
  art.lod = art.geo.clone();
  return art;
}

describe('GlbBody holding AI-art weapons', () => {
  // (earlier bodies here requested the listed carbine; its failed node fetch must not be cached for these)
  beforeEach(() => resetWeaponArtForTests());
  afterEach(() => {
    setClipsForTests(null);
    resetWeaponArtForTests();
    resetGlbCacheForTests();
    setAssetListForTests(null);
  });
  const fi = { dt: 1 / 30, speed: 0, moveX: 0, moveZ: 0, pitch: 0, flags: 0, hold: 'rifle' as const, mounted: false, meleeStyle: 'thrust' as const, mountHip: 0, mountBob: 0, reloadTime: 2 };
  const weaponMeshes = (body: GlbBody, id: string): THREE.Mesh[] => {
    const out: THREE.Mesh[] = [];
    body.group.traverse((o) => {
      if (o.name === 'weapon_' + id) out.push(o as THREE.Mesh);
    });
    return out;
  };

  it('swaps a procedural stand-in for the art when it arrives (same hold, new IK / muzzle points, fog-clamped textured material)', async () => {
    setClipsForTests(syntheticClips());
    // shipped but not loaded yet: equipping requests it, the procedural carbine shows meanwhile
    setAssetListForTests([]);
    registerModelGlb(weaponModelPath('carbine'), boxGlbUrl(0.1, 0.35, 1.0));
    const body = new GlbBody(syntheticTemplate(), 1.8);
    const root = new THREE.Group();
    root.add(body.group);
    body.setWeapon('carbine', 'rifle', false);
    const [before] = weaponMeshes(body, 'carbine');
    expect(before.userData.weaponArt).toBeUndefined();
    const art = (await loadWeaponArt('carbine'))!;
    expect(art).not.toBeNull();
    art.lod = art.geo.clone(); // (a box is too small for the simplifier)
    body.update(fi);
    const [after] = weaponMeshes(body, 'carbine');
    expect(after).not.toBe(before);
    expect(before.parent).toBeNull();
    expect(after.userData.weaponArt).toBe(true);
    expect(after.material).toBe(art.held);
    expect((after.material as THREE.MeshStandardMaterial).defines?.FOG_MAX).toBe(CHARACTER_FOG_MAX.toFixed(2));
    expect(body.weaponInfo?.hold).toBe('rifle');
    expect(body.weaponInfo).toBe(art.info);
    // the art's muzzle, in front of the hand, along the aim
    for (let i = 0; i < 20; i++) body.update(fi);
    root.updateMatrixWorld(true);
    const muzzle = new THREE.Vector3();
    const hand = new THREE.Vector3();
    expect(body.muzzleWorld(muzzle)).toBe(true);
    body.boneWorld('RightHand', hand);
    expect(muzzle.distanceTo(hand)).toBeCloseTo(art.info.muzzle.length(), 2);
    expect(muzzle.clone().sub(hand).normalize().z).toBeLessThan(-0.7);
    // fades clone the art's held material (not the procedural one), and come back to it
    body.setOpacity(0.3);
    const faded = after.material as THREE.MeshStandardMaterial;
    expect(faded).not.toBe(art.held);
    expect(faded.name).toBe(art.held.name);
    expect(faded.transparent).toBe(true);
    expect(faded.defines?.FOG_MAX).toBe(CHARACTER_FOG_MAX.toFixed(2));
    body.setOpacity(1);
    expect(after.material).toBe(art.held);
    // far LOD follows the body
    body.setLod(true);
    expect(after.geometry).toBe(art.lod);
    body.setLod(false);
    expect(after.geometry).toBe(art.geo);
    body.dispose();
  });

  const frame = (o: Partial<GlbFrameInput> = {}): GlbFrameInput => ({ ...fi, ...o });
  const barrel = (m: THREE.Mesh): THREE.Vector3 => new THREE.Vector3(0, 0, -1).transformDirection(m.matrixWorld);
  const at = (m: THREE.Mesh): THREE.Vector3 => new THREE.Vector3().setFromMatrixPosition(m.matrixWorld);

  it('akimbo: both guns forward along the aim, side by side (not one behind the other)', () => {
    setClipsForTests(syntheticClips());
    setWeaponArtForTests(boxArt('cixiong'));
    const body = new GlbBody(syntheticTemplate(), 1.8);
    const root = new THREE.Group();
    root.add(body.group);
    body.setWeapon('cixiong', 'akimbo', true);
    for (let i = 0; i < 40; i++) body.update(frame({ hold: 'akimbo', pitch: 0.2 }));
    root.updateMatrixWorld(true);
    const ws = weaponMeshes(body, 'cixiong');
    const left = ws.find((w) => w.parent?.name === 'weapon_LeftHand')!;
    const right = ws.find((w) => w.parent?.name === 'weapon_RightHand')!;
    const pl = at(left);
    const pr = at(right);
    // the game's forward is −Z, its right +X
    expect(pr.x - pl.x).toBeGreaterThan(0.25);
    expect(pr.x - pl.x).toBeLessThan(0.45);
    expect(Math.abs(pr.z - pl.z)).toBeLessThan(0.06);
    expect(Math.abs(pr.y - pl.y)).toBeLessThan(0.06);
    for (const w of [left, right]) {
      const d = barrel(w);
      expect(d.z).toBeLessThan(-0.9);
      expect(Math.asin(d.y)).toBeCloseTo(0.2, 1);
    }
    body.dispose();
  });

  it('pistol: arms out, the support hand cupping the gun hand, the barrel along the aim', () => {
    setClipsForTests(syntheticClips());
    setWeaponArtForTests(boxArt('qingnang'));
    const body = new GlbBody(syntheticTemplate(), 1.8);
    const root = new THREE.Group();
    root.add(body.group);
    body.setWeapon('qingnang', 'pistol', false);
    for (let i = 0; i < 40; i++) body.update(frame({ hold: 'pistol' }));
    root.updateMatrixWorld(true);
    const r = new THREE.Vector3();
    const l = new THREE.Vector3();
    const chest = new THREE.Vector3();
    body.boneWorld('RightHand', r);
    body.boneWorld('LeftHand', l);
    body.boneWorld('Spine', chest);
    expect(l.distanceTo(r)).toBeLessThan(0.12);
    // in front of the chest, near the midline
    expect(chest.z - r.z).toBeGreaterThan(0.3);
    expect(Math.abs(r.x - chest.x)).toBeLessThan(0.12);
    const [gun] = weaponMeshes(body, 'qingnang');
    expect(barrel(gun).z).toBeLessThan(-0.97);
    body.dispose();
  });

  it('hip hold: the flamer at the hip (well below the aimed rifle), still along the aim', () => {
    setClipsForTests(syntheticClips());
    setWeaponArtForTests(boxArt('zhuque'));
    setWeaponArtForTests(boxArt('carbine'));
    const heights: number[] = [];
    for (const [id, hold] of [
      ['carbine', 'rifle'],
      ['zhuque', 'hip'],
    ] as const) {
      const body = new GlbBody(syntheticTemplate(), 1.8);
      const root = new THREE.Group();
      root.add(body.group);
      body.setWeapon(id, hold, false);
      for (let i = 0; i < 40; i++) body.update(frame({ hold }));
      root.updateMatrixWorld(true);
      const [gun] = weaponMeshes(body, id);
      heights.push(at(gun).y);
      expect(barrel(gun).z, id).toBeLessThan(-0.97);
      body.dispose();
    }
    expect(heights[0] - heights[1]).toBeGreaterThan(0.2);
  });

  it('two-handed holds: the support hand on the weapon — the foregrip, or slid back along it when that is out of reach', () => {
    setClipsForTests(syntheticClips());
    setWeaponArtForTests(boxArt('zhuque'));
    setWeaponArtForTests(boxArt('huben'));
    setWeaponArtForTests(boxArt('taiping'));
    // (the rig's hold for each: flamer / LMG from the hip, the staff; a short body's arms
    // do not reach the LMG's foregrip 0.42 m ahead of its grip)
    for (const [id, hold, height, onFore] of [
      ['zhuque', 'hip', 1.8, true],
      ['huben', 'hip', 1.8, true],
      ['huben', 'hip', 1.3, false],
      ['taiping', 'pole', 1.8, true],
    ] as const) {
      const body = new GlbBody(syntheticTemplate(), height);
      const root = new THREE.Group();
      root.add(body.group);
      body.setWeapon(id, hold, false);
      for (let i = 0; i < 40; i++) body.update(frame({ hold }));
      root.updateMatrixWorld(true);
      const [gun] = weaponMeshes(body, id);
      const grip = at(gun);
      const fore = body.weaponInfo!.fore!.clone().applyMatrix4(gun.matrixWorld);
      const left = new THREE.Vector3();
      body.boneWorld('LeftHand', left);
      // on the grip → foregrip line (within a couple of cm), ahead of the weapon hand
      const seg = new THREE.Line3(grip, fore);
      const on = seg.closestPointToPoint(left, true, new THREE.Vector3());
      expect(on.distanceTo(left), id).toBeLessThan(0.02);
      expect(left.clone().sub(grip).dot(barrel(gun)), id).toBeGreaterThan(0.04);
      if (onFore) expect(left.distanceTo(fore), id).toBeLessThan(0.04);
      else expect(left.distanceTo(fore), id).toBeGreaterThan(0.08);
      body.dispose();
    }
  });

  it('bow: the drawing hand on the string, just behind the nock', () => {
    const clips = syntheticClips();
    setClipsForTests({ ...clips, bow: clips.aim });
    // limbs along the file's +X (1.07 tall), the arrow along +Z: 1.05 m long at its 1.12 m height
    setWeaponArtForTests(boxArt('xiaoji', [1.07, 0.1, 1.0]));
    const body = new GlbBody(syntheticTemplate(), 1.8);
    const root = new THREE.Group();
    root.add(body.group);
    body.setWeapon('xiaoji', 'bow', false);
    for (let i = 0; i < 40; i++) body.update(frame({ hold: 'bow' }));
    root.updateMatrixWorld(true);
    const [bow] = weaponMeshes(body, 'xiaoji');
    const wrist = body.weaponInfo!.fore!.clone().add(DRAW_WRIST).applyMatrix4(bow.matrixWorld);
    const r = new THREE.Vector3();
    body.boneWorld('RightHand', r);
    expect(r.distanceTo(wrist)).toBeLessThan(0.02);
    body.dispose();
  });

  it('riding: feet at the stirrups, knees forward and out around the barrel', () => {
    setClipsForTests(syntheticClips());
    const body = new GlbBody(syntheticTemplate(), 1.8);
    const root = new THREE.Group();
    root.add(body.group);
    body.setWeapon('carbine', 'rifle', false);
    for (let i = 0; i < 40; i++) body.update(frame({ mounted: true, mountHip: SADDLE_HIP.horse }));
    root.updateMatrixWorld(true);
    const [ox, oy, oz] = RIDE_POSE.horse.ankle;
    const hips = new THREE.Vector3();
    body.boneWorld('Hips', hips);
    expect(hips.y).toBeCloseTo(SADDLE_HIP.horse, 2);
    for (const [side, sx] of [
      ['Left', -1],
      ['Right', 1],
    ] as const) {
      const ankle = new THREE.Vector3();
      const knee = new THREE.Vector3();
      const hip = new THREE.Vector3();
      body.boneWorld(`${side}Foot`, ankle);
      body.boneWorld(`${side}Leg`, knee);
      body.boneWorld(`${side}UpLeg`, hip);
      // rig-root frame: the rider's left is −X, forward −Z
      expect(ankle.distanceTo(new THREE.Vector3(sx * ox, oy, -oz)), side).toBeLessThan(0.02);
      expect(knee.z, side).toBeLessThan(hip.z - 0.1);
      expect(Math.abs(knee.x), side).toBeGreaterThan(Math.abs(hip.x) + 0.05);
      expect(knee.y, side).toBeLessThan(hip.y);
    }
    // the saddle bob lifts the rider a little more than the saddle (the stirrups ride with it)
    for (let i = 0; i < 10; i++) body.update(frame({ mounted: true, mountHip: SADDLE_HIP.horse, mountBob: 0.05 }));
    root.updateMatrixWorld(true);
    body.boneWorld('Hips', hips);
    expect(hips.y - SADDLE_HIP.horse).toBeGreaterThan(0.05);
    const ankle = new THREE.Vector3();
    body.boneWorld('LeftFoot', ankle);
    expect(ankle.y).toBeCloseTo(oy + 0.05, 1);
    body.dispose();
  });

  it('akimbo: a mirrored copy in the left hand', () => {
    setClipsForTests(syntheticClips());
    setWeaponArtForTests(boxArt('jinfan'));
    const body = new GlbBody(syntheticTemplate(), 1.8);
    body.setWeapon('jinfan', 'akimbo', true);
    const ws = weaponMeshes(body, 'jinfan');
    expect(ws.length).toBe(2);
    expect(ws.map((w) => w.parent?.name).sort()).toEqual(['weapon_LeftHand', 'weapon_RightHand']);
    const left = ws.find((w) => w.parent?.name === 'weapon_LeftHand')!;
    const right = ws.find((w) => w.parent?.name === 'weapon_RightHand')!;
    expect(left.scale.x).toBe(-1);
    expect(right.scale.x).toBe(1);
    expect(left.geometry).toBe(right.geometry);
    body.dispose();
  });
});

// ── cloth (capes / robes skinned to the limbs) ──────────────────────────────

describe('cloth weight remap', () => {
  afterEach(() => setClipsForTests(null));

  // synthetic rig (cm): hips at 95, T-pose arms at 143, legs straight down at x = ±10
  const extra: ExtraVertex[] = [
    { p: [0, 60, -25], bone: 'RightArm' }, // 0: lower cape behind the legs, auto-rigged to an arm
    { p: [13, 70, 4], bone: 'LeftUpLeg' }, // 1: the thigh itself
    { p: [32, 30, 0], bone: 'LeftLeg' }, // 2: a robe hem well outside the shin
    { p: [0, 115, -14], bone: 'LeftArm' }, // 3: upper cape on the back, auto-rigged to an arm
    { p: [50, 128, 3], bone: 'LeftForeArm' }, // 4: a sleeve hanging under the forearm
  ];
  const first = 24; // the joint vertices come first (one per bone)
  const influences = (m: THREE.SkinnedMesh, i: number): Record<string, number> => {
    const si = m.geometry.getAttribute('skinIndex');
    const sw = m.geometry.getAttribute('skinWeight');
    const out: Record<string, number> = {};
    for (let k = 0; k < 4; k++) {
      const w = sw.getComponent(i, k);
      if (w > 1e-6) out[m.skeleton.bones[si.getComponent(i, k)].name] = (out[m.skeleton.bones[si.getComponent(i, k)].name] ?? 0) + w;
    }
    return out;
  };
  const restPositions = (m: THREE.SkinnedMesh): THREE.Vector3[] => {
    m.parent!.updateMatrixWorld(true);
    const pos = m.geometry.getAttribute('position');
    return Array.from({ length: pos.count }, (_, i) => m.applyBoneTransform(i, new THREE.Vector3().fromBufferAttribute(pos, i)));
  };

  it('moves far limb weights to the torso / thigh followers, keeps limbs and sleeves, leaves the rest pose unchanged', () => {
    const before = syntheticTemplate({ extra });
    const tpl = syntheticTemplate({ extra, cloth: true });
    const m = tpl.mesh;
    expect(m.skeleton.bones.map((b) => b.name)).toEqual(expect.arrayContaining([CLOTH_BONES.Left, CLOTH_BONES.Right]));
    expect(m.skeleton.getBoneByName(CLOTH_BONES.Left)!.parent!.name).toBe('Hips');
    // lower cape: off the arm, onto both thigh followers (back centre)
    const cape = influences(m, first);
    expect(cape.RightArm ?? 0).toBeLessThan(0.01);
    expect(cape[CLOTH_BONES.Left]).toBeCloseTo(0.5, 2);
    expect(cape[CLOTH_BONES.Right]).toBeCloseTo(0.5, 2);
    // the thigh keeps its thigh
    expect(influences(m, first + 1)).toEqual({ LeftUpLeg: 1 });
    // the hem follows the left thigh follower
    expect(influences(m, first + 2)[CLOTH_BONES.Left]).toBeGreaterThan(0.99);
    // upper cape: blended between the spine joints at its height
    const up = influences(m, first + 3);
    expect(up.LeftArm ?? 0).toBeLessThan(0.01);
    expect(up.Spine02).toBeGreaterThan(0.2);
    expect(up.Spine01).toBeGreaterThan(0.4);
    // the sleeve stays on the forearm
    expect(influences(m, first + 4)).toEqual({ LeftForeArm: 1 });
    // every weight set sums to 1 and the bind pose is unchanged
    for (let i = 0; i < first + extra.length; i++) expect(Object.values(influences(m, i)).reduce((a, b) => a + b, 0)).toBeCloseTo(1, 5);
    const a = restPositions(before.mesh);
    const b = restPositions(m);
    for (let i = 0; i < a.length; i++) expect(a[i].distanceTo(b[i])).toBeLessThan(1e-4);
    // idempotent
    expect(remapClothWeights(m, 1)).toBe(0);
  });

  it('a model without cloth gets no followers', () => {
    const tpl = syntheticTemplate({ cloth: true });
    expect(tpl.mesh.skeleton.getBoneByName(CLOTH_BONES.Left)).toBeUndefined();
  });

  it('quantised weights keep the four largest and sum exactly to one', () => {
    const r = topInfluences([3, 7, 1, 9, 4], [0.1, 0.3, 0.05, 0.35, 0.2], 255);
    expect(r.idx).toEqual([9, 7, 4, 3]);
    expect(r.w.reduce((a, b) => a + b, 0) * 255).toBeCloseTo(255, 6);
    for (const w of r.w) expect(Math.abs(w * 255 - Math.round(w * 255))).toBeLessThan(1e-6);
    const f = topInfluences([2, 5], [0.25, 0.75], 0);
    expect(f.idx).toEqual([5, 2, 0, 0]);
    expect(f.w).toEqual([0.75, 0.25, 0, 0]);
  });

  it('distance to a bone chain and the spatial blur', () => {
    const chain = [new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, 1, 0), new THREE.Vector3(1, 1, 0)];
    expect(distToChain(new THREE.Vector3(0.3, 0.5, 0), chain)).toBeCloseTo(0.3);
    expect(distToChain(new THREE.Vector3(0.5, 1.2, 0), chain)).toBeCloseTo(0.2);
    // two close vertices (1 cm apart) average, a far one keeps its value
    const px = new Float32Array([0, 0, 0, 0.01, 0, 0, 1, 0, 0]);
    const f = new Float32Array([0, 1, 1]);
    blurFields(px, [f], 0.04);
    expect(Math.abs(f[0] - f[1])).toBeLessThan(0.2);
    expect(f[0]).toBeGreaterThan(0.3);
    expect(f[1]).toBeLessThan(0.7);
    expect(f[2]).toBe(1);
  });

  it('the animator turns the followers by a damped share of the thigh swing', () => {
    setClipsForTests(syntheticClips());
    const tpl = syntheticTemplate({ extra, cloth: true });
    const body = new GlbBody(tpl, 1.8);
    expect(tpl.mesh.skeleton.bones.length).toBe(26);
    let bones: Record<string, THREE.Bone> = {};
    body.group.traverse((o) => {
      if ((o as THREE.Bone).isBone) bones[o.name] = o as THREE.Bone;
    });
    const restC = tpl.rest.get(CLOTH_BONES.Left)!.q;
    const restT = tpl.rest.get('LeftUpLeg')!.q;
    let maxC = 0;
    let maxT = 0;
    const fi = { dt: 1 / 30, speed: 5, moveX: 0, moveZ: 1, pitch: 0, flags: 0, hold: 'none' as const, mounted: false, meleeStyle: 'thrust' as const, mountHip: 0, mountBob: 0, reloadTime: 2 };
    for (let i = 0; i < 60; i++) {
      body.update(fi);
      if (i < 15) continue;
      maxC = Math.max(maxC, angleBetween(bones[CLOTH_BONES.Left].quaternion, restC));
      maxT = Math.max(maxT, angleBetween(bones.LeftUpLeg.quaternion, restT));
      for (const v of bones[CLOTH_BONES.Left].quaternion.toArray()) expect(Number.isFinite(v)).toBe(true);
    }
    expect(maxT).toBeGreaterThan(0.2);
    expect(maxC).toBeGreaterThan(0.01);
    expect(maxC).toBeLessThan(maxT * CLOTH_FOLLOW * 1.2);
    body.dispose();
    bones = {};
  });
});

describe('character art tier', () => {
  it('views pick AI-art or procedural bodies from the tier and swap in place when it changes', () => {
    setAssetListForTests([]);
    const hero = new CharacterView({ id: 1, kind: 'hero', sub: 'zhaoyun', kingdom: 'shu' } as unknown as ViewEntity, 'heroes');
    const troop = new CharacterView({ id: 2, kind: 'troop', sub: 'wu_crossbow', kingdom: 'wu' } as unknown as ViewEntity, 'heroes');
    const hs = vi.spyOn(hero.rig, 'useGlb');
    const ts = vi.spyOn(troop.rig, 'useGlb');
    troop.setCharacterArt('all');
    expect(ts).toHaveBeenLastCalledWith('assets/models/troops/wu.glb', troop.rig.standHeight());
    hero.setCharacterArt('none');
    expect(hs).toHaveBeenLastCalledWith(null, expect.any(Number));
    troop.setCharacterArt('heroes');
    expect(ts).toHaveBeenLastCalledWith(null, expect.any(Number));
    hero.setCharacterArt('heroes');
    expect(hs).toHaveBeenLastCalledWith('assets/models/heroes/zhaoyun.glb', expect.any(Number));
    setAssetListForTests(null);
  });
});
