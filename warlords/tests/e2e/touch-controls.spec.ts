// The touch controls on phones and tablets (ui-dev.html, real InputController): every control on the
// screen, inside the notches, clear of the others; several real fingers at once (CDP touch events);
// run lock, left fire, aim modes, free look, held skills + cancel, pickup list, weapon bar, layout
// editor; WebKit (Safari's engine) lays out the same. Keyboard and mouse still play.
// Screenshots go to the run's output folder.
import path from 'node:path';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { chromium, expect, test, webkit, type Browser, type CDPSession, type Page } from '@playwright/test';
import { createServer, type ViteDevServer } from 'vite';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const PORT = Number(process.env.TOUCH_E2E_PORT ?? 5193);
const URL = `http://localhost:${PORT}/ui-dev.html`;
const CHROMIUM = process.env.CHROMIUM_PATH ?? (existsSync('/opt/pw-browsers/chromium') ? '/opt/pw-browsers/chromium' : undefined);

let server: ViteDevServer;
let browser: Browser;

test.setTimeout(240_000);

test.beforeAll(async () => {
  test.setTimeout(120_000);
  server = await createServer({ root: ROOT, configFile: path.join(ROOT, 'vite.config.ts'), logLevel: 'error', server: { port: PORT, strictPort: true, hmr: false } });
  await server.listen();
  browser = await chromium.launch({ executablePath: CHROMIUM, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
});
test.afterAll(async () => {
  await browser?.close();
  await server?.close();
});

type Insets = { l: number; r: number; b: number; t?: number };
interface Opened {
  page: Page;
  errors: string[];
  close(): Promise<void>;
}

async function open(query: string, w: number, h: number, ins: Insets = { l: 0, r: 0, b: 0 }, from: Browser = browser): Promise<Opened> {
  const ctx = await from.newContext({ viewport: { width: w, height: h }, hasTouch: true, isMobile: true, deviceScaleFactor: 2, reducedMotion: 'reduce' });
  const page = await ctx.newPage();
  const errors: string[] = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  await page.goto(`${URL}?screen=hud&touch=1&input=real&${query}`);
  // a test browser has no notch: the page's own inset variables stand in for env(safe-area-inset-*)
  await page.addStyleTag({ content: `.sg-root { --sal: ${ins.l}px !important; --sar: ${ins.r}px !important; --sab: ${ins.b}px !important; --sat: ${ins.t ?? 0}px !important; }` });
  await expect(page.locator('.sg-touch .fire')).toBeVisible({ timeout: 30_000 });
  const x = page.locator('.hud-guide .gd-x');
  if (await x.count()) await x.click();
  return { page, errors, close: () => ctx.close() };
}

/** Reduced motion gives every style change a 1 ms transition: measure once it has run. */
const still = (page: Page): Promise<void> => page.waitForTimeout(150);

interface Rect {
  cls: string;
  x: number;
  y: number;
  width: number;
  height: number;
}
const rects = (page: Page, sel: string): Promise<Rect[]> =>
  page.locator(sel).evaluateAll((els) =>
    els.flatMap((e) => {
      const r = e.getBoundingClientRect();
      return r.width && r.height ? [{ cls: e.className, x: r.x, y: r.y, width: r.width, height: r.height }] : [];
    }),
  );
/** Round buttons overlap when their circles do; anything else by its box. */
function overlap(a: Rect, b: Rect): boolean {
  const round = (r: Rect): boolean => Math.abs(r.width - r.height) < 1;
  if (round(a) && round(b)) return Math.hypot(a.x + a.width / 2 - b.x - b.width / 2, a.y + a.height / 2 - b.y - b.height / 2) < (a.width + b.width) / 2 - 1;
  return a.x < b.x + b.width - 1 && b.x < a.x + a.width - 1 && a.y < b.y + b.height - 1 && b.y < a.y + a.height - 1;
}
const where = (r: Rect): string => `[${[r.x, r.y, r.width, r.height].map((v) => v.toFixed(1)).join(' ')}]`;
const CONTROLS = '.sg-touch .tbtn:not(.sg-hidden), .sg-touch .lr, .hud-touchbar .tb, .hud-minimap .mm-ring';

/** Put a chest-less pile (weapon, armor, card) at the hero's feet so the pickup list shows. */
const dropLoot = (page: Page): Promise<void> =>
  page.evaluate(() => {
    type V = { myId: number; ents: Map<number, Record<string, unknown>>; add(e: Record<string, unknown>): void };
    const v = (window as unknown as { __ui: { deps: { lastSession: { view: V } } } }).__ui.deps.lastSession.view;
    const me = v.ents.get(v.myId) as { x: number; y: number; z: number; yaw: number };
    const base = { kind: 'loot', yaw: 0, pitch: 0, speed: 0, hp: 1, maxHp: 1, shield: 0, flags: 0, y: me.y };
    const f = [-Math.sin(me.yaw), -Math.cos(me.yaw)];
    ['zhuge', 'renwang', 'wuzhong'].forEach((sub, i) => v.add({ ...base, id: 900 + i, sub, x: me.x + f[0] * (0.8 + i * 0.3), z: me.z + f[1] * (0.8 + i * 0.3) }));
  });

/** A chest within reach: the 互动 button comes up. */
const dropCrate = (page: Page): Promise<void> =>
  page.evaluate(() => {
    type V = { myId: number; ents: Map<number, Record<string, unknown>>; add(e: Record<string, unknown>): void };
    const v = (window as unknown as { __ui: { deps: { lastSession: { view: V } } } }).__ui.deps.lastSession.view;
    const me = v.ents.get(v.myId) as { x: number; y: number; z: number; yaw: number };
    v.add({ kind: 'crate', id: 950, sub: '1', yaw: 0, pitch: 0, speed: 0, hp: 1, maxHp: 1, shield: 0, flags: 0, y: me.y, x: me.x - Math.sin(me.yaw) * 0.6, z: me.z - Math.cos(me.yaw) * 0.6 });
  });

interface Frame {
  moveX: number;
  moveZ: number;
  yaw: number;
  pitch: number;
  buttons: number;
  aimTargetId?: number;
}
const frame = (page: Page): Promise<Frame> =>
  page.evaluate(() => {
    const f = (window as unknown as { __ui: { deps: { lastSession: { view: { lastInput: Frame } } } } }).__ui.deps.lastSession.view.lastInput;
    return { moveX: f.moveX, moveZ: f.moveZ, yaw: f.yaw, pitch: f.pitch, buttons: f.buttons, aimTargetId: f.aimTargetId };
  });
const actions = (page: Page): Promise<string[]> =>
  page.evaluate(() => {
    type A = { a: string; slot?: number | string };
    const g = (window as unknown as { __ui: { deps: { lastGame: { actions: A[] } } } }).__ui.deps.lastGame;
    return g.actions.map((a) => [a.a, a.slot].filter((x) => x !== undefined).join(':'));
  });
// src/core/types.ts button bits, read from the page's own module so the test cannot drift
const bits = (page: Page): Promise<Record<'FIRE' | 'ADS' | 'SPRINT', number>> =>
  page.evaluate(async () => {
    const m = (await import(/* @vite-ignore */ '/src/core/types.ts' as string)) as Record<string, number>;
    return { FIRE: m.BTN_FIRE, ADS: m.BTN_ADS, SPRINT: m.BTN_SPRINT };
  });

/** Real fingers: CDP touch events, each with its own id, all down at the same time. */
class Fingers {
  private readonly at = new Map<number, { x: number; y: number }>();
  constructor(
    private readonly cdp: CDPSession,
    private readonly page: Page,
  ) {}
  static async on(page: Page): Promise<Fingers> {
    return new Fingers(await page.context().newCDPSession(page), page);
  }
  private points(): { x: number; y: number; id: number }[] {
    return [...this.at].map(([id, p]) => ({ id, ...p }));
  }
  async down(id: number, x: number, y: number): Promise<void> {
    this.at.set(id, { x, y });
    await this.cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: this.points() });
    await this.settle();
  }
  async move(id: number, x: number, y: number, steps = 6): Promise<void> {
    const from = this.at.get(id)!;
    for (let i = 1; i <= steps; i++) {
      this.at.set(id, { x: from.x + ((x - from.x) * i) / steps, y: from.y + ((y - from.y) * i) / steps });
      await this.cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: this.points() });
    }
    await this.settle();
  }
  /** a flick: down, across and up with no waiting in between */
  async swipe(id: number, x: number, y: number, x2: number, y2: number): Promise<void> {
    const send = (type: 'touchStart' | 'touchMove' | 'touchEnd', touchPoints: { x: number; y: number; id: number }[]): Promise<unknown> => this.cdp.send('Input.dispatchTouchEvent', { type, touchPoints });
    const all = [send('touchStart', [{ id, x, y }])];
    for (let i = 1; i <= 3; i++) all.push(send('touchMove', [{ id, x: x + ((x2 - x) * i) / 3, y: y + ((y2 - y) * i) / 3 }]));
    await Promise.all(all);
    await send('touchEnd', []);
    await this.settle();
  }
  async up(id: number): Promise<void> {
    // (a touchEnd names the finger that lifts; the others stay down)
    const p = this.at.get(id)!;
    this.at.delete(id);
    await this.cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: this.at.size > 0 ? [{ id, ...p }] : [] });
    await this.settle();
  }
  /** a few frames: the event is handled and the game has sampled its input (software rendering is slow) */
  private async settle(): Promise<void> {
    await this.page.waitForTimeout(40);
    await this.page.evaluate(() => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(() => done())))));
  }
}
const centre = async (page: Page, sel: string): Promise<{ x: number; y: number }> => {
  const b = (await page.locator(sel).first().boundingBox())!;
  return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
};

