/** Screenshot preset views: `npx tsx scripts/shoot.ts [url] [out-dir] [views...]` (needs `npm run preview` or `npm run dev`). */
import { chromium } from '@playwright/test';
import { mkdirSync } from 'node:fs';

const url = process.argv[2] ?? 'http://localhost:5199/';
const out = process.argv[3] ?? 'screenshots';
const views = process.argv.slice(4).length ? process.argv.slice(4) : ['overview', 'acropolis', 'syntagma', 'lycabettus', 'omonia'];
mkdirSync(out, { recursive: true });
const browser = await chromium.launch({ args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') console.log(`[${m.type()}]`, m.text()); });
page.on('pageerror', (e) => console.log('[pageerror]', e.message));
for (const v of views) {
  const [name, query] = v.split('?');
  const t0 = Date.now();
  await page.goto(`${url}?view=${name}${query ? '&' + query : ''}`);
  await page.waitForFunction(() => (window as any).__athens?.ready, null, { timeout: 60000 });
  await page.waitForTimeout(2500);
  const info = await page.evaluate(() => { const a = (window as any).__athens; return { fps: Math.round(a.engine.fps), stats: a.stats, calls: a.engine.renderer.info.render.calls, tris: a.engine.renderer.info.render.triangles }; });
  await page.screenshot({ path: `${out}/${v.replace(/[?&=]/g, '_')}.png` });
  console.log(v, `${Date.now() - t0}ms`, JSON.stringify(info));
}
await browser.close();
