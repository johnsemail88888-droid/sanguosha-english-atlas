// 指认 / 担保 / 喊冤: what a bot says out loud about the others. Everything it says comes from what
// this seat witnessed (Beliefs, Witness) or read in a 密诏 — and a rebel or the 内奸 may lie about it.
// The lines name a hero and a reason, so players can follow (and doubt) the table's reasoning; the
// other bots weigh them by how much they trust the speaker (Beliefs 'accuse' / 'vouch').
import type { Rng } from '../../core/rng';
import type { AccuseWhy, Entity, EntityId, InputFrame, RoleId } from '../../core/types';
import { ACCUSE_CHAT, DENY_CHAT, VOUCH_CHAT } from '../../core/types';
import type { BotView } from './botTypes';
import { ownRole, roleKnownTo, wearsCrown } from './knowledge';
import type { ObsEvent } from './observer';

/** one bot speaks up at most this often (s) … */
const OWN_GAP = 16;
/** … and leaves a hero alone someone else has just named the same way */
const SAME_GAP = 14;
/** harm seen done to the lord side before a loyal bot calls a hero out for it (a stray burst is forgiven) */
const HARM_CALL = 55;
/** a hunch: this sure, on this much evidence, and rarely */
const HUNCH_P = 0.78;
const HUNCH_GAP = 50;
/** false 指认 a rebel / the 内奸 tries per match at most */
const MAX_FRAMES = 3;

interface Line {
  id: typeof ACCUSE_CHAT | typeof VOUCH_CHAT | typeof DENY_CHAT;
  target: EntityId;
  why?: AccuseWhy;
  /** say it from this sim time on (nobody answers in the same tick)… */
  at: number;
  /** …and not after this */
  until: number;
}

const LORD_SIDE: ReadonlySet<RoleId> = new Set<RoleId>(['lord', 'loyalist', 'double']);

export class Talker {
  private lastAt = -99;
  private queue: Line[] = [];
  private readonly said = new Map<string, number>();
  private readonly heardAt = new Map<string, number>();
  private readonly read = new Set<EntityId>();
  private frames = 0;
  private lastHunch = 60;
  private nextLook = 0;
  /** seeded: does this rebel / 内奸 frame people, and how readily does anyone talk */
  private readonly schemer: number;

  constructor(private readonly rng: Rng) {
    this.schemer = rng.next();
  }

  /** Public lines and deeds this seat perceived this tick. */
  hear(v: BotView, heard: readonly ObsEvent[]): void {
    const { self, now, sim } = v;
    const mine = ownRole(self);
    for (const ev of heard) {
      if ((ev.kind === 'accuse' || ev.kind === 'vouch') && ev.actor !== undefined) {
        this.heardAt.set(`${ev.kind}:${ev.target}`, now);
        // 「冤枉！」 — a loyal hero always answers, a hidden rebel mostly does, an admitted one does not
        if (ev.kind === 'accuse' && ev.target === self.id && ev.actor !== self.id && self.hero!.claim !== 'rebel') {
          const p = LORD_SIDE.has(mine) ? 0.95 : 0.7;
          if (!wearsCrown(sim, self) && this.rng.next() < p) this.push({ id: DENY_CHAT, target: ev.actor, at: now + 1.2 + this.rng.next() * 1.6, until: now + 7 });
        }
        continue;
      }
      if (ev.kind !== 'death' || ev.actor === undefined || ev.actor === self.id) continue;
      const killer = sim.get(ev.actor);
      if (!killer?.hero || killer.hero.dead || roleKnownTo(sim, self, killer) !== undefined) continue;
      if (ev.role === 'loyalist' || ev.role === 'double') {
        // (a rebel applauds in silence)
        if (LORD_SIDE.has(mine) || (mine === 'traitor' && this.schemer < 0.6)) this.push({ id: ACCUSE_CHAT, target: killer.id, why: 'killedLoyal', at: now + 1 + this.rng.next() * 2, until: now + 9 });
      } else if (ev.role === 'rebel' && LORD_SIDE.has(mine) && this.rng.next() < 0.5) {
        this.push({ id: VOUCH_CHAT, target: killer.id, why: 'foughtRebel', at: now + 1.5 + this.rng.next() * 2, until: now + 9 });
      }
    }
  }

