// How far in the past the others are shown: as little as the link allows.
import { describe, expect, it } from 'vitest';
import { Rng } from '../../../src/core/rng';
import { INTERP_DELAY, SIM_DT } from '../../../src/core/types';
import { MAX_DELAY, MIN_DELAY, SnapshotClock } from '../../../src/net/snapshotClock';

interface Run {
  clock: SnapshotClock;
  /** share of the frames of the last `tail` seconds without a snapshot to interpolate towards */
  dry: number;
  /** slowest / fastest the shown time ran in the tail (× real time) */
  slowest: number;
  fastest: number;
  /** age of the shown picture at the end (seconds behind the host) */
  age: number;
}

/** Snapshots each tick, `trip(t)` seconds under way, frames at 60 fps. `hostStall`: the host's clock stops for that long at that time. */
function run(seconds: number, trip: (t: number) => number, opts: { tail?: number; hostStall?: { at: number; s: number } } = {}): Run {
  const clock = new SnapshotClock(INTERP_DELAY);
  const tail = opts.tail ?? seconds / 2;
  const mail: { at: number; host: number }[] = [];
  let host = 0;
  let last = 0;
  for (let t = 0; t < seconds; t += SIM_DT) {
    const st = opts.hostStall;
    if (st && t >= st.at && t < st.at + st.s) continue;
    host += SIM_DT;
    // (TCP: in order)
    last = Math.max(last, t + trip(t));
    mail.push({ at: last, host });
  }
  let i = 0;
  let newest = 0;
  let prev: number | null = null;
  let dry = 0;
  let n = 0;
  let slowest = Infinity;
  let fastest = 0;
  let age = 0;
  const dt = 1 / 60;
  for (let now = 0; now < seconds; now += dt) {
    for (; i < mail.length && mail[i].at <= now; i++) {
      clock.note(mail[i].host, mail[i].at);
      newest = mail[i].host;
    }
    const r = clock.advance(now, dt);
    if (r === null) continue;
    if (now > seconds - tail) {
      n++;
      if (r > newest) dry++;
      if (prev !== null) {
        slowest = Math.min(slowest, (r - prev) / dt);
        fastest = Math.max(fastest, (r - prev) / dt);
      }
    }
    age = Math.max(0, now - (opts.hostStall && now > opts.hostStall.at ? opts.hostStall.s : 0) - r);
    prev = r;
  }
  return { clock, dry: dry / n, slowest, fastest, age };
}

describe('SnapshotClock', () => {
  it('a clean link: much less than the old fixed 100 ms, and never dry', () => {
    const r = run(20, () => 0.03);
    expect(r.clock.delay).toBeLessThan(0.05);
    expect(r.clock.delay).toBeGreaterThanOrEqual(MIN_DELAY);
    expect(r.dry).toBe(0);
  });

  it('a jittery link: waits longer, rarely dry, and the picture runs evenly', () => {
    const rng = new Rng(2);
    const r = run(40, () => 0.05 + (rng.chance(0.15) ? rng.range(0.05, 0.12) : rng.range(0, 0.02)));
    expect(r.clock.delay).toBeGreaterThan(0.06);
    expect(r.clock.delay).toBeLessThan(MAX_DELAY);
    expect(r.dry).toBeLessThan(0.2);
    expect(r.slowest).toBeGreaterThan(0.8);
    expect(r.fastest).toBeLessThan(1.2);
  });

  it('a hopeless link: bounded by what the host rewinds for', () => {
    const rng = new Rng(3);
    expect(run(20, () => rng.range(0, 0.8)).clock.delay).toBeLessThanOrEqual(MAX_DELAY);
  });

  it('comes back down when the link has calmed', () => {
    const rng = new Rng(4);
    const r = run(60, (t) => (t < 20 ? 0.03 + rng.range(0, 0.12) : 0.03), { tail: 5 });
    expect(r.clock.delay).toBeLessThan(0.055);
    expect(r.dry).toBe(0);
  });

  it('a route that became 100 ms slower for good is taken as the new normal within seconds', () => {
    const r = run(20, (t) => (t < 10 ? 0.03 : 0.13), { tail: 6 });
    expect(r.clock.delay).toBeLessThan(0.06);
    expect(r.dry).toBe(0);
    expect(r.age).toBeLessThan(0.13 + 0.06 + 0.03);
  });

  it("a host that stood still for 200 ms: the others are back to moving smoothly, no more delayed than before", () => {
    const r = run(16, () => 0.03, { tail: 5, hostStall: { at: 8, s: 0.2 } });
    expect(r.clock.delay).toBeLessThan(0.06);
    expect(r.dry).toBe(0);
    expect(r.slowest).toBeGreaterThan(0.95);
    expect(r.fastest).toBeLessThan(1.09); // (winding back to the short delay)
  });

  it('snapshots that waited for a frozen page say nothing about the link', () => {
    const clock = new SnapshotClock(INTERP_DELAY);
    let t = 0;
    for (; t < 10; t += SIM_DT) clock.note(t, t + 0.03);
    const before = clock.delay;
    // 0.3 s of them are read at once
    const at = t + 0.33;
    for (let k = 0; k < 9; k++) clock.note(t + k * SIM_DT, at, true);
    expect(clock.delay).toBe(before);
  });

  it('jumps rather than crawls after a long gap, and reset() starts over', () => {
    const clock = new SnapshotClock(INTERP_DELAY);
    clock.note(0, 0.03);
    clock.advance(0.03, 1 / 60);
    clock.note(5, 5.03);
    const r = clock.advance(5.03, 1 / 60)!;
    expect(Math.abs(r - (5 - clock.delay))).toBeLessThan(0.02);
    clock.reset();
    expect(clock.advance(6, 1 / 60)).toBeNull();
    clock.note(100, 6);
    expect(clock.advance(6, 1 / 60)).toBeCloseTo(100 - clock.delay, 6);
  });
});
