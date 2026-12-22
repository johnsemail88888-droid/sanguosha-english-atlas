// When a guest's input frames are played on the host (one per guest).
//
// A guest makes one input frame per host tick (INPUT_HZ = SIM_HZ; a slow page makes them in
// clumps, an older build fewer than that after a hitch) and predicts his hero with it; the
// frames arrive unevenly — late in clumps after a lost packet, ahead of time after a quick one. Playing them strictly in arrival order made that visible twice: a tick without a
// frame repeated the last one AND the late frame was played as well (the hero ran a step
// further than his own screen said: a correction), and every such step stayed in the queue as
// latency (his keys counted up to three ticks later, for the rest of the match).
//
// Here every tick has its frame number (a slot). A frame that is not there in time is stood in
// for by the newest one we have — what a held key does anyway — and its slot counts as played:
// the guest's prediction, which moved him once for that frame, stays right. When it does arrive,
// only what happened once in it (key presses, a click) is carried into the next frame.
//
// The lead (how long frames wait before their slot) follows the link: a repeated tick is
// inserted when too many frames come late, one frame is folded into the next when all of them
// have come early for a while. Both cost one step (~0.2 m) of correction once, so an idle
// moment is preferred for them. When every frame comes late, tick after tick (the link became
// slower, or the guest's page skipped some), the slots are set back to where the guest is.
import type { InputAction, InputFrame } from '../core/types';
import { BTN_FIRE } from '../core/types';

/** Arrival margins looked at to judge the lead (frames; 2 s). */
export const MARGIN_WINDOW = 60;
/** …and at least this many before a verdict. */
const MIN_SAMPLES = 20;
/** More than this share of the frames late ⇒ wait one tick longer. */
export const LATE_HIGH = 0.2;
/** At most this share would come late with one tick less ⇒ wait one tick less. */
export const LATE_LOW = 0.08;
/** A clump of late frames (one stall) counts as this many at most. */
const STALL_COUNTS_AS = 2;
/** Ticks with news from the guest, in a row, that all came too late: the slots run ahead of him. */
const BEHIND_TICKS = 4;
/** Longest lead (ticks): a guest at a few frames a second sends clumps longer than any sane wait. */
export const MAX_LEAD = 4;
/** Frames kept at most (a clump after a stall); beyond, the oldest are folded into the next. */
export const MAX_QUEUED_FRAMES = 6;
/** How long a wanted lead change waits for a moment when it costs nothing (ticks). */
const IDLE_WAIT_TICKS = 15;
/** Frame numbers remembered against duplicates. */
const SEEN_SPAN = 128;
/** Edge actions carried over from late frames at most. */
const MAX_CARRIED = 32;

export interface PlayoutTick {
  /** hand this frame to the sim (null: the sim keeps repeating its latest one) */
  apply: InputFrame | null;
}

/** Nothing in this frame moves the hero: one more or one less of it cannot be seen. */
const isIdle = (f: InputFrame | null): boolean => f !== null && f.moveX === 0 && f.moveZ === 0;

export class InputPlayout {
  /** the last slot played (its frame, or a stand-in): what the snapshots acknowledge */
  private cursor = 0;
  /** frames ahead of the cursor, by seq */
  private readonly queue: InputFrame[] = [];
  /** the slots run; false before the first frame and after release() */
  private running = false;
  /** last frame handed to the sim */
  private lastFrame: InputFrame | null = null;
  /** a late frame, newer than the last one applied: the better stand-in */
  private standIn: InputFrame | null = null;
  /** what late frames still owe: their edge actions, and a click nobody saw */
  private carried: InputAction[] = [];
  private click: InputFrame | null = null;
  /** the sim's last frame had the fire button down */
  private firing = false;
  /** fire button of the frames seen lately (was a press new?) */
  private readonly fireAt = new Map<number, boolean>();
  /** rescued actions: their own frame number → the frame that brought them */
  private readonly carriers = new Map<number, number>();
  private readonly seen = new Set<number>();
  private newest = 0;
  /** no gaps are reported up to here (frames from before the slots ran) */
  private gapFloor = 0;
  /** arrival margins: slots ahead of the cursor (≤ 0 = late) */
  private margins: number[] = [];
  private want: 'hold' | 'skip' | null = null;
  private wantFor = 0;
  private starved = 0;
  /** a frame came since the last tick / such ticks in a row without one that was in time */
  private heard = false;
  private behind = 0;

  /** diagnostics */
  readonly stats = { applied: 0, stoodIn: 0, late: 0, holds: 0, skips: 0, folded: 0, setBack: 0 };

  /** The newest slot the hero's state contains (Snapshot.ackSeq). */
  get ack(): number {
    return this.cursor;
  }

