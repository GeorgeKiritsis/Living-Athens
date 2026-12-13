import * as THREE from 'three';
import type { Engine } from '../engine/scene.ts';
import type { Registry, SourceState } from '../adapters/registry.ts';
import type { Entity } from '../adapters/types.ts';
import type { Fleet, Shown } from '../live/fleet.ts';
import type { Hazards } from '../live/fires.ts';
import { POI_KINDS, type Poi } from '../live/pois.ts';
import { toX, toZ } from '../engine/geo.ts';
import { athensParts } from '../adapters/athens-time.ts';
import { VIEWS, type ViewName } from '../views.ts';
import { t, pick, getLang, setLang, type Key } from './i18n.ts';
import { Labels, LANDMARKS } from './labels.ts';
import { Tour } from './tour.ts';
import { Activity } from './activity.ts';

/*
 * The interface, after Living DC: title with byline, time and weather on the map; a compact toolbar with
 * keyboard shortcuts (Tour, Home, Search, Layers, Places, Time, Ambient, Settings, language, About);
 * drawers for each; a city activity feed bottom left; an inspect card; a welcome card on the first visit.
 */
const AUTHOR = { name: 'Georgios Kyritsis', url: 'https://github.com/GeorgeKiritsis' };

const ICONS: Record<string, string> = {
  tour: '<path d="M8 5v14l11-7z"/>',
  home: '<path d="M4 11 12 4l8 7"/><path d="M6 10v10h12V10"/>',
  search: '<circle cx="11" cy="11" r="6.5"/><path d="m20 20-4.2-4.2"/>',
  layers: '<path d="m12 3 9 5-9 5-9-5 9-5z"/><path d="m3 13 9 5 9-5"/>',
  places: '<path d="M12 21s-7-6.1-7-11.5A7 7 0 0 1 19 9.5C19 14.9 12 21 12 21z"/><circle cx="12" cy="9.5" r="2.5"/>',
  time: '<path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/>',
  ambient: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 10h18M9 5v14M15 5v14"/>',
  settings: '<path d="M4 7h10M18 7h2M4 17h4M12 17h8"/><circle cx="16" cy="7" r="2"/><circle cx="10" cy="17" r="2"/>',
  about: '<circle cx="12" cy="12" r="9"/><path d="M12 11v6M12 7.5v.5"/>',
};
const icon = (k: string) => `<svg viewBox="0 0 24 24" aria-hidden="true">${ICONS[k]}</svg>`;
// small line icons for the layer list
const LICON: Record<string, string> = {
  aircraft: '<path d="M12 3v18M4 13l8-3 8 3M9 20l3-1 3 1"/>', metro: '<rect x="6" y="4" width="12" height="13" rx="3"/><path d="M9 21l1.5-4M15 21l-1.5-4M6 11h12"/>',
  buses: '<rect x="5" y="4" width="14" height="13" rx="2"/><path d="M5 11h14M8 20v-3M16 20v-3"/>', weather: '<path d="M7 18h10a4 4 0 0 0 0-8 6 6 0 0 0-11.6 1.6A3.3 3.3 0 0 0 7 18z"/>',
  radar: '<path d="M7 15h10a4 4 0 0 0 0-8 6 6 0 0 0-11.6 1.6A3.3 3.3 0 0 0 7 15z"/><path d="M8 19l-1 2M12 19l-1 2M16 19l-1 2"/>', fires: '<path d="M12 3c2 4 6 6 6 11a6 6 0 0 1-12 0c0-3 2-5 3-7 0 2 1 3 2 3 0-3 0-5 1-7z"/>',
  metroSt: '<circle cx="12" cy="12" r="7"/>', tram: '<circle cx="12" cy="12" r="7"/>', bike: '<circle cx="7" cy="15" r="3.5"/><circle cx="17" cy="15" r="3.5"/><path d="M7 15l4-7h4l2 7M11 8l2 7"/>',
  museum: '<path d="M4 9l8-5 8 5M6 10v8M10 10v8M14 10v8M18 10v8M4 20h16"/>', stage: '<path d="M5 5c4 3 10 3 14 0v7a7 7 0 0 1-14 0z"/>',
  view: '<path d="M3 12c4-6 14-6 18 0-4 6-14 6-18 0z"/><circle cx="12" cy="12" r="2.5"/>', labels: '<path d="M5 6h14M5 12h10M5 18h7"/>',
  props: '<path d="M8 21V8a4 4 0 0 1 8 0M8 8h-3"/>', underground: '<path d="M3 9h18M6 13h12M9 17h6"/>',
};
const licon = (k: string) => `<svg viewBox="0 0 24 24" aria-hidden="true">${LICON[k] ?? ''}</svg>`;

const WMO: Record<number, [string, string]> = {
  0: ['Clear', 'Αίθριος'], 1: ['Mostly clear', 'Σχεδόν αίθριος'], 2: ['Partly cloudy', 'Λίγα σύννεφα'], 3: ['Cloudy', 'Συννεφιά'],
  45: ['Fog', 'Ομίχλη'], 48: ['Fog', 'Ομίχλη'], 51: ['Drizzle', 'Ψιχάλα'], 53: ['Drizzle', 'Ψιχάλα'], 55: ['Drizzle', 'Ψιχάλα'],
  61: ['Light rain', 'Ασθενής βροχή'], 63: ['Rain', 'Βροχή'], 65: ['Heavy rain', 'Ισχυρή βροχή'], 71: ['Light snow', 'Ασθενές χιόνι'],
  73: ['Snow', 'Χιόνι'], 75: ['Heavy snow', 'Πυκνό χιόνι'], 80: ['Showers', 'Μπόρες'], 81: ['Showers', 'Μπόρες'], 82: ['Heavy showers', 'Ισχυρές μπόρες'],
  95: ['Thunderstorm', 'Καταιγίδα'], 96: ['Thunderstorm', 'Καταιγίδα'], 99: ['Thunderstorm', 'Καταιγίδα'],
};
const COMPASS = { en: ['north', 'northeast', 'east', 'southeast', 'south', 'southwest', 'west', 'northwest'], el: ['βόρειος', 'βορειοανατολικός', 'ανατολικός', 'νοτιοανατολικός', 'νότιος', 'νοτιοδυτικός', 'δυτικός', 'βορειοδυτικός'] };

