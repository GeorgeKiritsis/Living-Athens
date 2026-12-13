import * as THREE from 'three';
import type { Engine } from '../engine/scene.ts';
import type { Registry, SourceState } from '../adapters/registry.ts';
import type { Entity } from '../adapters/types.ts';
import type { Fleet, Shown } from '../live/fleet.ts';
import type { Hazards } from '../live/hazards.ts';
import { toX, toZ } from '../engine/geo.ts';
import { athensParts } from '../adapters/athens-time.ts';
import { VIEWS, type ViewName } from '../views.ts';
import { t, pick, getLang, setLang, type Key } from './i18n.ts';
import { Inset } from './inset.ts';
import { Labels } from './labels.ts';
import { Tour } from './tour.ts';

const ICONS: Record<string, string> = {
  tour: '<path d="M8 5v14l11-7z"/>',
  views: '<path d="M12 21s-7-6.1-7-11.5A7 7 0 0 1 19 9.5C19 14.9 12 21 12 21z"/><circle cx="12" cy="9.5" r="2.5"/>',
  layers: '<path d="m12 3 9 5-9 5-9-5 9-5z"/><path d="m3 13 9 5 9-5"/>',
  time: '<path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/>',
  about: '<circle cx="12" cy="12" r="9"/><path d="M12 11v6M12 7.5v.5"/>',
};
const icon = (k: string) => `<svg viewBox="0 0 24 24" aria-hidden="true">${ICONS[k]}</svg>`;

