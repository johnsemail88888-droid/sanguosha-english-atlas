// ViewSource for a remote client, built from host snapshots (GAME_SPEC §11).
//
//  - Jitter buffer of recent snapshots; remote entities render a little in the
//    past, interpolated between the two bracketing snapshots. How far follows
//    the link (snapshotClock.ts): just enough for the next snapshot to be there.
//  - When the buffer runs dry, entities are extrapolated from their last
//    velocity for at most 250 ms; what the next snapshot then corrects is
//    blended away, not jumped (CATCH_UP_TAU).
//  - The local hero is predicted with the shared sim/physics predictMove, one
//    fixed step per sent InputFrame (the host consumes exactly one input per
//    tick), and reconciled on every snapshot by replaying the inputs the host
//    has not yet acknowledged (ackSeq). Forced movement (dash / knockback) that
//    the host reports in `you.forced` is replayed with forcedMove. A dodge is
//    predicted from the key press (the host's own rule), it does not wait for
//    the host's word a round trip later. Residual
//    error is smoothed away (fast blend for large errors, snap for teleports).
//  - Input is sent at INPUT_HZ on the unreliable channel; each packet repeats
//    the edge actions of the previous INPUT_REDUNDANCY frames. The rate is
//    driven by elapsed time: a slow render frame (low fps) sends one frame per
//    elapsed input step (up to MAX_INPUT_BURST), so prediction and the host
//    advance by the same number of ticks. When the page loses focus the
//    controls are released immediately (releaseInput).
//  - Events are released in sync with the rendered tick (capped delay), except
//    events caused by the local hero, which are released immediately.
//  - Output entities are pooled per id (interp.ViewEntityPool): the render loop
//    allocates nothing per entity.
import type { MapData } from '../core/map';
import type { Vec3 } from '../core/math';
import {
  BTN_ADS,
  INPUT_HZ,
  INTERP_DELAY,
  SIM_DT,
  VF_AIRBORNE,
  VF_DEAD,
  VF_DODGING,
  type EntityId,
  type GameEvent,
  type GameResult,
  type InputAction,
  type InputFrame,
  type PrivateHeroView,
  type PublicPlayerView,
  type Snapshot,
  type StatusId,
  type ViewEntity,
  type ZoneView,
} from '../core/types';
import { HERO_BY_ID } from '../data/heroes';
import { MOUNT_BY_ID } from '../data/items';
import { WEAPON_BY_ID } from '../data/weapons';
import type { ViewSource } from '../render/view';
import {
  DODGE_DISTANCE,
  DODGE_TIME,
  WALK_SPEED,
  brakeForcedEnd,
  buildCollisionWorld,
  dashTicks,
  dodgeDirection,
  forcedMove,
  predictMove,
  type CollisionWorld,
  type MoveMods,
  type MoveState,
} from '../sim/physics';
import { adsMoveMul } from '../sim/handling';
import { syncThingColliders } from '../sim/react/things';
import { quantizeInput } from './codec';
import { copyEntityInto, emptyZone, extrapolateEntityInto, extrapolationTime, lerpEntityInto, lerpZoneInto, MAX_QUEUED_EVENTS, ViewEntityPool } from './interp';
import { INPUT_REDUNDANCY, type InputPacket } from './protocol';
import { CLOCK_JUMP, SnapshotClock } from './snapshotClock';
import { neutralInput } from './validate';

/** Max extrapolation beyond the newest snapshot (seconds). */
export const EXTRAPOLATION_CAP = 0.25;
/** The velocity to extrapolate with is measured over at least this long (seconds). */
const VELOCITY_SPAN = 0.06;
/** After extrapolating: how the others glide back to where they really are (time constant, seconds). */
const CATCH_UP_TAU = 0.08;
/** …unless they are further off than this (meters): shown at once. */
const CATCH_UP_MAX = 6;
/** Max time an event waits for the render clock (seconds; at least the longest snapshot delay). */
const EVENT_MAX_DELAY = 0.28;
/** Prediction errors up to this are smoothed gently (meters). */
export const SMOOTH_DISTANCE = 4;
/** Larger errors are blended quickly (~100 ms); beyond this they snap (teleport, respawn). */
export const SNAP_DISTANCE = 12;
/** Error smoothing time constant for small errors (seconds). */
const SMOOTH_TAU = 0.1;
/** Error blending time constant for large errors: ~95 % gone after 100 ms. */
const FAST_BLEND_TAU = 0.033;
/** Keep this much snapshot history (seconds). */
const BUFFER_SECONDS = 1;
const MAX_PENDING_INPUTS = 120;
/** The host's 'dodging' flag of a roll already shown comes this much after the key at most (seconds). */
const ROLL_ECHO = 2.5;
/** No frame for this long (seconds): the page was frozen or hidden. */
const OWN_STALL = 0.2;
/**
 * Input frames sent for one render frame at most (1 s): a slower frame sends
 * one frame per elapsed input step so the host sees held input for the whole
 * gap; a longer stall drops the backlog (the host released the controls).
 */