const VIEW_NAMES: Record<ViewName, [string, string]> = {
  overview: ['Overview', 'Επισκόπηση'], acropolis: ['Acropolis', 'Ακρόπολη'], syntagma: ['Syntagma', 'Σύνταγμα'], parliament: ['Parliament', 'Βουλή'],
  monastiraki: ['Monastiraki', 'Μοναστηράκι'], omonia: ['Omonia', 'Ομόνοια'], lycabettus: ['Lycabettus', 'Λυκαβηττός'],
  city: ['Kolonaki & Lycabettus', 'Κολωνάκι & Λυκαβηττός'], airport: ['Airport approach', 'Προσέγγιση αεροδρομίου'],
};

export interface Selection { kind: string; id?: string; entity?: Entity; shown?: Shown; name?: string; poi?: Poi }
interface PoiApi { setVisible(kind: string, on: boolean): void; byKind: Record<string, Poi[]>; pick?: unknown }
interface Extras { pois: PoiApi; props: THREE.Object3D; labelsOn?: boolean }

type Drawer = 'search' | 'layers' | 'places' | 'time' | 'settings' | 'about';

export class App {
  root: HTMLElement;
  private status: HTMLElement;
  private drawers: Record<Drawer, HTMLElement> = {} as Record<Drawer, HTMLElement>;
  private card: HTMLElement;
  labels: Labels;
  tour: Tour;
  activity: Activity;
  selection: Selection | null = null;
  following: string | null = null;
  env: Record<string, number | string> = {};
  private ray = new THREE.Raycaster();
  private downAt: [number, number] | null = null;
  private layerOn: Record<string, boolean> = { pois_metro: true, pois_tram: true, pois_bike: true, pois_museum: false, pois_stage: false, pois_view: true, labels: true, props: true, underground: true };

  constructor(private engine: Engine, private registry: Registry, private fleet: Fleet, private hazards: Hazards, heightAt: (x: number, z: number) => number,
    private extra: THREE.Object3D[], private more: Extras) {
    this.root = document.getElementById('ui')!;
    const btn = (act: string, tip: string, key = '', cls = '') => `<button data-act="${act}" class="${cls}" data-tip="${tip}" data-key="${key}" aria-label="${tip}">${icon(act)}${act === 'tour' ? '<span data-t="tour"></span>' : ''}</button>`;
    this.root.innerHTML = `
      <header class="brand"><h1></h1><p class="by"></p><p class="status"></p></header>
      <nav class="toolbar panel" aria-label="Controls">
        ${btn('tour', 'Take the tour', '', 'primary')}${btn('home', 'Home', 'R')}${btn('search', 'Search', '/')}${btn('layers', 'Layers', 'L')}
        ${btn('places', 'Places', 'P')}${btn('time', 'Time of day', 'T')}${btn('ambient', 'Ambient mode', 'M')}${btn('settings', 'Settings', ',')}
        <button data-act="lang" class="lang" data-tip="Ελληνικά / English" aria-label="Language"></button>${btn('about', 'About', '?')}
      </nav>
      ${(['search', 'layers', 'places', 'time', 'settings', 'about'] as Drawer[]).map((d) => `<section class="panel drawer ${d}" hidden></section>`).join('')}
      <aside class="panel card" hidden></aside>
      <section class="panel welcome" hidden></section>
      <div class="labels"></div>`;
    this.status = this.root.querySelector('.status')!;
    for (const d of ['search', 'layers', 'places', 'time', 'settings', 'about'] as Drawer[]) this.drawers[d] = this.root.querySelector(`.drawer.${d}`)!;
    this.card = this.root.querySelector('.card')!;
    this.labels = new Labels(this.root.querySelector('.labels')!, heightAt);
    this.tour = new Tour(this, engine, fleet);
    this.activity = new Activity(this.root, registry, fleet);
    engine.onUserMove = () => { if (engine.ambient) this.setAmbient(false); };

    this.root.querySelector('.toolbar')!.addEventListener('click', (ev) => {
      const b = (ev.target as HTMLElement).closest('button');
      if (b) this.act(b.dataset.act!);
    });
    addEventListener('keydown', (e) => this.onKey(e));
    registry.on(() => { if (!this.drawers.layers.hidden) this.renderLayers(); });
    this.relabel();
    this.bindPicking();
    this.welcome();
    setInterval(() => {
      this.renderStatus();
      if (!this.drawers.layers.hidden) this.renderLayers();
      if (!this.drawers.settings.hidden) this.renderSettingsInfo();
      this.activity.render();
      if (this.selection) this.renderCard();
    }, 1000);
  }

