// 火、风、水、雷 and the things of the map (docs: reactions): ropes, hulls, jars, straw, steam and wind.
// One-shots; the beds that go on as long as something burns or blows are in loops.ts.
import { perc, sweep } from '../dsp';
import type { Voice } from '../voice';
import { bell, burst, crackles, pluck, tone, whoosh } from './common';
import { gong, guqin, taiko } from './instruments';
import { clamp, type Recipe } from './types';

/**
 * Something under load gives by jerks: a resonance that is let go again and again, faster and faster.
 * That stick–slip is what tells a creak from a whistle.
 */
function groan(v: Voice, o: { start?: number; freq: number; to: number; dur: number; jerks: number; peak: number; q?: number; dest?: AudioNode }): void {
  const t = o.start ?? v.t;
  const saw = v.osc('sawtooth', o.freq, t, t + o.dur + 0.05);
  const jit = v.osc('triangle', 7.3 + v.rnd(0, 3), t, t + o.dur + 0.05);
  const jg = v.gain(o.freq * 0.05);
  jit.connect(jg).connect(saw.frequency);
  const f1 = v.filter('bandpass', o.freq * 3.1, o.q ?? 7);
  const f2 = v.filter('bandpass', o.freq * 7.4, (o.q ?? 7) * 0.8);
  sweep(saw.frequency, t, o.freq, o.to, o.dur);
  sweep(f1.frequency, t, v.hz(o.freq * 3.1), v.hz(o.to * 3.4), o.dur);
  const g = v.gain(0);
  g.gain.setValueAtTime(0, t);
  let at = 0;
  for (let i = 0; i < o.jerks; i++) {
    const len = (o.dur / o.jerks) * (1.35 - (0.7 * i) / o.jerks) * v.rnd(0.75, 1.2);
    const a = t + at;
    const peak = o.peak * v.rnd(0.45, 1) * Math.sin((Math.PI * (i + 0.8)) / (o.jerks + 0.8));
    g.gain.linearRampToValueAtTime(peak, a + len * 0.25);
    g.gain.linearRampToValueAtTime(peak * 0.12, a + len * 0.9);
    at = Math.min(o.dur * 0.97, at + len);
  }
  g.gain.linearRampToValueAtTime(0, t + o.dur + 0.03);
  saw.connect(f1).connect(g);
  saw.connect(f2).connect(g);
  g.connect(o.dest ?? v.out);
}

/** a splitting plank: a dry crack with splinters after it */
function crack(v: Voice, start: number, size: number, peak: number): void {
  burst(v, { type: 'highpass', freq: 1100 / size, start, peak: 0.8 * peak, attack: 0.0005, decay: 0.03 });
  burst(v, { type: 'bandpass', freq: 480 / size, q: 2.2, start, peak: 1.1 * peak, attack: 0.0005, decay: 0.09 * size });
  tone(v, { type: 'triangle', freq: 210 / size, to: 90 / size, glide: 0.07, start, peak: 0.6 * peak, decay: 0.14 * size });
  crackles(v, { start: start + 0.02, dur: 0.3 * size, peak: 0.3 * peak, freq: 1400, debris: true });
}

/** A rope or a timber about to give. variant: rope | hull */
export const creak: Recipe = (v, o) => {
  const t = v.t;
  const P = o.pitch;
  if (o.variant === 'hull') {
    // a whole ship leaning on her frames
    groan(v, { freq: 62 * P, to: 47 * P, dur: 1.5, jerks: 6, peak: 0.55, q: 6 });
    groan(v, { start: t + 0.35, freq: 96 * P, to: 128 * P, dur: 0.9, jerks: 7, peak: 0.28, q: 9 });
    burst(v, { color: 'brown', type: 'lowpass', freq: 180, peak: 0.5, attack: 0.3, decay: 1.1 });
    return;
  }
  groan(v, { freq: 190 * P, to: 265 * P, dur: 0.62, jerks: 9, peak: 0.5, q: 8 });
  // single strands parting
  for (let i = 0; i < 3; i++) burst(v, { type: 'bandpass', freq: v.rnd(1500, 2600), q: 3, start: t + 0.25 + i * v.rnd(0.08, 0.16), peak: 0.35, attack: 0.0005, decay: 0.018 });
};
export const CREAK_VARIANTS = ['rope', 'hull'] as const;

/** The rope is through: a hard crack, the loose end whipping away, the tone of the string dying. */
export const ropeSnap: Recipe = (v, o) => {
  const t = v.t;
  const P = o.pitch;
  burst(v, { type: 'highpass', freq: 1500, peak: 1, attack: 0.0004, decay: 0.022 });
  burst(v, { type: 'bandpass', freq: 700 * P, q: 1.4, peak: 0.7, attack: 0.0005, decay: 0.07 });
  pluck(v, { freq: 118 * P, peak: 0.6, t60: 0.35, bright: 0.5, sag: 1.35 });
  whoosh(v, { start: t + 0.02, lo: 900, hi: 3400, dur: 0.22, peak: 0.4, q: 2 });
};