export const MAX_INPUT_BURST = INPUT_HZ;
/** HUD timers are re-derived at most this often (seconds). */
const HUD_REFRESH = 0.05;

export interface ClientViewOptions {
  map: MapData;
  localEntityId: EntityId | null;
  /** send one InputPacket to the host (unreliable) */
  sendInput: (packet: InputPacket) => void;
  /** seconds; defaults to performance.now()/1000 */
  now?: () => number;
}

interface BufferedSnapshot {
  snap: Snapshot;
  at: number;
  byId: ReadonlyMap<EntityId, ViewEntity>;
}

interface QueuedEvent {
  tick: number;
  at: number;
  ev: GameEvent;
}

interface PendingInput {
  seq: number;
  frame: InputFrame;
}

/** An entity gliding back after a wrong extrapolation: what is still to go. */
interface CatchUp {
  x: number;
  y: number;
  z: number;
}

/** Forced movement being predicted for the local hero. */
interface ForcedPrediction {
  vx: number;
  vz: number;
  /** seconds of forced movement left (host: (n − ½) ticks; 0 = only the end brake is pending) */
  left: number;
  /** the end-of-forced brake (SHU-1: speed capped at walking speed) was replayed */
  braked: boolean;
}

const cloneState = (s: MoveState): MoveState => ({
  pos: { x: s.pos.x, y: s.pos.y, z: s.pos.z },
  vel: { x: s.vel.x, y: s.vel.y, z: s.vel.z },
  onGround: s.onGround,
});

export class ClientView implements ViewSource {
  readonly map: MapData;
  private readonly cw: CollisionWorld;
  /** things whose volumes are gone (sunken boats, open gates) */
  private readonly gone = new Set<string>();
  private readonly now: () => number;
  private readonly sendInput: (p: InputPacket) => void;

  // snapshot buffer (sorted by tick)
  private buf: BufferedSnapshot[] = [];
  private readonly clock = new SnapshotClock(INTERP_DELAY);
  private renderTime: number | null = null;
  /** the snapshots the last frame was extrapolated from (null: it was interpolated) */
  private guess: { a: BufferedSnapshot | null; b: BufferedSnapshot } | null = null;
  private readonly catchUp = new Map<EntityId, CatchUp>();
  private readonly guessed: ViewEntity;

  // output
  private readonly pool = new ViewEntityPool();
  private readonly zoneOut: ZoneView = emptyZone();
  private elapsedOut = 0;
  private viewTickOut = 0;
  /** the tick the others are shown at, to the nearest (InputFrame.viewTick: lag compensation) */
  private shownTick = 0;
  private youOut: PrivateHeroView | null = null;
  private youOutSrc: PrivateHeroView | null = null;
  private youOutAt = -Infinity;
  private latestYou: PrivateHeroView | null = null;
  private latestYouAt = 0;
  private playersOut: readonly PublicPlayerView[] = [];
  private resultValue: GameResult | null = null;

  // events
  private pendingEvents: QueuedEvent[] = [];
  private readyEvents: GameEvent[] = [];

  // input + prediction
  private localEntityId: EntityId | null;
  private latestInput: InputFrame | null = null;
  private pendingActions: InputAction[] = [];
  private sentHistory: { seq: number; actions: InputAction[] }[] = [];
  /** the last frames in which something was pressed, and what of it is overdue at the host (Snapshot.ackGaps) */
  private edges: { seq: number; actions: InputAction[] }[] = [];
  private overdue: InputAction[] = [];
  private seq = 0;
  private inputAcc = 0;
  private suspended = false;
  private pending: PendingInput[] = [];
  private pred: MoveState | null = null;
  private predPrev: MoveState | null = null;
  private forced: ForcedPrediction | null = null;
  /** dodges left in the predicted state (the host's count minus the presses it has not confirmed) */
  private dodges = 0;
  /**
   * Predicted dodges: rolling until `rollUntil`; `rollEchoes` of them the host's own flag has yet
   * to show and end — a round trip later, not to be drawn again (given up on at `rollMask`).
   */
  private rollUntil = -Infinity;
  private rollMask = -Infinity;
  private rollEchoes = 0;
  private hostRolling = false;
  /** local time of the last rendered frame */
  private lastFrameAt: number | null = null;
  private readonly errOffset: Vec3 = { x: 0, y: 0, z: 0 };
  private errTau = SMOOTH_TAU;
  private readonly disp: Vec3 = { x: 0, y: 0, z: 0 };
  private lastReconciledTick = -1;
  private lastAuth: { pos: Vec3; time: number } | null = null;
  private disposed = false;

