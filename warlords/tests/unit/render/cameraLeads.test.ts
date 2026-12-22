// Landing dip, sprint FOV, dodge lean and the 画面晃动 slider (render/camera/leads.ts, tpsCamera.ts).
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS, defaultCameraMotion, deviceHints } from '../../../src/game/settings';
import { CameraLeads, DODGE_ROLL, SPRINT_FOV, dipCurve, landingDip, type LeadInput } from '../../../src/render/camera/leads';
import { TpsCameraRig } from '../../../src/render/camera/tpsCamera';

const DT = 1 / 60;
const at = (p: Partial<LeadInput> = {}): LeadInput => ({ id: 1, x: 0, y: 0, z: 0, yaw: 0, airborne: false, sprinting: false, dodging: false, ...p });

/** falls from `h` m, then stands: the dips of every frame after touching down */
function land(h: number): number[] {
  const l = new CameraLeads();
  let y = h;
  let v = 0;
  l.update(DT, at({ y, airborne: true }));
  while (y > 0) {
    v += 20 * DT;
    y = Math.max(0, y - v * DT);
    l.update(DT, at({ y, airborne: y > 0 }));
  }
  const out = [l.dip];
  for (let i = 0; i < 20; i++) {
    l.update(DT, at());
    out.push(l.dip);
  }
  return out;
}

describe('camera leads', () => {
  it('a landing dips 2–6 cm: 60 ms down, 180 ms back, deeper from higher up', () => {
    const jump = Math.max(...land(1.1));
    const roof = Math.max(...land(6));
    expect(jump).toBeGreaterThan(0.02);
    expect(jump).toBeLessThan(0.04);
    expect(roof).toBeGreaterThan(0.05);
    expect(roof).toBeLessThanOrEqual(0.06);
    expect(landingDip(2)).toBe(0);
    expect(land(1.1).at(-1)).toBe(0);
    expect([dipCurve(0.06), dipCurve(0.24)]).toEqual([1, 0]);
    // the frame he touches down it has begun
    expect(land(1.1)[0]).toBeGreaterThan(0);
  });

  it('a sprint opens the view 5° within 0.2 s and closes it as fast', () => {
    const l = new CameraLeads();
    for (let t = 0; t < 0.2; t += DT) l.update(DT, at({ sprinting: true }));
    expect(l.fov).toBeCloseTo(SPRINT_FOV, 1);
    for (let t = 0; t < 0.21; t += DT) l.update(DT, at());
    expect(l.fov).toBe(0);
  });

  it('a dodge leans 3° to its side; the other way to the left, a little straight on', () => {
    const lean = (dx: number, dz: number): number => {
      const l = new CameraLeads();
      l.update(DT, at());
      for (let i = 1; i <= 12; i++) l.update(DT, at({ x: dx * i, z: dz * i, dodging: true }));
      return l.roll;
    };
    expect(lean(0.2, 0)).toBeCloseTo(DODGE_ROLL, 2);
    expect(lean(-0.2, 0)).toBeCloseTo(-DODGE_ROLL, 2);
    expect(Math.abs(lean(0, -0.2))).toBeLessThan(DODGE_ROLL * 0.4);
  });

  it('never moves the middle of the picture off the aim ray by more than the dip, and 0 % is still', () => {
    const rig = new TpsCameraRig(new THREE.PerspectiveCamera(75, 1.6));
    rig.setPose({ x: 1, y: 2, z: 3 }, 0.7, -0.2);
    rig.apply(0);
    const dir = rig.camera.getWorldDirection(new THREE.Vector3());
    rig.leads.dip = 0.05;
    rig.leads.roll = DODGE_ROLL;
    rig.leads.fov = 5;
    rig.apply(0);
    expect(rig.camera.getWorldDirection(new THREE.Vector3()).distanceTo(dir)).toBeLessThan(1e-6);
    expect(rig.camera.position.y).toBeCloseTo(1.95, 6);
    expect(rig.camera.fov).toBe(80);
    expect(rig.pose().pos.y).toBe(2);
    rig.motion = 0;
    rig.shake.add(1);
    rig.apply(0.016);
    expect(rig.camera.position.y).toBe(2);
    expect(rig.camera.fov).toBe(75);
    expect(rig.camera.getWorldDirection(new THREE.Vector3()).distanceTo(dir)).toBeLessThan(1e-6);
  });

  it('the slider starts at 100 % with a mouse, 60 % on a phone, 0 when the system asks for calm', () => {
    expect(DEFAULT_SETTINGS.cameraMotion).toBe(1);
    expect(defaultCameraMotion({ coarse: false, minSide: 1080 })).toBe(1);
    expect(defaultCameraMotion({ coarse: true, minSide: 390 })).toBe(0.6);
    const hints = deviceHints({ matchMedia: (q) => ({ matches: q.includes('reduced-motion') }) });
    expect(defaultCameraMotion(hints)).toBe(0);
  });
});
