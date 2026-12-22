// Combat feedback sounds that must never go missing: every cue is played through the real
// voice pool (throttle groups included), as the live SFX engine does it.
import { beforeEach, describe, expect, it } from 'vitest';
import type { GameEvent, ViewEntity } from '../../../src/core/types';
import { SFX } from '../../../src/audio/catalog';
import type { SfxDef, SfxName } from '../../../src/audio/catalog';
import { CHAIN_MAX, CHAIN_STEP, HitChain } from '../../../src/audio/hitChain';
import { fakeView } from '../../../src/audio/render';
import { EventRouter } from '../../../src/audio/router';
import type { SoundSink } from '../../../src/audio/router';
import type { PlayOpts } from '../../../src/audio/sfx';
import { THROTTLE_RULES, VoicePool } from '../../../src/audio/voices';

/** What SfxEngine.play does with the pool, without the WebAudio part. */
class PoolSink implements SoundSink {
  t = 10;
  readonly pool = new VoicePool(32, THROTTLE_RULES);
  heard: { name: SfxName; o: PlayOpts; at: number }[] = [];
  now(): number {
    return this.t;
  }
  listener() {
    return { x: 0, y: 1.6, z: 0 };
  }
  play(name: SfxName, o: PlayOpts = {}) {
    const d: SfxDef = SFX[name];
    const start = this.t + 0.004 + (o.delay ?? 0);
    const group = o.group ?? (d.groupByVariant ? `${d.group}:${o.variant ?? ''}` : d.group);
    const priority = o.priority ?? d.priority;
    const adm = this.pool.admit(group, priority, start, this.t);
    if (!adm.ok) return null;
    for (const s of adm.steal) this.pool.stop(s, start);
    this.pool.add({ id: this.pool.allocId(), group, priority, start, end: start + 0.6, kill: () => undefined, dispose: () => undefined });
    this.heard.push({ name, o, at: start });
    return { end: start + 0.6, stop: () => undefined };
  }
  loop(): void {}
  music(): void {}
  dipMusic(): void {}
  autoDowned(): void {}
  downedUrgency(): void {}
  named(n: SfxName) {
    return this.heard.filter((h) => h.name === n);
  }
}

const ME = 1;
const FOE = 2;
const pos = { x: 10, y: 1, z: 0 };
const ent = (id: number, kind: ViewEntity['kind'] = 'hero'): ViewEntity => ({
  id, kind, sub: 'guanyu', x: id === ME ? 0 : 10, y: 0, z: 0, yaw: 0, pitch: 0, speed: 0, hp: 400, maxHp: 400, shield: 0, flags: 0,
});
const hit = (o: Partial<Extract<GameEvent, { t: 'hit' }>> = {}): GameEvent => ({ t: 'hit', target: FOE, src: ME, amount: 30, dtype: 'normal', pos, ...o });
const kill = (target = FOE, killer: number | undefined = ME): GameEvent => ({ t: 'death', target, killer, kind: 'hero', heroId: 'guanyu', role: 'rebel' });

let sink: PoolSink;
let router: EventRouter;
const view = fakeView([ent(ME), ent(FOE), ent(3), ent(4), ent(20, 'troop')], ME);

beforeEach(() => {
  sink = new PoolSink();
  router = new EventRouter(sink);
});

describe('no cue is lost next to another', () => {
  it('a headshot kill has both the headshot bell and the kill confirm', () => {
    router.handle([hit({ head: true, full: 90 }), kill()], view);
    expect(sink.named('headshot')).toHaveLength(1);
    expect(sink.named('killConfirm')).toHaveLength(1);
  });

  it('a hit the armor soaked ticks twice: the hit and the dull armor tick', () => {
    router.handle([hit({ soak: 12 })], view);
    expect(sink.named('hitmarker')).toHaveLength(1);
    expect(sink.named('armorTick')).toHaveLength(1);
  });

  it('the reward chime rings with the death gong of the kill that earned it', () => {
    router.handle([kill(), { t: 'reward', who: ME, kind: 'rebelKill', items: ['sha'] }], view);
    expect(sink.named('deathGong')).toHaveLength(1);
    expect(sink.named('reward')).toHaveLength(1);
  });

  it('a hit of your soldier / turret / summon makes no hit tick (the impact at the target stays)', () => {
    router.handle([hit({ squad: true }), hit({ squad: true, head: true, soak: 5 })], view);
    for (const n of ['hitmarker', 'headshot', 'armorTick'] as const) expect(sink.named(n)).toHaveLength(0);
    expect(sink.named('impact').length).toBeGreaterThan(0);
  });
});

