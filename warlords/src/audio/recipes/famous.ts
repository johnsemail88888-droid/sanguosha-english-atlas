// The six guns with a name everybody knows. Each has a voice of its own, not a pitch of its family's:
// told apart with the eyes shut by WHAT rings and HOW it knocks —
//   诸葛连弩  wood and string, no powder: a dry quick clack
//   青龙偃月  a deep rifle with the blade humming after it
//   丈八蛇矛  two knocks close together (the forked tip) and a hiss
//   方天画戟  three thumps up a stair, and a rush of air leaving
//   麒麟弓    one crack, then a long falling cry over the valley
//   贯石斧    stone splitting: a hard short crunch, then the weight landing
// (figures: tests/unit/audio/gunVoices.test.ts renders them and measures attack, decay, spectrum.)
import type { FamousGun } from '../classify';
import type { Voice } from '../voice';
import { bell, burst, crackles, pluck, saturator, tone, whoosh } from './common';
import { clamp } from './types';
import type { Recipe, RecipeOpts } from './types';

const farOf = (o: RecipeOpts): number => clamp(o.dist / 120, 0, 1);

/** the valley answering: low noise, more of it from far away */
function valley(v: Voice, o: RecipeOpts, peak: number, lp: number, decay: number): void {
  const far = farOf(o);
  burst(v, { color: 'brown', type: 'lowpass', freq: lp * (1 - 0.4 * far), q: 0.5, start: v.t + 0.01, peak: peak * (1 + far * 1.6), attack: 0.03, decay });
}

const zhuge: Recipe = (v, o) => {
  const P = o.pitch;
  const far = farOf(o);
  const sat = saturator(v, 1.2, 0.74);
  // the block slams home (two wooden modes), the string snaps behind it
  tone(v, { type: 'triangle', freq: 640 * P, to: 520 * P, glide: 0.02, peak: 0.8, attack: 0.0006, decay: 0.032, dest: sat });
  tone(v, { freq: 1480 * P, to: 1300 * P, glide: 0.015, peak: 0.42, attack: 0.0005, decay: 0.018, dest: sat });
  burst(v, { type: 'bandpass', freq: 2500 * P, q: 1.1, peak: 1.15 * (1 - 0.5 * far), attack: 0.0004, decay: 0.022, dest: sat });
  burst(v, { type: 'highpass', freq: 4800, peak: 0.5 * (1 - 0.8 * far), attack: 0.0004, decay: 0.012, dest: sat });
  pluck(v, { freq: 233 * P, peak: 0.3, t60: 0.12, bright: 0.95, pos: 0.12, start: v.t + 0.004, dest: sat });
  tone(v, { freq: 170 * P, to: 110, glide: 0.03, peak: 0.5, decay: 0.045, dest: sat });
  valley(v, o, 0.12, 2200, 0.16);
};

const qinglong: Recipe = (v, o) => {
  const P = o.pitch;
  const far = farOf(o);
  const sat = saturator(v, 2.2, 0.6);
  burst(v, { type: 'highpass', freq: 2100 * P, q: 0.7, peak: 0.95 * (1 - 0.65 * far), attack: 0.0006, decay: 0.032, dest: sat });
  tone(v, { freq: 138 * P, to: 46 * P, glide: 0.07, peak: 1, attack: 0.001, decay: 0.21, dest: sat });
  burst(v, { color: 'pink', type: 'lowpass', freq: 6500, to: 600, sweepTime: 0.14, q: 0.8, peak: 0.7, attack: 0.0008, decay: 0.2, dest: sat });
  // the crescent blade: a clear steel fifth that goes on humming
  bell(v, { freq: 880 * P, ratios: [1, 1.5, 2.76], levels: [1, 0.55, 0.32], decays: [0.62, 0.45, 0.22], start: v.t + 0.012, peak: 0.24 * (1 - 0.6 * far), attack: 0.006 });
  valley(v, o, 0.3, 1200, 1);
};

const zhangba: Recipe = (v, o) => {
  const P = o.pitch;
  const far = farOf(o);
  const sat = saturator(v, 2.6, 0.64);
  for (const [at, k] of [
    [0, 1],
    [0.085, 0.92],
  ] as const) {
    burst(v, { type: 'highpass', freq: 1700 * P, q: 0.7, start: v.t + at, peak: 0.95 * k * (1 - 0.6 * far), attack: 0.0006, decay: 0.03, dest: sat });
    tone(v, { freq: (at ? 96 : 128) * P, to: 40, glide: 0.05, start: v.t + at, peak: 1.05 * k, attack: 0.001, decay: at ? 0.24 : 0.055, dest: sat });
    burst(v, { color: 'pink', type: 'lowpass', freq: 4600, to: 500, sweepTime: 0.12, q: 0.8, start: v.t + at, peak: 0.85 * k, attack: 0.0008, decay: at ? 0.26 : 0.05, dest: sat });
  }
  // the snake
  burst(v, { type: 'bandpass', freq: 6200, to: 4200, q: 1.6, start: v.t + 0.14, peak: 0.3 * (1 - 0.8 * far), attack: 0.05, decay: 0.42 });
  valley(v, o, 0.36, 900, 1.1);
};

