// Compact snapshots (CAP_COMPACT): the same picture as the old form, in fewer bytes.
import { describe, expect, it } from 'vitest';
import { Rng } from '../../../src/core/rng';
import type { Snapshot, ViewEntity } from '../../../src/core/types';
import {
  buildMatchStrings,
  decodeSnapshotMsg,
  encodeCompactSnapshot,
  encodeSnapshotMsg,
  peekSnapshotHeader,
  SnapshotReceiver,
  StringTable,
  type SnapshotBaseline,
} from '../../../src/net/codec';
import { bigSnapshot, FIXTURE_STRINGS } from './fixtures';

const table = new StringTable(buildMatchStrings(FIXTURE_STRINGS));
const byId = (s: Snapshot): Map<number, ViewEntity> => new Map(s.ents.map((e) => [e.id, e]));
const tidy = (s: Snapshot): Snapshot => ({ ...s, ents: [...s.ents].sort((a, b) => a.id - b.id) });
const clone = (s: Snapshot): Snapshot => structuredClone(s);
/** What the old form makes of `s`: the reference. */
const reference = (s: Snapshot): Snapshot => tidy(decodeSnapshotMsg(encodeSnapshotMsg(s, table), table));

/** A step of a busy match: most things walk, some turn, are hit, die, spawn, jump far. */
function advance(s: Snapshot, rng: Rng): Snapshot {
  const n = clone(s);
  n.tick += 1;
  n.time += 1 / 30;
  n.elapsed += 1 / 30;
  n.ackSeq += 1;
  for (const e of n.ents) {
    if (rng.chance(0.5)) {
      e.x += rng.range(-0.3, 0.3);
      e.z += rng.range(-0.3, 0.3);
      if (rng.chance(0.3)) e.y = Math.max(0, e.y + rng.range(-0.4, 0.4));
    }
    if (rng.chance(0.02)) e.x = rng.range(-90, 90); // a teleport
    if (rng.chance(0.3)) e.yaw = rng.range(-Math.PI, Math.PI);
    if (rng.chance(0.1)) e.pitch = rng.range(-1, 1);
    if (rng.chance(0.1)) e.hp = Math.max(0, e.hp - rng.int(1, 60));
    if (rng.chance(0.05)) e.shield = rng.int(0, 200);
    if (rng.chance(0.2)) e.speed = rng.range(0, 9);
    if (rng.chance(0.1)) e.flags = rng.int(0, 1 << 20);
    if (rng.chance(0.01)) e.weapon = e.weapon ? undefined : 'pistol';
  }
  if (rng.chance(0.3) && n.ents.length > 20) n.ents.splice(rng.int(0, n.ents.length - 1), 1);
  if (rng.chance(0.3)) n.ents.push({ ...n.ents[0], id: 10_000 + n.tick, x: rng.range(-50, 50) });
  if (n.you && rng.chance(0.3)) n.you.hp = Math.max(1, n.you.hp - 3);
  if (rng.chance(0.1)) n.players[0].alive = !n.players[0].alive;
  return n;
}

describe('compact snapshots', () => {
  it('a full one decodes to exactly what the old form decodes to', () => {
    const s = bigSnapshot(3);
    const r = new SnapshotReceiver(table);
    const { data } = encodeCompactSnapshot(s, table, null);
    expect(peekSnapshotHeader(data)).toEqual({ tick: s.tick, baseTick: null });
    expect(tidy(r.receive(data)!.snap)).toEqual(reference(s));
  });

  it('fuzz: deltas over a lossy link, against whatever the client has, are exact — and much smaller', () => {
    let small = 0;
    let old = 0;
    for (let seed = 1; seed <= 5; seed++) {
      const rng = new Rng(seed);
      const r = new SnapshotReceiver(table);
      const sent = new Map<number, SnapshotBaseline>();
      let ack = -1;
      let s = bigSnapshot(seed);
      for (let i = 0; i < 80; i++) {
        s = advance(s, rng);
        const base = ack >= 0 ? (sent.get(ack) ?? null) : null;
        const { data, parts } = encodeCompactSnapshot(s, table, base);
        old += encodeSnapshotMsg(s, table, base).length;
        small += data.length;
        sent.set(s.tick, { tick: s.tick, ents: byId(s), parts });
        if (rng.chance(0.25)) continue; // lost
        const got = r.receive(data);
        expect(got, `seed ${seed} step ${i}`).not.toBeNull();
        expect(tidy(got!.snap), `seed ${seed} step ${i}`).toEqual(reference(s));
        if (rng.chance(0.7)) ack = s.tick; // (the ack may be lost, too)
      }
    }
    expect(small).toBeLessThan(old * 0.85);
  }, 30_000);

  it('a standing world costs next to nothing', () => {
    const a = bigSnapshot(5);
    const first = encodeCompactSnapshot(a, table, null);
    const b = clone(a);
    b.tick++;
    const { data } = encodeCompactSnapshot(b, table, { tick: a.tick, ents: byId(a), parts: first.parts });
    expect(data.length).toBeLessThan(40);
  });

  it('carries which input frames are still missing (ackGaps), only when some are', () => {
    const s = bigSnapshot(6);
    const r = new SnapshotReceiver(table);
    expect(r.receive(encodeCompactSnapshot(s, table, null, 0b101).data)!.snap.ackGaps).toBe(0b101);
    const n = clone(s);
    n.tick++;
    expect(r.receive(encodeCompactSnapshot(n, table, null).data)!.snap.ackGaps).toBeUndefined();
  });

  it('cut or garbled data throws a RangeError, never anything else', () => {
    const rng = new Rng(9);
    const s = bigSnapshot(9);
    const { data, parts } = encodeCompactSnapshot(s, table, null);
    const n = advance(s, rng);
    const delta = encodeCompactSnapshot(n, table, { tick: s.tick, ents: byId(s), parts }).data;
    for (let i = 0; i < 400; i++) {
      const src = rng.chance(0.5) ? data : delta;
      const bad = src.slice(0, rng.chance(0.5) ? rng.int(3, src.length) : src.length);
      for (let k = 0; k < 3; k++) bad[rng.int(3, bad.length - 1)] = rng.int(0, 255);
      const r = new SnapshotReceiver(table);
      r.receive(data);
      try {
        r.receive(bad);
      } catch (e) {
        expect(e).toBeInstanceOf(RangeError);
      }
    }
  });
});
