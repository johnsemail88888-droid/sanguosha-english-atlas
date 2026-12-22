// One player of the lab, in its own network namespace: the real ClientSession / ClientView over the
// real WebSocket transport, 60 frames a second, playing like a person — strafes around an arena,
// turns to the nearest enemy, shoots at what it SEES, jumps, dodges, uses skills. Writes what was on
// screen every frame.
import fs from 'node:fs';
import { ClientSession } from '../../src/net/clientSession';
import { decodeInputMsg, peekSnapshotHeader } from '../../src/net/codec';
import { WsTransport } from '../../src/net/wsTransport';
import type { Payload, Transport } from '../../src/net/transport';
import { BTN_ADS, BTN_FIRE, BTN_SPRINT, emptyInput, type InputAction, type ViewEntity } from '../../src/core/types';

const cfg = JSON.parse(process.env.LAB as string) as { url: string; codeFile: string; seconds: number; out: string; index: number; fps?: number };
const wall = (): number => performance.timeOrigin + performance.now();
const lines: string[] = [];
let live = false;
const log = (o: unknown[]): void => {
  if (live) lines.push(JSON.stringify(o));
};
const r3 = (v: number): number => Math.round(v * 1000) / 1000;
let rs = 1234567 + cfg.index * 7919;
const rnd = (): number => {
  rs = (rs * 1103515245 + 12345) & 0x7fffffff;
  return rs / 0x7fffffff;
};

while (!fs.existsSync(cfg.codeFile)) await new Promise((r) => setTimeout(r, 50));
const code = fs.readFileSync(cfg.codeFile, 'utf8');
let target: ViewEntity | null = null;
let bytesIn = 0;
let bytesOut = 0;

const tap = (t: Transport): Transport => {
  const send = t.send.bind(t);
  t.send = (to, data: Payload, ch) => {
    bytesOut += data.length + 40;
    if (typeof data !== 'string' && data[0] === 2) {
      const p = decodeInputMsg(data);
      log(['send', r3(wall()), p.frame.seq, p.frame.viewTick ?? -1, target?.id ?? -1, target ? r3(target.x) : 0, target ? r3(target.y) : 0, target ? r3(target.z) : 0]);
    }
    send(to, data, ch);
  };
  t.onMessage((_f, data) => {
    bytesIn += data.length + 40;
    if (typeof data !== 'string' && data[0] === 1) {
      const h = peekSnapshotHeader(data);
      log(['snap', r3(wall()), h.tick, data.length, h.baseTick === null ? 1 : 0]);
    }
  });
  return t;
};
let rejoining = false; // (like src/net/index.ts: a rejoin's attempts are shorter)
const open = async (): Promise<Transport> => tap(await WsTransport.join(cfg.url, code, { timeoutMs: rejoining ? 4000 : 8000 }));
const s = await ClientSession.connect({ transport: await open(), name: `p${cfg.index}`, reconnect: open, helloTimeoutMs: 15000 });
s.on('heroSelect', (v) => {
  if (v.options.length && v.picks[s.mySeat] === undefined) s.pickHero(v.options[0]);
});
s.on('status', (e) => log(['status', r3(wall()), e.en]));
s.on('error', (e) => log(['error', r3(wall()), e.code]));
rejoining = true;
while (s.phase !== 'playing') await new Promise((r) => setTimeout(r, 20));

