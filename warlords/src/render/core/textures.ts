// Canvas-drawn textures (no image files: works offline / single-file builds).
// Every factory is lazy + cached and degrades to a plain white texture when no
// 2D canvas is available (node unit tests).
import * as THREE from 'three';
import type { Kingdom } from '../../core/types';
import { KINGDOM_COLORS, KINGDOM_GLYPHS } from '../palette';
import { foliageAtlasLevels } from './foliageAtlas';
import { brushTexture, buildInkAtlas, releaseBrushTexture } from './inkAtlas';
import { makeRand } from './noise';

export const CALLIGRAPHY_FONT = '"STKaiti","KaiTi","Kaiti SC","楷体","Noto Serif CJK SC","Source Han Serif SC",serif';
export const UI_FONT = '"PingFang SC","Microsoft YaHei","Noto Sans CJK SC","WenQuanYi Zen Hei",sans-serif';

type Ctx2D = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

export interface CanvasLike {
  canvas: HTMLCanvasElement | OffscreenCanvas;
  ctx: Ctx2D;
}

/** Create a 2D canvas (DOM canvas preferred: CanvasTexture + toDataURL work everywhere). */
export function makeCanvas(w: number, h: number): CanvasLike | null {
  try {
    if (typeof document !== 'undefined') {
      const c = document.createElement('canvas');
      c.width = w;
      c.height = h;
      const ctx = c.getContext('2d');
      if (ctx) return { canvas: c, ctx };
    }
    if (typeof OffscreenCanvas !== 'undefined') {
      const c = new OffscreenCanvas(w, h);
      const ctx = c.getContext('2d');
      if (ctx) return { canvas: c, ctx };
    }
  } catch {
    /* no canvas support */
  }
  return null;
}

let whiteTex: THREE.DataTexture | null = null;
export function whiteTexture(): THREE.Texture {
  if (!whiteTex) {
    whiteTex = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
    whiteTex.needsUpdate = true;
  }
  return whiteTex;
}

function toTexture(c: CanvasLike, srgb = true): THREE.CanvasTexture {
  const t = new THREE.CanvasTexture(c.canvas as HTMLCanvasElement);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  t.needsUpdate = true;
  return t;
}

// ── Particle atlas ──────────────────────────────────────────────────────────
/** Cells of the 8×4 particle atlas (painted by ./inkAtlas.ts). */
export const PT = {
  glow: 0,
  smoke: 1,
  spark: 2,
  ink: 3,
  heart: 4,
  star: 5,
  ring: 6,
  flame: 7,
  snow: 8,
  petal: 9,
  chevron: 10,
  shard: 11,
  square: 12,
  dust: 13,
  bagua: 14,
  note: 15,
  /** a brush stroke along the particle's x axis (use with `align`): wet head, dry tail */
  stroke: 16,
  /** a big thrown ink splash (ground decals) */
  splat: 17,
  /** a flame tongue along the x axis (use with `align`) */
  lick: 18,
  /** uneven gold blades: muzzle and blast flashes */
  flare: 19,
  /** a torn paper talisman 符 */
  talisman: 20,
  leaf: 21,
  scorch: 22,
  splinter: 23,
  // seals: a brushed frame with one glyph
  sealWei: 24,
  sealShu: 25,
  sealWu: 26,
  sealQun: 27,
  sealFire: 28,
  sealThunder: 29,
  sealIce: 30,
  sealBlade: 31,
} as const;
export type ParticleTex = (typeof PT)[keyof typeof PT];

let atlas: THREE.Texture | null = null;

/** Coverage (0..1, top row first) of one calligraphy glyph drawn as large as a seal holds it. */
function glyphCoverage(ch: string, size: number): Float32Array | null {
  const K = 2; // drawn at twice the size, averaged down
  const N = size * K;
  const c = makeCanvas(N, N);
  if (!c || !ch) return null;
  try {
    const g = c.ctx;
    g.fillStyle = '#000';
    g.fillRect(0, 0, N, N);
    g.fillStyle = '#fff';
    g.font = `bold ${Math.round(N * 0.6)}px ${CALLIGRAPHY_FONT}`;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(ch, N / 2, N * 0.52);
    const d = g.getImageData(0, 0, N, N).data;
    const out = new Float32Array(size * size);
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const o = (y * K * N + x * K) * 4;
        out[y * size + x] = (d[o] + d[o + 4] + d[o + N * 4] + d[o + N * 4 + 4]) / 1020;
      }
    }
    return out;
  } catch {
    return null;
  }
}