  /** diagnostics (tests / debug overlay) */
  readonly stats = { snapshots: 0, dropped: 0, extrapolating: false, inputsSent: 0, lastError: 0 };

  constructor(opts: ClientViewOptions) {
    this.map = opts.map;
    this.cw = buildCollisionWorld(opts.map);
    this.localEntityId = opts.localEntityId;
    this.sendInput = opts.sendInput;
    this.now = opts.now ?? (() => performance.now() / 1000);
    this.guessed = { id: 0, kind: 'hero', sub: '', x: 0, y: 0, z: 0, yaw: 0, pitch: 0, speed: 0, hp: 0, maxHp: 0, shield: 0, flags: 0 };
  }

  // ── inbound (called by ClientSession) ────────────────────────────────────
  /** A decoded snapshot (treated as immutable); `byId` = its entities by id, if already built. */
  onSnapshot(s: Snapshot, byIdIn?: ReadonlyMap<EntityId, ViewEntity>): void {
    if (this.disposed) return;
    const at = this.now();
    const newest = this.buf[this.buf.length - 1];
    if (newest && s.tick <= newest.snap.tick) {
      // late or duplicate packet: insert if it fills a gap, else drop
      if (this.buf.some((b) => b.snap.tick === s.tick) || s.tick < this.buf[0].snap.tick) {
        this.stats.dropped++;
        return;
      }
    }
    let byId = byIdIn;
    if (!byId) {
      const m = new Map<EntityId, ViewEntity>();
      for (const e of s.ents) m.set(e.id, e);
      byId = m;
    }
    const entry: BufferedSnapshot = { snap: s, at, byId };
    let i = this.buf.length;
    while (i > 0 && this.buf[i - 1].snap.tick > s.tick) i--;
    this.buf.splice(i, 0, entry);
    this.stats.snapshots++;
    const latest = this.buf[this.buf.length - 1].snap;
    while (this.buf.length > 3 && this.buf[1].snap.time < latest.time - BUFFER_SECONDS) this.buf.shift();

    this.clock.note(s.time, at, this.lastFrameAt !== null && at - this.lastFrameAt > OWN_STALL);

    if (s === latest) {
      this.playersOut = s.players;
      syncThingColliders(this.cw, s.ents, this.gone);
      if (s.you) {
        this.latestYou = s.you;
        this.latestYouAt = at;
        this.localEntityId = s.you.entityId;
      }
      this.reconcile(s);
    }
  }

  onEvents(tick: number, events: readonly GameEvent[]): void {
    if (this.disposed) return;
    const at = this.now();
    for (const ev of events) {
      if (this.isLocalEvent(ev)) this.readyEvents.push(ev);
      else this.pendingEvents.push({ tick, at, ev });
    }
    this.capQueues();
  }

  setResult(r: GameResult): void {
    this.resultValue = r;
  }

  /** The final public player list (sent with a late gameOver: no snapshot follows). */
  setPlayers(players: readonly PublicPlayerView[]): void {
    if (this.disposed) return;
    this.playersOut = players;
  }

  /**
   * The snapshot stream starts over (rejoin into the same match): forget the
   * snapshot buffer, the clock estimate and the unacknowledged inputs — the
   * host knows nothing of the inputs sent while the link was down. What is on
   * screen stays until the next snapshot re-establishes everything.
   */
  resetNetState(): void {
    if (this.disposed) return;
    this.buf = [];
    this.clock.reset();
    this.renderTime = null;
    this.guess = null;
    this.catchUp.clear();
    this.rollEchoes = 0;
    this.pending = [];
    this.sentHistory = [];
    this.edges = [];
    this.overdue = [];
    this.pred = null;
    this.predPrev = null;
    this.forced = null;
    this.errOffset.x = this.errOffset.y = this.errOffset.z = 0;
    this.lastReconciledTick = -1;
    this.lastAuth = null;
    this.stats.extrapolating = false;
  }

  dispose(): void {
    this.disposed = true;
    this.buf = [];
    this.pendingEvents = [];
    this.readyEvents = [];
    this.pool.clear();
  }

  private isLocalEvent(ev: GameEvent): boolean {
    const me = this.localEntityId;
    if (me === null) return false;
    switch (ev.t) {
      case 'shot':
      case 'melee':
      case 'ability':
        return ev.src === me;
      case 'hit':
        return ev.src === me || ev.target === me;
      case 'pickup':
      case 'itemUse':
      case 'reward':
        return ev.who === me;
      default:
        return false;
    }
  }

