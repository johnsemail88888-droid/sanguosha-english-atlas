// 跳身份 logic: each bot keeps its own suspicion model of every hero whose
// role it cannot see. Evidence comes only from public observations
// (observer.ts) and is interpreted from the bot's own seat (it knows its own
// role, so "someone shot me" means something different to a loyalist and to a
// rebel):
//  - hurting a crown bearer → rebel-ish (unless it was retaliation);
//  - hurting a believed loyalist / a believed rebel → rebel-ish / loyal-ish;
//  - healing or reviving a crown / an ally → aligned with them;
//  - killing a hero reveals the victim's role: killers of rebels look loyal,
//    killers of loyalists look rebel; subtle readers also re-read the dead
//    hero's past (whom it shot / healed);
//  - claims: 我是忠臣 is weak (traitors lie), 我是反贼 is an admission;
//  - escorting a crown for a long time without shooting it → loyal-ish;
//  - 保护主公 quick-chat → a little loyal-ish (anyone can say it);
//  - only the real 主公 has lord skills: a crown seen casting one is the lord.
// Only what this seat perceived feeds the model (witness.ts: the kill feed,
// chat, its own fights and heroes it saw act — never hidden events).
// Evidence decays (half-life per difficulty). Probabilities combine the
// evidence likelihoods with the public role table and are made consistent
// with it by a few Sinkhorn iterations (rows = heroes, columns = roles).
import type { AccuseWhy, Entity, EntityId, RoleId } from '../../core/types';
import type { SimApi } from '../api';
import type { DifficultyProfile } from './difficulty';
import { HIDDEN_ROLES, ownRole, roleKnownTo, tableKnowledge, wearsCrown } from './knowledge';
import type { HiddenRole, RoleCounts, TableKnowledge } from './knowledge';
import type { ObsEvent } from './observer';
import type { Sight } from './sight';
import type { Witness } from './witness';

interface Evidence {
  /** lord-side behaviour */
  pro: number;
  /** anti-lord behaviour */
  anti: number;
  /** traitor-specific evidence (claims) */
  trait: number;
  /** the part of `anti` that comes from hitting the lord side's crowns / this bot itself */
  crown: number;
}

interface Deed {
  time: number;
  kind: 'attack' | 'heal';
  target: EntityId;
  amount: number;
}

const RECOMPUTE_EVERY = 0.5;
/** fresh evidence triggers a recompute, but at most this often (fights produce evidence every tick) */
const MIN_RECOMPUTE_GAP = 0.2;
const PROXIMITY_EVERY = 2;
const DEED_MEMORY = 90;
const SINKHORN_ITERS = 10;
const SCORE_CLAMP = 8;
/** evidence per proximity read (every PROXIMITY_EVERY s) against a stranger seen loitering with another at a crown's edge */
const STAGING_READ = 0.05;
/**
 * a 忠-claimer seen dealing less than this to the lord side is still "clean": stray pellets, one
 * collateral sweep, a small burst (~4 carbine hits — C3-3: 3 hits used to start a war)
 */
const CLEAN_HARM = 90;
/** …and the lord side never finishes (executes) a 忠-claimer seen dealing less than this to it */
const FINISH_HARM = 100;
/** …the 主公 himself (a loyalist he kills costs him all his gear): only a clearly deliberate attack */
const LORD_FINISH_HARM = 250;
/** seconds a hero who killed a revealed rebel gets the benefit of the doubt for fire that caught the lord side */
const REBEL_KILL_GRACE = 20;

/** evidence of a fully trusted speaker's word, by the reason he gives ('said': a player's bare 指认) */
const HEARSAY: Record<AccuseWhy | 'said', number> = {
  edict: 2,
  will: 1.2,
  hitLord: 0.8,
  killedLoyal: 0.8,
  foughtRebel: 0.8,
  savedLord: 0.8,
  said: 0.8,
  hitLoyal: 0.6,
  helpedRebel: 0.6,
  hunch: 0.35,
};

