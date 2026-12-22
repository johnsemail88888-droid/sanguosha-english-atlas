// Over-the-shoulder third-person camera. The pose is the simulation's own aim
// reconstruction (sim/aim.ts cameraRig), so the crosshair ray the player sees
// is exactly the ray the host resolves:
//   pivot  = hero.pos + up * CAM_PIVOT_HEIGHT (0.7 while downed)
//   camera = pivot + right(yaw) * CAM_SHOULDER − dir(yaw, pitch) * CAM_DISTANCE
//   look   = dir(yaw, pitch)
// Collision pulls the camera forward ALONG the aim ray first (keeping the ray
// identical), then toward the pivot when a wall hugs the shoulder. Aiming down
// sights with a magnifying weapon also slides the camera forward along the
// same ray (the sim's crosshair ray and pick() are unchanged), so the hero
// does not fill a third of the zoomed view.
import * as THREE from 'three';
import type { Vec3 } from '../../core/math';
import { clamp, dirFromYawPitch, lerpAngle, rightFromYaw, wrapAngle } from '../../core/math';
import { cameraRig, CAM_DISTANCE, CAM_PIVOT_HEIGHT, CAM_PIVOT_HEIGHT_DOWNED, CAM_SHOULDER } from '../../sim/aim';
import { CameraLeads } from './leads';
import type { PickWorld } from './pick';

export const CAM_UP = CAM_PIVOT_HEIGHT;
export const CAM_RIGHT = CAM_SHOULDER;
export const CAM_BACK = CAM_DISTANCE;
export const PITCH_LIMIT = 1.45;
/** Closest the camera gets to the shoulder when aiming a high-zoom weapon (m). */
export const ADS_BACK_MIN = 1.15;

/** 0..1: how far an ADS zoom factor pulls the camera in (1.1x → 0, ≥ 2.3x → 1). */
export function adsPull(zoom: number): number {
  return clamp((zoom - 1.1) / 1.2, 0, 1);
}

/** Camera distance behind the shoulder while aiming with this zoom factor. */
export function adsBackDistance(zoom: number): number {
  return CAM_BACK + (ADS_BACK_MIN - CAM_BACK) * adsPull(zoom);
}

export interface CameraPose {
  origin: Vec3;
  dir: Vec3;
  /** hits nearer than this along the ray are behind the character */
  nearClip: number;
}

/** Canonical TPS camera pose for a hero standing at `pos` looking (yaw, pitch). */
export function tpsCameraPose(pos: Vec3, yaw: number, pitch: number, downed = false): CameraPose {
  const r = cameraRig(pos, yaw, pitch, downed);
  return { origin: r.origin, dir: r.dir, nearClip: r.nearClip };
}

const pivotHeight = (downed: boolean): number => (downed ? CAM_PIVOT_HEIGHT_DOWNED : CAM_PIVOT_HEIGHT);

export interface CollisionResult {
  /** adjusted camera origin */
  pos: Vec3;
  /** distance behind the shoulder along the aim ray (≤ CAM_BACK) */
  back: number;
  /** right offset actually used (≤ CAM_RIGHT) */
  right: number;
}

/**
 * Resolve camera collision: first slide forward along the aim ray (the
 * crosshair ray is unchanged), and if the shoulder offset itself is inside
 * geometry, reduce the right offset.
 */
export function resolveCameraCollision(
  world: PickWorld,
  pos: Vec3,
  yaw: number,
  pitch: number,
  downed = false,
  pad = 0.3,
  rightMax = CAM_RIGHT,
  side: 1 | -1 = 1,
): CollisionResult {
  const pivot = { x: pos.x, y: pos.y + pivotHeight(downed), z: pos.z };
  const r0 = rightFromYaw(yaw);
  // side −1: over the left shoulder (spectating a hero who hugs a wall on his right)
  const r = side === 1 ? r0 : { x: -r0.x, y: -r0.y, z: -r0.z };
  const d = dirFromYawPitch(yaw, pitch);
  let right = rightMax;
  // camera-only occluders (roof shells, under dock decks) count as well as colliders + terrain
  const sideDist = rightMax > 0 ? world.cameraDistance(pivot, r, rightMax + pad) : Infinity;
  if (Number.isFinite(sideDist)) right = Math.max(0, sideDist - pad);
  const shoulder = { x: pivot.x + r.x * right, y: pivot.y, z: pivot.z + r.z * right };
  const back = { x: -d.x, y: -d.y, z: -d.z };
  let dist = CAM_BACK;
  const hit = world.cameraDistance(shoulder, back, CAM_BACK + pad);
  if (Number.isFinite(hit)) dist = Math.max(0.35, hit - pad);
  return {
    pos: { x: shoulder.x + back.x * dist, y: shoulder.y + back.y * dist, z: shoulder.z + back.z * dist },
    back: dist,
    right: right * side,
  };
}