  // ---- toolbar & keyboard -------------------------------------------------------------------
  act(a: string) {
    if (a === 'tour') { this.closeDrawers(); this.tour.start(); }
    else if (a === 'home') { this.closeDrawers(); this.engine.flyTo(VIEWS.overview, 2400); }
    else if (a === 'ambient') this.setAmbient(!this.engine.ambient);
    else if (a === 'lang') { setLang(getLang() === 'en' ? 'el' : 'en'); this.relabel(); }
    else this.toggleDrawer(a as Drawer);
  }

  private onKey(e: KeyboardEvent) {
    if ((e.target as HTMLElement)?.closest('input, textarea')) { if (e.key === 'Escape') this.closeDrawers(); return; }
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const k = e.key;
    const map: Record<string, string> = { r: 'home', Home: 'home', '0': 'home', '/': 'search', l: 'layers', p: 'places', t: 'time', m: 'ambient', ',': 'settings', '?': 'about' };
    if (map[k] ?? map[k.toLowerCase()]) { e.preventDefault(); this.act(map[k] ?? map[k.toLowerCase()]); }
    else if (k === 'Escape') { this.closeDrawers(); this.select(null); if (this.engine.ambient) this.setAmbient(false); }
    else if (k.toLowerCase() === 'h') document.body.classList.toggle('ui-hidden');
    else if (k.toLowerCase() === 'n') { const v = this.engine.getView(); this.engine.flyTo({ ...v, azimuth: 0 }, 900); }
    else if (k.toLowerCase() === 'u') this.setLayer('underground', !this.layerOn.underground);
  }

  private toggleDrawer(name: Drawer) {
    const open = this.drawers[name].hidden;
    this.closeDrawers();
    if (!open) return;
    this.drawers[name].hidden = false;
    this.root.querySelector(`.toolbar [data-act="${name}"]`)?.classList.add('on');
    if (name === 'layers') this.renderLayers();
    if (name === 'settings') this.renderSettings();
    if (name === 'time') this.renderTime();
    if (name === 'search') { this.renderSearch(); (this.drawers.search.querySelector('input') as HTMLInputElement)?.focus(); }
  }

  closeDrawers() {
    for (const p of Object.values(this.drawers)) p.hidden = true;
    this.root.querySelectorAll('.toolbar button').forEach((b) => b.classList.remove('on'));
  }

  setAmbient(on: boolean) {
    this.engine.ambient = on;
    document.body.classList.toggle('ambient', on);
    this.root.querySelector('[data-act="ambient"]')?.classList.toggle('on', on);
    if (on) { this.closeDrawers(); this.select(null); }
  }

  relabel() {
    const l = getLang();
    document.documentElement.lang = l;
    this.root.querySelector('.brand h1')!.textContent = t('title');
    this.root.querySelector('.brand .by')!.innerHTML = `${l === 'el' ? 'από' : 'by'} <a href="${AUTHOR.url}" target="_blank" rel="noopener">${AUTHOR.name}</a>`;
    this.root.querySelectorAll<HTMLElement>('[data-t]').forEach((n) => (n.textContent = t(n.dataset.t as Key)));
    const tips: Record<string, [string, string]> = { tour: ['Take the tour', 'Ξενάγηση'], home: ['Home', 'Αρχική θέση'], search: ['Search', 'Αναζήτηση'], layers: ['Layers', 'Επίπεδα'],
      places: ['Places', 'Μέρη'], time: ['Time of day', 'Ώρα της ημέρας'], ambient: ['Ambient mode', 'Λειτουργία περιβάλλοντος'], settings: ['Settings', 'Ρυθμίσεις'], about: ['About', 'Σχετικά'] };
    this.root.querySelectorAll<HTMLElement>('.toolbar [data-act]').forEach((b) => { const tp = tips[b.dataset.act!]; if (tp) { b.dataset.tip = tp[l === 'el' ? 1 : 0]; b.setAttribute('aria-label', b.dataset.tip); } });
    (this.root.querySelector('[data-act="lang"]') as HTMLElement).textContent = l === 'en' ? 'ΕΛ' : 'EN';
    this.labels.relabel();
    this.renderStatus();
    this.renderPlaces();
    this.renderAbout();
    for (const d of ['layers', 'settings', 'time', 'search'] as Drawer[]) if (!this.drawers[d].hidden) this.toggleDrawer(d), this.toggleDrawer(d);
    this.tour.relabel();
    this.activity.render();
    if (this.selection) this.renderCard();
  }

  // ---- time --------------------------------------------------------------------------------
  /** Jump between now and the next night (or back). */
  toggleNight() {
    const e = this.engine;
    if (e.timeOffset !== 0) { this.animateTime(0); return; }
    const p = athensParts(Date.now()), hour = p.h + p.mi / 60;
    const target = hour >= 6 && hour < 17 ? 21 - hour : (13 - hour + 24) % 24;
    this.animateTime(target * 3600e3);
  }

  animateTime(to: number, dur = 4000) {
    const e = this.engine, from = e.timeOffset, t0 = performance.now();
    const step = () => {
      const k = Math.min(1, (performance.now() - t0) / dur), s = k * k * (3 - 2 * k);
      e.timeOffset = from + (to - from) * s;
      e.updateSky();
      if (k < 1) requestAnimationFrame(step);
      else { this.renderStatus(); if (!this.drawers.time.hidden) this.renderTime(); }
    };
    step();
  }