// small Android … big iPhone, both notch sides, the home bar, tablets
const SCREENS: readonly [string, number, number, Insets][] = [
  ['small', 640, 360, { l: 0, r: 0, b: 0 }],
  ['se', 667, 375, { l: 0, r: 0, b: 0 }],
  ['android-notch-left', 780, 360, { l: 32, r: 0, b: 0 }],
  ['android-notch-right', 780, 360, { l: 0, r: 32, b: 0 }],
  ['iphone', 844, 390, { l: 47, r: 47, b: 21 }],
  ['iphone-pro', 852, 393, { l: 59, r: 59, b: 21 }],
  ['iphone-max', 932, 430, { l: 59, r: 59, b: 21 }],
  // iPhone 17 Pro Max (956×440): the whole glass; Safari's bar on top; the page in a frame between
  // the notches under two bars; an app's own bar over the top of the page
  ['17-pro-max', 956, 440, { l: 62, r: 62, b: 20, t: 20 }],
  ['17-pro-max-safari', 956, 370, { l: 62, r: 62, b: 20 }],
  ['17-pro-max-framed', 832, 300, { l: 0, r: 0, b: 0 }],
  ['17-pro-max-app-bar', 956, 440, { l: 62, r: 62, b: 20, t: 56 }],
  ['plain', 844, 390, { l: 0, r: 0, b: 0 }],
  ['tablet-small', 1024, 768, { l: 0, r: 0, b: 20 }],
  ['tablet-large', 1366, 1024, { l: 0, r: 0, b: 20 }],
];

