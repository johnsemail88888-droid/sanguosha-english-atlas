// How far in the past a guest shows the others (ClientView).
//
// The others are drawn between two snapshots, so the picture must lag by at least the time the
// next snapshot takes to come. That was a fixed 100 ms: too much on a good link (they were
// shown older than needed), too little on a bad one — the buffer ran dry, they slid on by
// guesswork and jumped back. Here the lag is measured: for every snapshot, the delay at which it
// would have come just in time; the lag shown is what covers almost all of them (QUANTILE),
// forgetting with DECAY_S. The render clock is slewed towards it a few percent at a time, which
// nobody sees.

/** Share of the playing time the next snapshot must be there for (the rest is extrapolated and blended). */
export const QUANTILE = 0.9;
/** Bounds of the delay (seconds). The host's lag compensation covers it plus round trips up to 0.15 s (LAG_COMP_MAX_TICKS). */
export const MIN_DELAY = 0.04;
export const MAX_DELAY = 0.25;
/** Before anything is known (seconds): INTERP_DELAY, weighing like this much playing time. */
const PRIOR_WEIGHT = 0.4;
/** Time constant with which old arrivals are forgotten (seconds). */
export const DECAY_S = 6;
/** Extra on top of the measured delay (seconds): timers, frame phase. */
const MARGIN = 0.004;
/** Histogram of needed delays: bin width (seconds) and count (the last bin holds the rest). */
const BIN = 0.005;
const BINS = 100;
/** The quickest trip of the last BASE_WINDOW_S…2× that is the reference of all lateness. */
const BASE_WINDOW_S = 6;
/**
 * …unless every one of the last STEP_SAMPLES trips took STEP_S longer: the host's clock stopped
 * for a moment (its loop drops what it cannot catch up) or the route changed. Then all that was
 * learnt starts over — measured against the old reference everything would look late.
 */
const STEP_SAMPLES = 15;
const STEP_S = 0.04;
/** Render clock slew: gain (1/s) and bounds (slower while the lag grows, faster while it shrinks). */
const SLEW_GAIN = 2;
const SLEW_DOWN = 0.12;
const SLEW_UP = 0.08;
/** Further off than this (seconds) it may slew faster, by as much as it is further off. */
const SLEW_EASY = 0.08;
const SLEW_MAX = 0.5;
/** Further off than this the render clock jumps (a frozen page, a restarted stream; seconds). */
export const CLOCK_JUMP = 0.5;

export class SnapshotClock {
  /** quickest trip (local arrival − host time) in the current / the previous window */
  private minNow = Infinity;
  private minPrev = Infinity;
  private windowAt = 0;
  private readonly bins = new Float64Array(BINS);
  private total = 0;
  private lastAt = 0;
  private lastHost = -Infinity;
  private delayValue: number;
  private readonly recent: number[] = [];
  private render: number | null = null;

  constructor(private readonly initialDelay: number) {
    this.delayValue = initialDelay;
    this.seed();
  }

  /** How far behind the newest possible picture the others are shown (seconds). */
  get delay(): number {
    return this.delayValue;
  }

  /** Host time on screen (null before the first snapshot). */
  get renderTime(): number | null {
    return this.render;
  }

  /**
   * A snapshot of host time `host` arrived at local time `at` (seconds). `own`: this page was
   * frozen or hidden until just now — it came earlier, and says nothing about the link's lateness.
   */
  note(host: number, at: number, own = false): void {
    const trip = at - host;
    this.recent.push(trip);
    if (this.recent.length > STEP_SAMPLES) this.recent.shift();
    if (own) this.recent.length = 0;
    else if (this.recent.length === STEP_SAMPLES) {
      const best = Math.min(...this.recent);
      if (best > this.base + STEP_S) {
        this.minNow = best;
        this.minPrev = Infinity;
        this.windowAt = at;
        this.forget();
      }
    }
    if (this.minNow === Infinity || at - this.windowAt > BASE_WINDOW_S) {
      this.minPrev = this.minNow;
      this.minNow = trip;
      this.windowAt = at;
    } else if (trip < this.minNow) this.minNow = trip;
    if (host <= this.lastHost) return; // out of order: it fills a gap, nobody waited for it
    if (this.lastHost > -Infinity && !own) {
      // the picture right after the previous snapshot needed this one: with which delay was it in time?
      const span = Math.min(0.5, host - this.lastHost);
      const need = at - this.lastHost - this.base;
      const fade = Math.exp(-Math.max(0, at - this.lastAt) / DECAY_S);
      for (let i = 0; i < BINS; i++) this.bins[i] *= fade;
      this.total = this.total * fade + span;
      this.bins[Math.max(0, Math.min(BINS - 1, Math.floor(need / BIN)))] += span;
      this.delayValue = Math.max(MIN_DELAY, Math.min(MAX_DELAY, this.quantile() + MARGIN));
    }
    this.lastHost = host;
    this.lastAt = at;
  }

  /** Advance the render clock by a frame of `dt` seconds ending at local time `now`; host time to show (null: nothing yet). */
  advance(now: number, dt: number): number | null {
    if (this.minNow === Infinity) return null;
    const target = now - this.base - this.delayValue;
    if (this.render === null || Math.abs(target - this.render) > CLOCK_JUMP + dt) this.render = target;
    else {
      const err = target - (this.render + dt);
      const more = Math.min(SLEW_MAX, Math.max(0, Math.abs(err) - SLEW_EASY) * SLEW_GAIN);
      // (one frame never moves past the target, however long it was)
      const step = Math.max(-(SLEW_DOWN + more) * dt, Math.min((SLEW_UP + more) * dt, err * Math.min(1, SLEW_GAIN * dt)));
      this.render += dt + step;
    }
    return this.render;
  }

  /** The stream starts over (a rejoin): the link may be another one. The delay in use is kept as a start. */
  reset(): void {
    this.minNow = this.minPrev = Infinity;
    this.lastHost = -Infinity;
    this.render = null;
    this.recent.length = 0;
    this.forget();
  }

  private forget(): void {
    this.bins.fill(0);
    this.total = 0;
    this.seed();
  }

  private get base(): number {
    return Math.min(this.minNow, this.minPrev);
  }

  private seed(): void {
    this.bins[Math.floor(this.initialDelay / BIN)] += PRIOR_WEIGHT;
    this.total += PRIOR_WEIGHT;
  }

  private quantile(): number {
    let rest = this.total * (1 - QUANTILE);
    for (let i = BINS - 1; i > 0; i--) {
      rest -= this.bins[i];
      if (rest < 0) return (i + 1) * BIN;
    }
    return BIN;
  }
}