  private renderTime() {
    const l = getLang(), p = athensParts(this.engine.now()), hour = p.h + p.mi / 60;
    const nowP = athensParts(Date.now()), nowH = nowP.h + nowP.mi / 60;
    const toOffset = (h: number) => (h - nowH) * 3600e3;
    const chips: [string, string, number][] = [['Sunrise', 'Ανατολή', 7.5], ['Noon', 'Μεσημέρι', 12.5], ['Sunset', 'Δύση', 17.2], ['Night', 'Νύχτα', 21.5]];
    this.drawers.time.innerHTML = `<h2>${l === 'el' ? 'Ώρα της ημέρας' : 'Time of day'}</h2>
      <p class="clock"><b>${String(p.h).padStart(2, '0')}:${String(p.mi).padStart(2, '0')}</b> ${this.engine.timeOffset ? (l === 'el' ? 'προεπισκόπηση' : 'preview') : (l === 'el' ? 'τώρα' : 'live')}</p>
      <input type="range" min="0" max="23.99" step="0.05" value="${hour.toFixed(2)}" aria-label="Hour">
      <div class="chips">${chips.map(([en, el, h]) => `<button data-h="${h}">${l === 'el' ? el : en}</button>`).join('')}<button class="primary now">${t('nowLive')}</button></div>
      <p class="muted">${l === 'el' ? 'Ο ήλιος, το φεγγάρι και οι σκιές ακολουθούν τον πραγματικό ουρανό της Αθήνας. Τα ζωντανά δεδομένα μένουν στο τώρα.' : 'Sun, moon and shadows follow the real sky over Athens. Live data stays at the present.'}</p>`;
    const range = this.drawers.time.querySelector('input') as HTMLInputElement;
    range.oninput = () => { this.engine.timeOffset = toOffset(Number(range.value)); this.engine.updateSky(); this.renderStatus(); this.drawers.time.querySelector('.clock b')!.textContent = fmtH(Number(range.value)); };
    this.drawers.time.querySelectorAll<HTMLButtonElement>('[data-h]').forEach((b) => (b.onclick = () => this.animateTime(toOffset(Number(b.dataset.h)), 2500)));
    (this.drawers.time.querySelector('.now') as HTMLButtonElement).onclick = () => this.animateTime(0, 2000);
  }

  renderStatus() {
    const l = getLang(), d = new Date(this.engine.now());
    const time = d.toLocaleTimeString(l === 'el' ? 'el-GR' : 'en-US', { timeZone: 'Europe/Athens', hour: 'numeric', minute: '2-digit' });
    const date = d.toLocaleDateString(l === 'el' ? 'el-GR' : 'en-US', { timeZone: 'Europe/Athens', weekday: 'long', day: 'numeric', month: 'long' });
    const w = this.env;
    let wx = '';
    if (w.tempC != null) {
      const code = Number(w.code), desc = (WMO[code] ?? WMO[Math.floor(code / 10) * 10] ?? ['', ''])[l === 'el' ? 1 : 0];
      const dir = COMPASS[l][Math.round(Number(w.windDir) / 45) % 8];
      wx = `${Math.round(Number(w.tempC))}° · ${desc} · ${dir} ${l === 'el' ? 'άνεμος' : 'wind'} ${Math.round(Number(w.windMps) * 3.6)} km/h`;
    }
    const preview = this.engine.timeOffset !== 0 ? ` <button class="link now">${t('nowLive')}</button>` : '';
    this.status.innerHTML = `<span class="when"><b>${time}</b> ${date}${preview}</span>${wx ? `<span class="wx">${wx}</span>` : ''}`;
    this.status.querySelector('.now')?.addEventListener('click', () => this.animateTime(0));
  }

  // ---- layers ------------------------------------------------------------------------------
  private renderLayers() {
    const l = getLang(), st = this.registry.states;
    const src = (id: string, ic: string) => {
      const s = st.get(id);
      if (!s) return '';
      return this.row(id, ic, pick(s.adapter.label), s.enabled, this.countFor(id), this.badge(s));
    };
    const poi = (k: string) => this.row(`pois_${k}`, k === 'metro' ? 'metroSt' : k, pick(POI_KINDS[k].label), this.layerOn[`pois_${k}`], this.more.pois.byKind[k]?.length ?? 0, '', POI_KINDS[k].color);
    const local = (id: string, ic: string, en: string, el: string) => this.row(id, ic, l === 'el' ? el : en, this.layerOn[id], null, '');
    const grp = (en: string, el: string) => `<h3>${l === 'el' ? el : en}</h3>`;
    this.drawers.layers.innerHTML = `<header><h2>${t('layers')}</h2><button class="link clear">${l === 'el' ? 'Καθαρισμός' : 'Clear'}</button></header>
      ${grp('Moving', 'Σε κίνηση')}<ul>${src('metro', 'metro')}${src('buses', 'buses')}${src('aircraft', 'aircraft')}${local('underground', 'underground', 'Metro below the streets', 'Μετρό κάτω από τους δρόμους')}</ul>
      ${grp('Sky & hazards', 'Ουρανός & κίνδυνοι')}<ul>${src('weather', 'weather')}${src('radar', 'radar')}${src('fires', 'fires')}</ul>
      ${grp('Stations & streets', 'Σταθμοί & δρόμοι')}<ul>${poi('metro')}${poi('tram')}${poi('bike')}${local('props', 'props', 'Street furniture', 'Αστικός εξοπλισμός')}</ul>
      ${grp('City life', 'Ζωή της πόλης')}<ul>${poi('museum')}${poi('stage')}${poi('view')}${local('labels', 'labels', 'Place names', 'Ονόματα περιοχών')}</ul>`;
    this.drawers.layers.querySelectorAll<HTMLInputElement>('input[type=checkbox]').forEach((cb) => (cb.onchange = () => this.setLayer(cb.dataset.id!, cb.checked)));
    (this.drawers.layers.querySelector('.clear') as HTMLButtonElement).onclick = () => {
      for (const id of ['aircraft', 'buses', 'fires', 'pois_museum', 'pois_stage', 'pois_view', 'pois_bike', 'props']) this.setLayer(id, false);
      this.renderLayers();
    };
  }

