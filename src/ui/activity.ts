import type { Registry, SourceState } from '../adapters/registry.ts';
import type { Fleet } from '../live/fleet.ts';
import { getLang, pick } from './i18n.ts';

/**
 * Bottom-left activity panel, after Living DC's status line: what is moving right now and how many sources are
 * live, with a short feed of the latest updates above it (newest first, fading as they age).
 */
interface Item { t: number; text: { en: string; el: string }; tone: 'live' | 'scheduled' | 'offline' }

export class Activity {
  el: HTMLElement;
  private feed: Item[] = [];
  private lastStatus = new Map<string, string>();

  constructor(root: HTMLElement, private registry: Registry, private fleet: Fleet) {
    this.el = document.createElement('section');
    this.el.className = 'activity';
    this.el.setAttribute('aria-live', 'polite');
    root.appendChild(this.el);
    registry.on((s) => this.onUpdate(s));
  }

  private onUpdate(s: SourceState) {
    const id = s.adapter.id, prev = this.lastStatus.get(id);
    this.lastStatus.set(id, s.status);
    const name = s.adapter.label;
    const n = s.data?.entities?.length ?? 0;
    let text: Item['text'] | null = null;
    if (s.status === 'offline') {
      if (prev !== 'offline') text = { en: `${name.en} offline`, el: `${name.el}: εκτός σύνδεσης` };
    } else if (id === 'aircraft') text = { en: `${n} aircraft positions updated`, el: `Ενημέρωση ${n} αεροσκαφών` };
    else if (id === 'buses') text = { en: `${n} buses & trolleys reported in`, el: `${n} λεωφορεία & τρόλεϊ ανέφεραν θέση` };
    else if (id === 'metro') text = { en: `${n} trains on the timetable`, el: `${n} συρμοί σύμφωνα με το πρόγραμμα` };
    else if (id === 'weather' && s.data?.env) text = { en: `Weather: ${Math.round(Number(s.data.env.tempC))} °C, ${Math.round(Number(s.data.env.cloud) * 100)}% cloud`, el: `Καιρός: ${Math.round(Number(s.data.env.tempC))} °C, νέφωση ${Math.round(Number(s.data.env.cloud) * 100)}%` };
    else if (id === 'radar') text = { en: 'New rain radar frame', el: 'Νέα εικόνα ραντάρ βροχής' };
    else if (id === 'fires') text = n ? { en: `${n} fire hotspots in Attica`, el: `${n} εστίες φωτιάς στην Αττική` } : { en: 'No active fires in Attica', el: 'Καμία ενεργή φωτιά στην Αττική' };
    if (!text) return;
    this.feed.unshift({ t: Date.now(), text, tone: s.status === 'offline' ? 'offline' : s.status === 'scheduled' ? 'scheduled' : 'live' });
    this.feed.length = Math.min(this.feed.length, 12);
    this.render();
  }

  private open = true;

  render() {
    const l = getLang(), now = Date.now();
    const c = this.fleet.counts();
    const moving = Object.values(c).reduce((a, b) => a + b, 0);
    const states = [...this.registry.states.values()];
    const live = states.filter((s) => s.status === 'live').length;
    const sched = states.some((s) => s.status === 'scheduled');
    const line = l === 'el'
      ? `${moving} σε κίνηση · ${live} ζωντανές πηγές${sched ? ' · μετρό με πρόγραμμα' : ''}`
      : `${moving} moving · ${live} sources live${sched ? ' · metro scheduled' : ''}`;
    const age = (t: number) => { const s = Math.round((now - t) / 1000); return s < 60 ? `${s}s` : s < 3600 ? `${Math.round(s / 60)} min` : `${Math.round(s / 3600)} h`; };
    const items = this.feed.slice(0, 6).map((f) => `<li class="${f.tone}"><time>${age(f.t)}</time><span>${f.text[l]}</span></li>`).join('');
    this.el.innerHTML = `<button class="head">${l === 'el' ? 'Δραστηριότητα πόλης' : 'City activity'} <i>${this.open ? '▾' : '▸'}</i></button>
      ${this.open && items ? `<ol>${items}</ol>` : ''}<p class="line"><i class="dot"></i>${line}</p>`;
    (this.el.querySelector('.head') as HTMLButtonElement).onclick = () => { this.open = !this.open; this.render(); };
  }
}
