// First-person arms cut out of the hero's own AI-art body: the forearms and the
// closed hands (refine.ts curlFingers) with their bracers, gloves and sleeves,
// laid round the weapon exactly as the third-person body holds it — instead of
// generic tubes in the hero's colours. One static geometry per hero, weapon
// hold and foregrip, in the weapon frame (metres; barrel −Z, up +Y, origin = the
// weapon hand's wrist); drawn by camera/viewmodel.ts with the body's own texture.
import * as THREE from 'three';
import { SUPPORT_CUP, SUPPORT_HOLD } from '../anim/glbAnimator';
import { clipSync } from '../anim/glbClips';
import { alignFrames } from '../anim/ik';
import { DEFAULT_WEAR, type Wear } from '../core/characterLook';
import { CHARACTER_FOG_MAX, useCharacterLook } from '../core/materials';
import { GLB_HERO_HEIGHT, normalizeScale, type CharTemplate } from './glb';
import { GUARD_RISE, gripFor } from './glbBody';
import type { HoldStyle } from './weapons';

type Side = 'Left' | 'Right';

/** Which way each forearm leaves the wrist (weapon frame): down and back, out of the lower corners. */
const ARM_DIR: Readonly<Record<Side, readonly [number, number, number]>> = { Right: [0.3, -0.42, 0.86], Left: [-0.4, -0.5, 0.77] };
/** The drawing arm runs back to the cheek. */
const DRAW_DIR = [0.62, -0.16, 0.77] as const;
/** The drawing hand hooks the string: palm to the shooter, fingers across to the left. */
const DRAW_HAND = { palm: [0.1, 0, 1], fingers: [-1, 0.1, 0] } as const;
/** Forearms are drawn a little longer than they are, so their cut end stays out of view. */
const ARM_STRETCH = 1.5;
/** … and slimmer: right at the lens a life-size glove hides the gun. */
const ARM_SCALE = 0.84;

interface Cut {
  /** source vertices, their place in the hand bone's rest frame (m) and share of forearm (0 hand … 1 forearm) */
  verts: Uint32Array;
  at: Float32Array;
  nrm: Float32Array;
  fore: Float32Array;
  index: Uint32Array;
  /** forearm direction (wrist → elbow) in that frame */
  arm: THREE.Vector3;
}

const cuts = new WeakMap<CharTemplate, Partial<Record<Side, Cut | null>>>();

function cutArm(tpl: CharTemplate, side: Side, unitM: number): Cut | null {
  const known = cuts.get(tpl) ?? {};
  cuts.set(tpl, known);
  if (known[side] !== undefined) return known[side]!;
  known[side] = null;
  const geo = tpl.mesh.geometry;
  const bones = tpl.mesh.skeleton.bones;
  const h = bones.findIndex((b) => b.name === `${side}Hand`);
  const f = bones.findIndex((b) => b.name === `${side}ForeArm`);
  const pos = geo.getAttribute('position');
  const nor = geo.getAttribute('normal');
  const si = geo.getAttribute('skinIndex');
  const sw = geo.getAttribute('skinWeight');
  const idx = geo.getIndex();
  if (h < 0 || f < 0 || !pos || !nor || !si || !sw || !idx) return null;
  // mesh → hand bone, both at rest
  const m = new THREE.Matrix4().multiplyMatrices(tpl.mesh.skeleton.boneInverses[h], tpl.mesh.bindMatrix);
  const nm = new THREE.Matrix3().getNormalMatrix(m);
  const arm = new THREE.Vector3().setFromMatrixPosition(tpl.mesh.skeleton.boneInverses[f].clone().invert()).applyMatrix4(tpl.mesh.skeleton.boneInverses[h]).normalize();
  const map = new Int32Array(pos.count).fill(-1);
  const verts: number[] = [];
  const at: number[] = [];
  const nrm: number[] = [];
  const fore: number[] = [];
  const v = new THREE.Vector3();
  const share = (i: number, b: number): number => {
    let w = 0;
    for (let k = 0; k < 4; k++) if (si.getComponent(i, k) === b) w += sw.getComponent(i, k);
    return w;
  };
  for (let i = 0; i < pos.count; i++) {
    const wh = share(i, h);
    const wf = share(i, f);
    if (wh + wf < 0.55) continue;
    map[i] = verts.length;
    verts.push(i);
    v.fromBufferAttribute(pos, i).applyMatrix4(m).multiplyScalar(unitM);
    at.push(v.x, v.y, v.z);
    v.fromBufferAttribute(nor, i).applyMatrix3(nm).normalize();
    nrm.push(v.x, v.y, v.z);
    fore.push(wf / (wh + wf));
  }
  const index: number[] = [];
  for (let t = 0; t < idx.count; t += 3) {
    const a = map[idx.getX(t)];
    const b = map[idx.getX(t + 1)];
    const c = map[idx.getX(t + 2)];
    if (a >= 0 && b >= 0 && c >= 0) index.push(a, b, c);
  }
  if (index.length < 60) return null;
  return (known[side] = { verts: Uint32Array.from(verts), at: Float32Array.from(at), nrm: Float32Array.from(nrm), fore: Float32Array.from(fore), index: Uint32Array.from(index), arm });
}

interface Part {
  cut: Cut;
  /** hand bone frame → weapon frame */
  q: THREE.Quaternion;
  p: THREE.Vector3;
  dir: THREE.Vector3;
  /** the hollow of the hand (hand bone frame, m): it stays on the gun as the arm is drawn smaller */
  hold: THREE.Vector3;
}