  private row(id: string, ic: string, name: string, on: boolean, count: number | null, badge: string, tint = '') {
    return `<li><label class="switch-row"><input type="checkbox" class="switch" data-id="${id}" ${on ? 'checked' : ''}/>
      <span class="lic" ${tint ? `style="color:${tint}"` : ''}>${licon(ic)}</span><span class="name">${esc(name)}${badge}</span>
      <span class="count">${count ?? ''}</span></label></li>`;
  }

  private badge(s: SourceState) {
    if (!s.enabled) return '';
    const l = getLang();
    if (s.status === 'scheduled') return ` <em class="tag sched">${l === 'el' ? 'πρόγραμμα' : 'scheduled'}</em>`;
    if (s.status === 'offline') return ` <em class="tag off" title="${esc(s.error ?? '')}">${l === 'el' ? 'εκτός' : 'offline'}</em>`;
    if (s.status === 'loading') return ` <em class="tag">${t('loading')}</em>`;
    return '';
  }

  private countFor(id: string): number | null {
    const c = this.fleet.counts();
    if (id === 'aircraft') return c.aircraft ?? 0;
    if (id === 'buses') return (c.bus ?? 0) + (c.trolley ?? 0);
    if (id === 'metro') return (c.metro ?? 0) + (c.tram ?? 0);
    if (id === 'fires') return this.hazards.fires.length;
    return null;
  }

  setLayer(id: string, on: boolean) {
    if (id.startsWith('pois_')) { this.layerOn[id] = on; this.more.pois.setVisible(id.slice(5), on); return; }
    if (id === 'labels') { this.layerOn.labels = on; (this.root.querySelector('.labels') as HTMLElement).hidden = !on; return; }
    if (id === 'props') { this.layerOn.props = on; this.more.props.userData.enabled = on; return; }
    if (id === 'underground') { this.layerOn.underground = on; this.engine.xray = on ? 1 : 0; return; }
    if (!this.registry.states.has(id)) return;
    this.registry.setEnabled(id, on);
    if (id === 'aircraft' || id === 'buses' || id === 'metro') this.fleet.enabled[id] = on;
    if (id === 'metro') this.engine.xray = on && this.layerOn.underground ? 1 : 0;
    if (id === 'fires') this.hazards.enabled.fires = on;
    if (id === 'radar' || id === 'weather') for (const o of this.extra) if (o.name === 'weather-fx') (o as any).userData.fx.enabled = this.registry.states.get('radar')!.enabled || this.registry.states.get('weather')!.enabled;
  }

  /** initial visibility of the static layers */
  applyLayerDefaults() { for (const [id, on] of Object.entries(this.layerOn)) this.setLayer(id, on); }

  // ---- places & search -----------------------------------------------------------------------
  private renderPlaces() {
    const l = getLang() === 'el' ? 1 : 0;
    this.drawers.places.innerHTML = `<h2>${l ? 'Μέρη' : 'Places'}</h2><ul class="list">${(Object.keys(VIEWS) as ViewName[]).map((v) => `<li><button data-view="${v}">${VIEW_NAMES[v][l]}</button></li>`).join('')}</ul>
      <p class="muted">${l ? 'Κάθε μέρος κάνει μια αργή περιστροφή 360° όταν φτάσετε.' : 'Each place gets a slow 360° turn when you arrive.'}</p>`;
    this.drawers.places.querySelectorAll<HTMLButtonElement>('[data-view]').forEach((b) => (b.onclick = () => {
      this.following = null; this.closeDrawers();
      this.engine.flyTo(VIEWS[b.dataset.view as ViewName], 2600, b.dataset.view !== 'overview' && b.dataset.view !== 'airport');
    }));
  }

  private searchIndex() {
    const out: { name: string; sub: string; x: number; z: number; kind: string }[] = [];
    const l = getLang();
    for (const [el, en, lat, lon] of LANDMARKS) out.push({ name: l === 'el' ? el : en, sub: l === 'el' ? 'Μέρος' : 'Place', x: toX(lon), z: toZ(lat), kind: 'place' });
    for (const [k, list] of Object.entries(this.more.pois.byKind)) for (const p of list) if (p.en || p.el) out.push({ name: l === 'el' ? p.el : p.en, sub: pick(POI_KINDS[k]?.label ?? { en: k, el: k }) + (p.lines ? ` · ${p.lines.join(' ')}` : ''), x: p.x, z: p.z, kind: k });
    return out;
  }

