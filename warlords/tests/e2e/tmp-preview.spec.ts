// Throwaway: the private preview page under a strict content security policy, inside a sandboxed frame.
import { fileURLToPath } from "node:url";
import { readFileSync, existsSync } from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { chromium, expect, test } from '@playwright/test';
import { CHROMIUM_ARGS, DIST, ensureBuilt } from './fixtures/game-fixture';

const CSP = "default-src 'none'; script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval' blob:; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' data: blob:; font-src 'self' data:; connect-src 'self'; worker-src 'self' blob:";
for (const phone of [false, true]) test(phone ? 'preview page, phone' : 'preview page', async () => {
  test.setTimeout(9 * 60_000);
  ensureBuilt('dist');
  const bundle = /\.\/assets\/index-[\w-]+\.js/.exec(readFileSync(path.join(DIST, 'index.html'), 'utf8'))![0];
  const page0 = readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), 'tmp-preview.html'), 'utf8').replace(/\.\/assets\/index-[\w-]+\.js/, bundle);
  const types: Record<string, string> = { '.js': 'text/javascript', '.json': 'application/json', '.webp': 'image/webp', '.png': 'image/png', '.glb': 'application/octet-stream' };
  const missing: string[] = [];
  const srv = http.createServer((q, s) => {
    const u = decodeURIComponent(q.url!.split('?')[0]!);
    if (u === '/outer') return void s.writeHead(200, { 'content-type': 'text/html' }).end(`<body style="margin:0"><iframe src="/index.html?debug=1" sandbox="allow-scripts allow-same-origin allow-pointer-lock" style="border:0;${phone ? 'width:844px;height:390px' : 'width:1280px;height:720px'}"></iframe>`);
    if (u === '/index.html') return void s.writeHead(200, { 'content-type': 'text/html', 'content-security-policy': CSP }).end(page0);
    const f = path.join(DIST, u);
    if (!existsSync(f)) { missing.push(u); return void s.writeHead(404).end(); }
    s.writeHead(200, { 'content-type': types[path.extname(f)] ?? 'application/octet-stream', ...(f.endsWith('.glb') ? { 'content-disposition': 'attachment' } : {}) }).end(readFileSync(f));
  });
  await new Promise<void>((r) => srv.listen(phone ? 5398 : 5399, '127.0.0.1', r));
  const b = await chromium.launch({ args: CHROMIUM_ARGS });
  const p = await b.newPage(phone ? { viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true, deviceScaleFactor: 3 } : { viewport: { width: 1280, height: 720 } });
  const lines: string[] = [];
  p.on('console', (m) => { if (m.type() !== 'log') lines.push(`${m.type()}: ${m.text().slice(0, 300)}`); });
  p.on('pageerror', (e) => lines.push(`pageerror: ${e.message}`));
  await p.goto(`http://127.0.0.1:${phone ? 5398 : 5399}/outer`);
  const f = p.frameLocator('iframe');
  try {
    await f.locator('.sg-menu-btn.primary').click({ timeout: 90_000 });
    await p.screenshot({ path: test.info().outputPath('1-setup.png') });
    await f.locator('[data-screen="single"] .sg-btn.gold').click();
    await expect(f.locator('.sg-hud .hud-vitals .v-hpbar')).toBeVisible({ timeout: 240_000 });
    await p.waitForTimeout(8000);
    await p.screenshot({ path: test.info().outputPath('2-match.png') });
    const fr = p.frames()[1]!;
    console.log('PREVIEW hud', await fr.evaluate(() => JSON.stringify([...document.querySelectorAll('.hud-touchbar .tb, .sg-touch .fire, .sg-touch .zone.move, .sg-touch .jump')].map((e) => { const r = e.getBoundingClientRect(); return [String(e.className).slice(0, 24), Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height)]; }))));
    console.log('PREVIEW perf', await fr.evaluate(() => JSON.stringify((window as any).__sgwl?.handle?.renderer?.perf?.())));
  } finally {
    console.log(`PREVIEW missing ${JSON.stringify([...new Set(missing)])}\nPREVIEW console\n${[...new Set(lines)].join('\n')}`);
    await b.close(); srv.close();
  }
});
