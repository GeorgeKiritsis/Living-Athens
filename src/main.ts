import './style.css';
import * as THREE from 'three';
import { Engine } from './engine/scene.ts';
import { Terrain } from './engine/terrain.ts';
import { loadBuildings } from './engine/buildings.ts';
import { loadTrees } from './engine/trees.ts';
import { buildAcropolis, buildOlympieion } from './engine/acropolis.ts';
import { dataUrl } from './engine/pack.ts';
import { VIEWS, type ViewName } from './views.ts';

const params = new URLSearchParams(location.search);
const lowEnd = matchMedia('(max-width: 720px)').matches || (navigator.hardwareConcurrency ?? 8) <= 4;
const quality = params.get('q') === 'low' || (lowEnd && params.get('q') !== 'high') ? 'low' : 'high';

async function boot() {
  const canvas = document.getElementById('c') as HTMLCanvasElement;
  const engine = new Engine(canvas, quality);
  const app = { engine, ready: false, scene: engine.scene, THREE };
  (window as any).__athens = app;

  const meta = await (await fetch(dataUrl('meta.json'))).json();
  const terrain = await Terrain.load(engine.renderer, meta);
  engine.scene.add(terrain.group);
  const heightAt = (x: number, z: number) => terrain.heightAt(x, z);
  const [bld, trees] = await Promise.all([loadBuildings(heightAt), loadTrees()]);
  engine.scene.add(bld.group, trees.group, buildAcropolis(heightAt), buildOlympieion(heightAt));

  const start = (params.get('view') as ViewName) || 'overview';
  engine.setView(VIEWS[start] ?? VIEWS.overview);
  if (params.has('hour')) {
    const d = new Date(); const h = Number(params.get('hour'));
    const athens = new Date(d.toLocaleString('en-US', { timeZone: 'Europe/Athens' }));
    engine.timeOffset = (h - athens.getHours() - athens.getMinutes() / 60) * 3600e3;
  }
  engine.updateSky();
  setInterval(() => engine.updateSky(), 20000);
  requestAnimationFrame(engine.frame);
  Object.assign(app, { ready: true, terrain, meta, stats: { buildings: bld.count, buildingVerts: bld.verts, trees: trees.count } });
  document.body.classList.add('ready');
}

boot().catch((e) => {
  console.error(e);
  document.getElementById('ui')!.textContent = `Could not load the scene: ${e.message}`;
});
