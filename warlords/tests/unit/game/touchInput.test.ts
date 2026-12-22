// What the touch overlay adds to the input: free look, held skills with a cancel, a named pickup.
import { describe, expect, it } from 'vitest';
import { BTN_FIRE, BTN_SPRINT } from '../../../src/core/types';
import { FREE_LOOK_YAW, INTERACT_TARGET_FRAMES, InputState, LOOK_RAD_PER_PX } from '../../../src/game/input';

const aim = { aimPoint: { x: 1, y: 2, z: 3 } };

describe('free look (the eye button)', () => {
  it('turns the camera only: the aim, the run and the shots keep their direction', () => {
    const s = new InputState();
    s.yaw = 0.4;
    s.pitch = 0.1;
    s.setTouchMove(0, 1);
    s.setTouchHeld('sprint', true);
    s.setTouchHeld('fire', true);
    s.setFreeLook(true);
    s.addFreeLook(-200, 0);
    s.stepFreeLook(1, false, 1 / 60);
    expect(s.freeYaw).toBeCloseTo(200 * LOOK_RAD_PER_PX, 6);
    const f = s.frame(aim);
    expect([f.yaw, f.pitch, f.moveX, f.moveZ]).toEqual([0.4, 0.1, 0, 1]);
    expect(f.buttons & (BTN_SPRINT | BTN_FIRE)).toBe(BTN_SPRINT | BTN_FIRE);
  });
  it('is limited, and swings back when the finger lifts', () => {
    const s = new InputState();
    s.setFreeLook(true);
    s.addFreeLook(-1e6, 0);
    s.stepFreeLook(1, false, 1 / 60);
    expect(s.freeYaw).toBe(FREE_LOOK_YAW);
    s.setFreeLook(false);
    for (let i = 0; i < 60; i++) s.stepFreeLook(1, false, 1 / 60);
    expect([s.freeYaw, s.freePitch]).toEqual([0, 0]);
  });
  it('ignores drags while off, and ends when input is released', () => {
    const s = new InputState();
    s.addFreeLook(50, 50);
    s.stepFreeLook(1, false, 1 / 60);
    expect(s.freeYaw).toBe(0);
    s.setFreeLook(true);
    s.releaseAll();
    expect(s.freeLook).toBe(false);
  });
});

describe('skill buttons', () => {
  it('an aimed skill previews while held and casts on release', () => {
    const s = new InputState();
    s.setAimSlots(['q']);
    expect(s.touchSkillDown('q')).toBe(true);
    expect(s.aimingSlot()).toBe('q');
    expect(s.frame().actions).toEqual([]);
    s.touchSkillUp('q', false);
    expect(s.frame().actions).toEqual([{ a: 'ability', slot: 'q' }]);
  });
  it('let go on the cancel button: nothing is cast, nothing is refused', () => {
    const s = new InputState();
    s.setAimSlots(['q']);
    s.touchSkillDown('q');
    s.aimBlocked = true;
    s.touchSkillUp('q', true);
    expect(s.aimingSlot()).toBeNull();
    expect(s.aimRefusals).toBe(0);
    expect(s.frame().actions).toEqual([]);
  });
  it('with nothing to cast on the release is refused, and says so', () => {
    const s = new InputState();
    s.setAimSlots(['e']);
    s.touchSkillDown('e');
    s.aimBlocked = true;
    s.touchSkillUp('e', false);
    expect(s.aimRefusals).toBe(1);
    expect(s.frame().actions).toEqual([]);
    // a quick tap after that is judged afresh
    s.touchSkillDown('e');
    s.touchSkillUp('e', false);
    expect(s.frame().actions).toEqual([{ a: 'ability', slot: 'e' }]);
  });
  it('any other skill casts on press; the second of two held ones wins', () => {
    const s = new InputState();
    s.setAimSlots(['q', 'e']);
    expect(s.touchSkillDown('lord')).toBe(false);
    expect(s.frame().actions).toEqual([{ a: 'ability', slot: 'lord' }]);
    s.touchSkillDown('q');
    s.touchSkillDown('e');
    s.touchSkillUp('q', false);
    expect(s.frame().actions).toEqual([]);
    s.touchSkillUp('e', false);
    expect(s.frame().actions).toEqual([{ a: 'ability', slot: 'e' }]);
  });
  it('a key and a button never release each other', () => {
    const s = new InputState();
    s.setAimSlots(['q']);
    s.keyDown('KeyQ');
    s.touchSkillUp('q', false);
    expect(s.aimingSlot()).toBe('q');
    s.keyUp('KeyQ');
    expect(s.frame().actions).toEqual([{ a: 'ability', slot: 'q' }]);
  });
});

describe('pickup row', () => {
  it('names the tapped thing as the crosshair target for a moment, then the real one again', () => {
    const s = new InputState();
    s.interactWith(77);
    const f = s.frame({ ...aim, aimTargetId: 5 });
    expect(f.actions).toEqual([{ a: 'interact' }]);
    expect(f.aimTargetId).toBe(77);
    for (let i = 1; i < INTERACT_TARGET_FRAMES; i++) expect(s.frame({ ...aim, aimTargetId: 5 }).aimTargetId).toBe(77);
    expect(s.frame({ ...aim, aimTargetId: 5 }).aimTargetId).toBe(5);
  });
});
