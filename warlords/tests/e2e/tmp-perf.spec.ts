// Throwaway: frame time per quality tier on a real GPU, fixed cameras, GPU flushed every frame.
import { appendFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { openGame, playSingle, relevantErrors, startPreview, type SgwlWindow } from './fixtures/game-fixture';

const CAMS: Record<string, number[]> = {
  palace: [0, 4, 22, 0, 0.12], hulao: [0, 4, -62, 0, 0.1], river: [-40, 5, 60, 3.6, -0.06], vista: [-60, 60, 130, -0.45, -0.3],
};
for (const phone of [false, true]) test(phone ? 'phone' : 'tiers', async ({ browser, browserName }) => {
  test.setTimeout(18 * 60_000);
  const srv = await startPreview(5390 + (phone ? 2 : 0) + (browserName === 'webkit' ? 1 : 0));
  const g = await openGame(browser, `${srv.url}?debug=1&lang=zh`, { viewport: phone ? { width: 844, height: 390 } : { width: 1280, height: 720 }, ...(phone ? { deviceScaleFactor: 3 } : {}), settings: { quality: 'potato', qualityAuto: false, lang: 'zh' } });
  await playSingle(g.page, { players: 5 });
  const label = `${process.env.TREE ?? '?'}${phone ? '-phone' : ''}`;
  const out: string[] = [];
  const say = (s: string) => { out.push(s); console.log(`PERF ${s}`); };
  say(`${label} ${browserName} gpu ${await g.page.evaluate(() => { const gl = document.createElement('canvas').getContext('webgl2')!; const d = gl.getExtension('WEBGL_debug_renderer_info'); return String(gl.getParameter(d ? d.UNMASKED_RENDERER_WEBGL : gl.RENDERER)); })}`);
  say(`${label} ${browserName} load ${await g.page.evaluate(() => JSON.stringify((window as SgwlWindow).__sgwl!.timings))}`);
  for (const q of phone ? ['low', 'medium'] : ['potato', 'low', 'medium', 'high', 'ultra']) {
    await g.page.evaluate((qq) => { const r = ((window as SgwlWindow).__sgwl!.handle as any).renderer; r.adaptive.enabled = false; r.setQuality(qq); }, q);
    await g.page.waitForTimeout(1500);
    await expect.poll(() => g.page.evaluate(() => ((window as SgwlWindow).__sgwl!.handle as any).renderer.qualityApplying), { timeout: 120_000 }).toBe(false);
    await g.page.waitForTimeout(2500);
    for (const [name, c] of Object.entries(CAMS)) {
      const res = await g.page.evaluate(({ c }) => {
        const r = ((window as SgwlWindow).__sgwl!.handle as any).renderer;
        r.setFreeCamera({ pos: { x: c[0], y: r.pickWorld.groundHeight(c[0], c[2]) + c[1]!, z: c[2] }, yaw: c[3], pitch: c[4] });
        const gl = r.renderer.getContext(); const px = new Uint8Array(4);
        const one = () => { r.frame(1 / 60); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); };
        for (let i = 0; i < 12; i++) one();
        const ts: number[] = [];
        const end = performance.now() + 6000;
        for (let i = 0; i < 60 && performance.now() < end; i++) { const a = performance.now(); one(); ts.push(performance.now() - a); }
        ts.sort((a, b) => a - b);
        const p = r.perf();
        return { med: ts[ts.length >> 1]!, p90: ts[Math.floor(ts.length * 0.9)]!, n: ts.length, calls: p.drawCalls, pr: p.pixelRatio, q: p.quality };
      }, { c });
      say(`${label} ${browserName} ${q} ${name} med ${res.med.toFixed(1)} p90 ${res.p90.toFixed(1)} n ${res.n} calls ${res.calls} pr ${res.pr} tier ${res.q}`);
      if (q === 'high') await g.page.screenshot({ path: test.info().outputPath(`${label}-${browserName}-${name}.png`) });
    }
  }
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `\`\`\`\n${out.join('\n')}\n\`\`\`\n`);
  expect(relevantErrors(g.errors)).toEqual([]);
  await g.ctx.close(); await srv.close();
});