const fangtian: Recipe = (v, o) => {
  const P = o.pitch;
  const far = farOf(o);
  const sat = saturator(v, 1.9, 0.6);
  // one tube after the other, each a step higher
  [0, 0.075, 0.15].forEach((at, i) => {
    tone(v, { freq: (92 + i * 30) * P, to: (40 + i * 12) * P, glide: 0.06, start: v.t + at, peak: 1, attack: 0.0015, decay: i === 2 ? 0.3 : 0.05, dest: sat });
    burst(v, { color: 'pink', type: 'lowpass', freq: 2400 + i * 500, to: 380, sweepTime: 0.09, start: v.t + at, peak: 0.75, attack: 0.001, decay: i === 2 ? 0.24 : 0.045, dest: sat });
    burst(v, { type: 'highpass', freq: 1800, start: v.t + at, peak: 0.3 * (1 - 0.6 * far), decay: 0.018, dest: sat });
  });
  whoosh(v, { start: v.t + 0.16, lo: 700, hi: 3400, dur: 0.62, peak: 0.42 * (1 - 0.4 * far), q: 1.1 });
  valley(v, o, 0.3, 700, 1.1);
};

const qilin: Recipe = (v, o) => {
  const P = o.pitch;
  const far = farOf(o);
  const sat = saturator(v, 2.6, 0.72);
  burst(v, { type: 'highpass', freq: 3300 * P, q: 0.7, peak: 1.15 * (1 - 0.6 * far), attack: 0.0005, decay: 0.045, dest: sat });
  tone(v, { freq: 118 * P, to: 36 * P, glide: 0.11, peak: 1, attack: 0.001, decay: 0.36, dest: sat });
  burst(v, { color: 'pink', type: 'lowpass', freq: 9000, to: 520, sweepTime: 0.2, q: 0.8, peak: 0.7, attack: 0.0008, decay: 0.3, dest: sat });
  // the unicorn: a cry that falls a fifth while it fades
  const t = v.t + 0.05;
  tone(v, { type: 'triangle', freq: 1180 * P, to: 640 * P, glide: 0.95, start: t, peak: 0.2, attack: 0.09, decay: 1.05 });
  tone(v, { freq: 1772 * P, to: 962 * P, glide: 0.95, start: t, peak: 0.09, attack: 0.12, decay: 0.8 });
  burst(v, { type: 'bandpass', freq: 1500, to: 760, q: 3.5, start: t, peak: 0.22, attack: 0.08, decay: 0.9 });
  valley(v, o, 0.48, 850, 2);
};

const guanshi: Recipe = (v, o) => {
  const P = o.pitch;
  const far = farOf(o);
  const sat = saturator(v, 3, 0.62);
  // rock gives: a bunch of hard mid clicks inside 30 ms
  for (let i = 0; i < 5; i++) {
    burst(v, { type: 'bandpass', freq: (900 + i * 330) * P, q: 2.6, start: v.t + i * 0.006, peak: 1.2 * (1 - 0.4 * far), attack: 0.0004, decay: 0.016, dest: sat });
  }
  tone(v, { type: 'triangle', freq: 330 * P, to: 210 * P, glide: 0.03, peak: 0.9, attack: 0.0006, decay: 0.05, dest: sat });
  // …and the weight of it lands
  tone(v, { freq: 74 * P, to: 33, glide: 0.12, start: v.t + 0.13, peak: 1.15, attack: 0.004, decay: 0.34, dest: sat });
  burst(v, { color: 'brown', type: 'lowpass', freq: 700, to: 180, sweepTime: 0.2, start: v.t + 0.13, peak: 1, attack: 0.004, decay: 0.3, dest: sat });
  crackles(v, { start: v.t + 0.15, dur: 0.45, peak: 0.22 * (1 - 0.7 * far), freq: 900, debris: true });
  valley(v, o, 0.26, 700, 0.9);
};

export const FAMOUS_RECIPES: Record<FamousGun, Recipe> = { zhuge, qinglong, zhangba, fangtian, qilin, guanshi };

/** My own gun: the punch and the click of the action (on every voice above, like the families'). */
export function ownGun(v: Voice, o: RecipeOpts): void {
  if (!o.local) return;
  tone(v, { freq: 58, to: 42, glide: 0.08, peak: 0.26, attack: 0.001, decay: 0.1 });
}

/** The first shot after a pause: something large wakes up under it. */
export function openingLayer(v: Voice, o: RecipeOpts): void {
  const light = o.flavor === 'light' ? 0.6 : 1;
  tone(v, { freq: 66, to: 31, glide: 0.16, peak: 0.42 * light, attack: 0.002, decay: 0.26 });
  burst(v, { color: 'brown', type: 'lowpass', freq: 420, to: 150, sweepTime: 0.2, peak: 0.35 * light, attack: 0.004, decay: 0.3 });
}

/** The last rounds: the powder steps back (sfx.ts turns the shot down) and the empty magazine rattles through. */
export function hollowLayer(v: Voice, o: RecipeOpts): void {
  const P = o.pitch;
  burst(v, { type: 'bandpass', freq: 3100 * P, q: 3, start: v.t + 0.014, peak: 0.9, decay: 0.03 });
  bell(v, { freq: 2350 * P, ratios: [1, 1.53, 2.31], levels: [0.6, 0.4, 0.25], decays: [0.09, 0.07, 0.04], start: v.t + 0.016, peak: 0.55 });
}