async function checkLayout(o: Opened, at: string, w: number, h: number, ins: Insets, loot = true): Promise<string[]> {
  const { page } = o;
  if (loot) await dropLoot(page);
  await expect(page.locator('.sg-touch .lr').first()).toBeVisible();
  await still(page);
  const all = await rects(page, CONTROLS);
  const problems: string[] = [];
  for (const r of all) {
    if (r.x < ins.l - 1 || r.x + r.width > w - ins.r + 1 || r.y < (ins.t ?? 0) - 1 || r.y + r.height > h + 1) problems.push(`${at}: ${r.cls} off the safe area`);
    if (r.width < 28 || r.height < 28) problems.push(`${at}: ${r.cls} too small (${r.width.toFixed(0)}×${r.height.toFixed(0)})`);
  }
  for (let i = 0; i < all.length; i++) for (let j = i + 1; j < all.length; j++) if (overlap(all[i], all[j])) problems.push(`${at}: ${all[i].cls} ${where(all[i])} over ${all[j].cls} ${where(all[j])}`);
  const [stick] = await rects(page, '.sg-touch .stick-base');
  for (const r of all) if (overlap(stick, r)) problems.push(`${at}: ${r.cls} over the stick`);
  // the vitals and the zone banner are only looked at, but must stay readable
  for (const v of await rects(page, '.hud-vitals .v-main, .hud-topcenter')) for (const r of all) if (overlap(v, r)) problems.push(`${at}: ${r.cls} over ${v.cls}`);
  const cross: Rect = { cls: 'crosshair', x: w / 2 - 26, y: h / 2 - 26, width: 52, height: 52.5 };
  for (const r of [...all, ...(await rects(page, '.hud-vitals .v-main'))]) if (overlap(cross, r)) problems.push(`${at}: ${r.cls} over the crosshair`);
  return problems;
}

