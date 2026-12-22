// The guns, rendered and measured (offlineAudio.ts): the six famous ones are told apart with the eyes
// shut — by how they knock, how long they ring and where the spectrum sits — and none of them clips.
import { describe, expect, it } from 'vitest';
import { FAMOUS, GUN_SOUNDS, OPENING_PAUSE, gunSoundOf, gunVoiceOf, isHollow } from '../../../src/audio/classify';
import { hollowLayer, openingLayer } from '../../../src/audio/recipes/famous';
import { GUN_RECIPES, gun } from '../../../src/audio/recipes/weapons';
import type { RecipeOpts } from '../../../src/audio/recipes/types';
import { HOLLOW_GAIN, OPENING_GAIN } from '../../../src/audio/sfx';
import type { Voice } from '../../../src/audio/voice';
import { WEAPON_BY_ID } from '../../../src/data';
import { type SoundFigures, figures, renderRecipe } from './offlineAudio';

const fig = (id: string, o: Partial<RecipeOpts> = {}, lite = false): SoundFigures => figures(renderRecipe(gun, { variant: id, ...o }, 1.6, lite));
/** distance of two sounds: octaves of spectrum (shot and tail), octaves of length, knocks */
const apart = (a: SoundFigures, b: SoundFigures): number =>
  Math.abs(Math.log2(a.centroid / b.centroid)) + Math.abs(Math.log2(a.tailCentroid / b.tailCentroid)) + 0.5 * Math.abs(Math.log2(a.decay / b.decay)) + 0.5 * Math.min(3, Math.abs(a.knocks - b.knocks));

describe('gun voices', () => {
  it('every one is loud, sharp and below full scale, on phones too', () => {
    for (const lite of [false, true]) {
      for (const id of FAMOUS) {
        const f = fig(id, {}, lite);
        expect(f.peak, id).toBeGreaterThan(0.6);
        expect(f.peak, id).toBeLessThan(1);
        expect(f.attack, id).toBeLessThanOrEqual(20);
      }
    }
  });

  it('the six differ from each other and from the family they replace', () => {
    const f = Object.fromEntries(FAMOUS.map((id) => [id, fig(id)]));
    for (const a of FAMOUS) {
      for (const b of FAMOUS) if (a < b) expect(apart(f[a], f[b]), `${a} / ${b}`).toBeGreaterThan(0.9);
      expect(apart(f[a], fig(gunSoundOf(a))), `${a} / ${gunSoundOf(a)}`).toBeGreaterThan(0.5);
    }
    // the string and wood of 诸葛连弩 are over at once; 麒麟弓 cries on
    expect(f.zhuge.decay).toBeLessThan(40);
    expect(f.qilin.decay).toBeGreaterThan(350);
    expect(f.fangtian.knocks).toBeGreaterThanOrEqual(3);
    expect(f.zhangba.knocks).toBeGreaterThanOrEqual(2);
  });

  it('a gun without a name keeps its family’s voice', () => {
    expect(gunVoiceOf('carbine')).toBe('rifle');
    expect(gunVoiceOf('zhuge')).toBe('zhuge');
    expect(gunSoundOf('zhuge')).toBe('smg');
    for (const id of [...GUN_SOUNDS, ...FAMOUS]) expect(GUN_RECIPES[id], id).toBeDefined();
    for (const id of FAMOUS) expect(WEAPON_BY_ID[id], id).toBeDefined();
  });

  it('the first shot after a pause: louder, and lower underneath', () => {
    const plain = figures(renderRecipe(gun, { variant: 'rifle' }));
    const first = renderRecipe((v: Voice, o: RecipeOpts) => (gun(v, o), openingLayer(v, o)), { variant: 'rifle' });
    for (let i = 0; i < first.length; i++) first[i] *= OPENING_GAIN;
    const f = figures(first);
    expect(OPENING_PAUSE).toBe(0.5);
    expect(f.loud - plain.loud).toBeGreaterThan(2.5);
    expect(f.centroid).toBeLessThan(plain.centroid);
  });

  it('the last rounds: less powder, more metal', () => {
    const plain = figures(renderRecipe(gun, { variant: 'rifle' }));
    const last = renderRecipe((v: Voice, o: RecipeOpts) => (gun(v, o), hollowLayer(v, o)), { variant: 'rifle' });
    for (let i = 0; i < last.length; i++) last[i] *= HOLLOW_GAIN;
    const f = figures(last);
    expect(f.loud).toBeLessThan(plain.loud - 2);
    expect(f.centroid).toBeGreaterThan(plain.centroid * 1.1);
    // the last five of a carbine's thirty; a double barrel has no "last five"
    expect([6, 5, 1, 0].map((n) => isHollow('carbine', n))).toEqual([false, true, true, false]);
    expect(isHollow('guding', 1)).toBe(false);
  });
});
