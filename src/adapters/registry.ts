import type { Adapter, AdapterContext, Normalized } from './types.ts';
import weather from './weather.ts';
import radar from './radar.ts';
import quakes from './quakes.ts';
import metro from './metro.ts';
import aircraft from './aircraft.ts';
import buses from './buses.ts';
import fires from './fires.ts';

/** Every data source. Order is the order in the layer panel. */
export const ADAPTERS: Adapter[] = [aircraft, metro, buses, weather, radar, quakes, fires];

export type Status = 'loading' | 'live' | 'scheduled' | 'offline' | 'paused';

export interface SourceState {
  adapter: Adapter;
  status: Status;
  enabled: boolean;
  lastOk?: number;
  error?: string;
  data?: Normalized;
  failures: number;
}

/** Polls each enabled adapter on its own interval, with backoff; a failing source only marks itself offline. */
export class Registry {
  states = new Map<string, SourceState>();
  private timers = new Map<string, ReturnType<typeof setTimeout>>();
  private listeners = new Set<(s: SourceState) => void>();

  constructor(private ctx: AdapterContext, adapters = ADAPTERS) {
    for (const a of adapters) this.states.set(a.id, { adapter: a, status: 'loading', enabled: true, failures: 0 });
  }

  on(f: (s: SourceState) => void) { this.listeners.add(f); return () => this.listeners.delete(f); }
  private emit(s: SourceState) { for (const f of this.listeners) { try { f(s); } catch (e) { console.warn(e); } } }

  start() { for (const id of this.states.keys()) this.poll(id); }

  setEnabled(id: string, on: boolean) {
    const s = this.states.get(id)!;
    s.enabled = on;
    clearTimeout(this.timers.get(id));
    if (on) this.poll(id);
    else { s.status = 'paused'; this.emit(s); }
  }

  async poll(id: string) {
    const s = this.states.get(id)!;
    if (!s.enabled) return;
    const a = s.adapter;
    try {
      if (a.needsProxy && !this.ctx.proxy) throw new Error('needs the proxy Worker (VITE_PROXY_URL not set)');
      s.data = await a.fetch(this.ctx);
      s.status = a.basis === 'scheduled' ? 'scheduled' : 'live';
      s.lastOk = Date.now();
      s.error = undefined;
      s.failures = 0;
    } catch (e) {
      s.failures++;
      s.status = 'offline';
      s.error = e instanceof Error ? e.message : String(e);
      console.info(`[${id}] offline: ${s.error}`);
    }
    this.emit(s);
    // retry failures with backoff (30 s, 60 s, ... up to 10 min); sources that can never work stop retrying
    const permanent = a.needsProxy && !this.ctx.proxy;
    if (permanent) return;
    const wait = s.failures ? Math.min(600e3, 15e3 * 2 ** s.failures) : a.pollMs;
    this.timers.set(id, setTimeout(() => this.poll(id), wait));
  }
}
