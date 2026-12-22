// Injects the UI stylesheet once per document (CSS lives in TS so the
// single-file build and the Electron app need no extra assets).
import { BASE_CSS } from './base';
import { SCREENS_CSS } from './screens';
import { HUD_CSS } from './hud';
import { ART_CSS } from './art';
import { CARD_ART_CSS } from './cardArt';
import { PERF_CSS } from './perf';
import { AIM_CSS } from './aim';
import { SKILLS_CSS } from './skills';
import { FALLEN_CSS } from './fallen';
import { STORY_CSS } from './story';
import { TOUCH_CSS } from './touch';
import { RIVER_CSS } from './river';

const STYLE_ID = 'sgwl-ui-styles';
let grainUrl: string | null = null;

/** Procedural paper grain (tiny canvas noise → data URL), generated once. */
function makeGrain(doc: Document): string {
  if (grainUrl !== null) return grainUrl;
  grainUrl = 'none';
  try {
    const c = doc.createElement('canvas');
    c.width = 128;
    c.height = 128;
    const g = c.getContext('2d');
    if (!g) return grainUrl;
    const img = g.createImageData(128, 128);
    let seed = 1234567;
    const rnd = (): number => {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      return seed / 0x7fffffff;
    };
    for (let i = 0; i < img.data.length; i += 4) {
      const v = rnd();
      const dark = v < 0.5;
      img.data[i] = dark ? 60 : 255;
      img.data[i + 1] = dark ? 40 : 245;
      img.data[i + 2] = dark ? 20 : 220;
      img.data[i + 3] = Math.floor(Math.abs(v - 0.5) * 2 * 26);
    }
    g.putImageData(img, 0, 0);
    grainUrl = `url("${c.toDataURL('image/png')}")`;
  } catch {
    grainUrl = 'none';
  }
  return grainUrl;
}

/**
 * iPhone Safari counts vh / vmin with its bars hidden, although they cover up to a sixth of the page:
 * the controls would be sized for a screen that is not there. dvh / dvmin follow what is really shown.
 */
export function liveHeight(css: string, supported: boolean): string {
  return supported ? css.replace(/(\d)(vh|vmin)\b/g, '$1d$2') : css;
}

export function injectStyles(doc: Document = document): void {
  if (!doc.getElementById(STYLE_ID)) {
    const style = doc.createElement('style');
    style.id = STYLE_ID;
    style.textContent = liveHeight(BASE_CSS + SCREENS_CSS + HUD_CSS + AIM_CSS + ART_CSS + CARD_ART_CSS + PERF_CSS + SKILLS_CSS + FALLEN_CSS + STORY_CSS + RIVER_CSS + TOUCH_CSS, !!globalThis.CSS?.supports?.('height', '1dvmin'));
    doc.head.appendChild(style);
  }
}

/** Apply per-root CSS variables that need runtime generation. */
export function applyRootVars(root: HTMLElement): void {
  root.style.setProperty('--grain', makeGrain(root.ownerDocument));
}
