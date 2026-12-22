// A small offline WebAudio for Node, just enough to render a recipe to samples (mono, no feedback loops):
// oscillators, buffer sources, gains, biquads, wave shapers, delays, constant sources, parameter
// automation. The filter and ramp formulas are the ones of the Web Audio specification. With it the
// sounds of guns can be measured (level, attack, spectrum) instead of only being scheduled.
import { kitFor } from '../../../src/audio/dsp';
import type { Recipe, RecipeOpts } from '../../../src/audio/recipes/types';
import { Voice } from '../../../src/audio/voice';

type Ev = { k: 'set' | 'lin' | 'exp' | 'tgt'; v: number; t: number; tc?: number };

class Param {
  private ev: Ev[] = [];
  private base: number;
  constructor(v: number) {
    this.base = v;
  }
  get value(): number {
    return this.base;
  }
  set value(v: number) {
    this.base = v;
  }
  private add(e: Ev): this {
    let i = this.ev.length;
    while (i > 0 && this.ev[i - 1].t > e.t) i--;
    this.ev.splice(i, 0, e);
    return this;
  }
  setValueAtTime(v: number, t: number): this {
    return this.add({ k: 'set', v, t });
  }
  linearRampToValueAtTime(v: number, t: number): this {
    return this.add({ k: 'lin', v, t });
  }
  exponentialRampToValueAtTime(v: number, t: number): this {
    return this.add({ k: 'exp', v, t });
  }
  setTargetAtTime(v: number, t: number, tc: number): this {
    return this.add({ k: 'tgt', v, t, tc });
  }
  cancelScheduledValues(t: number): this {
    this.ev = this.ev.filter((e) => e.t < t);
    return this;
  }
  get moves(): boolean {
    return this.ev.length > 0;
  }
  fill(n: number, sr: number): Float32Array {
    const out = new Float32Array(n);
    if (!this.moves) return out.fill(this.base);
    let i = 0;
    let v0 = this.base;
    let t0 = 0;
    let tgt: Ev | null = null;
    for (let s = 0; s < n; s++) {
      const t = s / sr;
      while (i < this.ev.length && this.ev[i].t <= t) {
        const e = this.ev[i++];
        if (e.k === 'tgt') {
          v0 = s > 0 ? out[s - 1] : this.base;
          tgt = e;
        } else {
          v0 = e.v;
          tgt = null;
        }
        t0 = e.t;
      }
      const nx = this.ev[i];
      if (tgt) out[s] = tgt.v + (v0 - tgt.v) * Math.exp(-(t - t0) / Math.max(1e-6, tgt.tc!));
      else if (nx?.k === 'lin') out[s] = v0 + ((nx.v - v0) * (t - t0)) / (nx.t - t0 || 1);
      else if (nx?.k === 'exp' && v0 * nx.v > 0) out[s] = v0 * Math.pow(nx.v / v0, (t - t0) / (nx.t - t0 || 1));
      else out[s] = v0;
    }
    return out;
  }
}

abstract class Node0 {
  protected ins: Node0[] = [];
  private done: Float32Array | null = null;
  constructor(readonly context: Ctx) {}
  connect<T extends Node0>(n: T): T {
    (n as unknown as { ins: Node0[] }).ins.push(this);
    return n;
  }
  disconnect(): void {}
  protected abstract make(input: Float32Array): Float32Array;
  render(): Float32Array {
    if (this.done) return this.done;
    const sum = new Float32Array(this.context.length);
    for (const i of this.ins) {
      const a = i.render();
      for (let s = 0; s < sum.length; s++) sum[s] += a[s];
    }
    return (this.done = this.make(sum));
  }
}