const WMO: Record<number, [string, string]> = {
  0: ['clear', 'αίθριος'], 1: ['mostly clear', 'σχεδόν αίθριος'], 2: ['partly cloudy', 'λίγα σύννεφα'], 3: ['overcast', 'συννεφιά'],
  45: ['fog', 'ομίχλη'], 48: ['fog', 'ομίχλη'], 51: ['light drizzle', 'ψιχάλα'], 53: ['drizzle', 'ψιχάλα'], 55: ['drizzle', 'ψιχάλα'],
  61: ['light rain', 'ασθενής βροχή'], 63: ['rain', 'βροχή'], 65: ['heavy rain', 'ισχυρή βροχή'], 71: ['light snow', 'ασθενές χιόνι'],
  73: ['snow', 'χιόνι'], 75: ['heavy snow', 'πυκνό χιόνι'], 80: ['showers', 'μπόρες'], 81: ['showers', 'μπόρες'], 82: ['heavy showers', 'ισχυρές μπόρες'],
  95: ['thunderstorm', 'καταιγίδα'], 96: ['thunderstorm', 'καταιγίδα'], 99: ['thunderstorm', 'καταιγίδα'],
};
const COMPASS = { en: ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'], el: ['Β', 'ΒΑ', 'Α', 'ΝΑ', 'Ν', 'ΝΔ', 'Δ', 'ΒΔ'] };

export interface Selection { kind: string; id?: string; entity?: Entity; shown?: Shown; name?: string }

export class App {
  root: HTMLElement;
  private status: HTMLElement;
  private layersPanel: HTMLElement;
  private viewsPanel: HTMLElement;
  private aboutPanel: HTMLElement;
  private card: HTMLElement;
  inset: Inset;
  labels: Labels;
  tour: Tour;
  selection: Selection | null = null;
  following: string | null = null;
  env: Record<string, number | string> = {};
  private ray = new THREE.Raycaster();
  private downAt: [number, number] | null = null;

  constructor(private engine: Engine, private registry: Registry, private fleet: Fleet, private hazards: Hazards, heightAt: (x: number, z: number) => number, private extra: THREE.Object3D[]) {
    this.root = document.getElementById('ui')!;
    this.root.innerHTML = `
      <header class="brand"><h1></h1><p class="status"></p></header>
      <nav class="toolbar panel" aria-label="Controls">
        <button data-act="tour" class="primary">${icon('tour')}<span data-t="tour"></span></button>
        <button data-act="views" aria-label="Views">${icon('views')}</button>
        <button data-act="layers" aria-label="Layers">${icon('layers')}</button>
        <button data-act="time" aria-label="Day / night">${icon('time')}</button>
        <button data-act="lang" class="lang" aria-label="Language"></button>
        <button data-act="about" aria-label="About">${icon('about')}</button>
      </nav>
      <section class="panel drawer layers" hidden></section>
      <section class="panel drawer views" hidden></section>
      <section class="panel drawer about" hidden></section>
      <aside class="panel card" hidden></aside>
      <div class="labels"></div>`;
    this.status = this.root.querySelector('.status')!;
    this.layersPanel = this.root.querySelector('.layers')!;
    this.viewsPanel = this.root.querySelector('.views')!;
    this.aboutPanel = this.root.querySelector('.about')!;
    this.card = this.root.querySelector('.card')!;
    this.inset = new Inset(this.root);
    this.inset.onPick = (e) => this.select({ kind: e.kind, id: e.id, entity: e });
    this.labels = new Labels(this.root.querySelector('.labels')!, heightAt);
    this.tour = new Tour(this, engine, fleet);

    this.root.querySelector('.toolbar')!.addEventListener('click', (ev) => {
      const b = (ev.target as HTMLElement).closest('button');
      if (!b) return;
      const act = b.dataset.act!;
      if (act === 'tour') this.tour.start();
      else if (act === 'lang') { setLang(getLang() === 'en' ? 'el' : 'en'); this.relabel(); }
      else if (act === 'time') this.toggleNight();
      else this.toggleDrawer(act);
    });
    registry.on(() => this.renderLayers());
    this.renderViews();
    this.relabel();
    this.bindPicking();
    setInterval(() => { this.renderStatus(); this.renderLayers(); if (this.selection) this.renderCard(); }, 1000);
  }

  relabel() {
    document.documentElement.lang = getLang();
    this.root.querySelector('.brand h1')!.textContent = t('title');
    this.root.querySelectorAll<HTMLElement>('[data-t]').forEach((n) => (n.textContent = t(n.dataset.t as Key)));
    (this.root.querySelector('[data-act="lang"]') as HTMLElement).textContent = getLang() === 'en' ? 'ΕΛ' : 'EN';
    this.labels.relabel();
    this.inset.relabel();
    this.renderStatus();
    this.renderLayers();
    this.renderViews();
    this.renderAbout();
    this.tour.relabel();
    if (this.selection) this.renderCard();
  }

  private toggleDrawer(name: string) {
    for (const p of [this.layersPanel, this.viewsPanel, this.aboutPanel]) {
      const mine = p.classList.contains(name);
      p.hidden = mine ? !p.hidden : true;
    }
    this.root.querySelectorAll('.toolbar button').forEach((b) => b.classList.toggle('on', (b as HTMLElement).dataset.act === name && !this.root.querySelector<HTMLElement>(`.drawer.${name}`)?.hidden));
  }

  closeDrawers() { for (const p of [this.layersPanel, this.viewsPanel, this.aboutPanel]) p.hidden = true; this.root.querySelectorAll('.toolbar button').forEach((b) => b.classList.remove('on')); }

  /** Jump between now and the next night (or back). */
  toggleNight() {
    const e = this.engine;
    if (e.timeOffset !== 0) { this.animateTime(0); return; }
    const p = athensParts(Date.now());
    const hour = p.h + p.mi / 60;
    const target = hour >= 6 && hour < 17 ? 21 - hour : hour >= 17 || hour < 6 ? (13 - hour + 24) % 24 : 0;
    this.animateTime(target * 3600e3);
  }

  animateTime(to: number, dur = 4000) {
    const e = this.engine, from = e.timeOffset, t0 = performance.now();
    const step = () => {
      const k = Math.min(1, (performance.now() - t0) / dur), s = k * k * (3 - 2 * k);
      e.timeOffset = from + (to - from) * s;
      e.updateSky();
      if (k < 1) requestAnimationFrame(step);
      else this.renderStatus();
    };
    step();
  }

  renderStatus() {
    const l = getLang(), now = this.engine.now();
    const d = new Date(now);
    const time = d.toLocaleTimeString(l === 'el' ? 'el-GR' : 'en-GB', { timeZone: 'Europe/Athens', hour: '2-digit', minute: '2-digit' });
    const date = d.toLocaleDateString(l === 'el' ? 'el-GR' : 'en-GB', { timeZone: 'Europe/Athens', weekday: 'long', day: 'numeric', month: 'long' });
    const w = this.env;
    let wx = '';
    if (w.tempC != null) {
      const code = Number(w.code), desc = (WMO[code] ?? WMO[Math.floor(code / 10) * 10] ?? ['', ''])[l === 'el' ? 1 : 0];
      const dir = COMPASS[l][Math.round(Number(w.windDir) / 45) % 8];
      wx = `${Math.round(Number(w.tempC))} °C ${desc}, ${l === 'el' ? 'άνεμος' : 'wind'} ${Number(w.windMps).toFixed(0)} m/s ${dir}`;
    }
    const preview = this.engine.timeOffset !== 0 ? `<button class="link now">${t('nowLive')}</button>` : '';
    this.status.innerHTML = `<b>${time}</b> ${date}${wx ? `<span class="wx">${wx}</span>` : ''}${preview}`;
    this.status.querySelector('.now')?.addEventListener('click', () => this.animateTime(0));
  }

  private renderLayers() {
    const rows = [...this.registry.states.values()].map((s) => this.layerRow(s)).join('');
    this.layersPanel.innerHTML = `<h2>${t('layers')}</h2><ul>${rows}</ul>`;
    this.layersPanel.querySelectorAll<HTMLInputElement>('input[type=checkbox]').forEach((cb) => {
      cb.onchange = () => this.setLayer(cb.dataset.id!, cb.checked);
    });
  }

  private layerRow(s: SourceState) {
    const c = this.countFor(s.adapter.id);
    const age = s.lastOk ? ago(Date.now() - s.lastOk) : t('never');
    const badge = s.enabled ? s.status : 'paused';
    const title = s.error ? ` title="${esc(s.error)}"` : '';
    return `<li><label><input type="checkbox" data-id="${s.adapter.id}" ${s.enabled ? 'checked' : ''}/>
      <span class="name">${esc(pick(s.adapter.label))}</span>
      <span class="badge ${badge}" data-status="${badge}"${title}>${t(badge as Key)}</span></label>
      <span class="meta">${c != null ? `${c} · ` : ''}${t('updated')} ${age}</span></li>`;
  }

  private countFor(id: string): number | null {
    const c = this.fleet.counts();
    if (id === 'aircraft') return c.aircraft ?? 0;
    if (id === 'buses') return (c.bus ?? 0) + (c.trolley ?? 0);
    if (id === 'metro') return (c.metro ?? 0) + (c.tram ?? 0);
    if (id === 'quakes') return this.hazards.quakes.length;
    if (id === 'fires') return this.hazards.fires.length;
    return null;
  }

  setLayer(id: string, on: boolean) {
    this.registry.setEnabled(id, on);
    if (id === 'aircraft' || id === 'buses' || id === 'metro') this.fleet.enabled[id] = on;
    if (id === 'metro') this.engine.xray = on ? 1 : 0;
    if (id === 'quakes') { this.hazards.enabled.quakes = on; this.inset.el.hidden = !on; }
    if (id === 'fires') this.hazards.enabled.fires = on;
    if (id === 'radar' || id === 'weather') for (const o of this.extra) if (o.name === 'weather-fx') (o as any).userData.fx.enabled = this.registry.states.get('radar')!.enabled || this.registry.states.get('weather')!.enabled;
  }

  private renderViews() {
    const names: Record<ViewName, [string, string]> = {
      overview: ['Overview', 'Επισκόπηση'], acropolis: ['Acropolis', 'Ακρόπολη'], syntagma: ['Syntagma', 'Σύνταγμα'],
      omonia: ['Omonia', 'Ομόνοια'], lycabettus: ['Lycabettus', 'Λυκαβηττός'], parliament: ['Parliament', 'Βουλή'], monastiraki: ['Monastiraki', 'Μοναστηράκι'], city: ['Kolonaki & Lycabettus', 'Κολωνάκι & Λυκαβηττός'], airport: ['Airport approach', 'Προσέγγιση αεροδρομίου'],
    };
    this.viewsPanel.innerHTML = `<h2>${t('views')}</h2><div class="chips">${(Object.keys(VIEWS) as ViewName[]).map((v) => `<button data-view="${v}">${names[v][getLang() === 'el' ? 1 : 0]}</button>`).join('')}</div>`;
    this.viewsPanel.querySelectorAll<HTMLButtonElement>('button').forEach((b) => (b.onclick = () => { this.following = null; this.engine.flyTo(VIEWS[b.dataset.view as ViewName], 2600, b.dataset.view !== 'overview' && b.dataset.view !== 'airport'); }));
  }

  private renderAbout() {
    const seen = new Set<string>();
    const live = [...this.registry.states.values()].flatMap((s) => s.adapter.attribution).filter((a) => !seen.has(a.name) && seen.add(a.name));
    this.aboutPanel.innerHTML = `<h2>${t('title')}</h2><p>${t('tagline')}.</p>
      <h3>${t('liveData')}</h3><ul class="credits">${live.map((a) => `<li><a href="${a.url}" target="_blank" rel="noopener">${esc(a.name)}</a> <span>${esc(a.licence)}</span></li>`).join('')}</ul>
      <h3>${t('mapData')}</h3><ul class="credits">
        <li><a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">© OpenStreetMap contributors</a> <span>ODbL 1.0</span></li>
        <li><a href="https://spacedata.copernicus.eu/" target="_blank" rel="noopener">Copernicus DEM GLO-30</a> <span>© DLR, © Airbus DS, provided under COPERNICUS by the EU and ESA</span></li>
        <li><a href="https://www.naturalearthdata.com/" target="_blank" rel="noopener">Natural Earth</a> <span>public domain</span></li></ul>
      <p class="muted">${t('disclaimer')}</p>
      <p class="muted">${t('inspired')} <a href="https://github.com/GeorgeKiritsis/Living-Athens" target="_blank" rel="noopener">${t('code')}</a></p>`;
  }

  // ---- picking & inspect ---------------------------------------------------
  private bindPicking() {
    const cv = this.engine.canvas;
    cv.addEventListener('pointerdown', (e) => (this.downAt = [e.clientX, e.clientY]));
    cv.addEventListener('pointerup', (e) => {
      if (!this.downAt || Math.hypot(e.clientX - this.downAt[0], e.clientY - this.downAt[1]) > 5) return;
      const r = cv.getBoundingClientRect();
      this.ray.setFromCamera(new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1), this.engine.camera);
      const v = this.fleet.pick(this.ray);
      if (v) return this.select({ kind: v.kind, id: v.id, shown: v, entity: v.entity });
      const h = this.hazards.pick(this.ray);
      if (h) return this.select({ kind: h.kind, id: h.id, entity: h });
      const lm = this.ray.intersectObjects(this.extra, true).find((x) => x.object.userData.inspect);
      if (lm) {
        // fly in on the clicked landmark and circle it once, slowly
        const p = lm.point, cur = this.engine.getView();
        this.engine.flyTo({ target: [p.x, p.y, p.z], dist: Math.min(cur.dist, 520), polar: 1.0, azimuth: cur.azimuth }, 2200, true);
        return this.select({ kind: 'landmark', name: lm.object.userData.inspect.name });
      }
      this.select(null);
    });
  }

  select(s: Selection | null) {
    this.selection = s;
    if (!s) { this.card.hidden = true; this.following = null; return; }
    this.card.hidden = false;
    this.renderCard();
    if (s.entity && (s.kind === 'quake' || s.kind === 'fire')) {
      const x = toX(s.entity.lon), z = toZ(s.entity.lat);
      if (Math.hypot(x, z) < 60000) this.engine.flyTo({ target: [x, 0, z], dist: Math.max(4000, Math.hypot(x, z) * 0.8), polar: 0.9, azimuth: this.engine.getView().azimuth });
    }
  }

  follow(id: string | null, view?: Partial<import('../engine/scene.ts').View>) {
    this.following = id;
    const v = id ? this.fleet.shown.get(id) : null;
    if (v && view) {
      this.engine.flyTo({ ...this.engine.getView(), target: v.pos.toArray() as [number, number, number], ...view }, 2200);
    } else if (v) {
      const cur = this.engine.getView();
      const air = v.kind === 'aircraft';
      this.engine.flyTo({ target: v.pos.toArray() as [number, number, number], dist: air ? 1500 : 320, polar: air ? 1.25 : 1.0, azimuth: air ? ((25 - v.heading) * Math.PI) / 180 : cur.azimuth }, 1800);
    }
    this.renderCard();
  }

  private renderCard() {
    const s = this.selection!;
    const l = getLang();
    let kindKey: Key = 'landmarkK', title = s.name ?? '', rows: [string, string][] = [], note = '', canFollow = false;
    const live = s.id ? this.fleet.shown.get(s.id) : undefined;
    const props = live?.props ?? s.entity?.props ?? {};
    const e = s.entity;
    const fmtT = (ms: number) => new Date(ms).toLocaleTimeString(l === 'el' ? 'el-GR' : 'en-GB', { timeZone: 'Europe/Athens', hour: '2-digit', minute: '2-digit' });
    switch (s.kind) {
      case 'aircraft':
        kindKey = 'aircraftK'; title = String(props.callsign || e?.label || '');
        rows = [[t('altitude'), props.altFt === 'ground' ? 'ground' : `${Math.round(Number(props.altFt)).toLocaleString()} ft`], [t('speed'), `${Math.round(Number(props.speedKt ?? 0))} kt`],
          [t('heading'), `${Math.round(live?.heading ?? e?.heading ?? 0)}°`], [t('type'), String(props.type ?? '–')], [t('reg'), String(props.reg ?? '–')]];
        if (Number(props.vsFpm)) rows.push(['V/S', `${Number(props.vsFpm) > 0 ? '+' : ''}${props.vsFpm} ft/min`]);
        note = `${t('observed')} · adsb.lol`; canFollow = true; break;
      case 'bus': case 'trolley':
        kindKey = s.kind === 'bus' ? 'busK' : 'trolleyK'; title = `${String(props.line)}`;
        rows = [[t('route'), String(props.route ?? '')], [t('vehicle'), String(props.vehicle ?? '')]];
        if (e) rows.push([t('observed'), `${ago(Date.now() - e.t)} ${t('ago')}`]);
        note = `${t('observed')} · OASA telematics`; canFollow = true; break;
      case 'metro': case 'tram':
        kindKey = s.kind === 'metro' ? 'metroK' : 'tramK'; title = String(props.line);
        rows = [[t('towards'), titleCase(String(props.towards))], [t('nextStop'), titleCase(String(props.next))], [t('status'), `${props.status === 'at station' ? (l === 'el' ? 'σε στάση' : 'at station') : l === 'el' ? 'κινείται' : 'moving'}${props.underground ? ` · ${t('underground')}` : ''}`]];
        note = t('scheduledNote'); canFollow = true; break;
      case 'quake': {
        kindKey = 'quakeK'; title = `M${Number(props.mag).toFixed(1)} ${props.region ?? ''}`;
        const km = e ? Math.round(Math.hypot(toX(e.lon), toZ(e.lat)) / 1000) : 0;
        rows = [[t('magnitude'), `${Number(props.mag).toFixed(1)} ${props.magtype ?? ''}`], [t('depth'), `${Number(props.depthKm).toFixed(0)} km`], [t('time'), e ? `${fmtT(e.t)} (${ago(Date.now() - e.t)} ${t('ago')})` : ''], [t('distance'), `${km} km`]];
        note = `${t('source')} · ${props.source}`; break;
      }
      case 'fire':
        kindKey = 'fireK'; title = l === 'el' ? 'Θερμική ανίχνευση' : 'Thermal detection';
        rows = [[t('power'), `${Number(props.frpMW).toFixed(1)} MW`], [t('confidence'), String(props.confidence)], [t('time'), e ? `${fmtT(e.t)} UTC±` : ''], ['Sat', `${props.satellite} ${props.instrument}`]];
        note = `${t('source')} · NASA FIRMS`; break;
    }
    const following = this.following && this.following === s.id;
    this.card.innerHTML = `<header><span class="kind">${t(kindKey)}</span><button class="x" aria-label="${t('close')}">×</button></header>
      <h2>${s.kind === 'metro' || s.kind === 'tram' ? `<i class="dot" style="background:${lineColour(String(props.line))}"></i>` : ''}${esc(title)}</h2>
      <dl>${rows.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('')}</dl>
      ${canFollow ? `<div class="actions"><button class="primary follow">${following ? t('stopFollow') : t('follow')}</button></div>` : ''}
      <p class="note">${esc(note)}</p>`;
    this.card.querySelector('.x')!.addEventListener('click', () => this.select(null));
    this.card.querySelector('.follow')?.addEventListener('click', () => this.follow(following ? null : s.id!));
  }

  /** Per-frame: labels, inset, follow camera. */
  tick() {
    const c = this.engine.canvas;
    this.labels.tick(this.engine.camera, c.clientWidth, c.clientHeight);
    this.inset.draw();
    if (this.following) {
      const v = this.fleet.shown.get(this.following);
      if (!v) { this.following = null; return; }
      const tg = this.engine.controls.target, d = v.pos.clone().sub(tg);
      tg.add(d);
      this.engine.camera.position.add(d);
    }
  }
}

const lineColour = (id: string) => ({ M1: '#00a651', M2: '#e2231a', M3: '#0072bc' } as Record<string, string>)[id] ?? '#f39200';
const titleCase = (s: string) => s.toLocaleLowerCase('el').replace(/(^|[\s-])(\p{L})/gu, (m) => m.toLocaleUpperCase('el'));
export function ago(ms: number) {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return `${s} s`;
  if (s < 3600) return `${Math.round(s / 60)} min`;
  return `${Math.round(s / 3600)} h`;
}
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