  private capQueues(): void {
    if (this.pendingEvents.length > MAX_QUEUED_EVENTS) this.pendingEvents.splice(0, this.pendingEvents.length - MAX_QUEUED_EVENTS);
    if (this.readyEvents.length > MAX_QUEUED_EVENTS) this.readyEvents.splice(0, this.readyEvents.length - MAX_QUEUED_EVENTS);
  }

  // ── prediction ───────────────────────────────────────────────────────────
  private moveMods(frame: InputFrame): MoveMods {
    const you = this.latestYou;
    const ads = (frame.buttons & BTN_ADS) !== 0;
    // walk speed with the sights up: the host's rule for the weapon in hand (sim/handling.ts adsMoveMul)
    const w = you?.weapons[you.activeSlot];
    const adsMul = adsMoveMul(w ? WEAPON_BY_ID[w.id] : undefined);
    if (you?.moveMods) return { ...you.moveMods, ads, downed: you.downed, adsMul };
    return { ...estimateMoveMods(you, ads), adsMul };
  }

  /**
   * Advance the predicted state by one input frame (one host tick, sim/world.ts updateHero).
   * Returns true when a dodge began with it.
   */
  private stepPrediction(state: MoveState, f: InputFrame): boolean {
    let rolled = false;
    let frame = this.overdue.length > 0 ? { ...f, actions: [...this.overdue, ...f.actions] } : f;
    this.overdue = [];
    // 离间: the host takes no jump or dodge from a charmed hero (sim/world.ts gatherInputs)
    if (frame.actions.length > 0 && this.hasStatus('charm')) frame = { ...frame, actions: [] };
    const mods = this.moveMods(frame);
    if (this.dodges > 0 && !(this.forced && this.forced.left > 1e-6) && !mods.rooted && !mods.downed && frame.actions.some((a) => a.a === 'dodge') && !this.hasStatus('freeze')) {
      const dir = dodgeDirection(frame);
      const l = Math.hypot(dir.x, dir.z);
      const n = dashTicks(DODGE_TIME);
      const v = DODGE_DISTANCE / (n * SIM_DT);
      this.forced = { vx: (dir.x / l) * v, vz: (dir.z / l) * v, left: (n - 0.5) * SIM_DT, braked: false };
      this.dodges--;
      rolled = true;
    }
    const forced = this.forced;
    if (forced && forced.left > 1e-6) {
      forcedMove(this.cw, state, forced.vx, forced.vz, SIM_DT);
      forced.left -= SIM_DT;
      return rolled;
    }
    if (forced && !forced.braked) {
      // first tick after the forced movement: the host caps the speed here (sim/world.ts updateHero)
      forced.braked = true;
      brakeForcedEnd(state.vel, WALK_SPEED);
    }
    this.forced = null;
    predictMove(this.cw, state, frame, SIM_DT, mods);
    return rolled;
  }

  private hasStatus(id: StatusId): boolean {
    return this.latestYou?.statuses.some((s) => s.id === id && s.remaining !== 0) ?? false;
  }