/** 'first': the local hero's eye (./firstPerson.ts); 'spectateFirst': the spectated hero's eye (V). */
export type CameraMode = 'follow' | 'first' | 'spectate' | 'spectateFirst' | 'orbit' | 'free';

/** Spectating: the boom is pulled in this short (m) → a tight spot, go over the top instead. */
export const SPECTATE_TIGHT = 1.4;
/** Spectating: the over-the-top pitch used in tight spots (looking down). */
export const SPECTATE_OVERHEAD_PITCH = -0.55;

/** Trauma-based screen shake + recoil kick, shared by every mode. */
export class CameraShake {
  private trauma = 0;
  private kickPitch = 0;
  private kickYaw = 0;
  private t = 0;

  add(intensity: number): void {
    this.trauma = clamp(this.trauma + intensity, 0, 1);
  }

  kick(pitch: number, yaw: number): void {
    this.kickPitch = clamp(this.kickPitch + pitch, 0, 0.12);
    this.kickYaw += yaw;
  }

  update(dt: number): void {
    this.t += dt;
    this.trauma = Math.max(0, this.trauma - dt * 1.4);
    const k = Math.exp(-dt * 14);
    this.kickPitch *= k;
    this.kickYaw *= k;
  }

  /** offsets: [pitch, yaw, roll] radians; `scale` 0..1 on the shaking (画面晃动), never on the recoil kick */
  sample(scale = 1): { pitch: number; yaw: number; roll: number } {
    const s = this.trauma * this.trauma * scale;
    const t = this.t;
    return {
      pitch: s * 0.05 * Math.sin(t * 41.3 + 1.1) * Math.cos(t * 23.1) + this.kickPitch,
      yaw: s * 0.05 * Math.sin(t * 37.7 + 2.3) + this.kickYaw,
      roll: s * 0.04 * Math.sin(t * 29.9 + 0.3),
    };
  }
}

const _dir = new THREE.Vector3();
const _look = new THREE.Vector3();

/**
 * Stateful camera rig: smoothing, ADS zoom, spectator follow, free orbit.
 * The renderer feeds it targets each frame.
 */
export class TpsCameraRig {
  readonly camera: THREE.PerspectiveCamera;
  readonly shake = new CameraShake();
  /** landing dip, sprint FOV, dodge lean of the local hero (./leads.ts); at rest otherwise */
  readonly leads = new CameraLeads();
  /** 画面晃动 (settings.cameraMotion): 0..1 on shake, dips, lean and the sprint's wider view */
  motion = 1;
  mode: CameraMode = 'orbit';
  baseFov = 75;
  /** current ADS zoom factor applied to the FOV (1 = none) */
  private zoom = 1;
  private readonly pos = new THREE.Vector3();
  private yaw = 0;
  private pitch = 0;
  private initialised = false;
  private orbitAngle = 0;
  private collisionDist = CAM_BACK;
  /** smoothed ADS back distance (CAM_BACK when not aiming) */
  private adsBack = CAM_BACK;

  constructor(camera: THREE.PerspectiveCamera) {
    this.camera = camera;
  }

  /** Current (unshaken) pose, for pick() and nameplates. */
  pose(): { pos: Vec3; yaw: number; pitch: number } {
    return { pos: { x: this.pos.x, y: this.pos.y, z: this.pos.z }, yaw: this.yaw, pitch: this.pitch };
  }

  /** Hard-set the pose (used for the local hero every frame: no lag on the crosshair ray). */
  setPose(p: Vec3, yaw: number, pitch: number): void {
    this.pos.set(p.x, p.y, p.z);
    this.yaw = yaw;
    this.pitch = pitch;
    this.initialised = true;
  }