const LORD_SIDE: ReadonlySet<RoleId> = new Set<RoleId>(['lord', 'loyalist', 'double']);

export class Beliefs {
  private readonly ev = new Map<EntityId, Evidence>();
  private readonly probs = new Map<EntityId, RoleCounts>();
  private readonly deeds = new Map<EntityId, Deed[]>();
  /** lord-skill tells per crown (only the real lord has lord skills, the 影武者 none) */
  private readonly crownTell = new Map<EntityId, number>();
  /**
   * damage each hero was seen dealing to the lord side (a crown; this bot itself when it is lord
   * side and did not shoot first) — never decays: "has this 忠-claimer ever hurt us?"
   */
  private readonly lordSideHarm = new Map<EntityId, number>();
  /** when each hero was last seen killing a (then revealed) rebel */
  private readonly rebelKillAt = new Map<EntityId, number>();
  private lastDecay = -1;
  private nextRecompute = 0;
  private lastRecompute = -99;
  private nextProximity = 0;
  private dirty = true;
  table: TableKnowledge | null = null;
  /** table base rates of the hidden roles among the unknown heroes */
  /** 指认 / 担保 already weighed (speaker, hero, kind) */
  private readonly heardLines = new Set<string>();
  private baseLoyal = 0.3;
  private baseRebel = 0.5;

  constructor(private readonly prof: DifficultyProfile) {}

  /** Consume this seat's newly perceived observations and refresh probabilities on a cadence. */
  update(sim: SimApi, self: Entity, events: readonly ObsEvent[], obs: Witness, sight: Sight): void {
    const now = sim.time;
    for (const e of events) this.apply(sim, self, obs, e);
    // decay
    if (this.lastDecay < 0) this.lastDecay = now;
    const dtDecay = now - this.lastDecay;
    if (dtDecay >= 1) {
      const k = Math.pow(0.5, dtDecay / this.prof.evidenceHalfLife);
      for (const e of this.ev.values()) {
        e.pro *= k;
        e.anti *= k;
        e.trait *= k;
        e.crown *= k;
      }
      this.lastDecay = now;
    }
    if (this.prof.subtleReads && now >= this.nextProximity) {
      this.nextProximity = now + PROXIMITY_EVERY;
      this.proximityReads(sim, self, obs, sight);
    }
    if ((this.dirty && now - this.lastRecompute >= MIN_RECOMPUTE_GAP) || now >= this.nextRecompute) {
      this.nextRecompute = now + RECOMPUTE_EVERY;
      this.lastRecompute = now;
      this.dirty = false;
      this.recompute(sim, self);
    }
  }

  private evOf(id: EntityId): Evidence {
    let e = this.ev.get(id);
    if (!e) {
      e = { pro: 0, anti: 0, trait: 0, crown: 0 };
      this.ev.set(id, e);
    }
    return e;
  }

  private remember(actor: EntityId, d: Deed): void {
    let list = this.deeds.get(actor);
    if (!list) {
      list = [];
      this.deeds.set(actor, list);
    }
    list.push(d);
    if (list.length > 64) list.splice(0, list.length - 64);
  }

  /** Is `id` a hero whose role this viewer does not know (so evidence matters)? */
  private hidden(sim: SimApi, self: Entity, id: EntityId | undefined): id is EntityId {
    if (id === undefined || id === self.id) return false;
    const e = sim.get(id);
    if (!e?.hero || e.hero.dead) return false;
    return roleKnownTo(sim, self, e) === undefined;
  }

