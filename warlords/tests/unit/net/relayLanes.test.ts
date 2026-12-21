// A guest's two sockets (lanes) and dead links that say nothing: the relay with raw sockets,
// and WsTransport through a TCP proxy that can stop carrying bytes without closing anything —
// what a phone's change from Wi-Fi to mobile data looks like from either end.
import http from 'node:http';
import net from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import type { Payload } from '../../../src/net/transport';
import { decodeRelayFrame, encodeRelayFrame, WsTransport } from '../../../src/net/wsTransport';
import { waitFor } from './fixtures';
// @ts-expect-error plain .mjs without type declarations
import { createRelay, LANE_QUIET_MS } from '../../../server/relay.mjs';

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
const cleanups: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const c of cleanups.splice(0).reverse()) await c();
});

interface Relay {
  port: number;
  url: string;
  relay: { stats(): Record<string, number>; counters(): Record<string, number> };
}

async function startRelay(opts: Record<string, unknown> = {}, ip?: string): Promise<Relay> {
  const relay = createRelay({ log: () => {}, ...opts });
  const server = http.createServer();
  server.on('upgrade', (req, socket, head) => relay.handleUpgrade(req, socket, head, ip));
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  cleanups.push(async () => {
    await relay.close();
    server.closeAllConnections();
    await new Promise((r) => server.close(r));
  });
  const port = (server.address() as net.AddressInfo).port;
  return { port, url: `ws://127.0.0.1:${port}/ws`, relay };
}

