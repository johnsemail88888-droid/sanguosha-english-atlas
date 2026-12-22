// 明阵营 on the HUD: the score of the two sides, the countdown, and what to do now. Pure logic (unit-tested).
import type { GameEvent, PublicPlayerView, RoleId } from '../../core/types';
import type { MapThing } from '../../core/map';
import { OPEN_GOAL, OPEN_TIME } from '../../sim/openTimes';
import type { Objective, ObjectiveTone } from './objective';

export type Side = 'wu' | 'wei';
/** The lord's side is 吴, the rebels are 魏 (sim/openBattle.ts). */
export const sideOf = (role: RoleId | undefined): Side => (role === 'rebel' ? 'wei' : 'wu');

/** Knock-outs of each side = the falls of the other, whoever or whatever did it. */
export class OpenScore {
  readonly n: Record<Side, number> = { wu: 0, wei: 0 };
  private primed = false;

  /** Joined late: what the players' own knock-outs add up to is the best that is known. */
  prime(players: readonly PublicPlayerView[]): void {
    if (this.primed || !players.length) return;
    this.primed = true;
    for (const p of players) this.n[sideOf(p.role)] += p.kills;
  }

  onEvent(ev: GameEvent): void {
    if (ev.t !== 'death' || ev.kind !== 'hero') return;
    this.primed = true;
    this.n[sideOf(ev.role) === 'wu' ? 'wei' : 'wu']++;
  }
}

export const openLeft = (elapsed: number): number => Math.max(0, Math.ceil(OPEN_TIME - elapsed));
export { OPEN_GOAL };

const o = (key: string, zh: string, en: string, tone: ObjectiveTone = 'calm'): Objective => ({ key, zh, en, tone });

export interface OpenNow {
  elapsed: number;
  hp: number;
  burning: boolean;
  /** standing on a boat that burns / a bridge about to go */
  deck: 'boat' | 'bridge' | null;
  passive: boolean;
}

/** One line at a time: danger first, then what the ground offers. */
export function openObjective(i: OpenNow): Objective {
  if (i.deck === 'boat') return o('deckFire', '船要塌了，跳江！', 'The deck is going: jump!', 'alert');
  if (i.deck === 'bridge') return o('bridge', '绳子断了，快跑！', 'A rope has gone: run!', 'alert');
  if (i.burning) return o('burning', '着火了：翻滚或下水', 'On fire: roll, or get into the water', 'alert');
  if (i.passive) return o('practice', '随便试：灯笼、油坛、战鼓、索桥', 'Try anything: lanterns, oil, the drum, the bridge');
  if (i.elapsed < 25) return o('first', '打灯笼能点着草和船', 'Shoot a lantern: grass and boats burn', 'go');
  if (i.elapsed < 60) return o('wind', '祭坛擂鼓能转风向', 'Drum at the altar to turn the wind', 'go');
  if (openLeft(i.elapsed) <= 30) return o('last', '最后三十秒，压上去！', 'Last thirty seconds: push!', 'alert');
  return o('hold', '把对岸的人打下水', 'Drive them off the far bank');
}

/** The thing whose deck these feet are on. */
export function deckUnder(things: readonly MapThing[], p: { x: number; y: number; z: number }): MapThing | null {
  for (const t of things) {
    if (t.type !== 'boat' && t.type !== 'strawBoat' && t.type !== 'ropeBridge') continue;
    if (p.y < t.y - 0.6 || p.y > t.y + 2.6) continue;
    const dx = p.x - t.x;
    const dz = p.z - t.z;
    const c = Math.cos(t.rot);
    const s = Math.sin(t.rot);
    if (Math.abs(dx * c - dz * s) <= t.sx / 2 + 0.2 && Math.abs(dx * s + dz * c) <= t.sz / 2 + 0.2) return t;
  }
  return null;
}

