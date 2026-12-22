// Host side of the input stream: every tick has its frame number, late frames are stood in
// for, nothing pressed is lost or played twice, and the lead follows the link.
import { describe, expect, it } from 'vitest';
import { Rng } from '../../../src/core/rng';
import { BTN_FIRE, emptyInput, type InputAction, type InputFrame } from '../../../src/core/types';
import { InputPlayout, MAX_LEAD, MAX_QUEUED_FRAMES } from '../../../src/net/inputPlayout';

const frame = (seq: number, extra: Partial<InputFrame> = {}): InputFrame => ({ ...emptyInput(seq), moveZ: 1, ...extra });
const jump: InputAction = { a: 'jump' };
const dodge: InputAction = { a: 'dodge' };

/** A playout with frames 1…n played in step, one tick of lead. */
function started(n = 10): InputPlayout {
  const p = new InputPlayout();
  for (let s = 1; s <= n; s++) {
    p.push(frame(s));
    p.next();
  }
  return p;
}

describe('slots', () => {
  it('plays one frame a tick, in order, and acknowledges it', () => {
    const p = new InputPlayout();
    for (let s = 1; s <= 5; s++) p.push(frame(s));
    // what piled up before the start is history: it starts with the newest
    expect(p.next().apply?.seq).toBe(5);
    expect(p.ack).toBe(5);
    p.push(frame(7));
    p.push(frame(6));
    expect([p.next().apply?.seq, p.next().apply?.seq]).toEqual([6, 7]);
    expect(p.ack).toBe(7);
  });

  it('a late frame costs no extra step: its slot counts as played, its key press comes with the next frame', () => {
    const p = started(10);
    expect(p.next().apply).toBeNull(); // 11 is late: the sim goes on with 10
    expect(p.ack).toBe(11);
    expect(p.gaps).toBe(1); // …and the guest is told what is missing
    p.push(frame(11, { actions: [jump] }));
    p.push(frame(12));
    const f = p.next().apply!;
    expect(f.seq).toBe(12);
    expect(f.actions).toEqual([jump]);
    expect(p.ack).toBe(12);
    expect(p.gaps).toBe(0);
    expect(p.stats).toMatchObject({ stoodIn: 1, late: 1 });
  });

  it('a late frame with nothing newer stands in itself (the newest word of the guest)', () => {
    const p = started(10);
    p.next(); // slot 11
    p.push(frame(11, { moveX: -1 }));
    const f = p.next().apply!; // slot 12, not here
    expect(f.moveX).toBe(-1);
    expect(p.ack).toBe(12);
    p.push(frame(12, { moveX: -1 }));
    p.push(frame(13));
    expect(p.next().apply?.seq).toBe(13);
  });

  it('actions of a lost frame are played once, whichever way they come', () => {
    const p = started(10);
    // 11 is lost; 12 and 13 both carry its press
    p.push(frame(12), [{ seq: 11, actions: [dodge] }]);
    p.push(frame(13), [{ seq: 11, actions: [dodge] }]);
    const got: InputAction[] = [];
    for (let i = 0; i < 4; i++) got.push(...(p.next().apply?.actions ?? []));
    p.push(frame(11, { actions: [dodge] })); // it turns up after all
    p.push(frame(15));
    got.push(...(p.next().apply?.actions ?? []));
    expect(got).toEqual([dodge]);
  });

  it('reports a rescued press as open until the frame that brought it is played', () => {
    const p = started(10);
    p.push(frame(12), [{ seq: 11, actions: [dodge] }]);
    p.next(); // slot 11
    expect(p.gaps & 1).toBe(1);
    expect(p.next().apply?.actions).toEqual([dodge]);
    expect(p.gaps).toBe(0);
  });

  it('duplicates change nothing', () => {
    const p = started(10);
    p.push(frame(11, { actions: [jump] }));
    p.push(frame(11, { actions: [jump] }));
    expect(p.queued).toBe(1);
    expect(p.next().apply?.actions).toEqual([jump]);
    p.push(frame(11, { actions: [jump] }));
    p.push(frame(12));
    expect(p.next().apply?.actions).toEqual([]);
  });

  it('the queue is bounded, and the actions of folded frames survive', () => {
    const p = started(10);
    p.push(frame(11, { actions: [jump] }));
    for (let s = 12; s <= 30; s++) p.push(frame(s));
    expect(p.queued).toBeLessThanOrEqual(MAX_QUEUED_FRAMES);
    const f = p.next().apply!;
    expect(f.actions).toEqual([jump]);
    expect(p.ack).toBeGreaterThanOrEqual(30 - MAX_QUEUED_FRAMES);
  });
});

