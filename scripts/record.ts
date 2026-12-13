/**
 * Record a continuous fly-through for sharing: `npx tsx scripts/record.ts [url] [out.webm]` (site + proxy running).
 * One unbroken camera move: segments blend into each other (no stops), it follows a live aircraft and a bus,
 * then the day turns to night. The interface stays visible.
 */
import { chromium } from '@playwright/test';
import { mkdirSync, renameSync } from 'node:fs';

const url = process.argv[2] ?? 'http://localhost:5199/?hour=11.5';
const out = process.argv[3] ?? 'screenshots/living-athens.webm';
mkdirSync('screenshots/video', { recursive: true });
const browser = await chromium.launch({ args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] });
const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 }, recordVideo: { dir: 'screenshots/video', size: { width: 1920, height: 1080 } } });
await ctx.addInitScript('window.__name = (f) => f; try { localStorage.setItem("welcomed", "1"); } catch (e) {}');
const page = await ctx.newPage();
await page.goto(url);
await page.waitForFunction(() => (window as any).__athens?.ready, null, { timeout: 60000 });

// wait (up to 3 min) for a plane over the map, so the shot has one
// any plane within ~35 km; prefer the closest low one (arrivals into Athens International)
await page.evaluate(() => { (window as any).__athens.fleet.airRange = 36000; });
// the closest plane, whatever is under it; the camera follows it for its segment
await page.evaluate(() => { (window as any).__athens.fleet.airRange = 60000; });
const plane = await page.waitForFunction(() => {
  const a = (window as any).__athens;
  let best: any = null, bs = Infinity;
  for (const v of a.fleet.shown.values()) if (v.kind === 'aircraft') { const d = Math.hypot(v.pos.x, v.pos.z); if (d < bs) { bs = d; best = v.id; } }
  return best;
}, null, { timeout: 30000, polling: 500 }).then((h) => h.jsonValue()).catch(() => null);
console.log('aircraft:', plane ?? 'none in range');
await page.waitForTimeout(3000);

