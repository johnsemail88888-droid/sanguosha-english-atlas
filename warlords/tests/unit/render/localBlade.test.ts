// Your blade on the frame you press, and the hit stop (render/localBlade.ts).
import { describe, expect, it } from 'vitest';
import type { ViewEntity } from '../../../src/core/types';
import { VF_DEAD } from '../../../src/core/types';
import { HIT_STOP, HIT_STOP_KNOCK, LocalBlade, bladeTarget } from '../../../src/render/localBlade';
import { BLADE_TIME } from '../../../src/sim/blade';

const e = (id: number, x: number, z: number, p: Partial<ViewEntity> = {}): ViewEntity => ({ id, kind: 'hero', sub: '', x, y: 0, z, yaw: 0, pitch: 0, speed: 0, hp: 1, maxHp: 1, shield: 0, flags: 0, ...p }) as ViewEntity;

describe('the local blade', () => {
  it('swings on the press, once per stroke, and the host’s echo is not drawn again', () => {
    const b = new LocalBlade();
    expect(b.update(1, true, false, true)).toBe(true);
    expect(b.update(1.1, true, false, true)).toBe(false);
    expect(b.confirm()).toBe(true);
    expect(b.confirm()).toBe(false);
    expect(b.update(1 + BLADE_TIME, true, false, true)).toBe(true);
    expect(b.update(9, false, true, false)).toBe(false);
  });

  it('holds the picture 60 ms on a hit, 100 ms on a knock — only for a stroke of this blade', () => {
    expect([HIT_STOP, HIT_STOP_KNOCK]).toEqual([0.06, 0.1]);
    const b = new LocalBlade();
    b.landed(5, true);
    expect(b.stopped(5.01)).toBe(false);
    b.update(6, false, true, true);
    b.landed(6.1, false);
    expect([b.stopped(6.15), b.stopped(6.17)]).toEqual([true, false]);
    b.landed(6.2, true);
    expect([b.stopped(6.29), b.stopped(6.31)]).toEqual([true, false]);
    // the host answers before the blade is there: the picture holds at the contact, not at the wind-up
    b.update(7, false, true, true);
    b.landed(7.01, false);
    expect([b.stopped(7.02), b.stopped(7.05), b.stopped(7.11)]).toEqual([false, true, false]);
  });

  it('strikes at whoever stands in front at arm’s length: not your own men, the dead or a crate', () => {
    const me = e(1, 0, 0);
    expect(bladeTarget(me, 0, [me, e(2, 0, -2)], new Set())).toBe(true);
    expect(bladeTarget(me, 0, [e(2, 0, 2), e(3, 0, -4)], new Set())).toBe(false);
    expect(bladeTarget(me, 0, [e(2, 0, -2)], new Set([2]))).toBe(false);
    expect(bladeTarget(me, 0, [e(2, 0, -2, { flags: VF_DEAD }), e(3, 0, -1, { kind: 'crate' as ViewEntity['kind'] })], new Set())).toBe(false);
  });
});