class Gain extends Node0 {
  gain = new Param(1);
  protected make(x: Float32Array): Float32Array {
    const g = this.gain.fill(x.length, this.context.sampleRate);
    for (let s = 0; s < x.length; s++) x[s] *= g[s];
    return x;
  }
}
class Pass extends Node0 {
  protected make(x: Float32Array): Float32Array {
    return x;
  }
}
class Shaper extends Node0 {
  curve: Float32Array | null = null;
  oversample = 'none';
  protected make(x: Float32Array): Float32Array {
    const c = this.curve;
    if (!c) return x;
    for (let s = 0; s < x.length; s++) {
      const p = ((c.length - 1) / 2) * (x[s] + 1);
      const k = Math.floor(p);
      x[s] = p <= 0 ? c[0] : p >= c.length - 1 ? c[c.length - 1] : c[k] + (c[k + 1] - c[k]) * (p - k);
    }
    return x;
  }
}
class Delay extends Node0 {
  delayTime = new Param(0);
  protected make(x: Float32Array): Float32Array {
    const d = Math.round(this.delayTime.value * this.context.sampleRate);
    const o = new Float32Array(x.length);
    for (let s = d; s < x.length; s++) o[s] = x[s - d];
    return o;
  }
}
class Biquad extends Node0 {
  type: BiquadFilterType = 'lowpass';
  frequency = new Param(350);
  Q = new Param(1);
  gain = new Param(0);
  detune = new Param(0);
  protected make(x: Float32Array): Float32Array {
    const sr = this.context.sampleRate;
    const fr = this.frequency.fill(x.length, sr);
    const q = this.Q.value;
    let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
    let b0 = 1, b1 = 0, b2 = 0, a1 = 0, a2 = 0;
    for (let s = 0; s < x.length; s++) {
      if (s % 16 === 0) {
        const w = (2 * Math.PI * Math.min(sr / 2 - 1, Math.max(1, fr[s]))) / sr;
        const c = Math.cos(w);
        const sn = Math.sin(w);
        const aq = sn / (2 * Math.max(1e-4, q));
        const adb = sn / (2 * Math.pow(10, q / 20));
        const A = Math.pow(10, this.gain.value / 40);
        let a0 = 1;
        switch (this.type) {
          case 'lowpass':
            b0 = b2 = (1 - c) / 2; b1 = 1 - c; a0 = 1 + adb; a1 = -2 * c; a2 = 1 - adb; break;
          case 'highpass':
            b0 = b2 = (1 + c) / 2; b1 = -(1 + c); a0 = 1 + adb; a1 = -2 * c; a2 = 1 - adb; break;
          case 'bandpass':
            b0 = aq; b1 = 0; b2 = -aq; a0 = 1 + aq; a1 = -2 * c; a2 = 1 - aq; break;
          case 'peaking':
            b0 = 1 + aq * A; b1 = -2 * c; b2 = 1 - aq * A; a0 = 1 + aq / A; a1 = -2 * c; a2 = 1 - aq / A; break;
          default:
            throw new Error(`offlineAudio: biquad ${this.type}`);
        }
        b0 /= a0; b1 /= a0; b2 /= a0; a1 /= a0; a2 /= a0;
      }
      const y = b0 * x[s] + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
      x2 = x1; x1 = x[s]; y2 = y1; y1 = y;
      x[s] = y;
    }
    return x;
  }
}
abstract class Source extends Node0 {
  protected t0 = Infinity;
  protected t1 = Infinity;
  onended: (() => void) | null = null;
  start(t = 0): void {
    this.t0 = t;
  }
  stop(t: number): void {
    this.t1 = Math.min(this.t1, t);
  }
}
class Osc extends Source {
  type: OscillatorType = 'sine';
  frequency = new Param(440);
  detune = new Param(0);
  protected make(x: Float32Array): Float32Array {
    const sr = this.context.sampleRate;
    const f = this.frequency.fill(x.length, sr);
    const d = this.detune.fill(x.length, sr);
    let p = 0;
    x.fill(0);
    for (let s = Math.max(0, Math.ceil(this.t0 * sr)); s < x.length && s / sr < this.t1; s++) {
      const u = p - Math.floor(p);
      x[s] = this.type === 'sine' ? Math.sin(2 * Math.PI * p) : this.type === 'square' ? (u < 0.5 ? 1 : -1) : this.type === 'sawtooth' ? 2 * u - 1 : 1 - 4 * Math.abs(((u + 0.25) % 1) - 0.5);
      p += (f[s] * Math.pow(2, d[s] / 1200)) / sr;
    }
    return x;
  }
}
class Constant extends Source {
  offset = new Param(1);
  protected make(x: Float32Array): Float32Array {
    const o = this.offset.fill(x.length, this.context.sampleRate);
    for (let s = 0; s < x.length; s++) x[s] = s / this.context.sampleRate >= this.t0 && s / this.context.sampleRate < this.t1 ? o[s] : 0;
    return x;
  }
}
class Buf {
  readonly data: Float32Array[];
  constructor(readonly numberOfChannels: number, readonly length: number, readonly sampleRate: number) {
    this.data = Array.from({ length: numberOfChannels }, () => new Float32Array(length));
  }
  get duration(): number {
    return this.length / this.sampleRate;
  }
  getChannelData(c: number): Float32Array {
    return this.data[c];
  }
  copyToChannel(a: Float32Array, c: number): void {
    this.data[c].set(a.subarray(0, this.length));
  }
}
class BufSource extends Source {
  buffer: Buf | null = null;
  loop = false;
  loopStart = 0;
  loopEnd = 0;
  playbackRate = new Param(1);
  private off = 0;
  override start(t = 0, off = 0): void {
    super.start(t);
    this.off = off;
  }
  protected make(x: Float32Array): Float32Array {
    x.fill(0);
    const b = this.buffer;
    if (!b) return x;
    const sr = this.context.sampleRate;
    const r = this.playbackRate.fill(x.length, sr);
    const d = b.data[0];
    let p = this.off * b.sampleRate;
    for (let s = Math.max(0, Math.ceil(this.t0 * sr)); s < x.length && s / sr < this.t1; s++) {
      if (p >= d.length - 1) {
        if (!this.loop) break;
        p -= d.length - 1;
      }
      const k = Math.floor(p);
      x[s] = d[k] + (d[k + 1] - d[k]) * (p - k);
      p += (r[s] * b.sampleRate) / sr;
    }
    return x;
  }
}

