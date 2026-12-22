// 演武场·水战 (?patch=1) in a real browser: it starts by itself, the HUD is there on a desk and on a phone, and
// nothing complains. With RIVER_SOUND=1 it also renders the sound of the short film (src/render/dev/battleFilm.ts),
// shot by shot. Pictures and sound go to RIVER_DIR (default test-results/river).
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test, type Page } from '@playwright/test';
import { createServer, type ViteDevServer } from 'vite';
import { BATTLE_FILM } from '../../src/render/dev/battleFilm';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const PORT = Number(process.env.RIVER_E2E_PORT ?? 5198);
const OUT = resolve(process.env.RIVER_DIR ?? join(ROOT, 'test-results/river'));
/** RIVER_URL: a page that is served already (the offline trial), instead of the game's own dev server */
const READY = process.env.RIVER_URL;
const URL = READY ?? `http://localhost:${PORT}`;

let server: ViteDevServer | undefined;
test.describe.configure({ mode: 'serial' });
test.beforeAll(async () => {
  test.setTimeout(120_000);
  mkdirSync(OUT, { recursive: true });
  if (READY) return;
  server = await createServer({ root: ROOT, configFile: join(ROOT, 'vite.config.ts'), logLevel: 'error', server: { port: PORT, strictPort: true, hmr: false } });
  await server.listen();
});
test.afterAll(async () => {
  await server?.close();
});

function listen(page: Page): string[] {
  const errors: string[] = [];
  page.on('console', (m) => {
    // (no server is asked in tests: a refused status call is not ours)
    if (m.type() === 'error' && !/favicon|Failed to load resource/.test(m.text())) errors.push(m.text());
  });
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  return errors;
}

async function battle(page: Page, name: string): Promise<void> {
  await page.goto(`${URL}/?patch=1&lang=zh`, { waitUntil: 'load' });
  await page.waitForSelector('.sg-hud .open-score', { timeout: 240_000, state: 'visible' });
  for (const [i, wait] of [2, 8, 12, 14].entries()) {
    await page.waitForTimeout(wait * 1000);
    await page.screenshot({ path: join(OUT, `${name}-${i}.jpg`), type: 'jpeg', quality: 82, timeout: 120_000 });
  }
}

test('a desk', async ({ page }) => {
  test.setTimeout(12 * 60_000);
  await page.setViewportSize({ width: 1280, height: 720 });
  const errors = listen(page);
  await battle(page, 'desk');
  expect(errors, errors.join('\n')).toEqual([]);
});

test('a phone', async ({ browser }) => {
  test.setTimeout(12 * 60_000);
  const ctx = await browser.newContext({ viewport: { width: 844, height: 390 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true, userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1' });
  const page = await ctx.newPage();
  const errors = listen(page);
  await battle(page, 'phone');
  await ctx.close();
  expect(errors, errors.join('\n')).toEqual([]);
});

test('the sound of the film', async ({ page }) => {
  test.skip(process.env.RIVER_SOUND !== '1', 'only with RIVER_SOUND=1');
  test.setTimeout(40 * 60_000);
  await page.goto(`${URL}/render-dev.html?mode=none`, { waitUntil: 'load' });
  for (let k = 0; k < BATTLE_FILM.length; k++) {
    const r = await page.evaluate(async (i) => {
      const path = '/src/render/dev/battleFilmSound.ts';
      const m = (await import(/* @vite-ignore */ path)) as { filmShotSound(k: number): Promise<{ wav: string; stats: { peak: number; rms: number } }> };
      return m.filmShotSound(i);
    }, k);
    writeFileSync(join(OUT, `shot-${k}.wav`), Buffer.from(r.wav, 'base64'));
    console.log(`[river] shot ${k}: ${JSON.stringify(r.stats)}`);
  }
});
