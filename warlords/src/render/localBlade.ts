// Your own blade on the frame you press (the host's rule, sim/blade.ts, run on what you see), and the
// hit stop when it lands: only for the blade, only on your own screen. Pure (tests/unit/render/localBlade.test.ts).
import { BLADE_TIME, bladeReaches } from '../sim/blade';
import type { EntityId, ViewEntity } from '../core/types';
import { VF_DEAD } from '../core/types';
import { STROKE_HIT } from './anim/glbAnimator';

/** a stroke the host never confirmed is forgotten after this long (s) */
const TTL = 0.7;
/** hit stop: the picture holds this long (s) when the blade lands / puts a man down */
export const HIT_STOP = 0.06;
export const HIT_STOP_KNOCK = 0.1;

/** Would the trigger strike right now? Somebody who is not yours, in front, at arm's length. */
export function bladeTarget(me: Pick<ViewEntity, 'id' | 'x' | 'y' | 'z'>, yaw: number, ents: readonly ViewEntity[], squad: ReadonlySet<EntityId>): boolean {
  for (const e of ents) {
    if (e.id === me.id || (e.kind !== 'hero' && e.kind !== 'troop' && e.kind !== 'npc') || e.flags & VF_DEAD || squad.has(e.id)) continue;
    if (bladeReaches(me, yaw, { x: e.x, y: e.y, z: e.z, r: e.radius ?? 0.4 })) return true;
  }
  return false;
}

export class LocalBlade {
  private until = -1;
  private readonly pending: number[] = [];
  /** the picture holds from … until (from the contact of the stroke, not from its first frame) */
  private stopFrom = -1;
  private stopUntil = -1;
  private struckAt = -99;

  /** `auto`: the trigger is held on an empty magazine with somebody in reach. `key`: the blade key went down. */
  update(time: number, auto: boolean, key: boolean, can: boolean): boolean {
    while (this.pending.length > 0 && time - this.pending[0] > TTL) this.pending.shift();
    if (!can || !(auto || key) || time + 1e-9 < this.until) return false;
    this.until = time + BLADE_TIME;
    this.pending.push(time);
    this.struckAt = time;
    return true;
  }

  /** The host's 'melee' of your own hero: true when it was already drawn. */
  confirm(): boolean {
    return this.pending.shift() !== undefined;
  }

  /** Your blade landed. */
  landed(time: number, knock: boolean): void {
    // (武圣 and the like cut too: only a stroke of this blade stops the picture)
    if (time - this.struckAt > BLADE_TIME + 0.4) return;
    if (time >= this.stopUntil) this.stopFrom = Math.max(time, this.struckAt + STROKE_HIT);
    this.stopUntil = Math.max(this.stopUntil, this.stopFrom + (knock ? HIT_STOP_KNOCK : HIT_STOP));
  }

  stopped(time: number): boolean {
    return time >= this.stopFrom && time < this.stopUntil;
  }
}