const C = { x: -96, z: -4 };
const period = 1000 / (cfg.fps ?? 60);
let lastT = performance.now();
let next = lastT + period;
let moveUntil = 0;
let mx = 0;
let mz = 1;
let sprint = false;
let nextJump = 1000;
let nextDodge = 2500;
let nextSkill = 4000;
let yaw = 0;
const t0 = performance.now();
let b0: [number, number] | null = null;
let liveAt = 0;
let frames = 0;
const frame = (): void => {
  const now = performance.now();
  const dt = (now - lastT) / 1000;
  lastT = now;
  const el = now - t0;
  if (!live && el > 3000) {
    live = true;
    liveAt = now;
    fs.writeFileSync(cfg.out.replace('.jsonl', '.live'), '');
    b0 = [bytesIn, bytesOut];
  }
  const v = s.view;
  if (!v) return;
  const me = v.localId() === null ? undefined : v.get(v.localId() as number);
  const actions: InputAction[] = [];
  if (me) {
    let best = 1e9;
    target = null;
    for (const e of v.entities()) {
      if (e.kind !== 'hero' || e.id === me.id) continue;
      const d = Math.hypot(e.x - me.x, e.z - me.z);
      if (d < best && d < 80) {
        best = d;
        target = e;
      }
    }
    if (el > moveUntil) {
      moveUntil = el + 350 + rnd() * 900;
      const far = Math.hypot(me.x - C.x, me.z - C.z) > 26;
      const a = far ? Math.atan2(C.x - me.x, C.z - me.z) : rnd() * Math.PI * 2;
      sprint = rnd() < 0.3;
      // world direction a → camera-relative stick (forward = (-sin yaw, -cos yaw))
      const wx = Math.sin(a);
      const wz = Math.cos(a);
      mx = Math.cos(yaw) * wx - Math.sin(yaw) * wz;
      mz = -(Math.sin(yaw) * wx + Math.cos(yaw) * wz);
      if (rnd() < 0.12) mx = mz = 0;
    }
    const want = target ? Math.atan2(me.x - target.x, me.z - target.z) : yaw;
    let d = want - yaw;
    d = Math.atan2(Math.sin(d), Math.cos(d));
    yaw += Math.max(-6 * dt, Math.min(6 * dt, d));
    if (el > nextJump) {
      nextJump = el + 2500 + rnd() * 2500;
      actions.push({ a: 'jump' });
    }
    if (el > nextDodge) {
      nextDodge = el + 5000 + rnd() * 3000;
      actions.push({ a: 'dodge' });
    }
    if (el > nextSkill) {
      nextSkill = el + 7000 + rnd() * 3000;
      actions.push({ a: 'ability', slot: rnd() < 0.5 ? 'q' : 'e' });
    }
  }
  const fire = !sprint && el % 2600 < 1500;
  v.pushInput({
    ...emptyInput(),
    moveX: mx,
    moveZ: mz,
    yaw,
    buttons: (fire ? BTN_FIRE | BTN_ADS : 0) | (sprint ? BTN_SPRINT : 0),
    actions,
    aimPoint: target ? { x: target.x, y: target.y + 1, z: target.z } : undefined,
    aimTargetId: target?.id,
    viewTick: v.viewTick(),
  });
  v.update(dt);
  v.drainEvents();
  const row: unknown[] = ['f', r3(wall()), v.viewTick()];
  const st = (v as unknown as { stats: { lastError: number; extrapolating: boolean } }).stats;
  const m2 = v.localId() === null ? undefined : v.get(v.localId() as number);
  row.push(m2 ? [r3(m2.x), r3(m2.y), r3(m2.z)] : 0, r3(st.lastError), st.extrapolating ? 1 : 0);
  for (const e of v.entities()) if (e.kind === 'hero' && e.id !== v.localId()) row.push([e.id, r3(e.x), r3(e.y), r3(e.z)]);
  log(row);
  if (++frames % 30 === 0) log(['dbg', r3(wall()), (v as unknown as { debugInfo(): object }).debugInfo()]);
};
const loop = (): void => {
  const now = performance.now();
  if (now >= next - 0.6) {
    next = Math.max(next + period, now + period * 0.25);
    frame();
  }
  if (live && now - liveAt > cfg.seconds * 1000) {
    const sec = (now - liveAt) / 1000;
    log(['end', r3(wall()), (bytesIn - (b0 as number[])[0]) / sec, (bytesOut - (b0 as number[])[1]) / sec, s.ping, s.snapshotStats, s.view?.localId() ?? -1, s.myId]);
    fs.writeFileSync(cfg.out, lines.join('\n'));
    s.leave();
    setTimeout(() => process.exit(0), 200);
    return;
  }
  const wait = next - performance.now();
  setTimeout(loop, Math.max(1, Math.floor(wait)));
};
loop();
