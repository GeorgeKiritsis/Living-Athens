import type { Entity } from '../adapters/types.ts';
import { fetchJson } from '../engine/pack.ts';
import { t } from './i18n.ts';

/** Small map of Greece: earthquakes (last 24 h) pulse at their epicentres, fires glow, Athens is marked. */
export class Inset {
  el: HTMLElement;
  private cv: HTMLCanvasElement;
  private g: CanvasRenderingContext2D;
  private rings: number[][] = [];
  private bbox = [19, 34, 30, 42];
  quakes: Entity[] = [];
  fires: Entity[] = [];
  onPick: (e: Entity) => void = () => {};

  constructor(parent: HTMLElement) {
    this.el = document.createElement('section');
    this.el.className = 'inset panel';
    this.el.innerHTML = `<header><span class="inset-title"></span><span class="inset-count"></span></header><canvas></canvas><ol class="inset-list"></ol>`;
    parent.appendChild(this.el);
    this.cv = this.el.querySelector('canvas')!;
    this.g = this.cv.getContext('2d')!;
    fetchJson<{ bbox: number[]; rings: number[][] }>('inset.json.gz').then((d) => { this.rings = d.rings; this.bbox = d.bbox; }).catch(() => {});
    this.cv.addEventListener('click', (ev) => {
      const r = this.cv.getBoundingClientRect(), x = ev.clientX - r.left, y = ev.clientY - r.top;
      let best: Entity | null = null, bd = 14;
      for (const q of [...this.quakes, ...this.fires]) {
        const [px, py] = this.xy(q.lon, q.lat, r.width, r.height), d = Math.hypot(px - x, py - y);
        if (d < bd) { bd = d; best = q; }
      }
      if (best) this.onPick(best);
    });
  }

  private xy(lon: number, lat: number, w: number, h: number) {
    const [w0, s0, e0, n0] = this.bbox;
    // equirectangular, squeezed by cos(lat) so Greece keeps its shape
    const k = Math.cos((38 * Math.PI) / 180), sx = w / ((e0 - w0) * k), sy = h / (n0 - s0), sc = Math.min(sx, sy);
    const ox = (w - (e0 - w0) * k * sc) / 2, oy = (h - (n0 - s0) * sc) / 2;
    return [ox + (lon - w0) * k * sc, oy + (n0 - lat) * sc];
  }

  setData(quakes: Entity[], fires: Entity[]) {
    this.quakes = quakes;
    this.fires = fires;
    this.relabel();
  }

  relabel() {
    this.el.querySelector('.inset-title')!.textContent = t('quakes24');
    this.el.querySelector('.inset-count')!.textContent = String(this.quakes.length);
    const list = this.el.querySelector('.inset-list')!;
    list.innerHTML = '';
    const top = [...this.quakes].sort((a, b) => Number(b.props.mag) - Number(a.props.mag)).slice(0, 3);
    if (!top.length) list.innerHTML = `<li class="muted">${t('noQuakes')}</li>`;
    for (const q of top) {
      const li = document.createElement('li');
      const mins = Math.round((Date.now() - q.t) / 60000);
      li.innerHTML = `<b>M${Number(q.props.mag).toFixed(1)}</b> <span></span><em>${mins < 60 ? `${mins}′` : `${Math.round(mins / 60)} h`}</em>`;
      li.querySelector('span')!.textContent = String(q.props.region ?? '');
      li.onclick = () => this.onPick(q);
      list.appendChild(li);
    }
  }

  draw() {
    const dpr = Math.min(2, devicePixelRatio), w = this.cv.clientWidth, h = this.cv.clientHeight;
    if (!w) return;
    if (this.cv.width !== Math.round(w * dpr)) { this.cv.width = Math.round(w * dpr); this.cv.height = Math.round(h * dpr); }
    const g = this.g;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, w, h);
    g.fillStyle = 'rgba(46, 120, 130, 0.35)';
    g.fillRect(0, 0, w, h);
    g.fillStyle = '#d9d2c2';
    for (const r of this.rings) {
      g.beginPath();
      for (let i = 0; i < r.length; i += 2) {
        const [x, y] = this.xy(r[i], r[i + 1], w, h);
        if (i) g.lineTo(x, y); else g.moveTo(x, y);
      }
      g.fill();
    }
    const now = performance.now() / 1000;
    for (const q of this.quakes) {
      const [x, y] = this.xy(q.lon, q.lat, w, h), mag = Number(q.props.mag ?? 1);
      const age = (Date.now() - q.t) / 3600e3, fresh = Math.max(0.25, 1 - age / 24);
      const ph = (now * 0.5 + (q.t % 1000) / 1000) % 1;
      g.strokeStyle = `rgba(230, 70, 50, ${(1 - ph) * fresh})`;
      g.lineWidth = 1.2;
      g.beginPath(); g.arc(x, y, 2 + mag * mag * 0.9 * ph, 0, Math.PI * 2); g.stroke();
      g.fillStyle = `rgba(220, 60, 40, ${0.5 + fresh * 0.5})`;
      g.beginPath(); g.arc(x, y, 1 + mag * 0.7, 0, Math.PI * 2); g.fill();
    }
    for (const f of this.fires) {
      const [x, y] = this.xy(f.lon, f.lat, w, h);
      g.fillStyle = `rgba(255, 140, 20, ${0.7 + Math.sin(now * 6 + x) * 0.3})`;
      g.beginPath(); g.arc(x, y, 2.5, 0, Math.PI * 2); g.fill();
    }
    const [ax, ay] = this.xy(23.735, 37.975, w, h);
    g.strokeStyle = '#12161c'; g.lineWidth = 2;
    g.fillStyle = '#f0d98a';
    g.beginPath(); g.arc(ax, ay, 3.5, 0, Math.PI * 2); g.fill(); g.stroke();
  }
}