  private apply(sim: SimApi, self: Entity, obs: Witness, ev: ObsEvent): void {
    const g = this.prof.evidenceGain;
    const target = sim.get(ev.target);
    if (!target?.hero) return;
    switch (ev.kind) {
      case 'attack': {
        if (ev.actor === undefined) return;
        this.remember(ev.actor, { time: ev.time, kind: 'attack', target: ev.target, amount: ev.amount });
        const actor = sim.get(ev.actor);
        if (!actor?.hero) return;
        // a blocked hit (dodged, nullified…) still shows intent, with the weight of a light hit
        const w = g * (Math.min(ev.amount, 120) / 60 + 0.1) * (ev.viaSquad ? 0.35 : 1) * (ev.field ? 0.2 : 1);
        // the lord side shooting someone: a weak hint that the victim is suspected (not when that is
        // this bot itself: its own fire is no evidence — it made a stray hit look ever more rebel)
        if (actor !== self && wearsCrown(sim, actor) && this.hidden(sim, self, ev.target)) this.evOf(ev.target).anti += 0.12 * w;
        if (!this.hidden(sim, self, ev.actor)) return;
        let retaliation = obs.sinceAttack(sim, ev.target, ev.actor) < 6 ? (wearsCrown(sim, target) ? 0.3 : 0.4) : 1;
        // collateral: the actor is trading fire with someone else (e.g. a loyalist fighting the
        // lord's attacker right next to him) — its hits on bystanders say little
        // (or fighting the same enemy this bot is fighting: its sweeps catch our side)
        let collateral = 1;
        for (const o of sim.heroes()) {
          if (o.id === ev.actor || o.id === ev.target || !o.hero || o.hero.dead) continue;
          if (obs.recentDamage(sim, ev.actor, o.id) >= 10 && (obs.recentDamage(sim, o.id, ev.actor) >= 10 || (o !== self && obs.recentDamage(sim, self.id, o.id) >= 10))) {
            collateral = 0.2;
            break;
          }
        }
        // a hero who just killed a revealed rebel is fighting the rebels: fire that catches the lord
        // side now is collateral (C3-3: a loyalist's 火攻 splash on the lord right after his kill)
        const onLordSide = wearsCrown(sim, target) || (target === self && LORD_SIDE.has(ownRole(self)));
        if (onLordSide && ev.time - (this.rebelKillAt.get(ev.actor) ?? -1e9) <= REBEL_KILL_GRACE) collateral = Math.min(collateral, 0.1);
        retaliation *= collateral;
        const e = this.evOf(ev.actor);
        if (ev.amount > 0 && this.harmsLordSide(sim, self, obs, ev.actor, target)) {
          // a sweep / blast that caught the lord side while the actor fought someone else counts
          // little, and so do soldiers caught in a fight (they are everywhere around the lord)
          this.lordSideHarm.set(ev.actor, (this.lordSideHarm.get(ev.actor) ?? 0) + ev.amount * (ev.viaSquad ? 0.15 : 1) * (ev.field ? 0.3 : 1) * collateral);
        }
        if (wearsCrown(sim, target) || (target === self && LORD_SIDE.has(ownRole(self)))) {
          const add = (target === self && !wearsCrown(sim, target) ? 1.4 : 2.2) * w * retaliation;
          e.anti += add;
          e.crown += add;
        } else {
          // shooting someone we know nothing about tells us nothing: only the victim's
          // deviation from the table's base rates is informative
          e.anti += w * Math.max(0, this.lordSideness(sim, self, target) - this.baseLoyal) * retaliation;
          e.pro += w * Math.max(0, this.rebelness(sim, self, target) - this.baseRebel) * retaliation;
        }
        this.dirty = true;
        return;
      }
      case 'heal':
      case 'revive': {
        if (ev.actor === undefined || ev.actor === ev.target) return;
        this.remember(ev.actor, { time: ev.time, kind: 'heal', target: ev.target, amount: ev.amount });
        if (!this.hidden(sim, self, ev.actor)) return;
        const e = this.evOf(ev.actor);
        const w = ev.kind === 'revive' ? 1.6 * g : g * Math.min(1, ev.amount / 80) * 0.8;
        if (wearsCrown(sim, target)) e.pro += 2 * w;
        else {
          e.pro += w * Math.max(0, this.lordSideness(sim, self, target) - this.baseLoyal);
          e.anti += w * Math.max(0, this.rebelness(sim, self, target) - this.baseRebel);
        }
        this.dirty = true;
        return;
      }
      case 'death': {
        const role = ev.role;
        this.ev.delete(ev.target);
        this.probs.delete(ev.target);
        this.dirty = true;
        if (!role) return;
        const rebel = role === 'rebel';
        const loyal = role === 'loyalist' || role === 'double';
        if (rebel && ev.actor !== undefined) this.rebelKillAt.set(ev.actor, ev.time);
        if (this.hidden(sim, self, ev.actor)) {
          const k = this.evOf(ev.actor);
          if (rebel) k.pro += 2.5 * g;
          else if (loyal) k.anti += 3 * g;
          else if (role === 'traitor') k.pro += 0.4 * g;
        }
        if (!this.prof.subtleReads) return;
        // re-read the history now that the victim's role is public
        const now = sim.time;
        for (const [actor, list] of this.deeds) {
          if (!this.hidden(sim, self, actor)) continue;
          for (const d of list) {
            if (d.target !== ev.target || now - d.time > DEED_MEMORY) continue;
            const w = 0.4 * g * Math.min(1, d.amount / 60);
            const k = this.evOf(actor);
            if (d.kind === 'attack') {
              if (rebel) k.pro += w;
              else if (loyal) k.anti += w;
            } else if (rebel) k.anti += 2 * w;
            else if (loyal) k.pro += 2 * w;
          }
        }
        const own = this.deeds.get(ev.target);
        if (own) {
          for (const d of own) {
            if (now - d.time > DEED_MEMORY || !this.hidden(sim, self, d.target)) continue;
            const w = 0.35 * g * Math.min(1, d.amount / 60);
            const k = this.evOf(d.target);
            if (d.kind === 'attack') {
              // rebels shoot the loyal side; loyalists shoot rebels
              if (rebel) k.pro += w;
              else if (loyal) k.anti += w;
            } else if (rebel) k.anti += 2 * w;
            else if (loyal) k.pro += 2 * w;
          }
          this.deeds.delete(ev.target);
        }
        return;
      }
      case 'claim': {
        if (!this.hidden(sim, self, ev.target)) return;
        const e = this.evOf(ev.target);
        if (ev.role === 'loyalist') e.pro += 0.35 * g;
        else if (ev.role === 'rebel') e.anti += 3 * g;
        else if (ev.role === 'traitor') e.trait += 3 * g;
        else if (ev.role === 'lord') e.anti += 0.4 * g;
        this.dirty = true;
        return;
      }
      case 'lordSkill':
        if (wearsCrown(sim, target)) this.crownTell.set(target.id, (this.crownTell.get(target.id) ?? 0) + 1);
        return;
      case 'quickchat': {
        // 保护主公 from a hero we cannot see through: a (cheap) loyal claim
        if (ev.chat !== 'protectLord' || !this.hidden(sim, self, ev.target)) return;
        this.evOf(ev.target).pro += 0.12 * g;
        this.dirty = true;
        return;
      }
      case 'accuse':
      case 'vouch':
        this.hearsay(sim, self, ev);
        return;
      default:
        return;
    }
  }

