// A guest's own hero over a link, in virtual time: the real sim (World), the host's input
// playout, the wire format and ClientView. What he sees must be what the host does.
import { describe, expect, it } from 'vitest';
import { Rng } from '../../../src/core/rng';
import { BTN_FIRE, BTN_SPRINT, emptyInput, SIM_DT, VF_DODGING, type InputFrame, type RoleId } from '../../../src/core/types';
import { ClientView } from '../../../src/net/clientView';
import { buildMatchStrings, encodeCompactSnapshot, SnapshotReceiver, StringTable } from '../../../src/net/codec';
import { InputPlayout } from '../../../src/net/inputPlayout';
import type { InputPacket } from '../../../src/net/protocol';
import type { World } from '../../../src/sim/world';
import { hero, makeTestMap, makeWorld, place } from '../sim/helpers';

const ROLES: RoleId[] = ['lord', 'loyalist', 'rebel', 'rebel', 'traitor'];
const table = new StringTable(buildMatchStrings([]));

interface Opts {
  seconds: number;
  /** one-way trip of a message sent at `t` (seconds); in order, as over TCP */
  trip: (t: number) => number;
  /** the controls at time t */
  input: (t: number) => Partial<InputFrame>;
  /** length of the page's next frame (seconds; default 1/60) */
  frame?: (t: number) => number;
  /** the dt the page reports for a frame that long (mountGame caps it) */
  capDt?: number;
  prepare?: (w: World) => void;
  host?: (w: World, t: number) => void;
}

interface Result {
  /** mispredictions (meters), one per snapshot, after a second of play */
  errors: number[];
  /** host's position of the hero when each frame was drawn, and the one on screen */
  shown: { t: number; x: number; z: number; rolling: boolean }[];
  /** seconds from pressing a key (moveX / moveZ change) to the host's hero playing that frame, at the end */
  behind: number;
  w: World;
  view: ClientView;
}

function play(o: Opts): Result {
  const w = makeWorld(ROLES);
  const e = hero(w, 2);
  place(w, e, 0, 50, 0);
  o.prepare?.(w);
  const player = 'p2';
  const playout = new InputPlayout();
  const receiver = new SnapshotReceiver(table);
  let now = 0;
  const up: { at: number; p: InputPacket }[] = [];
  const down: { at: number; d: Uint8Array }[] = [];
  let upLast = 0;
  let downLast = 0;
  const sentAt = new Map<number, number>();
  const view = new ClientView({
    map: makeTestMap(),
    localEntityId: e.id,
    now: () => now,
    sendInput: (p) => {
      upLast = Math.max(upLast, now + o.trip(now));
      up.push({ at: upLast, p: structuredClone(p) });
      sentAt.set(p.frame.seq, now);
    },
  });
  const res: Result = { errors: [], shown: [], behind: 0, w, view };
  let hostNext = 0;
  let pageNext = 0;
  let pageDt = 1 / 60;
  while (now < o.seconds) {
    now = Math.min(hostNext, pageNext);
    if (now === hostNext) {
      while (up.length > 0 && up[0].at <= now) {
        const { p } = up.shift()!;
        playout.push(p.frame, p.history);
      }
      o.host?.(w, now);
      const f = playout.next().apply;
      if (f) w.setInput(player, f);
      w.step();
      const s = { ...w.snapshotFor(player), ackSeq: playout.ack };
      const { data } = encodeCompactSnapshot(s, table, null, playout.gaps);
      downLast = Math.max(downLast, now + o.trip(now));
      down.push({ at: downLast, d: data });
      const at = sentAt.get(playout.ack);
      if (at !== undefined) res.behind = now - at;
      hostNext += SIM_DT;
    } else {
      while (down.length > 0 && down[0].at <= now) {
        const got = receiver.receive(down.shift()!.d)!;
        view.onSnapshot(got.snap, got.byId);
        if (now > 1) res.errors.push(view.stats.lastError);
      }
      view.pushInput({ ...emptyInput(), ...o.input(now) });
      view.update(Math.min(pageDt, o.capDt ?? Infinity));
      const me = view.get(e.id);
      if (me) res.shown.push({ t: now, x: me.x, z: me.z, rolling: (me.flags & VF_DODGING) !== 0 });
      pageDt = o.frame?.(now) ?? 1 / 60;
      pageNext += pageDt;
    }
  }
  return res;
}

const worst = (xs: number[]): number => Math.max(...xs);
/**
 * No correction at all — but for one: once the host has seen that the frames all come early it
 * plays them a tick sooner (InputPlayout 'skip'), which costs a single step.
 */
function expectNeverCorrected(r: Result): void {
  const off = r.errors.filter((x) => x > 0.03);
  expect(off.length).toBeLessThanOrEqual(1);
  expect(worst([0, ...off])).toBeLessThan(0.3);
}
/** Presses `a` once at each of `times`. */
function presses(a: 'jump' | 'dodge', times: number[], move: Partial<InputFrame>): (t: number) => Partial<InputFrame> {
  const left = [...times];
  return (t) => {
    if (left.length > 0 && t >= left[0]) {
      left.shift();
      return { ...move, actions: [{ a }] };
    }
    return move;
  };
}
/** How often the rolling flag went up on screen. */
const rolls = (r: Result): number => r.shown.filter((s, i) => s.rolling && !r.shown[i - 1]?.rolling).length;