  /** Smoothly approach a pose (spectating / orbit). */
  approach(p: Vec3, yaw: number, pitch: number, dt: number, rate = 8): void {
    if (!this.initialised) {
      this.setPose(p, yaw, pitch);
      return;
    }
    const k = 1 - Math.exp(-dt * rate);
    this.pos.x += (p.x - this.pos.x) * k;
    this.pos.y += (p.y - this.pos.y) * k;
    this.pos.z += (p.z - this.pos.z) * k;
    this.yaw = wrapAngle(lerpAngle(this.yaw, yaw, k));
    this.pitch += (pitch - this.pitch) * k;
  }

  /**
   * Follow a hero with the canonical TPS pose (+collision). Collision pulls in
   * instantly and eases back out; `adsZoom` (> 1 while aiming) slides the
   * camera forward along the aim ray.
   */
  follow(
    world: PickWorld | null,
    target: Vec3,
    yaw: number,
    pitch: number,
    dt: number,
    smooth: boolean,
    downed = false,
    adsZoom = 1,
  ): void {
    const p = clamp(pitch, -PITCH_LIMIT, PITCH_LIMIT);
    this.adsBack += (adsBackDistance(adsZoom) - this.adsBack) * (1 - Math.exp(-dt * 12));
    let right = CAM_RIGHT;
    let back = CAM_BACK;
    if (world) {
      const res = resolveCameraCollision(world, target, yaw, p, downed);
      this.collisionDist =
        res.back < this.collisionDist ? res.back : this.collisionDist + (res.back - this.collisionDist) * (1 - Math.exp(-dt * 5));
      right = res.right;
      back = this.collisionDist;
    }
    back = Math.min(back, this.adsBack);
    const d = dirFromYawPitch(yaw, p);
    const r = rightFromYaw(yaw);
    const camPos = {
      x: target.x + r.x * right - d.x * back,
      y: target.y + pivotHeight(downed) - d.y * back,
      z: target.z + r.z * right - d.z * back,
    };
    if (smooth) this.approach(camPos, yaw, p, dt, 14);
    else this.setPose(camPos, yaw, p);
  }

  /**
   * Spectating another hero: over his shoulder, a little from above. The pose is smoothed, but
   * never through geometry: when the boom is cut short (a wall behind him, a gate, a corner) it
   * swings over the top, centred (no shoulder offset); and after smoothing, a wall between him
   * and the camera pulls the camera in front of it.
   */
  spectate(world: PickWorld | null, target: Vec3, yaw: number, pitch: number, dt: number, downed = false): void {
    let p = clamp(pitch * 0.5 - 0.15, -0.95, 0.6);
    let right = CAM_RIGHT;
    let back = CAM_BACK;
    if (world) {
      let res = resolveCameraCollision(world, target, yaw, p, downed);
      // a wall on his right: over the left shoulder instead; boxed in: over the top, centred
      if (res.back < SPECTATE_TIGHT || res.right < CAM_RIGHT * 0.5) {
        const left = resolveCameraCollision(world, target, yaw, p, downed, 0.3, CAM_RIGHT, -1);
        if (-left.right >= CAM_RIGHT * 0.5 && left.back >= Math.max(SPECTATE_TIGHT, res.back)) res = left;
      }
      if (res.back < SPECTATE_TIGHT) {
        const over = resolveCameraCollision(world, target, yaw, SPECTATE_OVERHEAD_PITCH, downed, 0.3, 0);
        if (over.back > res.back) {
          res = over;
          p = SPECTATE_OVERHEAD_PITCH;
        }
      }
      right = res.right;
      back = res.back;
    }
    const d = dirFromYawPitch(yaw, p);
    const r = rightFromYaw(yaw);
    const py = target.y + pivotHeight(downed);
    const camPos = { x: target.x + r.x * right - d.x * back, y: py - d.y * back, z: target.z + r.z * right - d.z * back };
    this.approach(camPos, yaw, p, dt, 8);
    // the smoothed pose lags: never leave it behind a wall
    if (world) {
      const px = this.pos.x - target.x;
      const pyy = this.pos.y - py;
      const pz = this.pos.z - target.z;
      const len = Math.hypot(px, pyy, pz);
      if (len > 1e-3) {
        const dir = { x: px / len, y: pyy / len, z: pz / len };
        const hit = world.cameraDistance({ x: target.x, y: py, z: target.z }, dir, len + 0.3);
        if (Number.isFinite(hit) && hit - 0.3 < len) {
          const k = Math.max(0.35, hit - 0.3);
          this.pos.set(target.x + dir.x * k, py + dir.y * k, target.z + dir.z * k);
        }
      }
    }
    this.collisionDist = Math.min(this.collisionDist, back);
  }