  private renderSearch() {
    const l = getLang();
    this.drawers.search.innerHTML = `<input type="search" placeholder="${l === 'el' ? 'Αναζήτηση μέρους, σταθμού, μουσείου…' : 'Search a place, station, museum…'}" autocomplete="off"><ul class="results"></ul>`;
    const input = this.drawers.search.querySelector('input') as HTMLInputElement, list = this.drawers.search.querySelector('.results')!;
    const idx = this.searchIndex();
    // match across scripts and spellings: Greek is transliterated, c/k and ph/f fold together
    const GR: Record<string, string> = { α: 'a', β: 'v', γ: 'g', δ: 'd', ε: 'e', ζ: 'z', η: 'i', θ: 'th', ι: 'i', κ: 'k', λ: 'l', μ: 'm', ν: 'n', ξ: 'x', ο: 'o', π: 'p', ρ: 'r', σ: 's', ς: 's', τ: 't', υ: 'y', φ: 'f', χ: 'ch', ψ: 'ps', ω: 'o' };
    const norm = (s: string) => s.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase().replace(/[α-ω]/g, (c) => GR[c] ?? c)
      .replace(/ph/g, 'f').replace(/c(?!h)/g, 'k').replace(/y/g, 'i').replace(/ou/g, 'u');
    const run = () => {
      const q = norm(input.value.trim());
      const hits = q ? idx.filter((r) => norm(r.name).includes(q)).slice(0, 12) : [];
      list.innerHTML = hits.map((h, i) => `<li><button data-i="${i}"><span>${esc(h.name)}</span><em>${esc(h.sub)}</em></button></li>`).join('');
      list.querySelectorAll<HTMLButtonElement>('button').forEach((b) => (b.onclick = () => {
        const h = hits[Number(b.dataset.i)], cur = this.engine.getView();
        this.closeDrawers();
        this.engine.flyTo({ target: [h.x, cur.target[1], h.z], dist: 520, polar: 1.0, azimuth: cur.azimuth }, 2400, true);
      }));
    };
    input.oninput = run;
    input.onkeydown = (e) => { if (e.key === 'Enter') (list.querySelector('button') as HTMLButtonElement | null)?.click(); };
  }

  // ---- settings ----------------------------------------------------------------------------
  private renderSettings() {
    const l = getLang(), q = this.engine.quality;
    const levels: [Engine['quality'], string, string][] = [['auto', 'Auto', 'Αυτόματο'], ['high', 'High', 'Υψηλή'], ['medium', 'Medium', 'Μεσαία'], ['low', 'Low', 'Χαμηλή'], ['lightest', 'Lightest', 'Ελάχιστη']];
    const keys: [string, string, string][] = [['Drag', 'Pan', 'Μετακίνηση'], ['Right-drag', 'Rotate and tilt', 'Περιστροφή & κλίση'], ['Scroll, pinch', 'Zoom', 'Ζουμ'],
      ['R, 0, Home', 'Back to the city', 'Πίσω στην πόλη'], ['N', 'Face north', 'Προς βορρά'], ['U', 'Underground', 'Υπόγεια'], ['T', 'Time of day', 'Ώρα'],
      ['M', 'Ambient mode', 'Λειτουργία περιβάλλοντος'], ['H', 'Hide interface', 'Απόκρυψη διεπαφής'], ['/', 'Search', 'Αναζήτηση'], ['Esc', 'Close', 'Κλείσιμο']];
    this.drawers.settings.innerHTML = `<h2>${l === 'el' ? 'Απόδοση' : 'Rendering'}</h2>
      <div class="chips seg">${levels.map(([k, en, el]) => `<button data-q="${k}" class="${k === q ? 'sel' : ''}">${l === 'el' ? el : en}</button>`).join('')}</div>
      <ul><li>${this.row('labels', 'labels', l === 'el' ? 'Ονόματα περιοχών' : 'Place names', this.layerOn.labels, null, '')}</li>
      <li>${this.row('activity', 'labels', l === 'el' ? 'Δραστηριότητα πόλης' : 'City activity', !document.body.classList.contains('no-activity'), null, '')}</li></ul>
      <p class="muted info"></p>
      <h2>${l === 'el' ? 'Χειρισμός' : 'Controls'}</h2>
      <dl class="keys">${keys.map(([k, en, el]) => `<dt>${k}</dt><dd>${l === 'el' ? el : en}</dd>`).join('')}</dl>`;
    this.drawers.settings.querySelectorAll<HTMLButtonElement>('[data-q]').forEach((b) => (b.onclick = () => { this.engine.setQuality(b.dataset.q as Engine['quality']); this.renderSettings(); }));
    this.drawers.settings.querySelectorAll<HTMLInputElement>('input[type=checkbox]').forEach((cb) => (cb.onchange = () => {
      if (cb.dataset.id === 'activity') document.body.classList.toggle('no-activity', !cb.checked);
      else this.setLayer(cb.dataset.id!, cb.checked);
    }));
    this.renderSettingsInfo();
  }

  private renderSettingsInfo() { const p = this.drawers.settings.querySelector('.info'); if (p) p.textContent = this.engine.info(); }

  private renderAbout() {
    const seen = new Set<string>(), l = getLang();
    const live = [...this.registry.states.values()].flatMap((s) => s.adapter.attribution).filter((a) => !seen.has(a.name) && seen.add(a.name));
    this.drawers.about.innerHTML = `<h2>${t('title')}</h2><p>${t('tagline')}.</p>
      <p>${l === 'el' ? 'Δημιουργία:' : 'Made by'} <a href="${AUTHOR.url}" target="_blank" rel="noopener">${AUTHOR.name}</a>. ${t('inspired')}</p>
      <h3>${t('liveData')}</h3><ul class="credits">${live.map((a) => `<li><a href="${a.url}" target="_blank" rel="noopener">${esc(a.name)}</a> <span>${esc(a.licence)}</span></li>`).join('')}</ul>
      <h3>${t('mapData')}</h3><ul class="credits">
        <li><a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">© OpenStreetMap contributors</a> <span>ODbL 1.0</span></li>
        <li><a href="https://spacedata.copernicus.eu/" target="_blank" rel="noopener">Copernicus DEM GLO-30</a> <span>© DLR, © Airbus DS, provided under COPERNICUS by the EU and ESA</span></li></ul>
      <p class="muted">${t('disclaimer')}</p>
      <p class="muted"><a href="https://github.com/GeorgeKiritsis/Living-Athens" target="_blank" rel="noopener">${t('code')}</a></p>`;
  }

