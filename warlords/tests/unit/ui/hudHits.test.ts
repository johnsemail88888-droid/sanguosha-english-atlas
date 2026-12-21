// The HUD's event loop (Hud.onEvents) without a DOM: which feedback a hit of yours, your
// soldier's hit and a hit on you reach. The widgets are recording stand-ins.
import { describe, expect, it } from 'vitest';
import type { GameEvent } from '../../../src/core/types';
import { HitFeel } from '../../../src/ui/hud/hitFeel';
import { Hud } from '../../../src/ui/hud/hud';

const ME = 1;
const FOE = 2;
const pos = { x: 10, y: 1, z: 0 };
const hit = (o: Partial<Extract<GameEvent, { t: 'hit' }>> = {}): GameEvent => ({ t: 'hit', target: FOE, src: ME, amount: 30, dtype: 'normal', pos, ...o });

function rig() {
  const marks: string[] = [];
  const numbers: { kind: string; mine: boolean }[] = [];
  const ents = [ME, FOE].map((id) => ({ id, kind: 'hero', sub: 'guanyu', x: id === ME ? 0 : 10, y: 0, z: 0, yaw: 0, hp: 400, maxHp: 400, flags: 0 }));
  const self = Object.create(Hud.prototype) as Record<string, unknown>;
  Object.assign(self, {
    view: { localId: () => ME, local: () => null, elapsed: () => 1, players: () => [], get: (id: number) => ents.find((e) => e.id === id) },
    handle: { onLocalFire: () => undefined },
    causes: { ingest: () => undefined, causeOf: () => null, forget: () => undefined },
    castTracker: { push: () => [] },
    selfCc: { ingest: () => undefined },
    damageLog: { add: () => undefined },
    hitMark: { hit: (k: string) => marks.push(k) },
    dmg: { hit: (_t: number, _a: number, kind: string, _w: unknown, _n: number, mine: boolean) => numbers.push({ kind, mine }), spawn: (_s: string, kind: string) => numbers.push({ kind, mine: true }) },
    dmgDir: { add: () => undefined },
  });
  const w = self as unknown as { view: never; hitMark: never; dmg: never; dmgDir: never };
  self.feel = new HitFeel({ view: () => w.view, mark: w.hitMark, numbers: w.dmg, arcs: w.dmgDir, words: { show: () => undefined }, stamp: { show: () => undefined, note: () => undefined } });
  return { marks, numbers, run: (evs: GameEvent[]) => (self as unknown as { onEvents(e: GameEvent[]): void }).onEvents(evs) };
}

describe('Hud.onEvents: hits', () => {
  it('your own hit marks the crosshair and shows a full number', () => {
    const r = rig();
    r.run([hit()]);
    expect(r.marks).toEqual(['hit']);
    expect(r.numbers).toEqual([{ kind: 'normal', mine: true }]);
  });

  it("your soldier's hit leaves your crosshair alone and shows only the small squad number", () => {
    const r = rig();
    r.run([hit({ squad: true, head: true })]);
    expect(r.marks).toEqual([]);
    expect(r.numbers).toEqual([{ kind: 'squad', mine: false }]);
  });
});
