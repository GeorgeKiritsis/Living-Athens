/** Common shape for every live (or scheduled) data source. Adding a source = one file here + one line in registry.ts. */

export type EntityKind = 'aircraft' | 'bus' | 'trolley' | 'metro' | 'tram' | 'quake' | 'fire';

export interface Entity {
  id: string;
  kind: EntityKind;
  label: string;
  lat: number;
  lon: number;
  /** metres above sea level */
  alt?: number;
  /** degrees clockwise from north */
  heading?: number;
  /** metres per second */
  speed?: number;
  /** epoch ms of the observation */
  t: number;
  props: Record<string, string | number | boolean | null | undefined>;
}

export interface Normalized {
  entities?: Entity[];
  /** scalar readings, e.g. weather */
  env?: Record<string, number | string>;
  /** raster overlays, e.g. radar */
  raster?: { id: string; url: string; bbox: [number, number, number, number]; time: number }[];
}

export interface AdapterContext {
  /** Cloudflare Worker base URL, or undefined if not configured */
  proxy?: string;
  /** fetch with a timeout; throws on non-2xx */
  get(url: string, init?: RequestInit & { timeoutMs?: number }): Promise<Response>;
  /** baked asset (public/data/<name>), already gunzipped */
  data(name: string): Promise<ArrayBuffer>;
}

export interface Adapter {
  id: string;
  label: { en: string; el: string };
  pollMs: number;
  /** 'scheduled' sources simulate from a timetable rather than observing */
  basis: 'live' | 'scheduled';
  needsProxy?: boolean;
  attribution: { name: string; url: string; licence: string }[];
  fetch(ctx: AdapterContext): Promise<Normalized>;
}

export const defineAdapter = (a: Adapter) => a;

export async function getWithTimeout(url: string, init: RequestInit & { timeoutMs?: number } = {}) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(new Error(`timeout after ${init.timeoutMs ?? 15000} ms`)), init.timeoutMs ?? 15000);
  try {
    const r = await fetch(url, { ...init, signal: ctl.signal });
    if (!r.ok) throw new Error(`${new URL(url).host}: HTTP ${r.status}`);
    return r;
  } finally {
    clearTimeout(timer);
  }
}

export function requireProxy(ctx: AdapterContext): string {
  if (!ctx.proxy) throw new Error('proxy not configured (set VITE_PROXY_URL)');
  return ctx.proxy.replace(/\/$/, '');
}
