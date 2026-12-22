// Your own shot: picture, flash and sound in the frame you press (render/renderer.ts localFire), before
// the picture of that frame is drawn. And the blade the same way.
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import type { ViewEntity } from '../../../src/core/types';
import { LocalBlade } from '../../../src/render/localBlade';
import { LocalFirePredictor } from '../../../src/render/localFire';
import { GameRenderer } from '../../../src/render/renderer';

const me = { id: 1, kind: 'hero', sub: 'liubei', kingdom: 'shu', x: 0, y: 0, z: 0, yaw: 0, pitch: 0, flags: 0 } as unknown as ViewEntity;
const foe = { ...me, id: 2, z: -1.8 } as ViewEntity;

function stage(mag: number): { log: string[]; frame: (time: number, fire: boolean) => void } {
  const log: string[] = [];
  const self = {
    look: { fire: false, fresh: true, yaw: 0, pitch: 0, ads: false, fp: true },
    fireGate: {}, fireWeapon: {}, bladeSquad: new Set<number>(), bladeKey: false, bladeReady: false, aim: null, time: 0,
    firePredictor: new LocalFirePredictor(),
    blade: new LocalBlade(),
    view: { entities: () => [me, foe] },
    entities: { character: () => ({ onShot: () => log.push('body'), onMelee: () => log.push('swing'), muzzleWorld: () => false }) },
    fp: { active: true, muzzleWorld: (v: THREE.Vector3) => (v.set(0, 1.5, -0.5), true), onShot: () => log.push('gun') },
    pick: () => ({ aimPoint: { x: 0, y: 1, z: -20 } }),
    fx: { muzzleFlash: () => log.push('flash'), tracer: () => log.push('tracer'), slash: () => log.push('arc'), kingdomColor: () => new THREE.Color() },
    rig: { shake: { kick: () => log.push('kick') } },
    fireSubs: new Set([(id: string) => log.push(`sound:${id}`)]),
  };
  Object.setPrototypeOf(self, GameRenderer.prototype);
  const local = { dead: false, downed: false, statuses: [], reloading: 0, activeSlot: 0, squad: [], weapons: [{ id: 'carbine', mag }] };
  const run = (GameRenderer.prototype as unknown as { localFire(dt: number, e: ViewEntity, l: unknown): void }).localFire;
  return {
    log,
    frame: (time, fire) => {
      self.time = time;
      self.look.fire = fire;
      run.call(self, 1 / 60, me, local);
    },
  };
}

describe('your own shot', () => {
  it('flash, tracer, gun and sound come in the very frame of the press', () => {
    const s = stage(30);
    s.frame(1, false);
    expect(s.log).toEqual([]);
    s.frame(1 + 1 / 60, true);
    expect(s.log).toEqual(expect.arrayContaining(['flash', 'tracer', 'gun', 'body', 'kick', 'sound:carbine']));
    expect(s.log.filter((l) => l === 'flash')).toHaveLength(1);
  });

  it('empty with somebody at arm’s length: the arc and its sound in that frame, no flash', () => {
    const s = stage(0);
    s.frame(1, true);
    expect(s.log).toEqual(expect.arrayContaining(['swing', 'gun', 'arc', 'sound:hero_blade']));
    expect(s.log).not.toContain('flash');
  });

  it('the frame reads the controls first and draws last', () => {
    const all = readFileSync('src/render/mountGame.ts', 'utf8');
    const src = all.slice(all.indexOf('const frame = (dt'));
    const order = ['input.sample(r)', 'v.pushInput(f)', 'v.update(dt)', 'r.frame(dt)'].map((s) => src.indexOf(s));
    expect(order.every((x) => x > 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    const r = readFileSync('src/render/renderer.ts', 'utf8');
    expect(r.indexOf('this.localFire(d, localEnt, local)')).toBeLessThan(r.indexOf('this.post.render(d)'));
  });
});
