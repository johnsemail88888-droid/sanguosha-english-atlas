// Throwaway: what each part of the scene costs on a real GPU (hide it, time again), old against new.
import { test } from '@playwright/test';
import { openGame, playSingle, startPreview, type SgwlWindow } from './fixtures/game-fixture';

const CAMS: Record<string, number[]> = { palace: [0, 4, 22, 0, 0.12], hulao: [0, 4, -62, 0, 0.1], river: [-40, 5, 60, 3.6, -0.06], vista: [-60, 60, 130, -0.45, -0.3] };
test('parts', async ({ browser, browserName }) => {
  test.setTimeout(18 * 60_000);
  const srv = await startPreview(5390 + (browserName === 'webkit' ? 1 : 0));
  const g = await openGame(browser, `${srv.url}?debug=1&lang=zh`, { viewport: { width: 1280, height: 720 }, settings: { quality: 'high', qualityAuto: false, lang: 'zh' } });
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
      let mat: any = null;
      r.scene.traverse((o: any) => { const m = Array.isArray(o.material) ? o.material[0] : o.material; if (m?.name === 'terrain') mat = m; });
      const base = mat.__b ?? (mat.__b = mat.onBeforeCompile); const key = mat.__k ?? (mat.__k = mat.customProgramCacheKey);
      const V: Record<string, (s: string) => string> = {
        full: (s) => s,
        noart: (s) => s.replace('#ifdef WORLD_TEX\n{', '#ifdef NOPE\n{'),
        nocliff: (s) => s.replace('if (layer > 1.5 && layer < 2.5) return gCliff(', 'if (layer > 1.5 && layer < 2.5) return vec3(0.3); if (false) return gCliff('),
        flatonly1: (s) => s.replace('if (wB > 0.015) cB', 'if (false) cB'),
        nofrac: (s) => s.replace('if (detW > 0.01) {', 'if (false) {'),
        gmlod: (s) => s.replace(/textureGrad\(uGroundMap, ([^;]*?), [^;]*?\);/g, 'textureLod(uGroundMap, $1, 0.0);'),
        noaerial: (s) => s.replace(/float aerial = [^;]*;/g, 'float aerial = 0.0;'),
        nopairs: (s) => s.replace('if (m > 0.98) return b;', 'return b;'),
        norelief: (s) => s.replace('if (dist < 26.0) {', 'if (false) {'),
      };
      const names = Object.keys(V); const acc: Record<string, number[]> = {};
      for (let round = 0; round < 3; round++) for (const n of names) {
        mat.onBeforeCompile = (s: any, rr: any) => { base.call(mat, s, rr); s.fragmentShader = V[n]!(s.fragmentShader); };
        mat.customProgramCacheKey = () => key.call(mat) + n; mat.needsUpdate = true;
        (acc[n] ??= []).push(time(13));
      }
      mat.onBeforeCompile = base; mat.customProgramCacheKey = key; mat.needsUpdate = true;
      return { out: names.map((n) => `${n} ${acc[n]!.map((x) => x.toFixed(1)).join('/')}`), px: [gl.drawingBufferWidth, gl.drawingBufferHeight] };
    }, { c });
    console.log(`PART ${label} ${name} ${res.px.join('x')} :: ${res.out.join(' | ')}`);
  }
  await g.ctx.close(); await srv.close();
});