describe('the fire button', () => {
  it('a click within late frames still fires, where it was aimed', () => {
    const p = started(10);
    p.next();
    p.push(frame(11, { buttons: BTN_FIRE, aimPoint: { x: 1, y: 2, z: 3 }, viewTick: 77 }));
    p.push(frame(12, { aimPoint: { x: 9, y: 9, z: 9 }, viewTick: 78 }));
    const f = p.next().apply!;
    expect(f.buttons & BTN_FIRE).toBe(BTN_FIRE);
    expect(f.aimPoint).toEqual({ x: 1, y: 2, z: 3 });
    expect(f.viewTick).toBe(77);
    p.push(frame(13));
    expect(p.next().apply!.buttons & BTN_FIRE).toBe(0);
  });

  it('a late frame of a held button is no second click', () => {
    const p = started(10);
    p.push(frame(11, { buttons: BTN_FIRE }));
    p.next();
    p.next(); // 12 late
    p.push(frame(12, { buttons: BTN_FIRE }));
    p.push(frame(13)); // let go
    expect(p.next().apply!.buttons & BTN_FIRE).toBe(0);
  });

  it('the frame of the press overtaken by the next one (P2P): one press, not two', () => {
    const p = started(10);
    p.next(); // 11 is late…
    p.push(frame(12, { buttons: BTN_FIRE }));
    const seen = [p.next()];
    p.push(frame(11, { buttons: BTN_FIRE })); // …and was the press
    for (const s of [13, 14, 15]) {
      p.push(frame(s, { buttons: BTN_FIRE }));
      seen.push(p.next());
    }
    expect(seen.map((t) => (t.apply!.buttons & BTN_FIRE) !== 0)).toEqual([true, true, true, true]);
  });

  it('released and pressed again within frames nobody played: the sim sees the release first', () => {
    const p = started(10);
    p.push(frame(11, { buttons: BTN_FIRE }));
    p.next();
    p.next();
    p.next(); // 12 and 13 late
    p.push(frame(12));
    p.push(frame(13, { buttons: BTN_FIRE }));
    p.push(frame(14, { buttons: BTN_FIRE }));
    p.push(frame(15, { buttons: BTN_FIRE }));
    const seen = [p.next(), p.next()].map((t) => (t.apply!.buttons & BTN_FIRE) !== 0);
    expect(seen).toEqual([false, true]);
  });
});