/** Both arms round a weapon, or null when this body cannot give them (no measured hands, clips not loaded). */
export function buildFpArms(tpl: CharTemplate, hold: HoldStyle, fore: THREE.Vector3 | null, art = true): THREE.BufferGeometry | null {
  if (hold === 'none' || !clipSync('aim') || !tpl.hands?.Left || !tpl.hands.Right) return null;
  const unitM = tpl.unit * normalizeScale(tpl.landmarks, GLB_HERO_HEIGHT);
  const bow = hold === 'bow';
  const main: Side = bow ? 'Left' : 'Right';
  const parts: Part[] = [];
  const v = (a: readonly [number, number, number]): THREE.Vector3 => new THREE.Vector3(a[0], a[1], a[2]).normalize();
  const mc = cutArm(tpl, main, unitM);
  if (!mc) return null;
  const grip = gripFor(tpl, hold, false);
  const back = grip.q.clone().invert();
  parts.push({ cut: mc, q: back, p: grip.p.clone().multiplyScalar(-unitM).applyQuaternion(back), dir: v(ARM_DIR[main]), hold: tpl.hands[main]!.hollow.clone().multiplyScalar(unitM) });
  const other: Side = bow ? 'Right' : 'Left';
  if (hold !== 'akimbo' && hold !== 'sword' && (fore || hold === 'pistol')) {
    const oc = cutArm(tpl, other, unitM);
    const hand = tpl.hands[other]!;
    if (oc) {
      const h = bow ? DRAW_HAND : hold === 'pistol' ? SUPPORT_CUP : SUPPORT_HOLD;
      const palm = new THREE.Vector3(h.palm[0], h.palm[1], (h.palm as readonly number[])[2] ?? 0).normalize();
      // (SUPPORT_* give the fingers' third share forward, i.e. −Z here)
      const fing = new THREE.Vector3(h.fingers[0], h.fingers[1], -h.fingers[2]);
      fing.addScaledVector(palm, -fing.dot(palm)).normalize();
      const q = alignFrames(hand.axis, hand.palm, fing, palm, new THREE.Quaternion());
      const at = fore ? fore.clone() : new THREE.Vector3(-0.03, -0.05, 0.02);
      if (fore && !art && !bow && hold !== 'pistol') at.set(0, at.y + GUARD_RISE, at.z);
      const p = at.addScaledVector(palm, bow ? 0 : -SUPPORT_HOLD.drop).sub(hand.hollow.clone().multiplyScalar(unitM).applyQuaternion(q));
      parts.push({ cut: oc, q, p, dir: v(bow ? DRAW_DIR : ARM_DIR.Left), hold: hand.hollow.clone().multiplyScalar(unitM) });
    }
  }
  const n = parts.reduce((s, x) => s + x.cut.verts.length, 0);
  const P = new Float32Array(n * 3);
  const N = new Float32Array(n * 3);
  const T = new Float32Array(n * 2);
  const A = new Float32Array(n).fill(1);
  const I: number[] = [];
  const src = tpl.mesh.geometry;
  const uv = src.getAttribute('uv');
  const ao = src.getAttribute('ao');
  const a = new THREE.Vector3();
  const bend = new THREE.Quaternion();
  const qb = new THREE.Quaternion();
  const none = new THREE.Quaternion();
  let o = 0;
  for (const { cut, q, p, dir, hold } of parts) {
    // the wrist bends so the arm comes in from the lower corner of the view
    const armW = cut.arm.clone().applyQuaternion(q);
    bend.setFromUnitVectors(armW, dir);
    for (let i = 0; i < cut.verts.length; i++) {
      const k = o + i;
      const s = cut.fore[i];
      qb.slerpQuaternions(none, bend, s * s * (3 - 2 * s));
      a.fromArray(cut.at, i * 3);
      const along = Math.max(0, a.dot(cut.arm));
      a.addScaledVector(cut.arm, along * (ARM_STRETCH - 1)).lerp(hold, 1 - ARM_SCALE).applyQuaternion(q).applyQuaternion(qb).add(p).toArray(P, k * 3);
      a.fromArray(cut.nrm, i * 3).applyQuaternion(q).applyQuaternion(qb).toArray(N, k * 3);
      if (uv) {
        T[k * 2] = uv.getX(cut.verts[i]);
        T[k * 2 + 1] = uv.getY(cut.verts[i]);
      }
      if (ao) A[k] = ao.getX(cut.verts[i]);
    }
    for (const i of cut.index) I.push(o + i);
    o += cut.verts.length;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(P, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(N, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(T, 2));
  g.setAttribute('ao', new THREE.BufferAttribute(A, 1));
  g.setIndex(I);
  return g;
}

const mats = new WeakMap<THREE.Material, THREE.MeshStandardMaterial>();

function armMaterial(map: THREE.Texture | null, wear: Wear): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({ map, roughness: 0.78, metalness: 0.04 });
  m.name = 'viewmodelArms';
  m.defines = { FOG_MAX: CHARACTER_FOG_MAX.toFixed(2), LK_AO: '' };
  m.userData = { wear, relief: true };
  m.fog = false;
  useCharacterLook(m, 'viewmodelArms', 0.6);
  return m;
}

/** A stand-in with the arms' program, for the loading warm-up (no hero has loaded yet). */
export const fpArmProbe = (map: THREE.Texture): THREE.MeshStandardMaterial => armMaterial(map, DEFAULT_WEAR);

/** The body's own material for its first-person arms (same texture and painted light; one per template). */
export function fpArmMaterial(tpl: CharTemplate): THREE.MeshStandardMaterial {
  const src = tpl.material;
  let m = mats.get(src);
  if (!m) {
    const made = (m = armMaterial(src.map, (src.userData.wear as Wear | undefined) ?? DEFAULT_WEAR));
    mats.set(src, made);
    // (the texture is the body's: only the clone itself goes with it)
    src.addEventListener('dispose', () => {
      made.dispose();
      mats.delete(src);
    });
  }
  return m;
}