  /** Put the next orbit() behind the current view (the camera pulls straight back from where it looked). */
  orbitFromBehind(): void {
    this.orbitAngle = Math.atan2(Math.cos(this.yaw), Math.sin(this.yaw));
  }

  /**
   * First person: the camera at the hero's eye (`eyeHeight` above the feet),
   * looking (yaw, pitch) — exactly the sim's first-person crosshair ray.
   */
  firstPerson(target: Vec3, eyeHeight: number, yaw: number, pitch: number): void {
    const p = clamp(pitch, -PITCH_LIMIT, PITCH_LIMIT);
    this.setPose({ x: target.x, y: target.y + eyeHeight, z: target.z }, yaw, p);
    // leaving first person: the third-person boom starts from where collision allows
    this.collisionDist = 0.35;
    this.adsBack = CAM_BACK;
  }

  /** 0..1 how far ADS has pulled the camera in (for fading the local hero). */
  get adsBlend(): number {
    return clamp((CAM_BACK - this.adsBack) / (CAM_BACK - ADS_BACK_MIN), 0, 1);
  }

  /**
   * Slow cinematic orbit around a point (before spawn / dead without a spectate target), looking at
   * `lookUp` m above it; `rate` = how fast the pose eases in (the death pull-back is slow).
   */
  orbit(center: Vec3, radius: number, height: number, dt: number, lookUp = 2, rate = 2, world: PickWorld | null = null): void {
    this.orbitAngle += dt * 0.06;
    const px = center.x + Math.cos(this.orbitAngle) * radius;
    const pz = center.z + Math.sin(this.orbitAngle) * radius;
    const py = center.y + height;
    _dir.set(center.x - px, center.y + lookUp - py, center.z - pz).normalize();
    const yaw = Math.atan2(-_dir.x, -_dir.z);
    const pitch = Math.asin(clamp(_dir.y, -1, 1));
    this.approach({ x: px, y: py, z: pz }, yaw, pitch, dt, rate);
    // (close orbits — the death pull-back over your body: never through a wall, a roof or a banner)
    if (world) {
      const cy = center.y + Math.max(0.4, lookUp);
      const vx = this.pos.x - center.x;
      const vy = this.pos.y - cy;
      const vz = this.pos.z - center.z;
      const len = Math.hypot(vx, vy, vz);
      if (len > 1e-3) {
        const d = { x: vx / len, y: vy / len, z: vz / len };
        const hit = world.cameraDistance({ x: center.x, y: cy, z: center.z }, d, len + 0.3);
        if (Number.isFinite(hit) && hit - 0.3 < len) {
          const k = Math.max(0.3, hit - 0.3);
          this.pos.set(center.x + d.x * k, cy + d.y * k, center.z + d.z * k);
        }
      }
    }
  }

  setZoom(target: number, dt: number): void {
    const k = 1 - Math.exp(-dt * 12);
    this.zoom += (target - this.zoom) * k;
  }

  /** Set the zoom as is (already eased by the caller: game/aimFeel.ts). */
  setZoomNow(z: number): void {
    this.zoom = Math.max(1, z);
  }

  get currentZoom(): number {
    return this.zoom;
  }

  /** Write the pose (+shake and leads) into the three.js camera. */
  apply(dt: number): void {
    this.shake.update(dt);
    const m = this.motion;
    const s = this.shake.sample(m);
    const roll = s.roll + this.leads.roll * m;
    const y = this.pos.y - this.leads.dip * m;
    const cam = this.camera;
    cam.position.set(this.pos.x, y, this.pos.z);
    const yaw = this.yaw + s.yaw;
    const pitch = clamp(this.pitch + s.pitch, -1.55, 1.55);
    const d = dirFromYawPitch(yaw, pitch);
    _look.set(this.pos.x + d.x, y + d.y, this.pos.z + d.z);
    cam.up.set(Math.sin(roll) * Math.cos(yaw), Math.cos(roll), -Math.sin(roll) * Math.sin(yaw));
    cam.lookAt(_look);
    const fov = clamp((this.baseFov + this.leads.fov * m) / Math.max(1, this.zoom), 8, 110);
    if (Math.abs(cam.fov - fov) > 1e-3) {
      cam.fov = fov;
      cam.updateProjectionMatrix();
    }
    cam.updateMatrixWorld();
  }
}