test('every control sits inside the notches, clear of the others, on ten screens, 中文 and English', async () => {
  const problems: string[] = [];
  for (const [name, w, h, ins] of SCREENS) {
    for (const lang of ['zh', 'en']) {
      const o = await open(`lang=${lang}&role=lord`, w, h, ins);
      const at = `${name} ${w}×${h} ${lang}`;
      problems.push(...(await checkLayout(o, at, w, h, ins)));
      await o.page.screenshot({ path: test.info().outputPath(`hud-${name}-${lang}.png`) });
      await dropCrate(o.page);
      await expect(o.page.locator('.sg-touch .interact')).toBeVisible();
      problems.push(...(await checkLayout(o, `${at} + chest`, w, h, ins, false)));
      if (lang === 'zh') await o.page.screenshot({ path: test.info().outputPath(`chest-${name}.png`) });
      expect(o.errors, at).toEqual([]);
      await o.close();
    }
  }
  expect(problems).toEqual([]);
});

test('WebKit (Safari’s engine) lays the controls out the same', async () => {
  // (launched outside the config: its launch options are Chromium's)
  const wk = await webkit.launch({ args: [], executablePath: undefined });
  try {
    const problems: string[] = [];
    for (const [name, w, h, ins] of SCREENS.filter((s) => ['se', 'iphone', 'tablet-small'].includes(s[0]))) {
      const o = await open('lang=zh&role=lord', w, h, ins, wk);
      problems.push(...(await checkLayout(o, `webkit ${name}`, w, h, ins)));
      await o.page.screenshot({ path: test.info().outputPath(`webkit-${name}.png`) });
      expect(o.errors).toEqual([]);
      await o.close();
    }
    expect(problems).toEqual([]);
  } finally {
    await wk.close();
  }
});

test('four fingers at once: run, look, fire with the left hand, aim — each lets go on its own', async () => {
  const { page, errors, close } = await open('role=rebel', 844, 390, { l: 47, r: 47, b: 21 });
  const B = await bits(page);
  const f = await Fingers.on(page);
  const f0 = await frame(page);
  // 1: the stick, wherever the thumb lands
  await f.down(1, 190, 300);
  await f.move(1, 190, 235);
  let s = await frame(page);
  expect(s.moveZ).toBeGreaterThan(0.95);
  expect(s.buttons & B.SPRINT, 'pushed all the way: sprint').toBeTruthy();
  // 2: look on open ground while running
  await f.down(2, 520, 190);
  await f.move(2, 460, 190);
  s = await frame(page);
  expect(s.yaw, 'drag left turns left').toBeGreaterThan(f0.yaw + 0.1);
  expect(s.moveZ).toBeGreaterThan(0.95);
  // 3: left fire, while running and looking
  const fl = await centre(page, '.sg-touch .fire-l');
  await f.down(3, fl.x, fl.y);
  expect((await frame(page)).buttons & B.FIRE).toBeTruthy();
  // 4: the aim button
  const ads = await centre(page, '.sg-touch .ads');
  await f.down(4, ads.x, ads.y);
  s = await frame(page);
  expect(s.buttons & B.ADS).toBeTruthy();
  expect(s.buttons & B.FIRE).toBeTruthy();
  // the look still follows its own finger
  const y1 = s.yaw;
  await f.move(2, 420, 190);
  expect((await frame(page)).yaw).toBeGreaterThan(y1);
  await page.screenshot({ path: test.info().outputPath('four-fingers.png') });
  // letting go one by one
  await f.up(3);
  s = await frame(page);
  expect(s.buttons & B.FIRE).toBe(0);
  expect(s.moveZ).toBeGreaterThan(0.95);
  await f.up(1);
  s = await frame(page);
  expect([s.moveX, s.moveZ]).toEqual([0, 0]);
  await f.up(4);
  expect((await frame(page)).buttons & B.ADS, 'tap mode: the sights stay up').toBeTruthy();
  await f.up(2);
  // both fire buttons: the second release stops the fire, not the first
  const fr = await centre(page, '.sg-touch .fire');
  await f.down(5, fr.x, fr.y);
  await f.down(6, fl.x, fl.y);
  await f.up(5);
  expect((await frame(page)).buttons & B.FIRE).toBeTruthy();
  await f.up(6);
  expect((await frame(page)).buttons & B.FIRE).toBe(0);
  // dragging on the fire button aims
  const y2 = (await frame(page)).yaw;
  await f.down(7, fr.x, fr.y);
  await f.move(7, fr.x - 60, fr.y);
  s = await frame(page);
  expect(s.yaw).toBeGreaterThan(y2 + 0.02);
  expect(s.buttons & B.FIRE).toBeTruthy();
  await f.up(7);
  expect(errors).toEqual([]);
  await close();
});