class Ctx {
  readonly currentTime = 0;
  readonly destination: Pass;
  constructor(readonly length: number, readonly sampleRate: number) {
    this.destination = new Pass(this);
  }
  createGain(): Gain { return new Gain(this); }
  createOscillator(): Osc { return new Osc(this); }
  createBiquadFilter(): Biquad { return new Biquad(this); }
  createWaveShaper(): Shaper { return new Shaper(this); }
  createDelay(): Delay { return new Delay(this); }
  createBufferSource(): BufSource { return new BufSource(this); }
  createConstantSource(): Constant { return new Constant(this); }
  createBuffer(c: number, l: number, sr: number): Buf { return new Buf(c, l, sr); }
}

/** Render one recipe to samples. */
export function renderRecipe(recipe: Recipe | ((v: Voice, o: RecipeOpts) => void), o: Partial<RecipeOpts> = {}, seconds = 1.6, lite = false, sampleRate = 24000): Float32Array {
  // (the noise a recipe is made of is the same every time, so its figures are too)
  const random = Math.random;
  let state = 7;
  Math.random = () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  try {
    return renderOnce(recipe, o, seconds, lite, sampleRate);
  } finally {
    Math.random = random;
  }
}

function renderOnce(recipe: Recipe | ((v: Voice, o: RecipeOpts) => void), o: Partial<RecipeOpts>, seconds: number, lite: boolean, sampleRate: number): Float32Array {
  const ctx = new Ctx(Math.round(seconds * sampleRate), sampleRate);
  const kit = kitFor(ctx as unknown as BaseAudioContext);
  kit.lite = lite;
  const v = new Voice(kit, 0);
  recipe(v, { variant: '', pitch: 1, size: 1, seed: 0.5, local: true, dist: 0, flavor: '', ...o });
  return (v.out as unknown as Gain).render();
}

export interface SoundFigures {
  /** highest |sample| */
  peak: number;
  /** loudest 50 ms, dB */
  loud: number;
  /** ms to 90 % of the peak envelope */
  attack: number;
  /** ms until the envelope stays 20 dB under its top */
  decay: number;
  /** Hz: centre of the spectrum over the first 120 ms, and between 150 and 450 ms */
  centroid: number;
  tailCentroid: number;
  /** separate knocks in the first 300 ms */
  knocks: number;
}

const db = (x: number): number => 20 * Math.log10(Math.max(1e-9, x));

function centroid(x: Float32Array, a: number, b: number, sr: number): number {
  const n = 2048;
  const seg = new Float32Array(n);
  let num = 0;
  let den = 0;
  for (let at = a; at + n / 2 < b; at += n / 2) {
    for (let i = 0; i < n; i++) seg[i] = (x[at + i] ?? 0) * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / n));
    // (a coarse DFT on 96 log-spaced lines is enough to tell two guns apart)
    for (let k = 0; k < 96; k++) {
      const f = 40 * Math.pow(10000 / 40, k / 95);
      if (f > sr / 2) break;
      let re = 0;
      let im = 0;
      const w = (2 * Math.PI * f) / sr;
      for (let i = 0; i < n; i++) {
        re += seg[i] * Math.cos(w * i);
        im += seg[i] * Math.sin(w * i);
      }
      // (line spacing grows with f: weigh by it, like an integral over Hz)
      const m = Math.sqrt(re * re + im * im) * f;
      num += m * f;
      den += m;
    }
  }
  return den > 0 ? num / den : 0;
}

export function figures(x: Float32Array, sr = 24000): SoundFigures {
  const win = Math.round(sr * 0.002);
  const env: number[] = [];
  let peak = 0;
  for (let i = 0; i < x.length; i += win) {
    let m = 0;
    for (let j = i; j < Math.min(x.length, i + win); j++) m = Math.max(m, Math.abs(x[j]));
    env.push(m);
    peak = Math.max(peak, m);
  }
  const w50 = Math.round(sr * 0.05);
  let loud = 0;
  for (let i = 0; i + w50 <= x.length; i += w50 / 5) {
    let s = 0;
    for (let j = i; j < i + w50; j++) s += x[j] * x[j];
    loud = Math.max(loud, Math.sqrt(s / w50));
  }
  const attack = env.findIndex((e) => e >= peak * 0.9) * 2;
  let last = 0;
  env.forEach((e, i) => {
    if (e > peak * 0.1) last = i;
  });
  // knocks: rises of the envelope to over 45 % of the top after it had halved
  let knocks = 0;
  let low = 0;
  for (let i = 0; i < Math.min(env.length, 150); i++) {
    const e = (env[i] + (env[i + 1] ?? 0) + (env[i + 2] ?? 0)) / 3;
    if (e < low) low = e;
    if (e > peak * 0.3 && e > low * 2) {
      knocks++;
      low = Infinity;
    }
    if (low === Infinity) low = e;
  }
  return { peak, loud: db(loud), attack, decay: last * 2, centroid: centroid(x, 0, Math.round(sr * 0.12), sr), tailCentroid: centroid(x, Math.round(sr * 0.15), Math.round(sr * 0.45), sr), knocks };
}