  private reconcile(s: Snapshot): void {
    const me = this.localEntityId;
    const ent = me === null ? undefined : s.ents.find((e) => e.id === me);
    if (!ent || (ent.flags & VF_DEAD) !== 0 || s.you?.dead) {
      this.pred = null;
      this.predPrev = null;
      this.forced = null;
      this.errOffset.x = this.errOffset.y = this.errOffset.z = 0;
      this.lastAuth = null;
      return;
    }
    if (s.tick <= this.lastReconciledTick) return;
    this.lastReconciledTick = s.tick;

    const authPos = { x: ent.x, y: ent.y, z: ent.z };
    let vel: Vec3 = s.you?.vel ?? { x: 0, y: 0, z: 0 };
    if (!s.you?.vel && this.lastAuth && s.time > this.lastAuth.time) {
      const dt = s.time - this.lastAuth.time;
      vel = {
        x: (authPos.x - this.lastAuth.pos.x) / dt,
        y: (authPos.y - this.lastAuth.pos.y) / dt,
        z: (authPos.z - this.lastAuth.pos.z) / dt,
      };
    }
    this.lastAuth = { pos: authPos, time: s.time };
    const onGround = s.you?.onGround ?? (ent.flags & VF_AIRBORNE) === 0;

    // acknowledged inputs are done — but what was pressed in one that had not arrived in time
    // (ackGaps) still happens with the next one the host plays
    this.overdue = [];
    if (s.ackGaps) {
      for (const h of this.edges) if (h.seq <= s.ackSeq && s.ackSeq - h.seq < 8 && s.ackGaps & (1 << (s.ackSeq - h.seq))) this.overdue.push(...h.actions);
    }
    while (this.pending.length > 0 && this.pending[0].seq <= s.ackSeq) this.pending.shift();

    // what is on screen now (prediction + residual smoothing) and the bare prediction
    const had = this.pred !== null;
    let sx = 0;
    let sy = 0;
    let sz = 0;
    let px = 0;
    let py = 0;
    let pz = 0;
    if (had) {
      const shown = this.displayPos(true);
      sx = shown.x;
      sy = shown.y;
      sz = shown.z;
      const bare = this.displayPos(false);
      px = bare.x;
      py = bare.y;
      pz = bare.z;
    }
    const f = s.you?.forced;
    this.forced =
      f && f.remaining >= 0 && Number.isFinite(f.vel.x) && Number.isFinite(f.vel.z)
        ? { vx: f.vel.x, vz: f.vel.z, left: f.remaining, braked: false }
        : null;
    this.dodges = s.you?.dodgeCharges ?? 0;
    const state: MoveState = { pos: { ...authPos }, vel: { ...vel }, onGround };
    let prev = cloneState(state);
    for (const p of this.pending) {
      prev = cloneState(state);
      this.stepPrediction(state, p.frame);
    }
    this.pred = state;
    this.predPrev = this.pending.length > 0 ? prev : cloneState(state);

    if (had) {
      const after = this.displayPos(false);
      // misprediction of this snapshot (diagnostics)
      this.stats.lastError = Math.hypot(px - after.x, py - after.y, pz - after.z);
      // visual jump the new prediction would cause: blend it away
      const ex = sx - after.x;
      const ey = sy - after.y;
      const ez = sz - after.z;
      const jump = Math.hypot(ex, ey, ez);
      if (jump > SNAP_DISTANCE) {
        // teleport / respawn / revive: show the truth at once
        this.errOffset.x = this.errOffset.y = this.errOffset.z = 0;
      } else {
        this.errOffset.x = ex;
        this.errOffset.y = ey;
        this.errOffset.z = ez;
        this.errTau = jump > SMOOTH_DISTANCE ? FAST_BLEND_TAU : SMOOTH_TAU;
      }
    }
  }

  /** Predicted render position of the local hero (a shared scratch vector). */
  private displayPos(withOffset: boolean): Vec3 {
    const out = this.disp;
    const cur = this.pred;
    if (!cur) {
      out.x = out.y = out.z = 0;
      return out;
    }
    const prev = this.predPrev ?? cur;
    const t = Math.min(1, this.inputAcc * INPUT_HZ);
    out.x = prev.pos.x + (cur.pos.x - prev.pos.x) * t;
    out.y = prev.pos.y + (cur.pos.y - prev.pos.y) * t;
    out.z = prev.pos.z + (cur.pos.z - prev.pos.z) * t;
    if (withOffset) {
      out.x += this.errOffset.x;
      out.y += this.errOffset.y;
      out.z += this.errOffset.z;
    }
    return out;
  }

  private sendFrame(): void {
    const latest = this.latestInput;
    if (!latest) return;
    const seq = ++this.seq;
    const frame = quantizeInput({
      ...latest,
      seq,
      actions: this.pendingActions,
      viewTick: this.shownTick,
    });
    this.pendingActions = [];
    const history = this.sentHistory.slice(-INPUT_REDUNDANCY);
    this.sendInput({ frame, history });
    this.stats.inputsSent++;
    this.sentHistory.push({ seq, actions: frame.actions });
    if (this.sentHistory.length > INPUT_REDUNDANCY) this.sentHistory.shift();

    if (frame.actions.length > 0) {
      this.edges.push({ seq, actions: frame.actions });
      if (this.edges.length > 8) this.edges.shift();
    }

    this.pending.push({ seq, frame });
    if (this.pending.length > MAX_PENDING_INPUTS) this.pending.shift();
    if (this.pred) {
      this.predPrev = cloneState(this.pred);
      if (this.stepPrediction(this.pred, frame)) {
        this.rollUntil = this.now() + DODGE_TIME;
        this.rollMask = this.now() + ROLL_ECHO;
        this.rollEchoes++;
      }
    }
  }

  /**
   * Let go of the controls right now: send a frame with no movement / buttons
   * (same view direction) immediately, outside the render loop. Used when the
   * window loses focus; the next pushInput takes over again.
   */
  releaseInput(): void {
    if (this.disposed) return;
    const n = neutralInput(this.latestInput);
    if (!n) return;
    this.latestInput = n;
    this.sendFrame();
  }