  /** First visit: a short card at the bottom, as in Living DC. */
  private welcome() {
    let seen = false;
    try { seen = localStorage.getItem('welcomed') === '1'; } catch { /* storage blocked */ }
    if (seen || new URLSearchParams(location.search).has('tour')) return;
    const el = this.root.querySelector('.welcome') as HTMLElement, l = getLang();
    el.hidden = false;
    el.innerHTML = `<p>${l === 'el'
      ? 'Αεροπλάνα, λεωφορεία και τρόλεϊ κινούνται ζωντανά. Μετρό και τραμ κινούνται με το επίσημο πρόγραμμα, και κάτω από το έδαφος. Πατήστε ένα όχημα, ένα μνημείο ή ένα εικονίδιο.'
      : 'Planes, buses and trolleys are live. Metro and tram trains run on the official timetable, under the streets too. Click a vehicle, a monument or an icon.'}</p>
      <p class="muted">${l === 'el' ? 'Σύρετε για μετακίνηση, δεξί κλικ για περιστροφή, κύλιση για ζουμ.' : 'Drag to move, right-drag to turn and tilt, scroll to zoom.'}</p>
      <footer><button class="primary go">${l === 'el' ? 'Εξερεύνηση' : 'Explore'}</button><button class="tourb">${l === 'el' ? 'Ξενάγηση' : 'Take the tour'}</button><button class="aboutb">${l === 'el' ? 'Σχετικά' : 'About'}</button></footer>`;
    const close = () => { el.hidden = true; try { localStorage.setItem('welcomed', '1'); } catch { /* */ } };
    (el.querySelector('.go') as HTMLButtonElement).onclick = close;
    (el.querySelector('.tourb') as HTMLButtonElement).onclick = () => { close(); this.act('tour'); };
    (el.querySelector('.aboutb') as HTMLButtonElement).onclick = () => { close(); this.toggleDrawer('about'); };
  }