  private push(l: Line): void {
    if (this.queue.length < 4 && !this.queue.some((q) => q.id === l.id && q.target === l.target)) this.queue.push(l);
  }

  /** Emit at most one line into the frame. */
  speak(v: BotView, f: InputFrame): void {
    const { now, sim, self } = v;
    if (now >= this.nextLook) {
      this.nextLook = now + 0.7;
      this.look(v);
    }
    if (this.queue.length === 0) return;
    this.queue = this.queue.filter((l) => l.until >= now && !sim.get(l.target)?.hero?.dead);
    const i = this.queue.findIndex((l) => l.at <= now);
    if (i < 0) return;
    const l = this.queue[i];
    // answering back is always allowed; the rest keeps its distance from the last line
    if (now - this.lastAt < (l.id === DENY_CHAT ? 6.2 : l.why === 'edict' ? 8 : OWN_GAP)) return;
    this.queue.splice(i, 1);
    const key = `${l.id}:${l.target}`;
    if (l.id !== DENY_CHAT) {
      if (now - (this.said.get(key) ?? -99) < 60) return;
      // somebody just said the same: once is enough (a 密诏 is news either way)
      if (l.why !== 'edict' && now - (this.heardAt.get(key) ?? -99) < SAME_GAP) return;
      // never contradict oneself out loud
      if (this.said.has(`${l.id === ACCUSE_CHAT ? VOUCH_CHAT : ACCUSE_CHAT}:${l.target}`) && l.why !== 'killedLoyal' && l.why !== 'edict') return;
    }
    this.said.set(key, now);
    this.lastAt = now;
    f.actions.push({ a: 'quickchat', id: l.id, target: l.target, ...(l.why ? { why: l.why } : null) });
    void self;
  }

  /** Anything worth saying about someone? */
  private look(v: BotView): void {
    const { sim, self, now, beliefs, prof } = v;
    const mine = ownRole(self);
    this.edictNews(v, mine);
    if (now < 45 || self.hero!.downed) return;
    const loyal = LORD_SIDE.has(mine);
    for (const x of sim.heroes()) {
      if (x === self || !x.hero || x.hero.dead || wearsCrown(sim, x)) continue;
      const known = roleKnownTo(sim, self, x);
      if (loyal && known === undefined && x.hero.claim !== 'rebel' && beliefs.lordSideHarmOf(x.id) >= HARM_CALL && beliefs.rebelness(sim, self, x) + beliefs.p(sim, self, x, 'traitor') > 0.5) {
        this.push({ id: ACCUSE_CHAT, target: x.id, why: 'hitLord', at: now + 0.4 + this.rng.next(), until: now + 6 });
      }
    }
    if (loyal && prof.subtleReads && now - this.lastHunch > HUNCH_GAP) {
      const x = this.pick(v, (e) => (e.hero!.claim !== 'rebel' && beliefs.evidenceMagnitude(e.id) >= 0.7 ? beliefs.rebelness(sim, self, e) : 0), HUNCH_P);
      if (x) {
        this.lastHunch = now;
        this.push({ id: ACCUSE_CHAT, target: x.id, why: 'hunch', at: now + this.rng.next() * 3, until: now + 12 });
      }
    }
    // the schemers: a rebel nobody has caught points at a loyal hero, the 内奸 at whoever keeps the balance
    const hidden = self.hero!.claim !== 'rebel' && (mine === 'rebel' || mine === 'traitor');
    if (hidden && now > 90 && this.frames < MAX_FRAMES && this.schemer < (mine === 'traitor' ? 0.9 : 0.8) && now - this.lastHunch > HUNCH_GAP) {
      const x = this.pick(v, (e) => beliefs.lordSideness(sim, self, e), 0.55);
      if (x) {
        this.lastHunch = now;
        this.frames++;
        this.push({ id: ACCUSE_CHAT, target: x.id, why: this.rng.next() < 0.5 ? 'hitLoyal' : this.rng.next() < 0.6 ? 'hitLord' : 'hunch', at: now + this.rng.next() * 4, until: now + 12 });
      }
    }
  }

