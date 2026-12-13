/** Record the guided tour to video for sharing: `npx tsx scripts/record.ts [url] [out.webm]` (site + proxy running). */
import { chromium } from '@playwright/test';
import { mkdirSync, renameSync } from 'node:fs';

const url = process.argv[2] ?? 'http://localhost:5199/?hour=12';
const out = process.argv[3] ?? 'screenshots/tour.webm';
mkdirSync('screenshots/video', { recursive: true });
const browser = await chromium.launch({ args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] });
const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 }, recordVideo: { dir: 'screenshots/video', size: { width: 1920, height: 1080 } } });
const page = await ctx.newPage();
await page.goto(url);
await page.waitForFunction(() => (window as any).__athens?.ready, null, { timeout: 60000 });
await page.waitForTimeout(8000); // let every layer arrive
await page.evaluate(() => (window as any).__athens.ui.tour.start());
await page.waitForFunction(() => !(window as any).__athens.ui.tour.active, null, { timeout: 200000 });
await page.waitForTimeout(3000);
const video = page.video()!;
await ctx.close();
renameSync(await video.path(), out);
await browser.close();
console.log('saved', out);