  /**
   * 指认 / 担保: somebody says what he thinks (or wants others to think) of a hero. It weighs as much
   * as this seat trusts the speaker — a known rebel's word counts the other way round — and it falls
   * back on him: whoever blames a hero this seat believes loyal looks a little worse himself.
   */
  private hearsay(sim: SimApi, self: Entity, ev: ObsEvent): void {
    const speaker = ev.actor !== undefined ? sim.get(ev.actor) : undefined;
    const target = sim.get(ev.target);
    if (!speaker?.hero || !target?.hero || speaker === self) return;
    // saying it again proves nothing new (a 密诏 or a dying man's word is worth hearing once more)
    const line = `${ev.kind}:${speaker.id}:${target.id}:${ev.why === 'edict' || ev.why === 'will' ? ev.why : ''}`;
    if (this.heardLines.has(line)) return;
    this.heardLines.add(line);
    const g = this.prof.evidenceGain;
    const blame = ev.kind === 'accuse';
    const w = g * HEARSAY[ev.why ?? 'said'];
    if (this.hidden(sim, self, target.id)) {
      const known = roleKnownTo(sim, self, speaker);
      const trust =
        known !== undefined
          ? LORD_SIDE.has(known)
            ? 1
            : known === 'rebel'
              ? -0.6
              : 0
          : // a stranger is worth a little; more (or nothing) as he stands out from the table's odds
            Math.max(0, Math.min(0.5, 0.08 + this.lordSideness(sim, self, speaker) - this.baseLoyal - this.rebelness(sim, self, speaker) + this.baseRebel));
      const e = this.evOf(target.id);
      const add = w * Math.abs(trust);
      if (blame === trust > 0) e.anti += add;
      else e.pro += add;
      this.dirty = true;
    }
    if (this.hidden(sim, self, speaker.id)) {
      // what this seat already thinks of the hero he talks about judges the speaker
      const ls = this.lordSideness(sim, self, target) - this.baseLoyal;
      const rb = this.rebelness(sim, self, target) - this.baseRebel;
      const e = this.evOf(speaker.id);
      if (blame) {
        e.anti += 0.5 * g * Math.max(0, ls);
        e.pro += 0.35 * g * Math.max(0, rb);
      } else {
        e.pro += 0.25 * g * Math.max(0, ls);
        e.anti += 0.45 * g * Math.max(0, rb);
      }
      this.dirty = true;
    }
  }