  // ---- picking & inspect ---------------------------------------------------
  private bindPicking() {
    const cv = this.engine.canvas;
    cv.addEventListener('pointerdown', (e) => (this.downAt = [e.clientX, e.clientY]));
    cv.addEventListener('pointerup', (e) => {
      if (!this.downAt || Math.hypot(e.clientX - this.downAt[0], e.clientY - this.downAt[1]) > 5) return;
      if (this.engine.ambient) return this.setAmbient(false);
      const r = cv.getBoundingClientRect();
      this.ray.setFromCamera(new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1), this.engine.camera);
      const p = this.pickPoi(e.clientX - r.left, e.clientY - r.top, r.width, r.height);
      if (p) return this.select({ kind: 'poi', poi: p, name: getLang() === 'el' ? p.el : p.en });
      const v = this.fleet.pick(this.ray);
      if (v) return this.select({ kind: v.kind, id: v.id, shown: v, entity: v.entity });
      const h = this.hazards.pick(this.ray);
      if (h) return this.select({ kind: h.kind, id: h.id, entity: h });
      const lm = this.ray.intersectObjects(this.extra, true).find((x) => x.object.userData.inspect);
      if (lm) {
        const pt = lm.point, cur = this.engine.getView();
        this.engine.flyTo({ target: [pt.x, pt.y, pt.z], dist: Math.min(cur.dist, 520), polar: 1.0, azimuth: cur.azimuth }, 2200, true);
        return this.select({ kind: 'landmark', name: lm.object.userData.inspect.name });
      }
      this.select(null);
    });
  }

  /** round icons are picked on screen, within their drawn radius */
  private pickPoi(px: number, py: number, w: number, h: number): Poi | null {
    const v = new THREE.Vector3();
    let best: Poi | null = null, bd = 14;
    for (const [k, list] of Object.entries(this.more.pois.byKind)) {
      if (!this.layerOn[`pois_${k}`]) continue;
      for (const p of list) {
        v.set(p.x, p.y * 1.6 + (k === 'metro' || k === 'tram' ? 26 : 18), p.z);
        v.project(this.engine.camera);
        if (v.z > 1) continue;
        const d = Math.hypot(((v.x + 1) / 2) * w - px, ((1 - v.y) / 2) * h - py);
        if (d < bd) { bd = d; best = p; }
      }
    }
    return best;
  }

  select(s: Selection | null) {
    this.selection = s;
    if (!s) { this.card.hidden = true; this.following = null; return; }
    this.card.hidden = false;
    this.renderCard();
    if (s.entity && s.kind === 'fire') {
      const x = toX(s.entity.lon), z = toZ(s.entity.lat);
      if (Math.hypot(x, z) < 60000) this.engine.flyTo({ target: [x, 0, z], dist: Math.max(4000, Math.hypot(x, z) * 0.8), polar: 0.9, azimuth: this.engine.getView().azimuth });
    }
  }

  follow(id: string | null, view?: Partial<import('../engine/scene.ts').View>) {
    this.following = id;
    const v = id ? this.fleet.shown.get(id) : null;
    if (v && view) this.engine.flyTo({ ...this.engine.getView(), target: v.pos.toArray() as [number, number, number], ...view }, 2200);
    else if (v) {
      const cur = this.engine.getView(), air = v.kind === 'aircraft';
      this.engine.flyTo({ target: v.pos.toArray() as [number, number, number], dist: air ? 1500 : 320, polar: air ? 1.25 : 1.0, azimuth: air ? ((25 - v.heading) * Math.PI) / 180 : cur.azimuth }, 1800);
    }
    this.renderCard();
  }

  private renderCard() {
    const s = this.selection!;
    const l = getLang();
    let kind = t('landmarkK'), title = s.name ?? '', rows: [string, string][] = [], note = '', canFollow = false, dot = '';
    const live = s.id ? this.fleet.shown.get(s.id) : undefined;
    const props = live?.props ?? s.entity?.props ?? {};
    const e = s.entity;
    const fmtT = (ms: number) => new Date(ms).toLocaleTimeString(l === 'el' ? 'el-GR' : 'en-GB', { timeZone: 'Europe/Athens', hour: '2-digit', minute: '2-digit' });
    switch (s.kind) {
      case 'poi': {
        const p = s.poi!, spec = POI_KINDS[p.k];
        kind = pick(spec.label); dot = spec.color;
        if (p.lines) rows.push([l === 'el' ? 'Γραμμές' : 'Lines', p.lines.join(' · ')]);
        note = p.k === 'metro' || p.k === 'tram' ? 'STASY GTFS' : '© OpenStreetMap contributors';
        break;
      }
      case 'aircraft':
        kind = t('aircraftK'); title = String(props.callsign || e?.label || '');
        rows = [[t('altitude'), props.altFt === 'ground' ? 'ground' : `${Math.round(Number(props.altFt)).toLocaleString()} ft`], [t('speed'), `${Math.round(Number(props.speedKt ?? 0))} kt`],
          [t('heading'), `${Math.round(live?.heading ?? e?.heading ?? 0)}°`], [t('type'), String(props.type ?? '–')], [t('reg'), String(props.reg ?? '–')]];
        if (Number(props.vsFpm)) rows.push(['V/S', `${Number(props.vsFpm) > 0 ? '+' : ''}${props.vsFpm} ft/min`]);
        note = `${t('observed')} · adsb.lol`; canFollow = true; break;
      case 'bus': case 'trolley':
        kind = t(s.kind === 'bus' ? 'busK' : 'trolleyK'); title = `${String(props.line)}`;
        rows = [[t('route'), String(props.route ?? '')], [t('vehicle'), String(props.vehicle ?? '')]];
        if (e) rows.push([t('observed'), `${ago(Date.now() - e.t)} ${t('ago')}`]);
        note = `${t('observed')} · OASA telematics`; canFollow = true; break;
      case 'metro': case 'tram':
        kind = t(s.kind === 'metro' ? 'metroK' : 'tramK'); title = String(props.line); dot = lineColour(String(props.line));
        rows = [[t('towards'), titleCase(String(props.towards))], [t('nextStop'), titleCase(String(props.next))], [t('status'), `${props.status === 'at station' ? (l === 'el' ? 'σε στάση' : 'at station') : l === 'el' ? 'κινείται' : 'moving'}${props.underground ? ` · ${t('underground')}` : ''}`]];
        note = t('scheduledNote'); canFollow = true; break;
      case 'fire':
        kind = t('fireK'); title = l === 'el' ? 'Θερμική ανίχνευση' : 'Thermal detection';
        rows = [[t('power'), `${Number(props.frpMW).toFixed(1)} MW`], [t('confidence'), String(props.confidence)], [t('time'), e ? `${fmtT(e.t)} UTC±` : ''], ['Sat', `${props.satellite} ${props.instrument}`]];
        note = `${t('source')} · NASA FIRMS`; break;
    }
    const following = this.following && this.following === s.id;
    this.card.innerHTML = `<header><span class="kind">${esc(kind)}</span><button class="x" aria-label="${t('close')}">×</button></header>
      <h2>${dot ? `<i class="dot" style="background:${dot}"></i>` : ''}${esc(title)}</h2>
      ${rows.length ? `<dl>${rows.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('')}</dl>` : ''}
      ${canFollow ? `<div class="actions"><button class="primary follow">${following ? t('stopFollow') : t('follow')}</button></div>` : ''}
      ${note ? `<p class="note">${esc(note)}</p>` : ''}`;
    this.card.querySelector('.x')!.addEventListener('click', () => this.select(null));
    this.card.querySelector('.follow')?.addEventListener('click', () => this.follow(following ? null : s.id!));
  }

  /** Per-frame: labels, follow camera. */
  tick() {
    const c = this.engine.canvas;
    if (this.layerOn.labels) this.labels.tick(this.engine.camera, c.clientWidth, c.clientHeight);
    if (this.following) {
      const v = this.fleet.shown.get(this.following);
      if (!v) { this.following = null; return; }
      const tg = this.engine.controls.target, d = v.pos.clone().sub(tg);
      tg.add(d);
      this.engine.camera.position.add(d);
    }
  }
}

const fmtH = (h: number) => `${String(Math.floor(h)).padStart(2, '0')}:${String(Math.floor((h % 1) * 60)).padStart(2, '0')}`;
const lineColour = (id: string) => ({ M1: '#00a651', M2: '#e2231a', M3: '#0072bc' } as Record<string, string>)[id] ?? '#f39200';
const titleCase = (s: string) => s.toLocaleLowerCase('el').replace(/(^|[\s-])(\p{L})/gu, (m) => m.toLocaleUpperCase('el'));
export function ago(ms: number) {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return `${s} s`;
  if (s < 3600) return `${Math.round(s / 60)} min`;
  return `${Math.round(s / 3600)} h`;
}
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
