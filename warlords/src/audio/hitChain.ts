// The hit tick climbs while you keep hitting one target: you hear a kill coming. Pure logic.
import type { EntityId } from '../core/types';

/** A pause longer than this (s), or another target, starts the climb over. */
export const CHAIN_WINDOW = 0.8;
/** Pitch per hit: about half a semitone … */
export const CHAIN_STEP = 0.03;
/** … up to a fourth above the first tick. */
export const CHAIN_MAX = 0.33;
/** Pellets of one blast (or hits that arrive bunched) are one step (s). */
const SAME_BLAST = 0.03;

export class HitChain {
  private target: EntityId | null = null;
  private n = 0;
  private at = -Infinity;
  private stepAt = -Infinity;

  /** Pitch multiplier of the tick for a hit on `target` at `now` (s). */
  pitch(target: EntityId, now: number): number {
    if (target !== this.target || now - this.at > CHAIN_WINDOW) {
      this.n = 0;
      this.stepAt = now;
    } else if (now - this.stepAt >= SAME_BLAST) {
      this.n++;
      this.stepAt = now;
    }
    this.target = target;
    this.at = now;
    return 1 + Math.min(CHAIN_MAX, this.n * CHAIN_STEP);
  }

  reset(): void {
    this.target = null;
    this.n = 0;
    this.at = this.stepAt = -Infinity;
  }
}