/**
 * Something big comes apart. variant: boat (hull breaks, water rushes in), bridge (planks fall one after the
 * other), wood (a crate, a tent), straw (burnt through: a soft heap).
 */
export const collapse: Recipe = (v, o) => {
  const t = v.t;
  const far = clamp(o.dist / 90, 0, 1);
  switch (o.variant) {
    case 'boat': {
      crack(v, t, 1.7, 0.95);
      crack(v, t + 0.38, 1.3, 0.6);
      groan(v, { start: t + 0.15, freq: 58, to: 34, dur: 2.0, jerks: 7, peak: 0.6, q: 5 });
      crack(v, t + 1.15, 1.9, 0.75);
      // the river takes her: a long low rush, then bubbles
      burst(v, { color: 'brown', type: 'lowpass', freq: 420, to: 160, start: t + 0.35, peak: 1.1, attack: 0.5, decay: 2.2 });
      burst(v, { color: 'pink', type: 'bandpass', freq: 900, to: 420, q: 0.7, start: t + 0.5, peak: 0.4 * (1 - 0.5 * far), attack: 0.35, decay: 1.7 });
      for (let i = 0; i < 9; i++) {
        const f = v.rnd(150, 380);
        tone(v, { freq: f, to: f * 1.8, glide: 0.07, start: t + 1.4 + i * v.rnd(0.09, 0.17), peak: 0.13 * (1 - far), attack: 0.004, decay: 0.08 });
      }
      return;
    }
    case 'bridge': {
      crack(v, t, 1.2, 0.9);
      whoosh(v, { start: t + 0.05, lo: 220, hi: 900, dur: 0.9, peak: 0.5, q: 0.8 });
      // planks slap the water one after the other
      for (let i = 0; i < 7; i++) {
        const at = t + 0.45 + i * 0.085 + v.rnd(0, 0.03);
        burst(v, { color: 'white', type: 'bandpass', freq: v.rnd(500, 900), to: 2300, q: 0.8, start: at, peak: 0.42, attack: 0.003, decay: 0.2 });
        tone(v, { freq: v.rnd(150, 230), to: 90, glide: 0.05, start: at, peak: 0.35, decay: 0.09 });
      }
      return;
    }
    case 'straw':
      burst(v, { color: 'pink', type: 'lowpass', freq: 900, peak: 0.7, attack: 0.03, decay: 0.45 });
      crackles(v, { start: t + 0.02, dur: 0.7, peak: 0.45, freq: 1300 });
      return;
    default:
      crack(v, t, 1.1, 0.9);
      crack(v, t + 0.12, 0.8, 0.5);
      burst(v, { color: 'pink', type: 'lowpass', freq: 600, start: t + 0.05, peak: 0.5, attack: 0.02, decay: 0.35 });
  }
};
export const COLLAPSE_VARIANTS = ['boat', 'bridge', 'wood', 'straw'] as const;

/** Water on fire: a sharp hiss that thins out into steam. */
export const steam: Recipe = (v, o) => {
  const t = v.t;
  const s = clamp(o.size, 0.5, 2);
  burst(v, { color: 'white', type: 'highpass', freq: 2600, to: 5200, sweepTime: 1.2 * s, peak: 0.55, attack: 0.012, decay: 1.5 * s });
  burst(v, { color: 'white', type: 'bandpass', freq: 5200, q: 1.2, peak: 0.4, attack: 0.004, decay: 0.5 });
  burst(v, { color: 'pink', type: 'bandpass', freq: 800, to: 380, q: 0.8, peak: 0.45, attack: 0.008, decay: 0.4 });
  // spitting drops
  for (let i = 0; i < 6; i++) burst(v, { type: 'highpass', freq: v.rnd(3000, 6500), start: t + v.rnd(0.1, 0.9 * s), peak: v.rnd(0.1, 0.28), attack: 0.001, decay: v.rnd(0.01, 0.05) });
};

