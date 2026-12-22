// The room of the lab: HostSession (headless, as on the server) with the real sim, everybody in one
// arena and kept alive. Writes the ground truth (every hero's position at every tick, with wall time),
// what each player's input became, and the tick cost.
import fs from 'node:fs';
import { HostSession } from '../../src/net/hostSession';
import type { InputFrame } from '../../src/core/types';
import { WsTransport } from '../../src/net/wsTransport';
import type { MatchInit, SimHost } from '../../src/sim/host';
import { createMatch, type World } from '../../src/sim/world';

const cfg = JSON.parse(process.env.LAB as string) as { url: string; clients: number; seconds: number; out: string; codeFile: string; players: number };
const wall = (): number => performance.timeOrigin + performance.now();
const lines: string[] = [];
const log = (o: unknown[]): void => void lines.push(JSON.stringify(o));
const r3 = (v: number): number => Math.round(v * 1000) / 1000;

const t = await WsTransport.host(cfg.url);
let world: World | null = null;
let live = false;
const last = new Map<string, InputFrame>();
const host = new HostSession({
  name: 'lab',
  transport: t,
  roomCode: t.roomCode,
  headless: true,
  ownerKey: 'k',
  seed: 11,
  preferWorkerTicker: false,
  settings: { playerCount: cfg.players as 8, mode: 'standard', mapSeed: 7 },
  timings: { roleReveal: 0.05, lordPick: 2, pick: 2, pickReveal: 0.05, loadTimeout: 90, spawnShield: 0 },
  createMatch: (init: MatchInit) => {
    const w = createMatch(init) as unknown as World;
    world = w;
    const setInput = w.setInput.bind(w);
    const step = w.step.bind(w);
    const drain = w.drainEvents.bind(w);
    w.setInput = (pid, f) => {
      if (live && f.seq > 0) log(['in', r3(wall()), w.tick + 1, pid, f.seq, f.viewTick ?? -1]);
      last.set(pid, f);
      setInput(pid, f);
    };
    w.step = () => {
      for (const e of w.heroList()) {
        if (e.hero && !e.hero.dead) e.hp = e.maxHp;
      }
      const t0 = performance.now();
      step();
      const ms = performance.now() - t0;
      if (!live) return;
      const row: unknown[] = ['tick', r3(wall()), w.tick, r3(ms)];
      for (const e of w.heroList()) row.push([e.id, r3(e.pos.x), r3(e.pos.y), r3(e.pos.z)]);
      log(row);
      // where the host puts each player's target when it judges his shot
      for (const [pid, f] of last) {
        const me = w.get(w.entityOf(pid) as number);
        const tgt = f.aimTargetId === undefined ? undefined : w.get(f.aimTargetId);
        if (!me || !tgt || f.seq === 0) continue;
        const rt = w.rewindTickFor(me);
        const p = { x: tgt.pos.x, y: tgt.pos.y, z: tgt.pos.z };
        if (rt !== undefined) w.history.posAt(tgt, rt, p);
        log(['aim', w.tick, pid, f.seq, tgt.id, r3(p.x), r3(p.y), r3(p.z), rt ?? -1]);
      }
    };
    w.drainEvents = () => {
      const ev = drain();
      if (live) for (const e of ev) if (e.t === 'shot') log(['shot', w.tick, e.src, e.hit ?? -1]);
      return ev;
    };
    return w as unknown as SimHost;
  },
});
host.on('error', (e) => console.error('host error', e.en));
fs.writeFileSync(cfg.codeFile, t.roomCode);
const until = async (f: () => boolean, what: string): Promise<void> => {
  const end = Date.now() + 120_000;
  while (!f()) {
    if (Date.now() > end) throw new Error(`timeout: ${what}`);
    await new Promise((r) => setTimeout(r, 20));
  }
};
await until(() => host.roomStats().humans >= cfg.clients, 'clients');
host.start();
await until(() => host.phase === 'playing', 'playing');
const w = world as unknown as World;
// one arena: an open spot of the map, everybody on a ring around it
const c = { x: -96, z: -4 };
w.heroList().forEach((e, i, all) => {
  const a = (i / all.length) * Math.PI * 2;
  const x = c.x + Math.cos(a) * 14;
  const z = c.z + Math.sin(a) * 14;
  w.teleport(e.id, { x, y: w.groundHeight(x, z), z });
});
await new Promise((r) => setTimeout(r, 2500));
live = true;
const cpu0 = process.cpuUsage();
await new Promise((r) => setTimeout(r, cfg.seconds * 1000));
const cpu = process.cpuUsage(cpu0);
log(['end', r3(wall()), (cpu.user + cpu.system) / 1000 / (cfg.seconds * 1000), [...w.heroList()].map((e) => e.id)]);
live = false;
fs.writeFileSync(cfg.out, lines.join('\n'));
await new Promise((r) => setTimeout(r, 1500));
host.leave();
setTimeout(() => process.exit(0), 300);
