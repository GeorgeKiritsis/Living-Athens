import './style.css';
import * as THREE from 'three';
import { Engine } from './engine/scene.ts';
import { Terrain } from './engine/terrain.ts';
import { loadBuildings } from './engine/buildings.ts';
import { loadTrees } from './engine/trees.ts';
import { buildAcropolis, buildOlympieion } from './engine/acropolis.ts';
import { loadProps, greekFlag } from './engine/props.ts';
import { toX, toZ } from './engine/geo.ts';
import { loadLandmarks } from './engine/landmarks.ts';
import { dataUrl, fetchBytes } from './engine/pack.ts';
import { toLat, toLon } from './engine/geo.ts';
import { VIEWS, type ViewName } from './views.ts';
import { Registry } from './adapters/registry.ts';
import { getWithTimeout, type AdapterContext } from './adapters/types.ts';
import { metroData } from './adapters/metro.ts';
import { Fleet } from './live/fleet.ts';
import { buildTunnels } from './live/tunnels.ts';
import { loadPois } from './live/pois.ts';
import { WeatherFx } from './live/weather-fx.ts';
import { Hazards } from './live/fires.ts';
import { App } from './ui/app.ts';
import { shared } from './engine/uniforms.ts';

const params = new URLSearchParams(location.search);
const lowEnd = matchMedia('(max-width: 720px)').matches || (navigator.hardwareConcurrency ?? 8) <= 4;
const quality = params.get('q') === 'low' || (lowEnd && params.get('q') !== 'high') ? 'low' : 'high';

/** The loading screen: steps as the city is built, then it fades away. */
const loader = {
  set(frac: number, text: string) {
    const el = document.getElementById('loader');
    if (!el) return;
    (el.querySelector('.bar i') as HTMLElement).style.width = `${Math.round(frac * 100)}%`;
    el.querySelector('.step')!.textContent = text;
  },
  done() {
    const el = document.getElementById('loader');
    if (!el) return;
    el.classList.add('done');
    setTimeout(() => el.remove(), 1000);
  },
};
/** Count a promise towards the bar when it settles. */
function step<T>(p: Promise<T>, share: number, text: string, acc: { v: number }): Promise<T> {
  return p.then((r) => { acc.v += share; loader.set(acc.v, text); return r; });
}