  /** Heroes seen staying near a crown without shooting it look like escorts. */
  private proximityReads(sim: SimApi, self: Entity, obs: Witness, sight: Sight): void {
    const crowns: { id: EntityId; x: number; z: number }[] = [];
    for (const e of sim.heroes()) {
      if (!e.hero || e.hero.dead || !wearsCrown(sim, e)) continue;
      const p = e === self ? e.pos : sight.locatedNow(e.id) ? sight.lastPos(e.id) : undefined;
      if (p) crowns.push({ id: e.id, x: p.x, z: p.z });
    }
    if (crowns.length === 0) return;
    const seen: { id: EntityId; x: number; z: number }[] = [];
    for (const e of sim.heroes()) {
      if (!this.hidden(sim, self, e.id) || !sight.seesNow(e.id) || wearsCrown(sim, e)) continue;
      const ep = sight.lastPos(e.id)!;
      seen.push({ id: e.id, x: ep.x, z: ep.z });
    }
    for (const e of seen) {
      for (const c of crowns) {
        if (c.id === e.id) continue;
        const d = Math.hypot(c.x - e.x, c.z - e.z);
        if (d < 14 && obs.sinceAttack(sim, e.id, c.id) > 25) {
          this.evOf(e.id).pro += 0.06 * this.prof.evidenceGain;
          break;
        }
        // hovering at the edge of a crown's reach together with another stranger — escorts come
        // close, a pair or a pack loitering 25–60 m out is a push being staged
        if (d >= 25 && d <= 60 && seen.some((o) => o !== e && Math.hypot(o.x - e.x, o.z - e.z) < 20 && Math.hypot(c.x - o.x, c.z - o.z) >= 20)) {
          this.evOf(e.id).anti += STAGING_READ * this.prof.evidenceGain;
          this.dirty = true;
          break;
        }
      }
    }
  }