  /** Bit i: what was pressed in frame ack − i has not been played yet: it is not here, or came with a later one (Snapshot.ackGaps). */
  get gaps(): number {
    let m = 0;
    for (let i = 0; i < 8; i++) {
      const seq = this.cursor - i;
      const carrier = this.carriers.get(seq);
      const open = carrier !== undefined ? carrier > this.cursor : !this.seen.has(seq);
      if (seq > this.gapFloor && open) m |= 1 << i;
    }
    return m;
  }

  /** Ticks since a frame of the guest was last played. */
  get starvedTicks(): number {
    return this.starved;
  }

  /** The last frame handed to the sim. */
  get last(): InputFrame | null {
    return this.lastFrame;
  }

  /** Frames waiting for their slot. */
  get queued(): number {
    return this.queue.length;
  }

  /** This frame number was here already (a duplicate, or its actions came with a later one). */
  isSeen(seq: number): boolean {
    return seq <= this.newest - SEEN_SPAN || this.seen.has(seq);
  }

  /**
   * A frame arrived. `history`: the edge actions of the frames before it (InputPacket): those
   * of a frame that never came are done with this one.
   */
  push(f: InputFrame, history: readonly { seq: number; actions: InputAction[] }[] = []): void {
    if (this.isSeen(f.seq)) return;
    const rescued: InputAction[] = [];
    for (const h of [...history].sort((a, b) => a.seq - b.seq)) {
      if (h.seq >= f.seq || h.actions.length === 0 || this.isActionsSeen(h.seq)) continue;
      this.markActions(h.seq);
      this.carriers.set(h.seq, f.seq);
      rescued.push(...h.actions);
    }
    if (this.isActionsSeen(f.seq)) f.actions = [];
    this.markActions(f.seq);
    if (rescued.length > 0) f.actions = [...rescued, ...f.actions];
    this.markSeen(f.seq);
    this.fireAt.set(f.seq, (f.buttons & BTN_FIRE) !== 0);
    this.heard = true;
    if (this.running) this.noteMargin(f.seq - this.cursor);
    if (this.running && f.seq <= this.cursor) {
      // its slot is played already
      this.stats.late++;
      this.fold(f);
      if (this.lastFrame === null || f.seq > this.lastFrame.seq) this.standIn = f;
      return;
    }
    let i = this.queue.length;
    while (i > 0 && this.queue[i - 1].seq > f.seq) i--;
    this.queue.splice(i, 0, f);
    if (this.queue.length > MAX_QUEUED_FRAMES) {
      const old = this.queue.shift() as InputFrame;
      this.stats.folded++;
      if (this.running) {
        this.margins = this.margins.map((m) => m - (old.seq - this.cursor));
        this.cursor = old.seq;
      }
      this.fold(old);
    }
  }

  /** The next tick: which frame the sim gets. */
  next(): PlayoutTick {
    const q = this.queue;
    if (!this.running) {
      if (q.length === 0) {
        this.starved++;
        return { apply: null };
      }
      // (re)start behind the newest frame: what piled up during a stall is history
      this.running = true;
      this.margins = [];
      this.want = null;
      const keep = Math.min(q.length, 1);
      while (q.length > keep) this.fold(q.shift() as InputFrame);
      this.cursor = q[0].seq - 1;
      this.gapFloor = this.cursor;
    }
    if (this.newest > this.cursor) this.behind = 0;
    else if (this.heard && ++this.behind >= BEHIND_TICKS) {
      // (his newest frame, a late one, is the stand-in of this very tick)
      this.cursor = this.newest;
      this.leadChanged();
      this.behind = 0;
      this.heard = false;
      this.stats.setBack++;
      this.starved++;
      return { apply: this.takeStandIn() };
    }
    this.heard = false;
    this.judge();
    if (this.want) this.wantFor++;
    const slotMissing = q.length === 0 || q[0].seq !== this.cursor + 1;
    if (this.want === 'hold' && (slotMissing || isIdle(this.lastFrame) || this.wantFor > IDLE_WAIT_TICKS)) {
      // this tick belongs to no slot: every later frame gets one tick more to arrive
      this.leadChanged();
      this.stats.holds++;
      this.starved++;
      return { apply: this.takeStandIn() };
    }
    if (this.want === 'skip' && q.length >= 2 && !slotMissing && (isIdle(q[0]) || this.wantFor > IDLE_WAIT_TICKS)) {
      const f = q.shift() as InputFrame;
      this.cursor = f.seq;
      this.fold(f);
      this.leadChanged();
      this.stats.skips++;
    }
    const slot = this.cursor + 1;
    this.cursor = slot;
    if (q.length > 0 && q[0].seq === slot) {
      this.starved = 0;
      this.standIn = null;
      this.stats.applied++;
      return { apply: this.settle(q.shift() as InputFrame) };
    }
    this.starved++;
    this.stats.stoodIn++;
    return { apply: this.takeStandIn() };
  }