const dur = await page.evaluate(async (planeId) => {
  const a = (window as any).__athens, e = a.engine, THREE = a.THREE;
  // the interface stays on screen (title, time, toolbar, city activity, icons); only the welcome card goes
  document.querySelector('.welcome')?.setAttribute('hidden', '');
  e.stopOrbit();
  // hand the camera over: controls off, we drive it
  e.controls.enabled = false;
  e.unbounded = true;
  const V = (x: number, y: number, z: number, dist: number, polar: number, az: number) => ({ target: [x, y, z], dist, polar, azimuth: az });
  const find = (kind: string, near: [number, number]) => {
    let best: any = null, bd = Infinity;
    for (const v of a.fleet.shown.values()) if (v.kind === kind && !v.props.underground) { const d = Math.hypot(v.pos.x - near[0], v.pos.z - near[1]); if (d < bd) { bd = d; best = v; } }
    return best;
  };
  const AC = a.engine.scene.getObjectByName('acropolis-flag').position;
  const acro = (ax: number, d: number, pol: number) => V(AC.x - 120, AC.y, AC.z + 10, d, pol, ax);
  const views = (globalThis as any).__views ?? null;
  void views;
  const bus = find('bus', [0, 0]) ?? find('trolley', [0, 0]);
  // segments: duration (s) and a view as a function of local time 0..1
  type Seg = { d: number; v: (t: number) => any; night?: [number, number] };
  const segs: Seg[] = [
    { d: 9, v: (t) => V(-200, 140, 300, 5200 - 2600 * t, 0.95 + 0.15 * t, -0.5 + 0.35 * t) },                // city wide, gliding in
    { d: 11, v: (t) => acro(-0.15 + 1.6 * t, 700 - 180 * t, 1.12 - 0.05 * t) },                                // around the Acropolis
    { d: 8, v: (t) => { const p = (bus?.id && a.fleet.shown.get(bus.id)?.pos) ?? new THREE.Vector3(0, 150, 0); return V(p.x, p.y, p.z, 420 - 80 * t, 1.0, 2.6 + 0.4 * t); } }, // a live bus
  ];
  // the plane in the foreground with the city beyond it: camera on the plane's far side from the centre, looking down
  if (planeId) segs.push({ d: 10, v: (t) => {
    const s = a.fleet.shown.get(planeId); const p = s?.pos ?? new THREE.Vector3(0, 1500, 0);
    const h = ((s?.heading ?? 0) * Math.PI) / 180;
    return V(p.x, p.y, p.z, 220 - 40 * t, 1.18, -h + 0.9 - 1.2 * t);
  } });
  segs.push(
    { d: 9, v: (t) => V(737, 430, -769, 950 - 200 * t, 1.1, 3.6 + 0.9 * t) },                              // Lycabettus
    { d: 13, v: (t) => V(-200, 140, 100, 3600 + 600 * t, 1.0, 0.4 + 0.7 * t), night: [0, 1] },               // day into night
    { d: 10, v: (t) => acro(1.2 + 1.2 * t, 620 - 120 * t, 1.1) },                                            // the Acropolis lit
  );
  // views blend over 2.5 s across each boundary, so the motion never stops
  const BL = 2.5, total = segs.reduce((s, g) => s + g.d, 0);
  const starts: number[] = [];
  segs.reduce((s, g) => (starts.push(s), s + g.d), 0);
  const lerpV = (p: any, q: any, k: number) => {
    let da = q.azimuth - p.azimuth; while (da > Math.PI) da -= 2 * Math.PI; while (da < -Math.PI) da += 2 * Math.PI;
    return { target: p.target.map((x: number, i: number) => x + (q.target[i] - x) * k), dist: Math.exp(Math.log(p.dist) + (Math.log(q.dist) - Math.log(p.dist)) * k), polar: p.polar + (q.polar - p.polar) * k, azimuth: p.azimuth + da * k };
  };
  const nowH = (() => { const d = new Date(new Date().toLocaleString('en-US', { timeZone: 'Europe/Athens' })); return d.getHours() + d.getMinutes() / 60; })();
  const dayOff = e.timeOffset, nightOff = (21 - nowH) * 3600e3;
  // interface moments, fired at fixed times while the camera keeps moving (nothing waits for them)
  const ui = a.ui;
  const cues: [number, () => void][] = [
    [2.5, () => ui.act('layers')],
    [6.0, () => ui.act('layers')],
    [13.0, () => { const s = a.fleet.shown; for (const v of s.values()) if (v.kind === 'metro' || v.kind === 'tram') { ui.select({ kind: v.kind, id: v.id, shown: v }); break; } }],
    [18.5, () => ui.select(null)],
    [21.0, () => { if (bus) ui.select({ kind: bus.kind, id: bus.id, shown: a.fleet.shown.get(bus.id), entity: bus.entity }); }],
    [27.5, () => ui.select(null)],
    [29.5, () => { if (planeId) { const v = a.fleet.shown.get(planeId); if (v) ui.select({ kind: 'aircraft', id: planeId, shown: v, entity: v.entity }); } }],
    [37.5, () => ui.select(null)],
    [39.0, () => { ui.act('search'); const inp = document.querySelector('.drawer.search input') as HTMLInputElement; let k = 0; const word = 'Λυκαβ'; const iv = setInterval(() => { inp.value = word.slice(0, ++k); inp.dispatchEvent(new Event('input')); if (k >= word.length) clearInterval(iv); }, 160); }],
    [43.5, () => ui.closeDrawers()],
    [48.0, () => ui.act('time')],
    [55.0, () => ui.closeDrawers()],
  ];
  let ci = 0;
  const t0 = performance.now();
  await new Promise<void>((done) => {
    const step = () => {
      const T = (performance.now() - t0) / 1000;
      if (T >= total) return done();
      while (ci < cues.length && T >= cues[ci][0]) { try { cues[ci][1](); } catch (err) { console.warn(err); } ci++; }
      let i = segs.length - 1;
      while (i > 0 && T < starts[i]) i--;
      const g = segs[i], lt = (T - starts[i]) / g.d;
      let v = g.v(Math.min(1, lt));
      const into = T - starts[i];
      if (i > 0 && into < BL) { const k = into / BL, s = k * k * (3 - 2 * k); v = lerpV(segs[i - 1].v(1 + into / segs[i - 1].d), v, s); }
      e.setView(v);
      // the day turns into night during its segment, and stays night after
      const ni = segs.findIndex((s) => s.night);
      if (ni >= 0) {
        const k = i < ni ? 0 : i > ni ? 1 : Math.min(1, Math.max(0, lt));
        const s = k * k * (3 - 2 * k);
        e.timeOffset = dayOff + (nightOff - dayOff) * s;
        e.updateSky();
      }
      requestAnimationFrame(step);
    };
    step();
  });
  return total;
}, plane);
console.log('recorded', dur, 's');
await page.waitForTimeout(500);
const video = page.video()!;
await ctx.close();
renameSync(await video.path(), out);
await browser.close();
console.log('saved', out);