describe('the lead', () => {
  /** Frames sent once a tick arrive `delay(seq)` ticks later; returns the playout and its stood-in share of the last half. */
  function run(ticks: number, delay: (seq: number) => number): { p: InputPlayout; missed: number; waits: number } {
    const p = new InputPlayout();
    const air: { at: number; f: InputFrame }[] = [];
    let missed = 0;
    let waits = 0;
    for (let t = 1; t <= ticks; t++) {
      air.push({ at: t + delay(t), f: frame(t) });
      for (let i = 0; i < air.length; i++) if (air[i].at <= t) p.push(air.splice(i--, 1)[0].f);
      const before = p.stats.stoodIn;
      p.next();
      if (t > ticks / 2) {
        missed += p.stats.stoodIn - before;
        waits += t - p.ack;
      }
    }
    return { p, missed: missed / (ticks / 2), waits: waits / (ticks / 2) };
  }

  it('a steady link: every frame is played the tick it comes', () => {
    const { p, missed, waits } = run(600, () => 3);
    expect(missed).toBe(0);
    expect(waits).toBeLessThanOrEqual(3.01);
    expect(p.stats.folded).toBe(0);
  });

  it('a jittery link: waits as long as it must, so that few frames are late', () => {
    const rng = new Rng(4);
    const { missed, waits } = run(1800, () => 2 + rng.range(0, 3));
    expect(missed).toBeLessThan(0.25);
    expect(waits).toBeLessThanOrEqual(2 + 3 + 1);
  });

  it('waits less again once the link has calmed down', () => {
    const rng = new Rng(5);
    const { waits } = run(1800, (s) => (s < 600 ? 2 + rng.range(0, 3) : 2));
    expect(waits).toBeLessThan(3.1);
  });

  it('a link that becomes much slower: the slots are set back within a second, not left ahead for good', () => {
    const { p, missed } = run(400, (s) => (s < 150 ? 2 : 14));
    expect(missed).toBeLessThan(0.02);
    expect(p.stats.setBack).toBeGreaterThan(0);
  });

  it('a guest whose page skipped frames (fewer frames than ticks) is caught up with', () => {
    const p = started(100);
    let seq = 100;
    for (let t = 0; t < 20; t++) p.next(); // 20 ticks without a frame, which the guest never made
    let played = 0;
    for (let t = 0; t < 60; t++) {
      p.push(frame(++seq));
      const before = p.stats.applied;
      p.next();
      if (t >= 30) played += p.stats.applied - before;
    }
    expect(played).toBe(30);
    expect(p.ack).toBe(seq);
  });

  it('one long stall does not make every later key wait', () => {
    const { waits } = run(1200, (s) => (s >= 300 && s < 312 ? 2 + (312 - s) : 2));
    expect(waits).toBeLessThan(3.1);
  });

  it('never waits longer than MAX_LEAD beyond the quickest frames, however bad the link', () => {
    const rng = new Rng(6);
    const p = new InputPlayout();
    const air: { at: number; f: InputFrame }[] = [];
    for (let t = 1; t <= 3000; t++) {
      air.push({ at: t + 1 + (rng.chance(0.1) ? 15 : 0), f: frame(t) });
      for (let i = 0; i < air.length; i++) if (air[i].at <= t) p.push(air.splice(i--, 1)[0].f);
      p.next();
      expect(p.queued).toBeLessThanOrEqual(MAX_QUEUED_FRAMES);
      if (t > 100) expect(t - p.ack).toBeLessThanOrEqual(1 + MAX_LEAD + MAX_QUEUED_FRAMES);
    }
  });
});

describe('release (a silent guest)', () => {
  it('stops the slots; the first frame afterwards starts them where he is', () => {
    const p = started(10);
    for (let i = 0; i < 20; i++) p.next();
    p.release();
    expect(p.released).toBe(true);
    for (let i = 0; i < 100; i++) p.next();
    p.push(frame(11));
    p.push(frame(12, { actions: [jump] }));
    p.push(frame(13));
    const f = p.next().apply!;
    expect(f.seq).toBe(13);
    expect(f.actions).toEqual([jump]);
    expect(p.ack).toBe(13);
    expect(p.gaps).toBe(0);
  });
});

it('fuzz: over a lossy, reordering, duplicating link every press is played exactly once', () => {
  for (let seed = 1; seed <= 30; seed++) {
    const rng = new Rng(seed);
    const p = new InputPlayout();
    const air: { at: number; f: InputFrame; h: { seq: number; actions: InputAction[] }[] }[] = [];
    const sent: { seq: number; actions: InputAction[] }[] = [];
    let pressed = 0;
    let played = 0;
    let lostRun = 0;
    for (let t = 1; t <= 900; t++) {
      if (t <= 880) {
        const actions = t <= 850 && rng.chance(0.1) ? [jump] : [];
        pressed += actions.length;
        const h = sent.slice(-3);
        sent.push({ seq: t, actions });
        // (never more than three in a row: that is what the redundancy is good for)
        const lost = lostRun < 3 && rng.chance(0.2);
        lostRun = lost ? lostRun + 1 : 0;
        const copies = lost ? 0 : rng.chance(0.3) ? 2 : 1;
        for (let c = 0; c < copies; c++) air.push({ at: t + rng.range(1, 6), f: frame(t, { actions: [...actions] }), h: h.map((x) => ({ seq: x.seq, actions: [...x.actions] })) });
      }
      for (let i = 0; i < air.length; i++) {
        if (air[i].at > t) continue;
        const [m] = air.splice(i--, 1);
        p.push(m.f, m.h);
      }
      played += p.next().apply?.actions.length ?? 0;
    }
    expect(played, `seed ${seed}`).toBe(pressed);
  }
});