  private pick(v: BotView, score: (e: Entity) => number, min: number): Entity | undefined {
    let best: Entity | undefined;
    let bs = min;
    for (const e of v.sim.heroes()) {
      if (e === v.self || !e.hero || e.hero.dead || wearsCrown(v.sim, e) || roleKnownTo(v.sim, v.self, e) !== undefined) continue;
      if (!v.sight.seenWithin(e.id, 40)) continue;
      const s = score(e);
      if (s > bs) {
        bs = s;
        best = e;
      }
    }
    return best;
  }

  /** What this bot makes of a role it just read. */
  private edictNews(v: BotView, mine: RoleId): void {
    const intel = v.self.hero!.intel;
    if (!intel) return;
    for (const k of Object.keys(intel)) {
      const id = Number(k);
      if (this.read.has(id)) continue;
      this.read.add(id);
      const role = intel[id];
      const foe = !LORD_SIDE.has(role);
      const at = v.now + 1.5 + this.rng.next() * 1.5;
      const say = (kind: typeof ACCUSE_CHAT | typeof VOUCH_CHAT): void => this.push({ id: kind, target: id, why: 'edict', at, until: at + 10 });
      if (LORD_SIDE.has(mine)) say(foe ? ACCUSE_CHAT : VOUCH_CHAT);
      else if (mine === 'rebel') {
        // the loyal hero is framed, a fellow rebel covered, the 内奸 given up for real
        if (role === 'traitor' || (!foe && this.schemer < 0.75)) say(ACCUSE_CHAT);
        else if (role === 'rebel' && this.schemer < 0.55) say(VOUCH_CHAT);
      } else if (mine === 'traitor') {
        if (role === 'rebel') say(this.schemer < 0.8 ? ACCUSE_CHAT : VOUCH_CHAT);
        else if (this.schemer < 0.5) say(ACCUSE_CHAT);
        else say(VOUCH_CHAT);
      }
    }
  }

  /** 遗言: whom a bot names with its last words (undefined = it dies silent). */
  lastWords(v: BotView): { id: string; target: EntityId } | undefined {
    const mine = ownRole(v.self);
    const { sim, self, beliefs } = v;
    if (LORD_SIDE.has(mine)) {
      // (nobody needs to be told about a rebel who said so himself)
      const x = this.pickKnown(v, (e) => (e.hero!.claim === 'rebel' ? 0 : roleKnownTo(sim, self, e) !== undefined ? (LORD_SIDE.has(roleKnownTo(sim, self, e)!) ? 0 : 1) : beliefs.rebelness(sim, self, e) + beliefs.p(sim, self, e, 'traitor') * 0.6), 0.7);
      return x ? { id: ACCUSE_CHAT, target: x.id } : undefined;
    }
    if (mine === 'rebel' && this.schemer < 0.6) {
      // his card lies open: everyone knows it is a rebel talking — he still tries to sow doubt
      const x = this.pickKnown(v, (e) => beliefs.lordSideness(sim, self, e), 0.6);
      return x ? { id: ACCUSE_CHAT, target: x.id } : undefined;
    }
    if (mine === 'traitor') {
      const x = this.pickKnown(v, (e) => beliefs.rebelness(sim, self, e), 0.6);
      return x ? { id: ACCUSE_CHAT, target: x.id } : undefined;
    }
    return undefined;
  }

  private pickKnown(v: BotView, score: (e: Entity) => number, min: number): Entity | undefined {
    let best: Entity | undefined;
    let bs = min;
    for (const e of v.sim.heroes()) {
      if (e === v.self || !e.hero || e.hero.dead || wearsCrown(v.sim, e)) continue;
      const s = score(e);
      if (s > bs) {
        bs = s;
        best = e;
      }
    }
    return best;
  }
}
