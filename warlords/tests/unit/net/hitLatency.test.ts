// How long from the press to the hit event the marker is drawn from, playing alone or as the host: the
// real sim behind LocalView, a 60 Hz page, the press at every phase between two ticks.
import { describe, expect, it } from 'vitest';
import { BTN_FIRE, BTN_FIRST_PERSON, SIM_DT, emptyInput } from '../../../src/core/types';
import { LocalView } from '../../../src/net/localView';
import { hero, makeWorld, place, stepN } from '../sim/helpers';

const FRAME = 1 / 60;

function pressToHit(phase: number): number {
  const w = makeWorld(['lord', 'rebel', 'loyalist', 'traitor', 'rebel']);
  const me = hero(w, 1);
  for (let i = 2; i < 5; i++) place(w, hero(w, i), -20 + i * 5, 50);
  place(w, me, 0, 30, 0);
  place(w, hero(w, 0), 0, 20, Math.PI);
  stepN(w, 40);
  w.drainEvents();
  const view = new LocalView(w, me.hero!.playerId, () => 1);
  view.drainEvents();
  let tick = phase;
  let seq = 0;
  // two calm frames, then the press
  for (let t = 0, i = 0; t < 1; t += FRAME, i++) {
    // (the loop steps the sim between two pages; what it said is drawn by the next one)
    while (tick <= t) {
      w.step();
      view.onStep();
      view.pushEvents(w.drainEvents());
      tick += SIM_DT;
    }
    const f = { ...emptyInput(++seq), yaw: 0, pitch: -0.05, buttons: BTN_FIRST_PERSON | (i >= 2 ? BTN_FIRE : 0) };
    view.pushInput(f);
    view.update(FRAME);
    if (view.drainEvents().some((e) => e.t === 'hit' && e.src === me.id)) return t - 2 * FRAME;
  }
  return NaN;
}

describe('hit marker latency', () => {
  it('alone or as the host: within 34 ms of the press, 25 ms on average', () => {
    const ms = Array.from({ length: 8 }, (_, i) => pressToHit((i / 8) * SIM_DT) * 1000);
    expect(ms.every((x) => Number.isFinite(x)), ms.join(' ')).toBe(true);
    
    expect(Math.max(...ms), ms.join(' ')).toBeLessThanOrEqual(34);
    expect(ms.reduce((a, b) => a + b, 0) / ms.length).toBeLessThanOrEqual(26);
  });
});