  private recompute(sim: SimApi, self: Entity): void {
    const tk = tableKnowledge(sim, self);
    this.table = tk;
    const ids = tk.unknownIds;
    this.probs.clear();
    if (ids.length === 0) return;
    this.baseLoyal = tk.unknown.loyalist / ids.length;
    this.baseRebel = tk.unknown.rebel / ids.length;
    const roles = HIDDEN_ROLES.filter((r) => tk.unknown[r] > 1e-6);
    if (roles.length === 0) return;
    const m: number[][] = ids.map((id) => {
      const e = this.ev.get(id) ?? { pro: 0, anti: 0, trait: 0, crown: 0 };
      return roles.map((r) => Math.exp(clampScore(score(r, e))));
    });
    // Sinkhorn: columns sum to the expected role counts, rows to 1
    for (let it = 0; it < SINKHORN_ITERS; it++) {
      for (let c = 0; c < roles.length; c++) {
        let s = 0;
        for (let r = 0; r < ids.length; r++) s += m[r][c];
        const k = s > 1e-12 ? tk.unknown[roles[c]] / s : 0;
        for (let r = 0; r < ids.length; r++) m[r][c] *= k;
      }
      for (let r = 0; r < ids.length; r++) {
        let s = 0;
        for (let c = 0; c < roles.length; c++) s += m[r][c];
        const k = s > 1e-12 ? 1 / s : 0;
        for (let c = 0; c < roles.length; c++) m[r][c] *= k;
      }
    }
    for (let r = 0; r < ids.length; r++) {
      const p: RoleCounts = { loyalist: 0, rebel: 0, traitor: 0, opportunist: 0, bounty: 0 };
      for (let c = 0; c < roles.length; c++) p[roles[c]] = m[r][c];
      this.probs.set(ids[r], p);
    }
  }

  // ── queries ─────────────────────────────────────────────────────────────
  /** Probability that `e` has hidden role `role` (known roles give 0/1). */
  p(sim: SimApi, self: Entity, e: Entity, role: HiddenRole): number {
    const known = roleKnownTo(sim, self, e);
    if (known !== undefined) return known === role ? 1 : 0;
    const pr = this.probs.get(e.id);
    if (pr) return pr[role];
    // not yet computed: fall back to the table prior
    const tk = this.table;
    if (!tk || tk.unknownIds.length === 0) return 0;
    return tk.unknown[role] / tk.unknownIds.length;
  }

  /** 0..1: how lord-side `e` is from this viewer's seat (crowns = 1). */
  lordSideness(sim: SimApi, self: Entity, e: Entity): number {
    if (e === self) {
      const r = ownRole(self);
      return LORD_SIDE.has(r) ? 1 : r === 'traitor' ? 0.4 : r === 'rebel' ? 0 : 0.2;
    }
    const known = roleKnownTo(sim, self, e);
    if (known !== undefined) return LORD_SIDE.has(known) ? 1 : 0;
    return this.p(sim, self, e, 'loyalist');
  }

  /** 0..1: how rebel `e` is from this viewer's seat. */
  rebelness(sim: SimApi, self: Entity, e: Entity): number {
    if (e === self) {
      const r = ownRole(self);
      return r === 'rebel' ? 1 : r === 'traitor' ? 0.3 : 0;
    }
    const known = roleKnownTo(sim, self, e);
    if (known !== undefined) return known === 'rebel' ? 1 : 0;
    return this.p(sim, self, e, 'rebel');
  }

  /** Raw evidence (debug / tests). */
  evidence(id: EntityId): Readonly<Evidence> {
    return this.ev.get(id) ?? { pro: 0, anti: 0, trait: 0, crown: 0 };
  }

  /** Total evidence gathered about a hero (how much its own deeds say). */
  evidenceMagnitude(id: EntityId): number {
    const e = this.ev.get(id);
    return e ? e.pro + e.anti + e.trait : 0;
  }

