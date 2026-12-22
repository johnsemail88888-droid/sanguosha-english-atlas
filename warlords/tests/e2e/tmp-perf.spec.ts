// Throwaway: what each part of the scene costs on a real GPU (hide it, time again), old against new.
import { test } from '@playwright/test';
import { openGame, playSingle, startPreview, type SgwlWindow } from './fixtures/game-fixture';

const CAMS: Record<string, number[]> = { palace: [0, 4, 22, 0, 0.12], hulao: [0, 4, -62, 0, 0.1], river: [-40, 5, 60, 3.6, -0.06], vista: [-60, 60, 130, -0.45, -0.3] };
for (const q of ['potato', 'low']) test(`parts ${q}`, async ({ browser, browserName }) => {
  test.setTimeout(18 * 60_000);
  const srv = await startPreview(5390 + (browserName === 'webkit' ? 1 : 0));
  const g = await openGame(browser, `${srv.url}?debug=1&lang=zh`, { viewport: { width: 1280, height: 720 }, settings: { quality: q, qualityAuto: false, lang: 'zh' } });
  await playSingle(g.page, { players: 5 });
  await g.page.waitForTimeout(3000);
  const label = process.env.TREE ?? '?';
  for (const [name, c] of Object.entries(CAMS)) {
    const res = await g.page.evaluate(({ c }) => {
      const r = ((window as SgwlWindow).__sgwl!.handle as any).renderer;
      r.adaptive.enabled = false;
      r.setFreeCamera({ pos: { x: c[0], y: r.pickWorld.groundHeight(c[0], c[2]) + c[1]!, z: c[2] }, yaw: c[3], pitch: c[4] });
      const gl = r.renderer.getContext(); const px = new Uint8Array(4);
      const one = () => { r.frame(1 / 60); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); };
      const time = (n: number) => { for (let i = 0; i < 3; i++) one(); const ts: number[] = []; for (let i = 0; i < n; i++) { const a = performance.now(); one(); ts.push(performance.now() - a); } ts.sort((a, b) => a - b); return ts[ts.length >> 1]!; };
      for (let i = 0; i < 15; i++) one();
      const groups = new Map<string, any[]>();
      r.scene.traverse((o: any) => { if (!o.isMesh && !o.isPoints) return; const m = Array.isArray(o.material) ? o.material[0] : o.material; const k = `${m.name || m.type}`; (groups.get(k) ?? groups.set(k, []).get(k)!).push(o); });
      const out: string[] = [];
      const base0 = time(61);
      for (const [k, list] of groups) {
        const was = list.map((o) => o.layers.mask); list.forEach((o) => (o.layers.mask = 0));
        const t = time(25); list.forEach((o, i) => (o.layers.mask = was[i]));
        out.push(`${(base0 - t).toFixed(1)} ${k} x${list.length}`);
      }
      const sm = r.renderer.shadowMap.enabled; const auto = r.renderer.shadowMap.autoUpdate; r.renderer.shadowMap.autoUpdate = false; const noShadowPass = time(31); r.renderer.shadowMap.autoUpdate = auto;
      const base1 = time(61);
      const cpu0 = performance.now(); for (let i = 0; i < 40; i++) { r.holdRender = true; r.frame(1 / 60); } r.holdRender = false; const cpu = (performance.now() - cpu0) / 40; const pf = r.perf();
      return { cpu, tri: pf.triangles, calls: pf.drawCalls, base0, base1, shadowPass: base1 - noShadowPass, sm, out: out.sort((a, b) => parseFloat(b) - parseFloat(a)).slice(0, 14) };
    }, { c });
    console.log(`PART ${label} ${q} ${name} base ${res.base0.toFixed(1)} / ${res.base1.toFixed(1)} cpu ${res.cpu.toFixed(2)} tri ${res.tri} calls ${res.calls} shadowpass ${res.shadowPass.toFixed(1)} :: ${res.out.join(' | ')}`);
  }
  await g.ctx.close(); await srv.close();
});