export function particleAtlas(): THREE.Texture {
  if (!atlas) atlas = buildInkAtlas(glyphCoverage);
  return atlas;
}

/** Renderer teardown: free the GPU copies; the painted pixels stay for the next match. */
export function releaseParticleTextures(): void {
  atlas?.dispose();
  releaseBrushTexture();
}

/** The page's painted atlases, one step per call site turn: painted during loading, before the renderer needs them all at once. */
export const ATLAS_STEPS: readonly (() => void)[] = [() => void particleAtlas(), () => void brushTexture(), () => void foliageAtlasLevels()];

// ── Banner cloth with a kingdom glyph ───────────────────────────────────────
const bannerCache = new Map<string, THREE.Texture>();

/** 128×256 vertical war banner: kingdom colour, dark hem, white disc with a black calligraphy glyph. */
export function bannerTexture(kingdom: Kingdom | string, glyph?: string): THREE.Texture {
  const key = `${kingdom}|${glyph ?? ''}`;
  const hit = bannerCache.get(key);
  if (hit) return hit;
  const W = 128;
  const H = 256;
  const c = makeCanvas(W, H);
  if (!c) return whiteTexture();
  const g = c.ctx;
  const k = kingdom as Kingdom;
  const base = KINGDOM_COLORS[k] ?? (kingdom.startsWith('#') ? kingdom : '#8a6d3a');
  const text = glyph ?? KINGDOM_GLYPHS[k] ?? '令';
  g.fillStyle = base;
  g.fillRect(0, 0, W, H);
  // cloth weave shading
  const sh = g.createLinearGradient(0, 0, W, 0);
  sh.addColorStop(0, 'rgba(0,0,0,0.25)');
  sh.addColorStop(0.5, 'rgba(255,255,255,0.08)');
  sh.addColorStop(1, 'rgba(0,0,0,0.25)');
  g.fillStyle = sh;
  g.fillRect(0, 0, W, H);
  // flame-tooth border (火焰边)
  g.fillStyle = '#1d1712';
  const tooth = 16;
  for (let y = 0; y < H; y += tooth) {
    g.beginPath();
    g.moveTo(W, y);
    g.lineTo(W - 12, y + tooth / 2);
    g.lineTo(W, y + tooth);
    g.fill();
  }
  g.fillRect(0, 0, W, 8);
  g.fillStyle = '#d8ac4c';
  g.fillRect(0, 8, W, 3);
  // disc + glyph
  g.fillStyle = '#f1e8d2';
  g.beginPath();
  g.arc(W / 2 - 4, H * 0.42, 42, 0, Math.PI * 2);
  g.fill();
  g.strokeStyle = '#d8ac4c';
  g.lineWidth = 3;
  g.stroke();
  g.fillStyle = '#16120e';
  g.font = `bold 60px ${CALLIGRAPHY_FONT}`;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText(text, W / 2 - 4, H * 0.42 + 3);
  const t = toTexture(c);
  bannerCache.set(key, t);
  return t;
}

// ── Ink-wash backdrop (portraits) ───────────────────────────────────────────
/** Parchment backdrop with a kingdom-coloured ink splash and a faint giant glyph. */
export function inkBackdropCanvas(kingdom: Kingdom, size: number, seed = 7): CanvasLike | null {
  const c = makeCanvas(size, size);
  if (!c) return null;
  const g = c.ctx;
  const rand = makeRand(seed);
  const base = KINGDOM_COLORS[kingdom] ?? '#8a6d3a';
  g.fillStyle = '#e9dcc0';
  g.fillRect(0, 0, size, size);
  // ink blooms
  for (let i = 0; i < 26; i++) {
    const x = size * (0.2 + rand() * 0.9);
    const y = size * (0.05 + rand() * 0.9);
    const r = size * (0.12 + rand() * 0.3);
    const gr = g.createRadialGradient(x, y, 0, x, y, r);
    gr.addColorStop(0, hexA(base, 0.35 + rand() * 0.2));
    gr.addColorStop(1, hexA(base, 0));
    g.fillStyle = gr;
    g.fillRect(0, 0, size, size);
  }
  // dark brush sweep
  g.save();
  g.globalAlpha = 0.55;
  g.fillStyle = '#1c1a18';
  g.beginPath();
  g.moveTo(size * 0.05, size * 0.95);
  g.quadraticCurveTo(size * 0.5, size * 0.55, size * 1.05, size * 0.7);
  g.lineTo(size * 1.05, size * 1.05);
  g.lineTo(size * 0.05, size * 1.05);
  g.fill();
  g.restore();
  // giant faint glyph
  g.fillStyle = hexA('#1c1a18', 0.14);
  g.font = `bold ${Math.round(size * 0.8)}px ${CALLIGRAPHY_FONT}`;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText(KINGDOM_GLYPHS[kingdom] ?? '', size * 0.62, size * 0.46);
  // vignette
  const v = g.createRadialGradient(size / 2, size / 2, size * 0.3, size / 2, size / 2, size * 0.75);
  v.addColorStop(0, 'rgba(0,0,0,0)');
  v.addColorStop(1, 'rgba(20,12,6,0.55)');
  g.fillStyle = v;
  g.fillRect(0, 0, size, size);
  return c;
}

