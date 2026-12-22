// A short film of the real 演武场·水战 (no written play: the rules run, bots fight, one hero is moved by a small
// script). Shared by the frame grabber and by the browser that renders its sound, so both see the same battle.
//
// Only the staging is arranged: who stands where when the camera cuts to them, and what one hero shoots at.
import { PLAYGROUND_SEED } from '../../core/map';
import type { Vec3 } from '../../core/math';
import { BTN_ADS, BTN_FIRE, SIM_DT, defaultSettings, emptyInput } from '../../core/types';
import type { Entity } from '../../core/types';
import { dealOpen } from '../../net/flow';
import { LocalView } from '../../net/localView';
import { BOATS, RIVER_Z } from '../../sim/react/playground';
import { groundAt } from '../../sim/physics';
import type { World } from '../../sim/world';
import { createMatch } from '../../sim/world';

/** Seconds of the battle a shot shows, and where its camera goes (free: from → to; 'me': behind the scripted hero). */
export interface FilmShot {
  from: number;
  to: number;
  cam: 'me' | readonly [number, number, number, number, number, number, number?, number?, number?, number?, number?, number?];
}

export const BATTLE_FILM: readonly FilmShot[] = [
  { from: 0.5, to: 2.9, cam: 'me' },
  { from: 2.9, to: 5.7, cam: [-31, 3.0, -7.5, -40, 1.6, -16, -30, 3.4, -5, -39, 1.0, -14] },
  { from: 7.0, to: 10.0, cam: [-8, 5.6, -5, -29, 0.8, -12, -10, 5.2, -2, -27, 0.8, -8] },
  { from: 11.8, to: 16.4, cam: [-37, 4.0, 24.5, -19, 2.4, 10, -33, 4.0, 25.5, -16, 2.4, 11] },
  { from: 18.2, to: 22.2, cam: [-30, 7.5, 24, -6, 2.0, 13, -25, 6.5, 26, 0, 2.0, 13.5] },
  { from: 24.4, to: 29.4, cam: [-14, 6.5, 36, -10, 2.0, 12, -4, 7.5, 38, 6, 2.0, 12] },
  { from: 30.6, to: 36.4, cam: [33, 4.6, 34, 45, 1.0, 12, 34, 4.0, 33, 45, 0.6, 12] },
  { from: 95.5, to: 103.5, cam: [-34, 9, 44, -14, 1, 16, -20, 9, 42, -2, 1, 14] },
];

const WU = ['huanggai', 'zhouyu', 'sunquan', 'ganning'];
const WEI = ['caocao', 'xuchu', 'xiahoudun', 'zhangliao'];

export class BattleFilm {
  readonly world: World;
  readonly view: LocalView;
  t = 0;
  private acc = 0;
  private seq = 1;
  private done = 0;

  constructor(seed = 12) {
    const deal = dealOpen(8, []);
    let a = 0;
    let b = 0;
    const seats = deal.roles.map((role, i) => ({ seat: i, playerId: `p${i}`, name: '', isBot: true, role, heroId: role === 'rebel' ? WEI[b++] : WU[a++] }));
    const me = seats.findIndex((s) => s.heroId === 'huanggai');
    seats[me].isBot = false;
    this.world = createMatch({ settings: { ...defaultSettings(), playerCount: 8, open: true, mapSeed: PLAYGROUND_SEED }, seed, seats }, { onWarn: () => {} }) as World;
    this.view = new LocalView(this.world, `p${me}`, () => this.acc / SIM_DT);
    this.stage(0);
  }

  get me(): Entity {
    return this.hero('huanggai');
  }

  private hero(id: string): Entity {
    return this.world.heroList().find((e) => e.hero!.heroId === id)!;
  }