  /**
   * Does `actor` hitting `target` count as harm done to the lord side? Only what this seat can
   * vouch for: a hit on a crown, or on this bot itself when it is lord side and was not shooting at
   * the actor first (return fire is no offence). Hits on other 忠-claimers / believed loyalists do
   * not count: claims are cheap and reads are guesses — a loyalist that shoots a fake-忠 rebel must
   * not look like a lord-side killer to the 主公.
   */
  private harmsLordSide(sim: SimApi, self: Entity, obs: Witness, actor: EntityId, target: Entity): boolean {
    if (wearsCrown(sim, target)) return true;
    return target === self && LORD_SIDE.has(ownRole(self)) && obs.sinceAttack(sim, target.id, actor) >= 6;
  }

  /** Damage this seat saw `id` deal to the lord side (crowns; itself when lord side, unprovoked). */
  lordSideHarmOf(id: EntityId): number {
    return this.lordSideHarm.get(id) ?? 0;
  }

  /**
   * A hero that claimed 忠臣 and has never been seen hurting the lord side: the lord side must not
   * shoot — let alone finish — it (a loyalist executed by the 主公 costs him all his gear).
   */
  cleanLoyalClaim(e: Entity): boolean {
    return e.hero?.claim === 'loyalist' && (this.lordSideHarm.get(e.id) ?? 0) < CLEAN_HARM;
  }

  /** This hero has been seen doing the lord side real harm (crowns / this bot, unprovoked). */
  provenHostile(id: EntityId): boolean {
    return (this.lordSideHarm.get(id) ?? 0) >= CLEAN_HARM;
  }

  /**
   * The lord side may finish (down / execute) this hero: anyone but a 忠-claimer, and a 忠-claimer
   * only once it has done the lord side real harm (a stray burst in a crossfire is not enough).
   */
  mayFinish(e: Entity): boolean {
    return e.hero?.claim !== 'loyalist' || (this.lordSideHarm.get(e.id) ?? 0) >= FINISH_HARM;
  }

  /**
   * The 主公 (and his squad) may bring this hero down: anyone but a 忠-claimer, and a 忠-claimer
   * only after a clearly deliberate attack on the lord side — and a downed 忠-claimer is never
   * finished at all (C3-3: executing a loyalist costs the lord all his gear).
   */
  lordMayFinish(sim: SimApi, self: Entity, e: Entity): boolean {
    const h = e.hero;
    if (!h) return true;
    const known = roleKnownTo(sim, self, e);
    if (known !== undefined) return !LORD_SIDE.has(known);
    const harm = this.lordSideHarm.get(e.id) ?? 0;
    if (h.claim === 'loyalist') return !h.downed && harm >= LORD_FINISH_HARM;
    // a stranger whose only offence is a small hit on the lord side (a stray burst — maybe a
    // loyalist who hasn't claimed) is not executed for it; more fire lifts this at once
    const ev = this.ev.get(e.id);
    const other = ev ? ev.anti - ev.crown : 0;
    return !(harm > 0 && harm < CLEAN_HARM && h.claim !== 'rebel' && other < 0.5 * this.prof.evidenceGain);
  }

  /** Lord-skill tell for a crown (casts this seat saw; > 0 = it is the real lord). */
  crownLordTell(id: EntityId): number {
    return this.crownTell.get(id) ?? 0;
  }

  /** Force a recompute on the next update (tests). */
  invalidate(): void {
    this.dirty = true;
  }
}

function score(role: HiddenRole, e: Evidence): number {
  const p = e.pro;
  const a = e.anti;
  switch (role) {
    case 'loyalist':
      return p - 1.2 * a;
    case 'rebel':
      return a - 1.2 * p;
    case 'traitor':
      return 0.8 * Math.min(p, a) + e.trait - 0.25 * Math.abs(p - a);
    case 'opportunist':
      return -0.35 * (p + a);
    case 'bounty':
      return -0.3 * (p + a);
    default:
      return 0;
  }
}

const clampScore = (s: number): number => (s > SCORE_CLAMP ? SCORE_CLAMP : s < -SCORE_CLAMP ? -SCORE_CLAMP : s);