export function inkBackdropTexture(kingdom: Kingdom, size = 512): THREE.Texture {
  const c = inkBackdropCanvas(kingdom, size);
  return c ? toTexture(c) : whiteTexture();
}

// ── Item / loot cards ───────────────────────────────────────────────────────
const cardCache = new Map<string, THREE.Texture>();

/** A small 三国杀-style card face (parchment, coloured frame, big glyph). */
export function cardTexture(glyph: string, color: string, frame: string): THREE.Texture {
  const key = `${glyph}|${color}|${frame}`;
  const hit = cardCache.get(key);
  if (hit) return hit;
  const W = 96;
  const H = 128;
  const c = makeCanvas(W, H);
  if (!c) return whiteTexture();
  const g = c.ctx;
  g.fillStyle = frame;
  roundRect(g, 0, 0, W, H, 10);
  g.fill();
  g.fillStyle = '#f0e4c6';
  roundRect(g, 6, 6, W - 12, H - 12, 7);
  g.fill();
  g.strokeStyle = hexA(color, 0.8);
  g.lineWidth = 2;
  roundRect(g, 11, 11, W - 22, H - 22, 5);
  g.stroke();
  g.fillStyle = color;
  g.font = `bold 56px ${CALLIGRAPHY_FONT}`;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText(glyph.slice(0, 1), W / 2, H / 2 + 2);
  const t = toTexture(c);
  cardCache.set(key, t);
  return t;
}

// ── Trap glyph circle (ground decal) ────────────────────────────────────────
const glyphCircleCache = new Map<string, THREE.Texture>();

/** Magic-circle decal: double ring, bagua ticks and a central glyph. White on transparent (tinted by material). */
export function glyphCircleTexture(glyph: string): THREE.Texture {
  const hit = glyphCircleCache.get(glyph);
  if (hit) return hit;
  const S = 256;
  const c = makeCanvas(S, S);
  if (!c) return whiteTexture();
  const g = c.ctx;
  const cx = S / 2;
  g.strokeStyle = '#fff';
  g.fillStyle = '#fff';
  g.lineWidth = 6;
  g.beginPath();
  g.arc(cx, cx, S * 0.46, 0, Math.PI * 2);
  g.stroke();
  g.lineWidth = 3;
  g.beginPath();
  g.arc(cx, cx, S * 0.38, 0, Math.PI * 2);
  g.stroke();
  for (let i = 0; i < 24; i++) {
    const a = (i / 24) * Math.PI * 2;
    g.save();
    g.translate(cx + Math.cos(a) * S * 0.42, cx + Math.sin(a) * S * 0.42);
    g.rotate(a);
    g.fillRect(-2, -6, 4, 12);
    g.restore();
  }
  g.font = `bold ${Math.round(S * 0.42)}px ${CALLIGRAPHY_FONT}`;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText(glyph, cx, cx + 6);
  const t = toTexture(c, false);
  glyphCircleCache.set(glyph, t);
  return t;
}

// ── helpers ─────────────────────────────────────────────────────────────────
/** '#rrggbb' (or '#rgb') + alpha → css rgba() string (sRGB, no colour management). */
export function hexA(hex: string, a: number): string {
  let h = hex.replace('#', '');
  if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
  const n = parseInt(h.slice(0, 6), 16) || 0;
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}

export function roundRect(g: Ctx2D, x: number, y: number, w: number, h: number, r: number): void {
  g.beginPath();
  g.moveTo(x + r, y);
  g.lineTo(x + w - r, y);
  g.quadraticCurveTo(x + w, y, x + w, y + r);
  g.lineTo(x + w, y + h - r);
  g.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  g.lineTo(x + r, y + h);
  g.quadraticCurveTo(x, y + h, x, y + h - r);
  g.lineTo(x, y + r);
  g.quadraticCurveTo(x, y, x + r, y);
  g.closePath();
}

export { toTexture as canvasToTexture };