  /** Page hidden: release the controls and ignore input until shown again. */
  setSuspended(on: boolean): void {
    if (on === this.suspended) return;
    this.suspended = on;
    if (on) this.releaseInput();
  }

  // ── ViewSource ───────────────────────────────────────────────────────────
  pushInput(frame: InputFrame): void {
    if (this.disposed || this.suspended) return;
    const prev = this.latestInput;
    // reuse the stored frame object: pushInput runs every render frame
    const li: InputFrame = prev ?? { seq: 0, moveX: 0, moveZ: 0, yaw: 0, pitch: 0, buttons: 0, actions: [] };
    li.seq = frame.seq;
    li.moveX = frame.moveX;
    li.moveZ = frame.moveZ;
    li.yaw = frame.yaw;
    li.pitch = frame.pitch;
    li.buttons = frame.buttons;
    // li.actions stays empty: edge actions travel through pendingActions
    if (frame.aimPoint) {
      if (li.aimPoint) {
        li.aimPoint.x = frame.aimPoint.x;
        li.aimPoint.y = frame.aimPoint.y;
        li.aimPoint.z = frame.aimPoint.z;
      } else {
        li.aimPoint = { x: frame.aimPoint.x, y: frame.aimPoint.y, z: frame.aimPoint.z };
      }
    } else if (li.aimPoint) {
      delete li.aimPoint;
    }
    if (frame.aimTargetId !== undefined) li.aimTargetId = frame.aimTargetId;
    else if (li.aimTargetId !== undefined) delete li.aimTargetId;
    this.latestInput = li;
    if (frame.actions.length > 0) this.pendingActions.push(...frame.actions);
    if (this.pendingActions.length > 64) this.pendingActions.splice(0, this.pendingActions.length - 64);
  }

  update(dt: number): void {
    if (this.disposed) return;
    const now = this.now();
    if (!Number.isFinite(dt) || dt < 0) dt = 0;
    // the time that really passed: the render loop caps its dt (mountGame), but the host's ticks went
    // on during a slow frame — frames left out here would put this hero behind them for good
    if (this.lastFrameAt !== null) dt = Math.max(dt, now - this.lastFrameAt);
    this.lastFrameAt = now;

    // 1. input at a fixed rate, by elapsed time: one frame per elapsed step
    //    (a slow render frame sends the whole gap), backlog beyond a burst dropped
    const step = 1 / INPUT_HZ;
    this.inputAcc += dt;
    let due = Math.floor(this.inputAcc / step);
    this.inputAcc -= due * step;
    if (due > MAX_INPUT_BURST) due = MAX_INPUT_BURST;
    if (this.inputAcc < 0) this.inputAcc = 0; // float round-off
    for (let i = 0; i < due; i++) this.sendFrame();
    const decay = Math.exp(-dt / this.errTau);
    this.errOffset.x *= decay;
    this.errOffset.y *= decay;
    this.errOffset.z *= decay;

    // 2. render clock
    if (this.buf.length === 0) return;
    const before = this.renderTime;
    this.renderTime = this.clock.advance(now, dt);
    if (this.renderTime === null) return;
    if (before !== null && Math.abs(this.renderTime - before) > CLOCK_JUMP + dt) {
      // another moment altogether: nothing to glide from
      this.guess = null;
      this.catchUp.clear();
    }
    this.fadeCatchUp(dt);
    this.compose(now);
  }

  /** The extrapolated others glide back to their real path. */
  private fadeCatchUp(dt: number): void {
    if (this.catchUp.size === 0) return;
    const k = Math.exp(-dt / CATCH_UP_TAU);
    for (const [id, c] of this.catchUp) {
      c.x *= k;
      c.y *= k;
      c.z *= k;
      if (Math.abs(c.x) + Math.abs(c.y) + Math.abs(c.z) < 0.005) this.catchUp.delete(id);
    }
  }

  /** `b` carried on to render time `rt` with the motion since `a` (velocity over the last VELOCITY_SPAN). */
  private extrapolate(out: ViewEntity, g: { a: BufferedSnapshot | null; b: BufferedSnapshot }, e: ViewEntity, rt: number): void {
    const extra = Math.min(rt - g.b.snap.time, EXTRAPOLATION_CAP);
    const a = g.a !== null && (e.flags & VF_DEAD) === 0 ? g.a : null;
    extrapolateEntityInto(out, a?.byId.get(e.id), e, a ? g.b.snap.time - a.snap.time : 0, extrapolationTime(extra));
  }