describe('his own hero', () => {
  it('walking, turning and sprinting on a steady link: his screen is right', () => {
    const r = play({ seconds: 6, trip: () => 0.05, input: (t) => ({ moveZ: Math.sin(t * 2) > 0 ? 1 : 0, moveX: Math.cos(t * 3) > 0 ? 1 : -1, buttons: t % 2 > 1 ? BTN_SPRINT : 0 }) });
    expectNeverCorrected(r);
  });

  it('a dodge moves him at once, exactly as the host will: no pull-back, one roll on screen', () => {
    const r = play({ seconds: 5, trip: () => 0.08, input: presses('dodge', [2, 3.5], { moveX: 1 }) });
    expectNeverCorrected(r);
    expect(rolls(r)).toBe(2);
    const at = r.shown.findIndex((s) => s.t >= 2);
    // (a round trip is 160 ms: the host's word would be there after ten frames)
    expect(r.shown[at + 4].rolling).toBe(true);
    const speed = (r.shown[at + 9].x - r.shown[at + 3].x) / 0.1;
    expect(speed).toBeGreaterThan(9);
  });

  it('a second of round trip: the roll is not drawn a second time when the host reports it', () => {
    const r = play({ seconds: 6, trip: () => 0.5, input: presses('dodge', [2.5], { moveX: 1 }) });
    expect(rolls(r)).toBe(1);
  });

  it('no dodge left, frozen or charmed: it is not shown either', () => {
    const none = play({ seconds: 4, trip: () => 0.05, input: presses('dodge', [2], { moveX: 1 }), host: (w) => void (hero(w, 2).hero!.dodgeCharges = 0) });
    expect(rolls(none)).toBe(0);
    expectNeverCorrected(none);
    for (const id of ['charm', 'freeze'] as const) {
      const r = play({
        seconds: 4,
        trip: () => 0.05,
        input: presses('dodge', [2], {}),
        prepare: (w) => expect(w.applyStatus(hero(w, 2).id, id, 20, { params: { targetId: hero(w, 0).id } })).toBe(true),
      });
      expect(rolls(r), id).toBe(0);
    }
  });

  it('a key press in a frame that comes late: one small correction at most, not a jump he did not make', () => {
    // one message takes 90 ms longer now and then
    const rng = new Rng(3);
    const r = play({
      seconds: 20,
      trip: () => 0.05 + (rng.chance(0.03) ? 0.09 : 0),
      input: presses('jump', [2, 4, 6, 8, 10, 12, 14, 16, 18], { moveX: 1 }),
    });
    const big = r.errors.filter((x) => x > 0.35).length;
    expect(big / r.errors.length).toBeLessThan(0.03);
  });

  it('walking over a jittery link: corrections are rare and small', () => {
    const rng = new Rng(8);
    const r = play({ seconds: 30, trip: () => 0.04 + rng.range(0, 0.03), input: (t) => ({ moveX: Math.floor(t) % 2 ? 1 : -1 }) });
    expect(r.errors.filter((x) => x > 0.05).length / 30).toBeLessThan(1.5); // a second
    expect(worst(r.errors)).toBeLessThan(1);
  });
});

describe('a slow page', () => {
  it('20 frames a second: his keys do not fall further and further behind', () => {
    const r = play({ seconds: 20, trip: () => 0.03, input: (t) => ({ moveX: Math.floor(t) % 2 ? 1 : -1 }), frame: () => 0.05 });
    expect(r.behind).toBeLessThan(0.16);
    expect(r.errors.filter((x) => x > 0.05).length / 20).toBeLessThan(2);
  });

  it('a hitch of half a second, though the page reports a tenth: a moment later all is as before', () => {
    let hitch = false;
    const r = play({
      seconds: 8,
      trip: () => 0.03,
      input: (t) => ({ moveX: Math.floor(t) % 2 ? 1 : -1 }),
      frame: (t) => (t > 3 && !hitch ? ((hitch = true), 0.5) : 1 / 60),
      capDt: 0.1,
    });
    expect(r.behind).toBeLessThan(0.1);
    const late = r.errors.slice(-90);
    expect(worst(late)).toBeLessThan(0.05);
  });
});

it('fire held through a lossy patch is one burst for the host, a click is one shot', () => {
  const rng = new Rng(12);
  let downs = 0;
  let was = false;
  play({
    seconds: 12,
    trip: () => 0.04 + (rng.chance(0.08) ? 0.12 : 0),
    // a 40 ms click each second
    input: (t) => ({ buttons: t > 1 && t % 1 < 0.04 ? BTN_FIRE : 0 }),
    host: (w) => {
      const f = (w as unknown as { slotByPlayer: Map<string, { latest: InputFrame }> }).slotByPlayer.get('p2')!.latest;
      const on = (f.buttons & BTN_FIRE) !== 0;
      if (on && !was) downs++;
      was = on;
    },
  });
  expect(downs).toBe(11);
});
