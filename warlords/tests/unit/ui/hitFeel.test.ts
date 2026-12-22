// Combat feel on the HUD: what each event brings up (ui/hud/hitFeel.ts), marker priority
// (aim.ts), damage arcs, the words beside the crosshair and the 斩 stamp (combat.ts) and
// reduced motion. No DOM in this environment: a tiny fake holds the parts the widgets touch.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { GameEvent, ViewEntity } from '../../../src/core/types';
import { settings } from '../../../src/game/settings';
import type { ViewSource } from '../../../src/render/view';
import { markerHolds } from '../../../src/ui/hud/aim';
import { ARC_MERGE, CrossWords, DamageDirection, KillStamp, arcScale, type ArcHit } from '../../../src/ui/hud/combat';
import { HitFeel, markerOf, momentLine } from '../../../src/ui/hud/hitFeel';
import { calmFrames } from '../../../src/ui/hud/motion';

const ME = 1;
const FOE = 2;
const pos = { x: 10, y: 1, z: 0 };
const ent = (id: number, kind: ViewEntity['kind'] = 'hero', sub = 'guanyu'): ViewEntity => ({
  id, kind, sub, x: id * 5, y: 0, z: 0, yaw: 0, pitch: 0, speed: 0, hp: 400, maxHp: 400, shield: 0, flags: 0,
});
const hit = (o: Partial<Extract<GameEvent, { t: 'hit' }>> = {}): GameEvent => ({ t: 'hit', target: FOE, src: ME, amount: 30, dtype: 'normal', pos, ...o });
const kill = (target: number, killer = ME, kind: 'hero' | 'troop' = 'hero'): GameEvent => ({ t: 'death', target, killer, kind, heroId: kind === 'hero' ? 'zhangfei' : undefined, role: kind === 'hero' ? 'rebel' : undefined });

function rig() {
  const ents = new Map([ent(ME), ent(FOE), ent(3, 'hero', 'zhangfei'), ent(20, 'troop', 'x')].map((e) => [e.id, e]));
  const clock = { t: 100 };
  const out = {
    marks: [] as string[],
    numbers: [] as [number, string, boolean][],
    words: [] as string[],
    said: [] as string[],
    arcs: [] as ArcHit[],
    stamps: [] as { text: string; line: string; tier: number }[],
    notes: [] as string[],
  };
  const view = { elapsed: () => clock.t, players: () => [], get: (id: number) => ents.get(id) } as unknown as ViewSource;
  const feel = new HitFeel({
    view: () => view,
    mark: { hit: (k) => out.marks.push(k) },
    numbers: { hit: (_t, n, k, _w, _now, mine) => out.numbers.push([n, k, !!mine]), spawn: (s, k) => out.said.push(`${k}:${s}`) },
    arcs: { add: (_s, _now, h) => out.arcs.push(h!) },
    words: { show: (k) => out.words.push(k) },
    stamp: { show: (text, _h, line, tier) => out.stamps.push({ text, line, tier }), note: (s) => out.notes.push(s) },
  });
  return { ...out, clock, run: (...evs: GameEvent[]) => evs.forEach((e) => feel.onEvent(e, ME, clock.t)) };
}

let lang: 'zh' | 'en';
beforeAll(() => {
  lang = settings.get().lang;
  settings.update({ lang: 'zh' });
});
afterAll(() => {
  settings.update({ lang });
});

describe('hits you deal', () => {
  it('one marker each: plain, head, shield, the one that broke it', () => {
    expect(markerOf({ amount: 30 })).toBe('hit');
    expect(markerOf({ amount: 30, head: true })).toBe('head');
    expect(markerOf({ amount: 30, blocked: 'shield' })).toBe('shield');
    expect(markerOf({ amount: 30, blocked: 'shield', broke: true })).toBe('break');
    expect(markerOf({ amount: 30, broke: true, head: true })).toBe('break');
    expect(markerOf({ amount: 0, blocked: 'dodge' })).toBeNull();
    expect(markerOf({ amount: 0, blocked: 'invuln' })).toBeNull();
  });

  it('into a shield: a cyan number that adds up (not a word per round); breaking it says 破盾', () => {
    const r = rig();
    r.run(hit({ blocked: 'shield' }), hit({ blocked: 'shield', broke: true }));
    expect(r.numbers).toEqual([[30, 'shield', true], [30, 'shield', true]]);
    expect(r.said).toEqual([]);
    expect(r.marks).toEqual(['shield', 'break']);
    expect(r.words).toEqual(['break']);
  });

  it('dodged / immune: the grey word over the target, no X', () => {
    const r = rig();
    r.run(hit({ amount: 0, blocked: 'dodge' }), hit({ amount: 0, blocked: 'invuln' }));
    expect(r.numbers).toEqual([[0, 'dodge', true]]);
    expect(r.said).toEqual(['blocked:免疫']);
    expect(r.marks).toEqual([]);
  });

  it('by your squad: a small number only; what it cannot hurt is one small word per volley', () => {
    const r = rig();
    r.run(hit({ squad: true }), hit({ squad: true, blocked: 'shield', broke: true }));
    expect(r.numbers).toEqual([[30, 'squad', false], [30, 'squad', false]]);
    for (let i = 0; i < 5; i++) r.run(hit({ squad: true, amount: 0, blocked: 'armor' }));
    expect(r.said).toEqual(['squad:格挡']);
    expect(r.marks).toEqual([]);
    expect(r.words).toEqual([]);
  });
});