test('run lock, free look, overlays and a lost page let everything go', async () => {
  const { page, errors, close } = await open('role=rebel', 844, 390);
  const B = await bits(page);
  const f = await Fingers.on(page);
  await f.down(1, 150, 320);
  await f.move(1, 150, 320 - 110);
  await expect(page.locator('.sg-touch .stick-base.lock-ready')).toHaveCount(1);
  await page.screenshot({ path: test.info().outputPath('run-lock.png') });
  await f.up(1);
  let s = await frame(page);
  expect(s.moveZ, 'let go on the lock: keeps running').toBe(1);
  expect(s.buttons & B.SPRINT).toBeTruthy();
  await expect(page.locator('.sg-touch .stick-base.running')).toHaveCount(1);
  // free look while running: neither the aim nor the run turns
  const eye = await centre(page, '.sg-touch .eye');
  const y0 = s.yaw;
  await f.down(2, eye.x, eye.y);
  await f.move(2, eye.x - 150, eye.y + 40);
  s = await frame(page);
  expect(s.yaw).toBeCloseTo(y0, 5);
  expect(s.moveZ).toBe(1);
  await expect(page.locator('.hud-xhair')).toHaveCSS('visibility', 'hidden');
  await f.up(2);
  await expect(page.locator('.sg-hud.free-look')).toHaveCount(0);
  // the top row and the map answer a second finger while the first is on the stick
  await f.down(7, 150, 320);
  const tbMap = await centre(page, '.hud-touchbar .tb[data-key="map"]');
  await f.down(8, tbMap.x, tbMap.y);
  await f.up(8);
  await expect(page.locator('.sg-hud[data-overlay="map"]')).toHaveCount(1);
  await f.down(9, tbMap.x, tbMap.y);
  await f.up(9);
  await expect(page.locator('.sg-hud[data-overlay="none"]')).toHaveCount(1);
  await f.up(7);
  // touching the stick stops the run
  await f.down(3, 150, 320);
  await f.up(3);
  s = await frame(page);
  expect([s.moveZ, s.buttons & B.SPRINT]).toEqual([0, 0]);
  // the menu opens mid-run, mid-fire: everything is let go
  const fr = await centre(page, '.sg-touch .fire');
  await f.down(4, fr.x, fr.y);
  await page.locator('.hud-touchbar .tb[data-key="wheel"]').dispatchEvent('click');
  await expect(page.locator('.sg-hud[data-overlay="wheel"]')).toHaveCount(1);
  await f.up(4);
  if (await page.locator('.sg-hud[data-overlay="wheel"]').count()) await page.locator('.hud-touchbar .tb[data-key="wheel"]').dispatchEvent('click');
  await expect(page.locator('.sg-hud[data-overlay="none"]')).toHaveCount(1);
  await page.waitForTimeout(100);
  s = await frame(page);
  expect(s.buttons & B.FIRE).toBe(0);
  // a phone call: the page loses focus with a finger down
  await f.down(5, 150, 320);
  await f.move(5, 150, 250);
  expect((await frame(page)).moveZ).toBeGreaterThan(0.9);
  await page.evaluate(() => window.dispatchEvent(new Event('blur')));
  await page.waitForTimeout(80);
  expect((await frame(page)).moveZ).toBe(0);
  await f.up(5);
  await f.down(6, 150, 320);
  await f.move(6, 150, 250);
  expect((await frame(page)).moveZ, 'and the stick works again').toBeGreaterThan(0.9);
  await f.up(6);
  expect(errors).toEqual([]);
  await close();
});