  /**
   * The snapshot the last frame lacked is here. Where each entity would be shown by the guess
   * and where it is now known to be differ: that difference is blended away.
   */
  private noteCorrections(g: { a: BufferedSnapshot | null; b: BufferedSnapshot }, rt: number): void {
    for (const e of g.b.snap.ents) {
      const real = this.pool.get(e.id);
      if (!real || e.id === this.localEntityId || (e.flags & VF_DEAD) !== 0) continue;
      this.extrapolate(this.guessed, g, e, rt);
      const c = this.catchUp.get(e.id);
      const dx = this.guessed.x - real.x + (c?.x ?? 0);
      const dy = this.guessed.y - real.y + (c?.y ?? 0);
      const dz = this.guessed.z - real.z + (c?.z ?? 0);
      const d2 = dx * dx + dy * dy + dz * dz;
      if (d2 > CATCH_UP_MAX * CATCH_UP_MAX) this.catchUp.delete(e.id);
      else if (c) {
        c.x = dx;
        c.y = dy;
        c.z = dz;
      } else if (d2 > 1e-4) this.catchUp.set(e.id, { x: dx, y: dy, z: dz });
    }
  }

  private compose(now: number): void {
    const rt = this.renderTime as number;
    const buf = this.buf;
    let ai = -1;
    for (let i = buf.length - 1; i >= 0; i--) {
      if (buf[i].snap.time <= rt) {
        ai = i;
        break;
      }
    }
    const pool = this.pool;
    pool.begin();
    this.stats.extrapolating = false;
    const guess = this.guess;
    this.guess = null;

    if (ai === -1) {
      // render clock before the oldest snapshot: show the oldest as-is
      const first = buf[0];
      for (const e of first.snap.ents) copyEntityInto(pool.take(e.id), e);
      lerpZoneInto(this.zoneOut, first.snap.zone, first.snap.zone, 1);
      this.viewTickOut = first.snap.tick;
      this.shownTick = this.viewTickOut;
      this.elapsedOut = first.snap.elapsed;
    } else if (ai === buf.length - 1) {
      // buffer ran dry: extrapolate from the newest snapshot (capped)
      const b = buf[ai];
      let j = ai - 1;
      while (j > 0 && b.snap.time - buf[j].snap.time < VELOCITY_SPAN) j--;
      const g = { a: j >= 0 ? buf[j] : null, b };
      const extra = Math.min(rt - b.snap.time, EXTRAPOLATION_CAP);
      this.stats.extrapolating = extra > 0.001;
      if (this.stats.extrapolating) this.guess = g;
      for (const e of b.snap.ents) this.extrapolate(pool.take(e.id), g, e, rt);
      lerpZoneInto(this.zoneOut, b.snap.zone, b.snap.zone, 1);
      this.viewTickOut = b.snap.tick;
      this.shownTick = Math.round(b.snap.tick + extrapolationTime(extra) / SIM_DT);
      this.elapsedOut = b.snap.elapsed + Math.max(0, extra);
    } else {
      const a = buf[ai];
      const b = buf[ai + 1];
      const span = b.snap.time - a.snap.time;
      const t = span > 1e-6 ? Math.min(1, Math.max(0, (rt - a.snap.time) / span)) : 1;
      for (const e of b.snap.ents) {
        const out = pool.take(e.id);
        const pe = a.byId.get(e.id);
        if (pe) lerpEntityInto(out, pe, e, t);
        else copyEntityInto(out, e);
      }
      lerpZoneInto(this.zoneOut, a.snap.zone, b.snap.zone, t);
      const tick = a.snap.tick + (b.snap.tick - a.snap.tick) * t;
      this.viewTickOut = Math.floor(tick);
      this.shownTick = Math.round(tick);
      this.elapsedOut = a.snap.elapsed + (b.snap.elapsed - a.snap.elapsed) * t;
    }
    pool.end();
    // news after a guess (also when that news is again behind the render clock)
    if (guess && guess.b !== buf[buf.length - 1]) this.noteCorrections(guess, rt);
    for (const [id, c] of this.catchUp) {
      const e = pool.get(id);
      if (!e) {
        this.catchUp.delete(id);
        continue;
      }
      e.x += c.x;
      e.y += c.y;
      e.z += c.z;
    }

    // local hero: predicted position, immediate aim
    const me = this.localEntityId;
    const mine = me === null ? undefined : pool.get(me);
    if (mine && this.pred) {
      const p = this.displayPos(true);
      mine.x = p.x;
      mine.y = p.y;
      mine.z = p.z;
      mine.speed = Math.hypot(this.pred.vel.x, this.pred.vel.z);
      if (this.latestInput) {
        mine.yaw = this.latestInput.yaw;
        mine.pitch = this.latestInput.pitch;
      }
      // my own roll starts with the key, not with the host's word on it
      const host = (mine.flags & VF_DODGING) !== 0;
      if (this.hostRolling && !host && this.rollEchoes > 0) this.rollEchoes--;
      this.hostRolling = host;
      if (now >= this.rollMask) this.rollEchoes = 0;
      if (now < this.rollUntil) mine.flags |= VF_DODGING;
      else if (this.rollEchoes > 0) mine.flags &= ~VF_DODGING;
    }

    // HUD timers tick down locally between snapshots
    const you = this.latestYou;
    if (you && (you !== this.youOutSrc || now - this.youOutAt >= HUD_REFRESH)) {
      this.youOutSrc = you;
      this.youOutAt = now;
      const age = Math.max(0, now - this.latestYouAt);
      const dec = (v: number): number => (Number.isFinite(v) ? Math.max(0, v - age) : v);
      const cooldowns: Record<string, number> = {};
      for (const k of Object.keys(you.cooldowns)) cooldowns[k] = dec(you.cooldowns[k]);
      this.youOut = {
        ...you,
        cooldowns,
        dodgeCharges: this.pred ? this.dodges : you.dodgeCharges,
        reloading: dec(you.reloading),
        // being revived pauses the bleed-out (sim/rules tickDowned): the clock holds still meanwhile
        downedRemaining: you.rescue ? you.downedRemaining : dec(you.downedRemaining),
        statuses: you.statuses.map((s) => ({ id: s.id, remaining: dec(s.remaining) })),
      };
      // (dead) the 魂幡's time runs out too
      if (you.soul) this.youOut.soul = { ...you.soul, remaining: dec(you.soul.remaining) };
    }

    // release events that the render clock has reached (in-place compaction)
    const pend = this.pendingEvents;
    if (pend.length > 0) {
      let w = 0;
      for (let i = 0; i < pend.length; i++) {
        const q = pend[i];
        if (q.tick <= this.viewTickOut || now - q.at >= EVENT_MAX_DELAY) this.readyEvents.push(q.ev);
        else pend[w++] = q;
      }
      pend.length = w;
      this.capQueues();
    }
  }