/** A big jar in shards. variant: water | oil | coals (an iron basin goes over) */
export const jarBreak: Recipe = (v, o) => {
  const t = v.t;
  if (o.variant === 'coals') {
    bell(v, { freq: 310 * o.pitch, ratios: [1, 1.71, 2.55, 3.9], levels: [0.7, 0.5, 0.35, 0.2], decays: [0.5, 0.35, 0.25, 0.15], peak: 0.4 });
    bell(v, { freq: 270 * o.pitch, ratios: [1, 1.83, 2.7], levels: [0.6, 0.4, 0.2], decays: [0.35, 0.2, 0.15], start: t + 0.16, peak: 0.28 });
    burst(v, { color: 'pink', type: 'bandpass', freq: 700, q: 0.7, start: t + 0.03, peak: 0.5, attack: 0.02, decay: 0.4 });
    crackles(v, { start: t + 0.05, dur: 1, peak: 0.4, freq: 1500 });
    return;
  }
  // thick glazed clay: a dull knock, then the ring of the pieces
  burst(v, { type: 'bandpass', freq: 850 * o.pitch, q: 1.4, peak: 0.9, attack: 0.0005, decay: 0.06 });
  tone(v, { type: 'triangle', freq: 240 * o.pitch, to: 130, glide: 0.05, peak: 0.6, decay: 0.12 });
  for (let i = 0; i < 6; i++) {
    const f = v.rnd(1300, 3600);
    bell(v, { freq: f, ratios: [1, 2.3], levels: [0.7, 0.3], decays: [0.09, 0.05], start: t + 0.02 + i * v.rnd(0.02, 0.05), peak: 0.16 });
  }
  const oil = o.variant === 'oil';
  burst(v, { color: oil ? 'brown' : 'white', type: oil ? 'lowpass' : 'bandpass', freq: oil ? 500 : 900, to: oil ? 260 : 2200, q: 0.8, start: t + 0.05, peak: oil ? 0.8 : 0.45, attack: 0.02, decay: oil ? 0.45 : 0.4 });
  if (oil)
    for (let i = 0; i < 5; i++) {
      const f = v.rnd(120, 210);
      tone(v, { freq: f, to: f * 1.7, glide: 0.08, start: t + 0.12 + i * 0.1, peak: 0.22, attack: 0.006, decay: 0.09 });
    }
};
export const JAR_VARIANTS = ['water', 'oil', 'coals'] as const;

/** A dry thing catches: a soft thump of air and the first crackle. */
export const ignite: Recipe = (v, o) => {
  const s = clamp(o.size, 0.5, 2);
  burst(v, { color: 'brown', type: 'lowpass', freq: 520, to: 210, peak: 0.95 * s, attack: 0.05, decay: 0.42 * s });
  whoosh(v, { lo: 260, hi: 1300, dur: 0.5 * s, peak: 0.42, q: 0.7 });
  crackles(v, { start: v.t + 0.08, dur: 0.7 * s, peak: 0.34, freq: 1300 });
};

/** A joint of green bamboo bursts in the fire (爆竹): a clean, hollow pop. */
export const bambooPop: Recipe = (v, o) => {
  const f = 340 * o.pitch * (0.85 + 0.5 * o.seed);
  burst(v, { type: 'highpass', freq: 1700, peak: 0.85, attack: 0.0004, decay: 0.012 });
  tone(v, { freq: f * 1.5, to: f, glide: 0.02, peak: 0.75, attack: 0.0006, decay: 0.055 });
  tone(v, { type: 'triangle', freq: f * 2.7, peak: 0.2, decay: 0.03 });
};

/** An arrow goes into packed straw. variant: stick | pluck (it is pulled out again) */
export const straw: Recipe = (v, o) => {
  const t = v.t;
  if (o.variant === 'pluck') {
    whoosh(v, { lo: 1100, hi: 3600, dur: 0.24, peak: 0.6, q: 0.9 });
    crackles(v, { start: t + 0.02, dur: 0.26, peak: 0.5, freq: 2200, rate: 1.4 });
    // the handful of shafts knocking together
    for (let i = 0; i < 4; i++) tone(v, { type: 'triangle', freq: v.rnd(900, 1500), start: t + 0.2 + i * 0.035, peak: 0.13, decay: 0.03 });
    return;
  }
  burst(v, { color: 'pink', type: 'lowpass', freq: 1500, peak: 0.95, attack: 0.001, decay: 0.05 });
  burst(v, { type: 'bandpass', freq: 3300, q: 1, start: t + 0.004, peak: 0.42, attack: 0.004, decay: 0.09 });
  // the shaft goes on trembling
  const osc = v.osc('triangle', 205 * o.pitch, t, t + 0.32);
  const am = v.osc('sine', 29, t, t + 0.32);
  const ag = v.gain(0.12);
  const g = v.gain(0);
  perc(g.gain, t, 0.24, 0.003, 0.28);
  am.connect(ag).connect(g.gain);
  v.chain(osc, g, v.out);
};
export const STRAW_VARIANTS = ['stick', 'pluck'] as const;