test('skills: hold, turn, let go to cast; let go on 取消 to drop', async () => {
  // 吕布's 辕门射戟 / 方天: at least one aimed skill on Q / E
  const { page, errors, close } = await open('role=lord', 844, 390);
  const f = await Fingers.on(page);
  const slot = await page.evaluate(async () => {
    const m = (await import(/* @vite-ignore */ '/src/game/input.ts' as string)) as { aimSlotsFor(l: unknown): string[] };
    const v = (window as unknown as { __ui: { deps: { lastSession: { view: { local(): unknown } } } } }).__ui.deps.lastSession.view;
    return m.aimSlotsFor(v.local()).find((x) => x !== 'lord') ?? null;
  });
  expect(slot, 'the sample hero has an aimed skill').not.toBeNull();
  const b = await centre(page, `.sg-touch .ab-${slot}`);
  const n = async (): Promise<number> => (await actions(page)).filter((a) => a === `ability:${slot}`).length;
  const before = await n();
  await f.down(1, b.x, b.y);
  await expect(page.locator('.sg-touch .skill-cancel')).toBeVisible();
  expect(await n(), 'held: not cast yet').toBe(before);
  const y0 = (await frame(page)).yaw;
  await f.move(1, b.x - 30, b.y - 10);
  expect((await frame(page)).yaw, 'the thumb turns the aim').not.toBe(y0);
  await page.screenshot({ path: test.info().outputPath('skill-hold.png') });
  await f.up(1);
  expect(await n()).toBe(before + 1);
  await expect(page.locator('.sg-touch .skill-cancel')).toBeHidden();
  // a quick swipe that starts on the button only turns the view (the thumb looks round right beside it)
  const y1 = (await frame(page)).yaw;
  await f.swipe(4, b.x, b.y, b.x - 90, b.y);
  expect((await frame(page)).yaw).toBeGreaterThan(y1 + 0.05);
  expect(await n(), 'a look swipe casts nothing').toBe(before + 1);
  await f.down(2, b.x, b.y);
  await expect(page.locator('.sg-touch .skill-cancel')).toBeVisible();
  const c = await centre(page, '.sg-touch .skill-cancel');
  await f.move(2, c.x, c.y, 10);
  await expect(page.locator('.sg-touch .skill-cancel.over')).toHaveCount(1);
  await page.screenshot({ path: test.info().outputPath('skill-cancel.png') });
  await f.up(2);
  expect(await n(), 'dropped').toBe(before + 1);
  expect(errors).toEqual([]);
  await close();
});

