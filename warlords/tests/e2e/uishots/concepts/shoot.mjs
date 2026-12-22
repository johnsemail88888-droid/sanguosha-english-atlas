// Temporary: renders the key-frame pages in Chromium at iPhone 17 Pro Max landscape size.
import { chromium } from 'playwright';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
const [root, fonts, out, only] = process.argv.slice(2);
const T = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.webp': 'image/webp', '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.woff': 'font/woff' };
const C = path.join(root, 'tests/e2e/uishots/concepts');
http.createServer((q, r) => {
  const u = decodeURIComponent(new URL(q.url, 'http://x').pathname);
  const f = u.startsWith('/fonts/') ? path.join(fonts, u.slice(7)) : u.startsWith('/public/') ? path.join(root, u) : u.startsWith('/concepts/') ? path.join(C, u.slice(10)) : path.join(C, 'art', u);
  if (!fs.existsSync(f)) { console.log('404', u); r.statusCode = 404; r.end(); return; }
  r.setHeader('content-type', T[path.extname(f)] ?? 'application/octet-stream');
  r.end(fs.readFileSync(f));
}).listen(5400);
const b = await chromium.launch();
const p = await (await b.newContext({ viewport: { width: 956, height: 440 }, deviceScaleFactor: 3 })).newPage();
fs.mkdirSync(out, { recursive: true });
for (const f of fs.readdirSync(C).filter((x) => x.endsWith('.html') && (!only || x.match(only)))) {
  await p.goto(`http://localhost:5400/concepts/${f}`, { waitUntil: 'networkidle' });
  await p.evaluate(() => document.fonts.ready);
  await p.waitForTimeout(250);
  await p.screenshot({ path: `${out}/${f.replace('.html', '.jpg')}`, type: 'jpeg', quality: 93 });
}
await b.close();
process.exit(0);