describe('knocks and kills', () => {
  it('a hero: X and stamp, the streak named and growing; the death may come later than the hit', () => {
    const r = rig();
    r.run(hit());
    r.clock.t += 0.1;
    r.run({ t: 'downed', target: FOE, src: ME }, kill(FOE));
    r.clock.t += 5;
    r.run(kill(3));
    expect(r.marks).toEqual(['hit', 'down', 'kill', 'kill']);
    expect(r.stamps.map((s) => [s.line, s.tier])).toEqual([['首杀', 1], ['双杀', 2]]);
    expect(r.stamps[0].text).toMatch(/^击杀 张飞（.+）$/);
  });

  it('felled by your soldier: the stamp, but no X on whatever you are aiming at', () => {
    const r = rig();
    r.run(hit({ squad: true }), { t: 'downed', target: FOE, src: ME }, kill(FOE), hit({ target: 20, squad: true }), kill(20, ME, 'troop'));
    expect(r.marks).toEqual([]);
    expect(r.stamps).toHaveLength(1);
  });

  it('a soldier or wild unit you felled yourself: a small X, no stamp', () => {
    const r = rig();
    r.run(hit({ target: 20 }), kill(20, ME, 'troop'), kill(20, 3, 'troop'));
    expect(r.marks).toEqual(['hit', 'unit']);
    expect(r.stamps).toEqual([]);
  });

  it('an assist is a note, no stamp and no X; other people’s kills are nothing', () => {
    const r = rig();
    r.run(hit({ amount: 90 }), kill(FOE, 3), kill(3, 4));
    expect(r.notes).toEqual(['助攻 张飞']);
    expect(r.stamps).toEqual([]);
    expect(r.marks).toEqual(['hit']);
  });

  it('the line is bilingual', () => {
    const m = { kind: 'kill', victim: 2, streak: 5, first: false, revenge: true, ended: true, squad: false } as const;
    expect(momentLine(m)).toBe('无双 · 复仇');
    settings.update({ lang: 'en' });
    expect(momentLine(m)).toBe('Unstoppable · Revenge');
    settings.update({ lang: 'zh' });
    expect(momentLine(null)).toBe('');
  });

  it('a lesser marker never wipes a kill, knock or break that just showed; a greater one always shows', () => {
    expect(markerHolds('kill', 0.1, 'hit')).toBe(true);
    expect(markerHolds('kill', 0.5, 'hit')).toBe(false);
    expect(markerHolds('down', 0.1, 'kill')).toBe(false);
    expect(markerHolds('break', 0.05, 'shield')).toBe(true);
    expect(markerHolds('kill', 0.05, 'kill')).toBe(false);
    expect(markerHolds('hit', 0, 'hit')).toBe(false);
  });
});

describe('hits on you', () => {
  it('an arc that knows how hard, how healthy you are and whether it was your head', () => {
    const r = rig();
    r.run(hit({ target: ME, src: FOE, amount: 80, head: true }));
    expect(r.arcs).toEqual([{ from: FOE, amount: 80, maxHp: 400, head: true }]);
    expect(r.words).toEqual([]);
  });

  it('your dodge or armor stopping a shot says so; the circle and your own blasts do not', () => {
    const r = rig();
    r.run(
      hit({ target: ME, src: FOE, amount: 0, blocked: 'dodge' }),
      hit({ target: ME, src: FOE, amount: 0, blocked: 'armor' }),
      hit({ target: ME, src: ME, amount: 0, blocked: 'dodge' }),
      hit({ target: ME, src: undefined, amount: 4, dtype: 'zone' }),
    );
    expect(r.words).toEqual(['dodge', 'armor']);
    expect(r.arcs).toEqual([]);
    expect(r.marks).toEqual([]);
  });

  it('arc thickness: grows with the share of your health, within bounds', () => {
    expect(arcScale(1, 400)).toBeCloseTo(0.61);
    expect(arcScale(40, 400)).toBeCloseTo(1);
    expect(arcScale(80, 400)).toBeGreaterThan(arcScale(40, 400));
    expect(arcScale(80, 800)).toBeLessThan(arcScale(80, 400));
    expect(arcScale(9999, 400)).toBe(2);
    expect(Number.isFinite(arcScale(50, 0))).toBe(true);
  });
});