  private put(id: string, x: number, z: number, yaw: number, y = 6, squad = true): void {
    const w = this.world;
    const h = this.hero(id);
    if (h.hero!.dead) return;
    const at = (px: number, pz: number): Vec3 => ({ x: px, y: groundAt(w.cw, px, pz, y), z: pz });
    w.teleport(h.id, at(x, z));
    h.yaw = yaw;
    if (!squad) return;
    [...w.kindList('troop')].filter((t) => t.ownerId === h.id).forEach((t, i) => w.teleport(t.id, at(x - 1.6 + (i % 4) * 1.1, z + (i < 4 ? -1.2 : 1.2))));
  }

  private stage(tick: number): void {
    if (tick === 0) {
      this.put('huanggai', -28, -2.6, 0.7, 6, false);
      this.put('caocao', 12, -36, 0);
      this.put('xuchu', 18, -40, 0);
      this.put('xiahoudun', 34, -34, 0);
      this.put('zhangliao', 44, -40, 0);
    }
    if (tick === 3 * 30) this.world.applyStatus(this.me.id, 'invuln', 5, { sourceId: this.me.id });
    if (tick === 7 * 30) this.put('huanggai', -30, 34, 0);
    if (tick === 17.5 * 30) {
      this.put('caocao', BOATS[1] + 2.6, RIVER_Z, 0.4);
      this.put('xuchu', BOATS[2] - 2.6, RIVER_Z, 0.4);
    }
    if (tick === 30 * 30) {
      // (a whole bridge to cut, whatever has become of it so far)
      const { things } = this.world.react!;
      const bridge = things.byId('bridge')!;
      things.restore(bridge);
      things.solid(bridge, true);
      this.world.applyStatus(this.me.id, 'invuln', 8, { sourceId: this.me.id });
      this.put('xiahoudun', 45, 17, Math.PI);
      this.put('huanggai', 41.5, 37, 0, 6, false);
    }
  }

  /** What the scripted hero does: shoots the lamp in the field, later the bridge. */
  private script(): void {
    const e = this.me;
    const f = emptyInput(this.seq++);
    let aim: Vec3 | null = null;
    if (this.t < 7) aim = { x: -39, y: this.lampY(), z: -15 };
    else if (this.t > 30 && this.t < 37) aim = { x: 45, y: 1.35, z: 26 };
    f.yaw = e.yaw;
    f.pitch = e.pitch;
    if (aim) {
      const dx = aim.x - e.pos.x;
      const dy = aim.y - (e.pos.y + 1.55);
      const dz = aim.z - e.pos.z;
      f.yaw = Math.atan2(-dx, -dz);
      f.pitch = Math.atan2(dy, Math.hypot(dx, dz));
      f.buttons = BTN_ADS;
      if ((this.t > 1.5 && this.t < 2) || (this.t > 30.9 && this.t < 37)) f.buttons |= BTN_FIRE;
    }
    this.view.pushInput(f);
  }

  private lampY(): number {
    return (this.world.react?.things.byId('lantern-1')?.map.y ?? 4) + 0.4;
  }

  update(dt: number): void {
    this.acc += dt;
    while (this.acc >= SIM_DT - 1e-9) {
      this.acc -= SIM_DT;
      this.t += SIM_DT;
      this.stage(Math.round(this.t * 30));
      this.script();
      this.world.step();
      this.view.onStep();
      this.view.pushEvents(this.world.drainEvents());
      this.done++;
    }
    this.view.update(dt);
  }

  /** Free camera of a shot at `t` (null: over the hero's shoulder). */
  static camera(shot: FilmShot, t: number): { pos: Vec3; look: Vec3 } | null {
    if (shot.cam === 'me') return null;
    const c = shot.cam;
    const k = Math.min(1, Math.max(0, (t - shot.from) / (shot.to - shot.from)));
    const at = (i: number): number => c[i]! + ((c[i + 6] ?? c[i]!) - c[i]!) * k;
    return { pos: { x: at(0), y: at(1), z: at(2) }, look: { x: at(3), y: at(4), z: at(5) } };
  }
}