async function boot() {
  const acc = { v: 0.03 };
  loader.set(acc.v, 'Reading the map…');
  const canvas = document.getElementById('c') as HTMLCanvasElement;
  const engine = new Engine(canvas, quality);
  const app: Record<string, any> = { engine, ready: false, THREE };
  (window as any).__athens = app;

  const meta = await (await fetch(dataUrl('meta.json'))).json();
  loader.set(0.08, 'Shaping the hills…');
  const terrain = await step(Terrain.load(engine.renderer, meta), 0.17, 'Building the city…', acc);
  engine.scene.add(terrain.group);
  const heightAt = (x: number, z: number) => terrain.heightAt(x, z);
  engine.groundAt = heightAt;
  // preset views look at the (exaggerated) ground, not a fixed height
  for (const v of Object.values(VIEWS)) v.target[1] = heightAt(v.target[0], v.target[2]) + 25;
  const [bld, trees, acro, props, marks, pois] = await Promise.all([
    step(loadBuildings(), 0.3, 'Planting the trees…', acc), step(loadTrees(), 0.15, 'Raising the Acropolis…', acc), step(buildAcropolis(heightAt), 0.07, 'Placing the landmarks…', acc),
    step(loadProps(), 0.05, 'Lighting the streets…', acc), step(loadLandmarks(heightAt), 0.05, 'Mapping stations and stops…', acc), step(loadPois(), 0.05, 'Connecting to live data…', acc),
  ]);
  pois.drape(heightAt);
  const acropolis = acro.group, olympieion = buildOlympieion(heightAt);
  engine.scene.add(bld.group, trees.group, acropolis, olympieion, props.group, marks.group, pois.group);
  // the Greek flag on the belvedere at the east end of the Acropolis, as in reality
  const flag = greekFlag(24, 10);
  {
    // the easternmost point of the plateau near the belvedere, pulled 6 m in from the edge
    const tx = toX(23.72878), tz = toZ(37.97162), top = acro.rockTop;
    let bx = tx, bz = tz, best = -Infinity;
    for (let dz = -40; dz <= 40; dz += 2) for (let dx = -160; dx <= 40; dx += 2) {
      const x = tx + dx, z = tz + dz;
      if (heightAt(x, z) < top - 0.4 || heightAt(x + 6, z) < top - 0.4) continue;
      const score = x - Math.abs(dz) * 0.6;
      if (score > best) { best = score; bx = x; bz = z; }
    }
    flag.position.set(bx, heightAt(bx, bz), bz);
    flag.rotation.y = -0.6;
  }
  acropolis.add(flag);

  // live data
  const ctx: AdapterContext = { proxy: import.meta.env.VITE_PROXY_URL || undefined, get: getWithTimeout, data: fetchBytes };
  const registry = new Registry(ctx);
  const fleet = new Fleet(ctx, heightAt, () => engine.now(), engine.overlay, engine.underground);
  engine.underground.add(new THREE.AmbientLight('#ffffff', 2.2));
  const fx = new WeatherFx();
  fx.group.name = 'weather-fx';
  fx.group.userData.fx = fx;
  const hazards = new Hazards(heightAt);
  engine.scene.add(fleet.group, fx.group, hazards.group);
  metroData(ctx).then((d) => { fleet.setMetro(d); engine.underground.add(buildTunnels(d, heightAt)); }).catch((e) => console.warn('metro data', e));

  const ui = new App(engine, registry, fleet, hazards, heightAt, [acropolis, olympieion, marks.group, fx.group], { pois, props: props.group });
  ui.applyLayerDefaults();
  registry.on((s) => {
    const d = s.data;
    if (s.status === 'offline' || !d) return;
    const id = s.adapter.id;
    if (id === 'aircraft' || id === 'buses') fleet.ingest(id, d.entities ?? [], s.adapter.pollMs);
    if (id === 'weather' && d.env) {
      ui.env = d.env;
      engine.weather = { cloud: Number(d.env.cloud), precip: Number(d.env.precip), visibility: Number(d.env.visibility), windMps: Number(d.env.windMps), windDir: Number(d.env.windDir), code: Number(d.env.code) };
      fx.setWeather(Number(d.env.cloud), Number(d.env.precip), Number(d.env.windMps), Number(d.env.windDir));
      engine.updateSky();
    }
    if (id === 'radar' && d.raster?.[0]) {
      const r = d.raster[0];
      fx.setRadar(r.url, r.bbox, (x, z) => [toLat(z), toLon(x)]).catch((e) => console.info('radar image', e.message));
    }
    if (id === 'fires') hazards.setFires(d.entities ?? []);
  });
  registry.start();

  const start = (params.get('view') as ViewName) || 'overview';
  engine.setView(VIEWS[start] ?? VIEWS.overview);
  if (params.has('hour')) {
    const h = Number(params.get('hour'));
    const athens = new Date(new Date().toLocaleString('en-US', { timeZone: 'Europe/Athens' }));
    engine.timeOffset = (h - athens.getHours() - athens.getMinutes() / 60) * 3600e3;
  }
  engine.updateSky();
  setInterval(() => engine.updateSky(), 20000);
  engine.onTick((dt) => {
    fleet.tick(engine.camera);
    fx.tick(dt, engine.controls.target, engine.sun.color);
    hazards.tick();
    ui.tick();
    document.body.classList.toggle('night', engine.night > 0.5);
    bld.setNight(shared.uLamps.value, engine.camera.position.distanceTo(engine.controls.target));
    acro.setNight(shared.uLamps.value);
    flag.userData.setNight(shared.uLamps.value);
    props.tick(engine.camera, engine.controls.target, shared.uLamps.value);
    marks.tick(engine.camera.position.distanceTo(engine.controls.target), shared.uLamps.value);
    fx.night = engine.night;
    // vehicles keep their lights on after dark (the Acropolis floodlights live in its own shader)
    const lamps = shared.uLamps.value;
    fleet.setNightGlow(lamps);
  });
  requestAnimationFrame(engine.frame);
  Object.assign(app, { ready: true, shared, terrain, meta, registry, fleet, ui, fx, hazards, stats: { buildings: bld.count, buildingVerts: bld.verts, trees: trees.count } });
  document.body.classList.add('ready');
  loader.set(1, 'Welcome to Athens');
  // let the first frames render behind the loader, then reveal
  setTimeout(() => loader.done(), 700);
  if (params.has('tour')) ui.tour.start();
}

boot().catch((e) => {
  console.error(e);
  loader.set(1, `Could not load the city: ${e.message}`);
  document.getElementById('ui')!.textContent = `Could not load the scene: ${e.message}`;
});