  entities(): readonly ViewEntity[] {
    return this.pool.list;
  }

  get(id: EntityId): ViewEntity | undefined {
    return this.pool.get(id);
  }

  localId(): EntityId | null {
    return this.localEntityId;
  }

  local(): PrivateHeroView | null {
    return this.youOut ?? this.latestYou;
  }

  zone(): ZoneView {
    return this.zoneOut;
  }

  players(): readonly PublicPlayerView[] {
    return this.playersOut;
  }

  drainEvents(): GameEvent[] {
    const out = this.readyEvents;
    this.readyEvents = [];
    return out;
  }

  viewTick(): number {
    return this.shownTick;
  }

  elapsed(): number {
    return this.elapsedOut;
  }

  result(): GameResult | null {
    return this.resultValue;
  }

  /** Debug: newest buffered snapshot tick, render clock lag, pending inputs. */
  debugInfo(): { newestTick: number; buffered: number; pendingInputs: number; renderLag: number; delay: number; forced: boolean } {
    const newest = this.buf[this.buf.length - 1];
    return {
      newestTick: newest?.snap.tick ?? -1,
      buffered: this.buf.length,
      pendingInputs: this.pending.length,
      renderLag: newest && this.renderTime !== null ? newest.snap.time - this.renderTime : 0,
      delay: this.clock.delay,
      forced: this.forced !== null,
    };
  }
}

/** Fallback MoveMods when the host does not send `you.moveMods`. */
export function estimateMoveMods(you: PrivateHeroView | null, ads: boolean): MoveMods {
  if (!you) return { speedMul: 1, canSprint: true, canJump: true, rooted: false, ads, downed: false };
  // remaining: seconds, Infinity / -1 = until consumed (both active), 0 = expiring now
  const has = (id: string): boolean => you.statuses.some((s) => s.id === id && s.remaining !== 0);
  let speedMul = HERO_BY_ID[you.heroId]?.speedMul ?? 1;
  if (you.mount) speedMul *= MOUNT_BY_ID[you.mount]?.speedMul ?? 1;
  const w = you.weapons[you.activeSlot];
  if (w) speedMul *= WEAPON_BY_ID[w.id]?.moveSpeedMul ?? 1;
  if (has('haste')) speedMul *= 1.3;
  if (has('slow')) speedMul *= 0.7;
  if (has('freeze')) speedMul *= 0.4;
  if (has('dance')) speedMul *= 0.5;
  const rooted = has('root') || has('stun');
  const frozen = has('freeze');
  return {
    speedMul,
    canSprint: !frozen && !you.downed,
    canJump: !frozen && !you.downed && !rooted,
    rooted,
    ads,
    downed: you.downed,
  };
}
