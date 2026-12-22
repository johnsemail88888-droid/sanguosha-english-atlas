// Temporary: pictures of every screen as it is now, at iPhone 17 Pro Max landscape size.
import { test, type Page } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { launchBrowser, openGame, playSingle, startPreview, startRelay } from '../fixtures/game-fixture';
import { spawn } from 'node:child_process';

const OUT = 'shots-out';
mkdirSync(OUT, { recursive: true });
const PM = { viewport: { width: 956, height: 440 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 };
const insets = async (page: Page): Promise<void> => {
  const c = await page.context().newCDPSession(page);
  await c.send('Emulation.setSafeAreaInsetsOverride' as never, { insets: { top: 0, left: 62, bottom: 21, right: 62, topMax: 0, leftMax: 62, bottomMax: 21, rightMax: 62 } } as never).catch((e: Error) => console.log('insets', e.message));
};
const snap = async (page: Page, name: string): Promise<void> => {
  await page.screenshot({ path: `${OUT}/${name}.jpg`, type: 'jpeg', quality: 92, timeout: 120_000 }).catch((e: Error) => console.log(name, e.message));
};

test('harness screens', async () => {
  test.setTimeout(10 * 60_000);
  const vite = spawn('npx', ['vite', '--port', '5391', '--strictPort'], { stdio: 'ignore', detached: true });
  await new Promise((r) => setTimeout(r, 6000));
  const b = await launchBrowser();
  const ctx = await b.newContext({ ...PM, deviceScaleFactor: 3 });
  const page = await ctx.newPage();
  await insets(page);
  const q: [string, string][] = [
    ['title', 'screen=title'], ['single', 'screen=single'], ['online', 'screen=online'], ['lobby', 'screen=lobby'], ['roles', 'screen=roles&role=lord'],
    ['select', 'screen=heroSelect&freePick=1'], ['select5', 'screen=heroSelect'], ['loading', 'screen=loading'], ['hud', 'screen=hud&role=lord'], ['wheel', 'screen=hud&overlay=wheel&aim=104'], ['pause', 'screen=hud&overlay=pause'],
    ['map', 'screen=map'], ['score', 'screen=scoreboard'], ['downed', 'screen=hud&state=downed'], ['dead', 'screen=hud&state=dead'], ['over', 'screen=gameOver'], ['settings', 'screen=settings'], ['help', 'screen=help'], ['gallery', 'screen=gallery'],
  ];
  for (const [n, s] of q) {
    await page.goto(`http://localhost:5391/ui-dev.html?touch=1&${s}`).catch(() => undefined);
    await page.waitForTimeout(n === 'title' ? 5000 : 2200);
    await snap(page, `h-${n}`);
  }
  await b.close();
  try { process.kill(-vite.pid!); } catch { /* gone */ }
});

test('real match', async () => {
  test.setTimeout(30 * 60_000);
  const server = await startPreview(5392);
  const b = await launchBrowser();
  const g = await openGame(b, `${server.url}?debug=1`, { ...PM, settings: { quality: 'high', qualityAuto: false, voiceLines: false, autoRenderScale: 1 }, name: 'John' });
  const { page } = g;
  await insets(page);
  await page.waitForTimeout(3000);
  await snap(page, 'r-title');
  await playSingle(page, { players: 8 as never, prefer: ['zhaoyun', 'guanyu', 'lubu'] });
  const info = await page.evaluate(() => {
    const s = (window as never as { __sgwl: { view: { map: { regions: unknown[]; lordSpawn: unknown; camps: unknown[] } }; cheats: { god(on: boolean): boolean; timeScale(n: number): boolean } } }).__sgwl;
    s.cheats.god(true);
    return { regions: s.view.map.regions, lord: s.view.map.lordSpawn, camps: s.view.map.camps };
  });
  writeFileSync(`${OUT}/map.json`, JSON.stringify(info));
  await page.waitForTimeout(6000);
  await snap(page, 'r-hud-guide');
  await page.locator('.hud-guide .gd-x').click({ timeout: 5000 }).catch(() => undefined);
  await page.waitForTimeout(2500);
  await snap(page, 'r-hud');
  const regions = (info.regions as { center: { x: number; z: number }; radius: number }[]);
  let i = 0;
  for (const r of regions) {
    const rad = Math.min(24, r.radius * 0.6);
    for (const a of [0, 2.1, 4.2]) {
      await page.evaluate(([x, z, yaw]) => {
        const s = (window as never as { __sgwl: { cheats: { teleport(x: number, z: number): boolean; heal(): boolean }; gameHandle: { input: { setLook(y: number, p: number): void } } } }).__sgwl;
        s.cheats.heal();
        s.cheats.teleport(x!, z!);
        s.gameHandle.input.setLook(yaw!, 0.03);
      }, [r.center.x + Math.sin(a) * rad, r.center.z + Math.cos(a) * rad, a]);
      await page.waitForTimeout(3500);
      await page.addStyleTag({ content: '.sg-hud,.sg-touch{visibility:hidden!important}' }).then((h) => h.evaluate((e) => ((e as HTMLElement).id = 'hidehud')));
      await page.waitForTimeout(300);
      await snap(page, `s-${String(i).padStart(2, '0')}`);
      await page.evaluate(() => document.querySelectorAll('#hidehud').forEach((e) => e.remove()));
      if (a === 0) await snap(page, `s-${String(i).padStart(2, '0')}-hud`);
      i++;
    }
  }
  await b.close();
  await server.close();
});