describe('shield', () => {
  it('your hit his shield took ticks like glass, not like flesh', () => {
    router.handle([hit({ blocked: 'shield' })], view);
    expect(sink.named('shieldTick')).toHaveLength(1);
    expect(sink.named('hitmarker')).toHaveLength(0);
    expect(sink.named('shieldBreak')).toHaveLength(0);
  });

  it('the hit that breaks it has its own sound, whether or not some of it went through', () => {
    router.handle([hit({ blocked: 'shield', broke: true })], view);
    expect(sink.named('shieldBreak')).toHaveLength(1);
    sink.t += 1;
    router.handle([hit({ broke: true })], view);
    expect(sink.named('shieldBreak')).toHaveLength(2);
    expect(sink.named('hitmarker')).toHaveLength(1);
  });

  it('is yours alone: not a soldier of yours, not someone else', () => {
    router.handle([hit({ blocked: 'shield', broke: true, squad: true }), hit({ blocked: 'shield', broke: true, src: 3 })], view);
    expect(sink.named('shieldBreak')).toHaveLength(0);
    expect(sink.named('shieldTick')).toHaveLength(0);
  });
});

describe('knocks and kills', () => {
  it('downing a hero: a confirm only the shooter hears, on top of the thud', () => {
    router.handle([{ t: 'downed', target: FOE, src: ME }], view);
    expect(sink.named('knockConfirm')).toHaveLength(1);
    expect(sink.named('downed')).toHaveLength(1);
    router.handle([{ t: 'downed', target: 3, src: 4 }, { t: 'downed', target: ME, src: 4 }], view);
    expect(sink.named('knockConfirm')).toHaveLength(1);
  });

  it('two heroes at once (a grenade): both confirms play, one after the other, the second higher', () => {
    router.handle([kill(FOE), kill(3)], view);
    const k = sink.named('killConfirm');
    expect(k).toHaveLength(2);
    expect(k[1].at).toBeGreaterThan(k[0].at + 0.1);
    expect(k[1].o.pitch!).toBeGreaterThan(k[0].o.pitch!);
    expect(k.map((x) => x.o.size)).toEqual([1, 2]);
    router.handle([{ t: 'downed', target: FOE, src: ME }, { t: 'downed', target: 3, src: ME }], view);
    expect(sink.named('knockConfirm')).toHaveLength(2);
  });

  it('a kill that arrives a little later than its hit (online) still confirms', () => {
    router.handle([hit({ head: true, full: 200 })], view);
    sink.t += 0.1;
    router.handle([kill()], view);
    expect(sink.named('killConfirm')).toHaveLength(1);
  });

  it('an assist is a soft bell, no kill confirm', () => {
    router.handle([hit({ amount: 90 }), kill(FOE, 3)], view);
    expect(sink.named('assist')).toHaveLength(1);
    expect(sink.named('killConfirm')).toHaveLength(0);
  });
});

describe('hit ticks', () => {
  const pitches = (): number[] => sink.named('hitmarker').map((h) => h.o.pitch!);

  it('climb while you keep hitting one target, start over after a pause or on another', () => {
    for (let i = 0; i < 4; i++) {
      router.handle([hit()], view);
      sink.t += 0.1;
    }
    const p = pitches();
    for (let i = 1; i < p.length; i++) expect(p[i]).toBeGreaterThan(p[i - 1]);
    router.handle([hit({ target: 3 })], view);
    expect(pitches().at(-1)).toBe(p[0]);
    sink.t += 0.1;
    router.handle([hit({ target: 3 })], view);
    expect(pitches().at(-1)).toBeGreaterThan(p[0]);
    sink.t += 0.9;
    router.handle([hit({ target: 3 })], view);
    expect(pitches().at(-1)).toBe(p[0]);
  });

  it('the pellets of one blast are one step, and the climb ends', () => {
    const c = new HitChain();
    for (let i = 0; i < 8; i++) expect(c.pitch(FOE, 1)).toBe(1);
    expect(c.pitch(FOE, 1.5)).toBeCloseTo(1 + CHAIN_STEP);
    for (let i = 0; i < 100; i++) c.pitch(FOE, 1.6 + i * 0.1);
    expect(c.pitch(FOE, 11.6)).toBeCloseTo(1 + CHAIN_MAX);
  });
});

it('a headshot on you cracks on top of the thud', () => {
  router.handle([hit({ target: ME, src: FOE })], view);
  expect(sink.named('hurtHead')).toHaveLength(0);
  sink.t += 0.3;
  router.handle([hit({ target: ME, src: FOE, head: true })], view);
  expect(sink.named('hurt')).toHaveLength(2);
  expect(sink.named('hurtHead')).toHaveLength(1);
});