test('pickup list and weapon bar: the tapped thing, the tapped gun', async () => {
  const { page, errors, close } = await open('role=rebel', 844, 390);
  const f = await Fingers.on(page);
  await dropLoot(page);
  const row = page.locator('.sg-touch .lr', { hasText: '仁王盾' });
  await expect(row).toBeVisible();
  const r = await centre(page, '.sg-touch .lr:has-text("仁王盾")');
  // a drag that starts on a row turns the view and takes nothing
  const before = (await actions(page)).filter((a) => a === 'interact').length;
  await f.down(1, r.x, r.y);
  await f.move(1, r.x - 60, r.y);
  await f.up(1);
  expect((await actions(page)).filter((a) => a === 'interact').length).toBe(before);
  await page.evaluate(() => {
    const v = (window as unknown as { __ui: { deps: { lastSession: { view: { pushInput(f: { actions: { a: string }[]; aimTargetId?: number }): void; __hit?: number } } } } }).__ui.deps.lastSession.view;
    const push = v.pushInput.bind(v);
    v.pushInput = (fr) => {
      if (fr.actions.some((a) => a.a === 'interact')) v.__hit = fr.aimTargetId;
      push(fr);
    };
  });
  const r2 = await centre(page, '.sg-touch .lr:has-text("仁王盾")');
  await f.down(2, r2.x, r2.y);
  await f.up(2);
  expect((await actions(page)).filter((a) => a === 'interact').length).toBe(before + 1);
  expect(await page.evaluate(() => (window as unknown as { __ui: { deps: { lastSession: { view: { __hit?: number } } } } }).__ui.deps.lastSession.view.__hit)).toBe(901);
  // a second tap on the thing just taken (still listed for a moment) does nothing: the sim would take the next best
  await f.down(4, r2.x, r2.y);
  await f.up(4);
  await page.waitForTimeout(600);
  await f.down(5, r2.x, r2.y);
  await f.up(5);
  expect((await actions(page)).filter((a) => a === 'interact').length).toBe(before + 1);
  // the other gun
  const g = await centre(page, '.sg-touch .tw[data-slot="1"]');
  await f.down(3, g.x, g.y);
  await f.up(3);
  await expect.poll(() => actions(page)).toContain('weapon:1');
  expect(errors).toEqual([]);
  await close();
});

test('the other schemes and aim modes', async () => {
  const { page, errors, close } = await open('role=rebel', 844, 390);
  const B = await bits(page);
  const set = (p: Record<string, unknown>): Promise<void> =>
    page.evaluate(async (patch) => {
      const m = (await import(/* @vite-ignore */ '/src/game/settings.ts' as string)) as { settings: { update(p: unknown): void } };
      m.settings.update(patch);
    }, p);
  const f = await Fingers.on(page);
  // scheme 2: a fixed stick, the fire button rides along with the thumb
  await set({ touchScheme: 2 });
  const st = await centre(page, '.sg-touch .stick-base');
  await f.down(1, st.x + 40, st.y);
  expect((await frame(page)).moveX, 'fixed: measured from its centre').toBeGreaterThan(0.5);
  await f.up(1);
  // open ground on the left turns the view now
  const y0 = (await frame(page)).yaw;
  await f.down(2, 300, 150);
  await f.move(2, 240, 150);
  let s = await frame(page);
  expect(s.yaw).toBeGreaterThan(y0);
  expect([s.moveX, s.moveZ]).toEqual([0, 0]);
  await f.up(2);
  const fr = await centre(page, '.sg-touch .fire');
  await f.down(3, fr.x, fr.y);
  await f.move(3, fr.x - 80, fr.y - 40);
  const rode = await centre(page, '.sg-touch .fire');
  expect(Math.hypot(rode.x - (fr.x - 80), rode.y - (fr.y - 40))).toBeLessThan(3);
  await f.up(3);
  const away = async (): Promise<number> => {
    const home = await centre(page, '.sg-touch .fire');
    return Math.hypot(home.x - fr.x, home.y - fr.y);
  };
  await expect.poll(away, { message: 'let go: the button comes home' }).toBeLessThan(1);
  // hold to aim
  await set({ touchScheme: 1, touchAdsMode: 'hold' });
  const ads = await centre(page, '.sg-touch .ads');
  await f.down(4, ads.x, ads.y);
  expect((await frame(page)).buttons & B.ADS).toBeTruthy();
  await f.up(4);
  expect((await frame(page)).buttons & B.ADS).toBe(0);
  // left fire only while aimed
  await set({ touchAdsMode: 'tap', touchLeftFire: 'ads' });
  await expect(page.locator('.sg-touch .fire-l')).toBeHidden();
  await f.down(5, ads.x, ads.y);
  await f.up(5);
  await expect(page.locator('.sg-touch .fire-l')).toBeVisible();
  s = await frame(page);
  expect(s.buttons & B.ADS).toBeTruthy();
  // sights down with the left button held: it stays for the finger, then goes
  const fl = await centre(page, '.sg-touch .fire-l');
  await f.down(6, fl.x, fl.y);
  await f.down(7, ads.x, ads.y);
  await f.up(7);
  await expect(page.locator('.sg-touch .fire-l')).toBeVisible();
  await f.up(6);
  await expect(page.locator('.sg-touch .fire-l')).toBeHidden();
  // a layout saved on another screen: the control stays whole on this one
  await set({ touchLayouts: [{ stick: { x: 0.1, y: 0.95, s: 1.4, o: 1 }, fire: { x: 0.99, y: 0.99, s: 1.2, o: 1 } }, {}, {}] });
  await still(page);
  for (const r of await rects(page, '.sg-touch .stick-base, .sg-touch .fire')) {
    expect(r.x, r.cls).toBeGreaterThanOrEqual(-1);
    expect(r.x + r.width, r.cls).toBeLessThanOrEqual(845);
    expect(r.y + r.height, r.cls).toBeLessThanOrEqual(391);
  }
  expect(errors).toEqual([]);
  await close();
});