/** A TCP proxy; stall(n): connection n (−1: all there are) carries nothing any more, but stays open. */
async function startProxy(target: number): Promise<{ url: string; count: () => number; stall: (n: number) => void }> {
  const links: { a: net.Socket; b: net.Socket; stalled: boolean }[] = [];
  const server = net.createServer((a) => {
    const b = net.connect(target, '127.0.0.1');
    const link = { a, b, stalled: false };
    links.push(link);
    a.on('data', (d) => void (link.stalled || b.write(d)));
    b.on('data', (d) => void (link.stalled || a.write(d)));
    a.on('error', () => {});
    b.on('error', () => {});
    a.on('close', () => link.stalled || b.destroy());
    b.on('close', () => link.stalled || a.destroy());
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  cleanups.push(async () => {
    for (const l of links) {
      l.a.destroy();
      l.b.destroy();
    }
    await new Promise((r) => server.close(r));
  });
  return {
    url: `ws://127.0.0.1:${(server.address() as net.AddressInfo).port}/ws`,
    count: () => links.length,
    stall: (n) => {
      for (const l of n < 0 ? links : [links[n]]) l.stalled = true;
    },
  };
}

interface Raw {
  ws: WebSocket;
  ctrl: Record<string, unknown>[];
  data: Payload[];
  closed: () => number | null;
}

async function raw(url: string, hello?: object, headers: Record<string, string> = {}): Promise<Raw> {
  const ws = new WebSocket(url, { headers });
  const ctrl: Record<string, unknown>[] = [];
  const data: Payload[] = [];
  let code: number | null = null;
  ws.on('message', (d, bin) => {
    if (!bin) ctrl.push(JSON.parse(d.toString()));
    else data.push(decodeRelayFrame(new Uint8Array(d as Buffer))!.data);
  });
  ws.on('close', (c) => (code = c));
  ws.on('error', () => {});
  cleanups.push(() => ws.terminate());
  await new Promise((r) => ws.once('open', r));
  if (hello) {
    ws.send(JSON.stringify(hello));
    await waitFor(() => ctrl.length > 0 || code !== null);
  }
  return { ws, ctrl, data, closed: () => code };
}

/** A host and a guest with his lane. */
async function trio(url: string): Promise<{ host: Raw; guest: Raw; lane: Raw; id: string; code: string; key: string }> {
  const host = await raw(url, { op: 'create', v: 1 });
  const code = host.ctrl[0].code as string;
  const guest = await raw(url, { op: 'join', v: 1, code });
  const id = guest.ctrl[0].id as string;
  const key = guest.ctrl[0].lane as string;
  const lane = await raw(`${url}?lane=1`, { op: 'lane', v: 1, code, id, lane: key });
  expect(lane.ctrl[0]).toEqual({ op: 'laned' });
  return { host, guest, lane, id, code, key };
}

const num = (n: number): Uint8Array => new Uint8Array([n]);

describe('lanes at the relay', () => {
  it('snapshots take turns on the two sockets; reliable messages stay on the first, in order', async () => {
    const { url } = await startRelay();
    const { host, guest, lane, id } = await trio(url);
    for (let i = 0; i < 10; i++) {
      host.ws.send(encodeRelayFrame(id, num(i), 'unreliable'));
      host.ws.send(encodeRelayFrame(id, `r${i}`, 'reliable'));
    }
    await waitFor(() => guest.data.length + lane.data.length === 20);
    expect(lane.data).toHaveLength(5);
    expect(lane.data.every((d) => typeof d !== 'string')).toBe(true);
    expect(guest.data.filter((d) => typeof d === 'string')).toEqual(Array.from({ length: 10 }, (_, i) => `r${i}`));
    const all = [...guest.data, ...lane.data].filter((d): d is Uint8Array => typeof d !== 'string').map((d) => d[0]);
    expect(all.sort((a, b) => a - b)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
  });

  it('what a guest sends on his lane reaches the host as his', async () => {
    const { url } = await startRelay();
    const { host, lane, id } = await trio(url);
    const from: string[] = [];
    host.ws.on('message', (d, bin) => bin && from.push(decodeRelayFrame(new Uint8Array(d as Buffer))!.peer));
    lane.ws.send(encodeRelayFrame('host', num(1), 'unreliable'));
    await waitFor(() => from.length === 1);
    expect(from).toEqual([id]);
  });

  it('a lane needs the key of its guest, and can do nothing else', async () => {
    const { url } = await startRelay();
    const { host, id, code } = await trio(url);
    const wrong = await raw(`${url}?lane=1`, { op: 'lane', v: 1, code, id, lane: 'nope' });
    await waitFor(() => wrong.closed() !== null);
    expect(wrong.closed()).toBe(4004);
    const sneaky = await raw(`${url}?lane=1`);
    sneaky.ws.send(JSON.stringify({ op: 'create', v: 1 }));
    sneaky.ws.send(JSON.stringify({ op: 'join', v: 1, code }));
    sneaky.ws.send(encodeRelayFrame('host', num(9), 'unreliable'));
    await sleep(80);
    expect(sneaky.ctrl.some((m) => m.op === 'created' || m.op === 'joined')).toBe(false);
    expect(host.data).toEqual([]);
  });

  it('a new lane replaces the old one; a lane alone never keeps a guest in the room', async () => {
    const { url, relay } = await startRelay();
    const { host, guest, lane, id, code, key } = await trio(url);
    const second = await raw(`${url}?lane=1`, { op: 'lane', v: 1, code, id, lane: key });
    expect(second.ctrl[0]).toEqual({ op: 'laned' });
    await waitFor(() => lane.closed() !== null);
    for (let i = 0; i < 4; i++) host.ws.send(encodeRelayFrame(id, num(i), 'unreliable'));
    await waitFor(() => guest.data.length === 2 && second.data.length === 2);
    guest.ws.terminate();
    await waitFor(() => second.closed() !== null);
    await waitFor(() => host.ctrl.some((m) => m.op === 'peerLeave' && m.id === id));
    expect(relay.stats().players).toBe(1);
  });

  it('one of the two gone quiet while the other talks: every snapshot goes out on the live one', async () => {
    const { url } = await startRelay();
    const { host, guest, lane, id } = await trio(url);
    await sleep(LANE_QUIET_MS + 100);
    guest.ws.send(encodeRelayFrame('host', num(1), 'unreliable')); // only the first one is heard
    await waitFor(() => host.data.length === 1);
    for (let i = 0; i < 6; i++) host.ws.send(encodeRelayFrame(id, num(i), 'unreliable'));
    await waitFor(() => guest.data.length === 6);
    expect(lane.data).toHaveLength(0);
  });

  it('lanes are counted apart: a full house can still join', async () => {
    const { url } = await startRelay({ maxSocketsPerIp: 2 }, '203.0.113.9');
    const host = await raw(url, { op: 'create', v: 1 });
    const code = host.ctrl[0].code as string;
    const guest = await raw(url, { op: 'join', v: 1, code });
    const lane = await raw(`${url}?lane=1`, { op: 'lane', v: 1, code, id: guest.ctrl[0].id, lane: guest.ctrl[0].lane });
    expect(lane.ctrl[0]).toEqual({ op: 'laned' });
    const third = new WebSocket(url);
    third.on('error', () => {});
    const status = await new Promise((r) => third.once('unexpected-response', (_q, res) => r(res.statusCode)));
    expect(status).toBe(429);
  });
});

describe('WsTransport', () => {
  it('opens a lane by itself, sends inputs on both, and gets every snapshot once', async () => {
    const { url } = await startRelay();
    const host = await WsTransport.host(url);
    cleanups.push(() => host.close());
    const guest = await WsTransport.join(url, host.roomCode);
    cleanups.push(() => guest.close());
    await waitFor(() => guest.twoLanes);
    const got: number[] = [];
    guest.onMessage((_f, d) => got.push((d as Uint8Array)[0]));
    let copies = 0;
    host.onMessage(() => copies++);
    for (let i = 0; i < 8; i++) host.send(guest.selfId, num(i), 'unreliable');
    guest.send(host.selfId, num(1), 'unreliable');
    await waitFor(() => got.length === 8 && copies === 2);
    expect(got.sort()).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
  });

  it('a guest whose link died without a word: his transport says so soon', async () => {
    const { url, port } = await startRelay();
    const proxy = await startProxy(port);
    const host = await WsTransport.host(url);
    cleanups.push(() => host.close());
    const guest = await WsTransport.join(proxy.url, host.roomCode, { pingMs: 40, deadMs: 400 });
    cleanups.push(() => guest.close());
    let closed = false;
    guest.onClose(() => (closed = true));
    await sleep(200);
    expect(closed).toBe(false);
    proxy.stall(-1);
    await waitFor(() => closed, 2500, 'guest closed');
  });

  it('only his lane died: he stays, and opens another', async () => {
    const { url, port } = await startRelay();
    const proxy = await startProxy(port);
    const host = await WsTransport.host(url);
    cleanups.push(() => host.close());
    const guest = await WsTransport.join(proxy.url, host.roomCode, { pingMs: 40, deadMs: 400 });
    cleanups.push(() => guest.close());
    let closed = false;
    guest.onClose(() => (closed = true));
    await waitFor(() => guest.twoLanes);
    await sleep(100);
    proxy.stall(1);
    await waitFor(() => !guest.twoLanes, 2500, 'lane dropped');
    await waitFor(() => guest.twoLanes, 6000, 'a new lane');
    expect(proxy.count()).toBe(3);
    expect(closed).toBe(false);
  }, 12_000);

  it("a host whose link died without a word gets his room back: nobody is told that the host left", async () => {
    const { url, port, relay } = await startRelay();
    const proxy = await startProxy(port);
    const host = await WsTransport.host(proxy.url, { pingMs: 40, deadMs: 400 });
    cleanups.push(() => host.close());
    const guest = await raw(url, { op: 'join', v: 1, code: host.roomCode });
    await sleep(200);
    proxy.stall(-1);
    await waitFor(() => host.stats.resumed === 1, 6000, 'resumed');
    host.send(guest.ctrl[0].id as string, 'still here', 'reliable');
    await waitFor(() => guest.data.includes('still here'));
    expect(guest.ctrl.some((m) => m.op === 'hostLeft')).toBe(false);
    expect(guest.closed()).toBeNull();
    expect(relay.stats().rooms).toBe(1);
  }, 12_000);

  it('…also when the farewell of the dead socket does reach the relay', async () => {
    // the link only stalls for longer than the transport waits, then delivers everything
    const { url } = await startRelay();
    const host = await raw(url, { op: 'create', v: 1 });
    const code = host.ctrl[0].code as string;
    const guest = await raw(url, { op: 'join', v: 1, code });
    host.ws.close(4010, 'dead link');
    await sleep(100);
    expect(guest.ctrl.some((m) => m.op === 'hostLeft')).toBe(false);
    const back = await raw(url, { op: 'resume', v: 1, code, secret: host.ctrl[0].secret });
    expect(back.ctrl[0].op).toBe('resumed');
  });

  it('a resume attempt he gave up on arrives late, goodbye included: the room lives on', async () => {
    const { url, port, relay } = await startRelay();
    // a relay that hears the second connection's bytes only when told to
    const late: Buffer[] = [];
    let n = 0;
    let second: net.Socket | null = null;
    const server = net.createServer((a) => {
      const b = net.connect(port, '127.0.0.1');
      const mine = ++n;
      if (mine === 2) second = b;
      let up = false; // (the handshake goes through)
      a.on('data', (d) => {
        if (mine === 2 && up) late.push(d);
        else b.write(d);
        up = true;
      });
      b.on('data', (d) => a.write(d));
      for (const s of [a, b]) s.on('error', () => {});
      a.on('close', () => mine === 2 || b.destroy());
      b.on('close', () => a.destroy());
      cleanups.push(() => void (a.destroy(), b.destroy()));
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
    cleanups.push(() => new Promise<void>((r) => server.close(() => r())));
    const via = `ws://127.0.0.1:${(server.address() as net.AddressInfo).port}/ws`;
    const sockets: WebSocket[] = [];
    class Spy extends WebSocket {
      constructor(u: string) {
        super(u);
        sockets.push(this);
      }
    }
    const host = await WsTransport.host(via, { timeoutMs: 300, WebSocketImpl: Spy as never });
    cleanups.push(() => host.close());
    const guest = await raw(url, { op: 'join', v: 1, code: host.roomCode });
    sockets[0].terminate(); // the link drops; the first attempt to come back hangs
    await waitFor(() => host.stats.resumed === 1, 6000, 'the next attempt');
    expect(n).toBe(3);
    expect(late.length).toBeGreaterThan(0);
    for (const d of late) second!.write(d);
    await sleep(300);
    expect(guest.ctrl.some((m) => m.op === 'hostLeft')).toBe(false);
    expect(relay.stats().rooms).toBe(1);
  }, 12_000);
});