describe('reduced motion', () => {
  it('keeps the fade and drops the movement', () => {
    const f = calmFrames([
      { opacity: 0, transform: 'scale(2)' },
      { opacity: 1, transform: 'scale(1)', offset: 0.2 },
      { opacity: 1, transform: 'scale(1)', offset: 0.8 },
      { opacity: 0, transform: 'scale(0.9)' },
    ]);
    expect(f.map((x) => x.transform)).toEqual(['scale(1)', 'scale(1)', 'scale(1)', 'scale(1)']);
    expect(f.map((x) => x.opacity)).toEqual([0, 1, 1, 0]);
    expect(calmFrames([{ opacity: 1 }, { opacity: 0 }])).toEqual([{ opacity: 1 }, { opacity: 0 }]);
  });
});

// ── widgets on a fake DOM ────────────────────────────────────────────────────

class FakeEl {
  readonly childNodes: FakeEl[] = [];
  readonly dataset: Record<string, string> = {};
  readonly props: Record<string, string> = {};
  readonly style = { setProperty: (k: string, v: string) => void (this.props[k] = v) };
  className = '';
  textContent = '';
  constructor(readonly tagName: string) {}
  get classList() {
    const list = (): string[] => this.className.split(/\s+/).filter(Boolean);
    return {
      contains: (c: string) => list().includes(c),
      toggle: (c: string, on: boolean) => void (this.className = on ? [...list(), c].join(' ') : list().filter((x) => x !== c).join(' ')),
    };
  }
  appendChild(c: FakeEl): FakeEl {
    this.childNodes.push(c);
    return c;
  }
  replaceChildren(): void {}
  setAttribute(): void {}
  addEventListener(): void {}
}

describe('widgets', () => {
  const g = globalThis as unknown as Record<string, unknown>;
  const saved = { document: g.document, Node: g.Node };
  beforeAll(() => {
    g.Node = FakeEl;
    g.document = { createElement: (tag: string) => new FakeEl(tag), createTextNode: (s: string) => Object.assign(new FakeEl('#text'), { textContent: s }) };
  });
  afterAll(() => {
    Object.assign(g, saved);
  });
  const root = (w: { el: HTMLElement }): FakeEl => w.el as unknown as FakeEl;
  const child = (e: FakeEl, cls: string): FakeEl => e.childNodes.find((c) => c.classList.contains(cls))!;

  it('damage arcs: one shooter keeps one arc and thickens it, others get their own', () => {
    const d = new DamageDirection();
    const arcs = root(d).childNodes;
    const by = (from: number, amount: number, head = false): ArcHit => ({ from, amount, maxHp: 400, head });
    d.add(pos, 1, by(2, 20));
    expect(arcs[0].props['--arc']).toBe('0.80');
    d.add(pos, 1.1, by(2, 20, true));
    expect(arcs[0].props['--arc']).toBe('1.00');
    expect(arcs[0].classList.contains('head')).toBe(true);
    d.add(pos, 1.2, by(3, 100));
    expect(arcs[1].props['--arc']).toBe('1.60');
    // after a pause the same shooter starts thin again, in his arc while it still shows
    d.add(pos, 1.1 + ARC_MERGE + 0.1, by(2, 20));
    expect(arcs[0].props['--arc']).toBe('0.80');
    expect(arcs[0].classList.contains('head')).toBe(false);
    expect(arcs[2].props['--arc']).toBeUndefined();
  });

  it('kill stamp: the line under the name; an assist alone is only words, during a kill it joins the stamp', () => {
    const s = new KillStamp();
    const el = root(s);
    const [label, line] = [child(el, 'lbl'), child(el, 'ks-line')];
    s.show('击杀 张飞', undefined, '双杀', 2, 10);
    expect([label.textContent, line.textContent, line.dataset.tier]).toEqual(['击杀 张飞', '双杀', '2']);
    expect(s.up(10.5)).toBe(true);
    s.note('助攻 关羽', 10.5);
    expect([label.textContent, line.textContent]).toEqual(['击杀 张飞', '双杀 · 助攻 关羽']);
    expect(el.classList.contains('assist')).toBe(false);
    // long after: the words alone
    s.note('助攻 关羽', 20);
    expect([label.textContent, line.textContent, el.classList.contains('assist'), s.up(20.1)]).toEqual(['助攻 关羽', '', true, false]);
    // a kill right after it keeps the assist readable
    s.show('击杀 张飞', undefined, '', 1, 20.5);
    expect([label.textContent, line.textContent, el.classList.contains('assist')]).toEqual(['击杀 张飞', '助攻 关羽', false]);
    s.show('击杀 曹操', undefined, '', 1, 40);
    expect([line.textContent, el.classList.contains('lined')]).toEqual(['', false]);
  });

  it('words: yours to the right, theirs to the left, a burst of dodges is one word', () => {
    const w = new CrossWords();
    const [out, inn] = root(w).childNodes;
    w.show('break', 1);
    w.show('dodge', 1);
    expect([out.textContent, inn.textContent]).toEqual(['破盾', '闪！']);
    inn.textContent = '';
    w.show('dodge', 1.1);
    expect(inn.textContent).toBe('');
    w.show('dodge', 1.5);
    expect(inn.textContent).toBe('闪！');
  });
});