/** Lightning runs out over the water: the crack, then a sizzle that travels away. */
export const waterShock: Recipe = (v, o) => {
  const t = v.t;
  const far = clamp(o.dist / 80, 0, 1);
  burst(v, { type: 'highpass', freq: 900, peak: 0.95 * (1 - 0.5 * far), attack: 0.0005, decay: 0.06 });
  tone(v, { freq: 74, to: 38, glide: 0.3, peak: 0.7, attack: 0.004, decay: 0.7 });
  const n = v.noise('white', t, t + 1);
  const buzz = v.osc('square', 97, t, t + 1);
  const bp = v.filter('bandpass', 5200, 1.1);
  sweep(bp.frequency, t, v.hz(6200), v.hz(1700), 0.85);
  const am = v.gain(0);
  buzz.connect(am.gain);
  const g = v.gain(0);
  perc(g.gain, t + 0.01, 0.55, 0.01, 0.85);
  v.chain(n, bp, am, g, v.out);
  burst(v, { color: 'white', type: 'bandpass', freq: 700, to: 2600, q: 0.8, start: t + 0.02, peak: 0.4, attack: 0.006, decay: 0.3 });
};

/**
 * The great instruments of a map. variant: drum (the altar's war drum), gong (the alarm gong), qin.
 * Lower and longer than the ones the music and the UI use, so nobody takes them for those.
 */
export const alarm: Recipe = (v, o) => {
  const t = v.t;
  switch (o.variant) {
    case 'gong':
      gong(v, { freq: 74 * o.pitch, dur: 6.5, vel: 1.15 });
      return;
    case 'qin':
      for (const [i, m] of [38, 45, 50, 52].entries()) guqin(v, { start: t + i * 0.19, midi: m, vel: 0.95 });
      return;
    default:
      taiko(v, { vel: 1.5, pitch: 0.62 * o.pitch });
      tone(v, { freq: 58 * o.pitch, to: 36, glide: 0.25, peak: 0.6, attack: 0.004, decay: 1.6 });
      burst(v, { color: 'brown', type: 'lowpass', freq: 150, start: t + 0.05, peak: 0.45, attack: 0.05, decay: 1.8 });
  }
};
export const ALARM_VARIANTS = ['drum', 'gong', 'qin'] as const;

/** The wind. variant: warn (it draws breath: a slow swell with a rising whistle), turn (the front hits) */
export const windGust: Recipe = (v, o) => {
  const t = v.t;
  if (o.variant === 'turn') {
    burst(v, { color: 'brown', type: 'lowpass', freq: 380, to: 170, peak: 1.3, attack: 0.22, decay: 2.4 });
    whoosh(v, { lo: 280, hi: 1500, dur: 2.2, peak: 0.75, q: 0.6 });
    whoosh(v, { start: t + 0.1, lo: 900, hi: 2900, dur: 1.5, peak: 0.28, q: 2.4, color: 'white' });
    // cloth cracking in it
    for (let i = 0; i < 5; i++) burst(v, { color: 'pink', type: 'bandpass', freq: v.rnd(350, 700), q: 0.9, start: t + 0.35 + i * v.rnd(0.13, 0.24), peak: 0.4, attack: 0.004, decay: 0.07 });
    return;
  }
  const dur = 3.6;
  const n = v.noise('pink', t, t + dur + 0.4);
  const bp = v.filter('bandpass', 240, 0.9);
  sweep(bp.frequency, t, 240, 1250, dur);
  const g = v.gain(0);
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(0.75, t + dur);
  g.gain.linearRampToValueAtTime(0, t + dur + 0.35);
  v.chain(n, bp, g, v.out);
  const w = v.noise('white', t, t + dur + 0.4);
  const wf = v.filter('bandpass', 620, 26);
  sweep(wf.frequency, t, 520, 980, dur);
  const wg = v.gain(0);
  wg.gain.setValueAtTime(0.0001, t);
  wg.gain.exponentialRampToValueAtTime(0.9, t + dur * 0.9);
  wg.gain.linearRampToValueAtTime(0, t + dur + 0.3);
  v.chain(w, wf, wg, v.out);
};
export const WIND_VARIANTS = ['warn', 'turn'] as const;

/** Birds go up out of the bamboo: a rush of wing beats, a call or two. */
export const birds: Recipe = (v) => {
  const t = v.t;
  for (let b = 0; b < 6; b++) {
    const start = t + v.rnd(0, 0.35);
    const rate = v.rnd(0.052, 0.072);
    const n = Math.round(v.rnd(12, 20));
    for (let i = 0; i < n; i++) burst(v, { color: 'pink', type: 'bandpass', freq: v.rnd(700, 1300), q: 1.1, start: start + i * rate, peak: 0.24 * (1 - i / n), attack: 0.008, decay: 0.03 });
  }
  for (let i = 0; i < 3; i++) {
    const f = v.rnd(2300, 3100);
    tone(v, { freq: f, to: f * 0.72, glide: 0.09, start: t + 0.12 + i * v.rnd(0.2, 0.4), peak: 0.13, attack: 0.006, decay: 0.1 });
  }
};