  /**
   * The guest has been silent for too long and his controls were let go (the host gives the
   * sim a neutral frame): his slots stop until he is heard again.
   */
  release(): void {
    this.running = false;
    this.standIn = null;
    this.click = null;
    this.firing = false; // (the neutral frame)
    this.behind = 0;
  }

  /** Silent and let go (release), not heard since. */
  get released(): boolean {
    return !this.running;
  }

  // ── internals ─────────────────────────────────────────────────────────────
  private readonly actionsSeen = new Set<number>();

  private isActionsSeen(seq: number): boolean {
    return seq <= this.newest - SEEN_SPAN || this.actionsSeen.has(seq);
  }

  private markActions(seq: number): void {
    this.actionsSeen.add(seq);
  }

  private markSeen(seq: number): void {
    this.seen.add(seq);
    if (seq <= this.newest) return;
    this.newest = seq;
    if (this.seen.size + this.actionsSeen.size < SEEN_SPAN * 3) return;
    for (const c of [this.seen, this.actionsSeen, this.fireAt, this.carriers]) for (const s of c.keys()) if (s <= seq - SEEN_SPAN) c.delete(s);
  }

  /** `f` is not played itself: keep what happened once in it for the next frame that is. */
  private fold(f: InputFrame): void {
    if (f.actions.length > 0) {
      this.carried.push(...f.actions);
      if (this.carried.length > MAX_CARRIED) this.carried.splice(0, this.carried.length - MAX_CARRIED);
      f.actions = [];
    }
    // (a frame overtaken by the one after it, played with the button still down: that was this press)
    const shown = this.firing && this.lastFrame !== null && this.lastFrame.seq > f.seq && this.fireAt.get(f.seq + 1) === true;
    if (!shown && this.pressedIn(f)) this.click = f;
  }

  /** The fire button went down in `f` (it was up in the nearest frame before it that we know). */
  private pressedIn(f: InputFrame): boolean {
    if ((f.buttons & BTN_FIRE) === 0) return false;
    for (let s = f.seq - 1; s > f.seq - 16; s--) {
      const fire = this.fireAt.get(s);
      if (fire !== undefined) return !fire;
    }
    return !this.firing;
  }

  /** `f` goes to the sim now, with what the frames folded before it still owe. */
  private settle(f: InputFrame): InputFrame {
    if (this.carried.length > 0) {
      f.actions = [...this.carried, ...f.actions];
      this.carried = [];
    }
    if (this.click) {
      // a press within frames nobody played still fires, where it was aimed
      const held = (f.buttons & BTN_FIRE) !== 0;
      if (this.firing) {
        // the sim has the button down: let go of it for this tick, the press is the next one
        if (held) f.buttons &= ~BTN_FIRE;
      } else {
        if (!held) {
          f.buttons |= BTN_FIRE;
          f.aimPoint = this.click.aimPoint;
          f.aimTargetId = this.click.aimTargetId;
          f.viewTick = this.click.viewTick;
        }
        this.click = null;
      }
    }
    this.firing = (f.buttons & BTN_FIRE) !== 0;
    this.lastFrame = f;
    return f;
  }

  private takeStandIn(): InputFrame | null {
    const s = this.standIn;
    this.standIn = null;
    if (!s || (this.lastFrame !== null && s.seq <= this.lastFrame.seq)) return null;
    this.starved = 0; // (late, but heard)
    return this.settle(s);
  }

  private noteMargin(m: number): void {
    this.margins.push(m);
    if (this.margins.length > MARGIN_WINDOW) this.margins.shift();
  }

  /** The slots moved against the arrivals: judge the new lead on new evidence. */
  private leadChanged(): void {
    this.margins = [];
    this.want = null;
    this.wantFor = 0;
  }

  /** Is the lead right for how the frames arrive? */
  private judge(): void {
    const ms = this.margins;
    const n = ms.length;
    if (n < MIN_SAMPLES) return;
    let late = 0;
    let tight = 0;
    let lead = 0;
    let run = 0;
    for (let i = 0; i <= n; i++) {
      if (i < n && ms[i] <= 0) {
        run++;
      } else if (run > 0) {
        // one stall (a clump of late frames) is no reason to wait longer all the time
        late += Math.min(run, STALL_COUNTS_AS);
        run = 0;
      }
      if (i < n) {
        if (ms[i] <= 1) tight++;
        lead += ms[i];
      }
    }
    let want: 'hold' | 'skip' | null = null;
    if (late > n * LATE_HIGH && lead / n < MAX_LEAD) want = 'hold';
    else if (n >= MARGIN_WINDOW && tight <= n * LATE_LOW) want = 'skip';
    if (want !== this.want) {
      this.want = want;
      this.wantFor = 0;
    }
  }
}
