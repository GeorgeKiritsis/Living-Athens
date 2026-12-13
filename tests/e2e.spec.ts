import { test, expect, type Page } from '@playwright/test';

const VIEWS = ['overview', 'acropolis', 'syntagma', 'parliament', 'monastiraki', 'lycabettus', 'omonia', 'city', 'airport'];
const OK = ['live', 'scheduled', 'offline'];

function watchConsole(page: Page) {
  const errors: string[] = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push(e.message));
  return errors;
}

async function ready(page: Page) {
  await page.waitForFunction(() => (window as any).__athens?.ready, null, { timeout: 60_000 });
  // every adapter must settle into a known state (fail-soft: offline is allowed, silence is not)
  await page.waitForFunction((ok) => {
    const r = (window as any).__athens.registry;
    return [...r.states.values()].every((s: any) => ok.includes(s.status));
  }, OK, { timeout: 45_000 });
}

test('loads, every adapter reports a status, no console errors', async ({ page }) => {
  const errors = watchConsole(page);
  await page.goto('/');
  await ready(page);
  const states = await page.evaluate(() => Object.fromEntries([...(window as any).__athens.registry.states.values()].map((s: any) => [s.adapter.id, { status: s.status, error: s.error ?? null }])));
  console.log(JSON.stringify(states, null, 1));
  for (const [id, s] of Object.entries(states)) expect(OK, id).toContain((s as any).status);
  // sources that never need a proxy must actually be up
  expect(states.metro.status).toBe('scheduled');
  expect(states.weather.status).toBe('live');
  await page.waitForTimeout(3000);
  const fps = await page.evaluate(() => (window as any).__athens.engine.fps);
  console.log('fps', Math.round(fps));
  expect(errors, errors.join('\n')).toEqual([]);
});

for (const v of VIEWS) {
  test(`preset view: ${v}`, async ({ page }) => {
    const errors = watchConsole(page);
    await page.goto(`/?view=${v}&hour=13`);
    await ready(page);
    await page.waitForTimeout(3500);
    await page.screenshot({ path: `screenshots/e2e-${v}.png` });
    expect(errors, errors.join('\n')).toEqual([]);
  });
}

test('layers panel, inspect and tour', async ({ page }) => {
  const errors = watchConsole(page);
  await page.goto('/?view=syntagma&hour=13');
  await ready(page);
  await page.click('.welcome .go').catch(() => {});
  await page.keyboard.press('l');
  await expect(page.locator('.drawer.layers')).toBeVisible();
  expect(await page.locator('.drawer.layers input.switch').count()).toBeGreaterThan(10);
  await page.screenshot({ path: 'screenshots/e2e-layers.png' });
  await page.keyboard.press('Escape');
  // settings, time and search open from the keyboard too
  for (const [k, cls] of [[',', 'settings'], ['t', 'time'], ['/', 'search']]) {
    await page.keyboard.press(k);
    await expect(page.locator(`.drawer.${cls}`)).toBeVisible();
    await page.keyboard.press('Escape');
  }
  // inspect the nearest metro/tram train through the app API (instanced meshes are hard to click blindly)
  const picked = await page.evaluate(() => {
    const a = (window as any).__athens;
    const v = [...a.fleet.shown.values()].find((s: any) => s.kind === 'metro' || s.kind === 'tram' || s.kind === 'bus');
    if (!v) return null;
    a.ui.select({ kind: v.kind, id: v.id, shown: v, entity: v.entity });
    return v.kind;
  });
  if (picked) {
    await expect(page.locator('.card')).toBeVisible();
    await page.screenshot({ path: 'screenshots/e2e-inspect.png' });
  }
  await page.click('[data-act="tour"]');
  await expect(page.locator('.tour')).toBeVisible();
  await page.waitForTimeout(3500);
  await page.screenshot({ path: 'screenshots/e2e-tour.png' });
  await page.click('[data-act="lang"]');
  await expect(page.locator('.brand h1')).toHaveText('Ζωντανή Αθήνα');
  await page.screenshot({ path: 'screenshots/e2e-greek.png' });
  expect(errors, errors.join('\n')).toEqual([]);
});

test('mobile loads and is usable', async ({ browser }) => {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  const errors = watchConsole(page);
  await page.goto('/');
  await ready(page);
  await page.waitForTimeout(2500);
  await page.screenshot({ path: 'screenshots/e2e-mobile.png' });
  await page.tap('[data-act="layers"]');
  await page.screenshot({ path: 'screenshots/e2e-mobile-layers.png' });
  expect(errors, errors.join('\n')).toEqual([]);
  await page.close();
});