test('自定义按键: drag, size, save; the match follows; 全部还原 puts it back', async () => {
  const ctx = await browser.newContext({ viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2, reducedMotion: 'reduce' });
  const page = await ctx.newPage();
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`${URL}?screen=hud&touch=1&input=real&lang=zh`);
  await expect(page.locator('.sg-touch .fire')).toBeVisible({ timeout: 30_000 });
  await page.locator('.hud-touchbar .tb[data-key="menu"]').tap();
  await page.locator('.pm-box .sg-btn', { hasText: '设置' }).tap();
  await expect(page.locator('.sg-settings')).toBeVisible();
  await page.waitForTimeout(300);
  await page.screenshot({ path: test.info().outputPath('settings-touch.png') });
  await page.locator('.set-layout').scrollIntoViewIfNeeded();
  await page.locator('.set-layout').tap();
  await expect(page.locator('.sg-tedit')).toBeVisible();
  await page.screenshot({ path: test.info().outputPath('editor.png') });
  const f = await Fingers.on(page);
  const at0 = await centre(page, '.sg-tedit .fire');
  await f.down(1, at0.x, at0.y);
  await f.move(1, at0.x - 90, at0.y - 30);
  await f.up(1);
  await expect(page.locator('.sg-tedit .te-name')).toHaveText('右手开火');
  const size = page.locator('.sg-tedit .te-bar input[type="range"]').first();
  await size.fill('1.3');
  await still(page);
  const big = (await page.locator('.sg-tedit .fire').boundingBox())!;
  await page.screenshot({ path: test.info().outputPath('editor-moved.png') });
  await page.locator('.sg-tedit .te-save').tap();
  await expect(page.locator('.sg-tedit')).toHaveCount(0);
  await page.locator('.sg-settings .set-foot .sg-btn.gold').tap();
  await page.locator('.pm-box .sg-btn', { hasText: '继续' }).tap();
  await expect(page.locator('.sg-touch .fire')).toBeVisible();
  await still(page);
  const inMatch = (await page.locator('.sg-hud .fire').first().boundingBox())!;
  expect(Math.abs(inMatch.x - big.x)).toBeLessThan(2);
  expect(Math.abs(inMatch.width - big.width)).toBeLessThan(2);
  expect(errors).toEqual([]);
  await ctx.close();
});

test('keyboard and mouse still play: no touch controls, keys and skills as before', async () => {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 }, reducedMotion: 'reduce' });
  const page = await ctx.newPage();
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`${URL}?screen=hud&input=real&role=rebel`);
  await expect(page.locator('.sg-hud .hud-weapon')).toBeVisible({ timeout: 30_000 });
  await expect(page.locator('.sg-touch')).toHaveCount(0);
  // click to enter: the mouse is taken
  await page.mouse.click(640, 200);
  await expect(page.locator('.sg-hud[data-overlay="none"]')).toHaveCount(1);
  await page.keyboard.down('KeyW');
  await expect.poll(async () => (await frame(page)).moveZ).toBe(1);
  await page.keyboard.up('KeyW');
  await page.keyboard.press('KeyR');
  await expect.poll(() => actions(page)).toContain('reload');
  await page.keyboard.press('Digit2');
  await expect.poll(() => actions(page)).toContain('weapon:1');
  await page.screenshot({ path: test.info().outputPath('desktop.png') });
  expect(errors).toEqual([]);
  await ctx.close();
});
