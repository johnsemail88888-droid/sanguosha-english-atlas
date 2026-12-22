// The 演武场 with the real simulation behind it (?mode=react&live=1): five heroes, no bots' business, and a
// first shot at the lantern so there is something to watch. Uses only the public side of the sim, so it
// runs with or without the reaction rules in it (without them the shot is all that happens).
import { SIM_DT, BTN_FIRE, defaultSettings, emptyInput, type InputFrame, type MatchSettings, type RoleId } from '../../core/types';
import { LocalView } from '../../net/localView';
import { playground } from '../../sim/react/playground';
import { createWorld, type World } from '../../sim/world';
import type { ViewSource } from '../view';

const ROLES: RoleId[] = ['lord', 'rebel', 'loyalist', 'traitor', 'rebel'];
const HEROES = ['zhouyu', 'huanggai', 'guanyu', 'sunshangxiang', 'zhangfei'];
/** where they stand (x, z, yaw): the shooter first */
const AT: readonly (readonly [number, number, number])[] = [[-26, -33, 0], [-2, 27, 0], [2, 31, 0], [12, 34, 0.4], [6, 38, 0]];
/** a fresh wind toward the river (+z), so that one lantern is enough for the whole chain */
const WIND = { yaw: Math.PI, speed: 8 };
/** the shot at the lantern (s), when nobody plays */
const SHOT_AT = 2.5;

export class ReactLive {
  readonly world: World;
  readonly view: ViewSource;
  private readonly local: LocalView;
  private acc = 0;
  private seq = 1;
  t = 0;

  /** `play`: the local hero is yours (the page's input goes to him); otherwise he shoots the lantern down. */
  constructor(private readonly play: boolean) {
    const settings: MatchSettings = { ...defaultSettings(), playerCount: 5 };
    const map = playground();
    map.wind = { ...WIND };
    this.world = createWorld(
      { settings, seed: 7, seats: ROLES.map((role, i) => ({ seat: i, playerId: `p${i}`, name: HEROES[i], isBot: false, role, heroId: HEROES[i] })) },
      { map, ambient: false, zone: false, airdrops: false, squads: false, nav: false, onWarn: () => {} },
    );
    for (const e of this.world.heroList()) {
      const [x, z, yaw] = AT[e.hero?.seat ?? 0] ?? AT[0];
      e.pos = { x, y: this.world.groundHeight(x, z), z };
      e.vel = { x: 0, y: 0, z: 0 };
      e.yaw = yaw;
    }
    this.world.markGridDirty();
    this.world.step();
    this.world.drainEvents();
    this.local = new LocalView(this.world, 'p0', () => this.acc / SIM_DT);
    this.view = this.local;
  }

  /** The page's own input (play). */
  input(f: InputFrame): void {
    if (this.play) this.local.pushInput(f);
  }

  update(dt: number): void {
    this.t += dt;
    this.acc += dt;
    while (this.acc >= SIM_DT) {
      this.acc -= SIM_DT;
      if (!this.play) this.script();
      this.world.step();
      this.local.onStep();
      this.local.pushEvents(this.world.drainEvents());
    }
    this.local.update(dt);
  }

  private script(): void {
    const w = this.world;
    const lamp = w.map.things?.find((t) => t.id === 'lantern-1');
    const me = w.heroList().find((e) => e.hero?.seat === 0);
    if (!lamp || !me) return;
    const eye = w.eyePos(me);
    const at = { x: lamp.x, y: lamp.y + 0.3, z: lamp.z };
    const yaw = Math.atan2(-(at.x - eye.x), -(at.z - eye.z));
    const pitch = Math.atan2(at.y - eye.y, Math.hypot(at.x - eye.x, at.z - eye.z));
    const fire = this.t > SHOT_AT && this.t < SHOT_AT + 1.2 && Math.floor(this.t * 5) % 2 === 0;
    w.setInput('p0', { ...emptyInput(this.seq++), yaw, pitch, buttons: fire ? BTN_FIRE : 0, aimPoint: at });
  }
}
