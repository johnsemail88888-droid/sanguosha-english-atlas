// Fire has no name on it: who lit it / called the lightning is his own secret until the end of the match.
// The sim's events carry the hand (credit, recap, rewards); whoever passes them on strips it for everybody
// else (net/eventFilter.ts for players, World.publicEventsSince for brains).
import type { EntityId, GameEvent } from '../../core/types';

/** Whose hand `ev` would give away to the others (undefined: nobody's). */
export function secretHand(ev: GameEvent): EntityId | undefined {
  switch (ev.t) {
    case 'react':
      return ev.src;
    case 'hit':
    case 'downed':
      return ev.cause ? ev.src : undefined;
    case 'death':
      return ev.cause ? ev.killer : undefined;
    default:
      return undefined;
  }
}

const cache = new WeakMap<GameEvent, GameEvent>();

/** `ev` without the hand (the same object when it names nobody; one copy per event). */
export function nameless(ev: GameEvent): GameEvent {
  if (secretHand(ev) === undefined) return ev;
  let out = cache.get(ev);
  if (!out) {
    out = { ...ev };
    delete (out as { src?: EntityId }).src;
    delete (out as { killer?: EntityId }).killer;
    delete (out as { squad?: boolean }).squad;
    cache.set(ev, out);
  }
  return out;
}
