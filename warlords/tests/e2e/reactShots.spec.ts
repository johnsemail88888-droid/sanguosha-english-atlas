// Pictures and a film of the reactions (render-dev.html?mode=react) in a real browser: every camera at the
// moments that matter, on two tiers and a phone's shape, then the whole written play frame by frame with its
// own sound. Not a check of the look (people judge that), but it fails on console errors, blank pictures and
// broken budgets. Writes to REACT_SHOTS_DIR (default test-results/react): *.jpg, reactions.mp4 when ffmpeg is there.
//   REACT_FILM=1   the film too (long)      REACT_FPS=12   its frame rate
import { spawnSync } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test, type Page } from '@playwright/test';
import { createServer, type ViteDevServer } from 'vite';
import { REACT_FILM } from '../../src/render/dev/reactCameras';
import type { ReactShotInfo } from '../../src/render/dev/reactPreview';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const PORT = Number(process.env.REACT_E2E_PORT ?? 5199);
const OUT = resolve(process.env.REACT_SHOTS_DIR ?? join(ROOT, 'test-results/react'));
const FPS = Number(process.env.REACT_FPS ?? 12);
const FILM_END = 44;

type Shot = readonly [cam: string, t: number];
const STILLS: readonly Shot[] = [
  ['wide', 1], ['altar', 1.4], ['straw', 2], ['yard', 2.4], ['lantern', 2.8], ['lantern', 3.6], ['field', 7], ['field', 8.6], ['field', 12], ['reeds', 13], ['reeds', 15],
  ['deck', 18], ['bank', 20], ['chain', 24], ['wide', 26], ['bank', 28.4], ['bank', 29.5], ['wide', 31], ['turn', 32.6], ['turn', 34.6], ['bridge', 36.3], ['bridge', 37], ['wide', 40],
];
const PHONE: readonly Shot[] = [['lantern', 2.8], ['field', 8.6], ['bank', 24], ['chain', 25]];

let server: ViteDevServer;
test.describe.configure({ mode: 'serial' });
test.beforeAll(async () => {
  test.setTimeout(120_000);
  server = await createServer({ root: ROOT, configFile: join(ROOT, 'vite.config.ts'), logLevel: 'error', server: { port: PORT, strictPort: true, hmr: false } });
  await server.listen();
  mkdirSync(OUT, { recursive: true });
});
test.afterAll(async () => {
  await server?.close();
});

async function open(page: Page, query: string): Promise<string[]> {
  const errors: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  await page.goto(`http://localhost:${PORT}/render-dev.html?mode=react&step=1&${query}`, { waitUntil: 'load' });
  await page.waitForFunction(() => window.__ready === true, null, { timeout: 240_000 });
  return errors;
}

async function shoot(page: Page, name: string, t: number, cam: string, quality = 0.86): Promise<ReactShotInfo> {
  const r = await page.evaluate(
    ([at, c, q]) => {
      const info = window.__reactAt!(at as number, c as string);
      // (read back in the same task, while the drawing buffer is still there)
      return { info, url: document.querySelector('canvas')!.toDataURL('image/jpeg', q as number) };
    },
    [t, cam, quality] as const,
  );
  const jpg = Buffer.from(r.url.slice(r.url.indexOf(',') + 1), 'base64');
  // a flat picture is a few KB
  expect(jpg.length, `${name} is blank`).toBeGreaterThan(9000);
  writeFileSync(join(OUT, name), jpg);
  return r.info;
}

const label = (cam: string, t: number): string => `${t.toFixed(1).padStart(4, '0')}s-${cam}`;

for (const quality of ['high', 'low'] as const)
  test(`stills, ${quality}`, async ({ page }) => {
    test.setTimeout(20 * 60_000);
    await page.setViewportSize({ width: 1280, height: 720 });
    const errors = await open(page, `quality=${quality}`);
    const rows: unknown[] = [];
    for (const [cam, t] of STILLS) {
      const s = await shoot(page, `${quality}-${label(cam, t)}.jpg`, t, cam);
      rows.push({ cam, ...s });
      expect(s.drawCalls, `${cam} ${t}`).toBeLessThan(180);
      expect(s.triangles, `${cam} ${t}`).toBeLessThan(900_000);
    }
    writeFileSync(join(OUT, `${quality}.json`), JSON.stringify(rows, null, 1));
    expect(errors, errors.join('\n')).toEqual([]);
  });

test('stills, a phone', async ({ page }) => {
  test.setTimeout(10 * 60_000);
  await page.setViewportSize({ width: 844, height: 390 });
  const errors = await open(page, 'quality=medium');
  for (const [cam, t] of PHONE) await shoot(page, `phone-${label(cam, t)}.jpg`, t, cam);
  expect(errors, errors.join('\n')).toEqual([]);
});

test('the real rules run behind the same view', async ({ page }) => {
  test.setTimeout(10 * 60_000);
  await page.setViewportSize({ width: 960, height: 540 });
  const errors = await open(page, 'quality=medium&live=1');
  for (const [cam, t] of [['lantern', 3.4], ['field', 7], ['wide', 11], ['reeds', 15]] as const) await shoot(page, `live-${label(cam, t)}.jpg`, t, cam);
  expect(errors, errors.join('\n')).toEqual([]);
});

test('the film', async ({ page }) => {
  test.skip(process.env.REACT_FILM !== '1', 'only with REACT_FILM=1');
  test.setTimeout(60 * 60_000);
  await page.setViewportSize({ width: 960, height: 540 });
  await open(page, 'quality=high');
  const dir = join(OUT, 'frames');
  mkdirSync(dir, { recursive: true });
  // the sound first: it needs no pictures
  const snd = await page.evaluate(([end, cuts]) => window.__reactSound!(0, end as number, cuts as never), [FILM_END, REACT_FILM] as const);
  writeFileSync(join(OUT, 'sound.wav'), Buffer.from(snd.wav, 'base64'));
  console.log(`[react] sound: peak ${snd.peak.toFixed(3)}, rms ${snd.rms.toFixed(4)}`);
  expect(snd.rms, 'the play is silent').toBeGreaterThan(0.005);
  expect(snd.peak, 'the play clips').toBeLessThan(1);
  const n = Math.round(FILM_END * FPS);
  for (let i = 1; i <= n; i++) {
    const t = i / FPS;
    const cam = REACT_FILM.filter(([from]) => from <= t).at(-1)?.[1] ?? 'wide';
    await shoot(page, `frames/${String(i).padStart(5, '0')}.jpg`, t, cam, 0.9);
  }
  const mp4 = join(OUT, 'reactions.mp4');
  const r = spawnSync('ffmpeg', ['-y', '-loglevel', 'error', '-framerate', String(FPS), '-i', join(dir, '%05d.jpg'), '-i', join(OUT, 'sound.wav'), '-c:v', 'libx264', '-crf', '23', '-preset', 'slow', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', '-c:a', 'aac', '-b:a', '128k', '-shortest', mp4], { encoding: 'utf8' });
  if (r.error) console.log('[react] no ffmpeg here: the frames stay');
  else {
    expect(r.status, r.stderr).toBe(0);
    rmSync(dir, { recursive: true });
    rmSync(join(OUT, 'sound.wav'));
  }
});
