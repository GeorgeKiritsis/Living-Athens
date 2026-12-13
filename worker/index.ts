/**
 * Living Athens proxy. Pass-through + short edge caching for the few feeds a browser can't call directly
 * (no CORS header, or a secret key). Nothing else: no storage, no state.
 */
export interface Env {
  /** comma-separated list of origins allowed to call the proxy, e.g. "https://athens.example.com" */
  ALLOWED_ORIGINS?: string;
  /** NASA FIRMS MAP_KEY (wrangler secret put FIRMS_MAP_KEY) */
  FIRMS_MAP_KEY?: string;
}

const UA = { 'user-agent': 'LivingAthens-proxy/0.1 (+https://github.com/GeorgeKiritsis/Living-Athens)' };
const OASA = 'https://telematics.oasa.gr/api/';
// OASA actions we pass through, with their edge cache TTL in seconds
const OASA_ACTS: Record<string, number> = { getBusLocation: 15, webGetRoutes: 86400, webRouteDetails: 86400, webGetLines: 86400, webGetStops: 86400 };
// Attica, west,south,east,north
const FIRMS_AREA = '23.3,37.6,24.2,38.4';
const FIRMS_SOURCES = ['VIIRS_SNPP_NRT', 'VIIRS_NOAA20_NRT', 'VIIRS_NOAA21_NRT'];

export default {
  async fetch(req: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const origin = req.headers.get('origin');
    const cors = corsHeaders(origin, env);
    if (origin && !cors) return new Response('origin not allowed', { status: 403 });
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: { ...cors, 'access-control-max-age': '86400' } });
    if (req.method !== 'GET') return new Response('method not allowed', { status: 405, headers: cors ?? {} });

    const url = new URL(req.url);
    try {
      const res = await route(url, env, ctx);
      const out = new Response(res.body, res);
      for (const [k, v] of Object.entries(cors ?? {})) out.headers.set(k, v);
      return out;
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      return new Response(JSON.stringify({ error: msg }), { status: e instanceof HttpError ? e.status : 502, headers: { 'content-type': 'application/json', ...(cors ?? {}) } });
    }
  },
};

class HttpError extends Error { constructor(public status: number, msg: string) { super(msg); } }

async function route(url: URL, env: Env, ctx: ExecutionContext): Promise<Response> {
  const p = url.pathname.replace(/\/+$/, '');
  if (p === '' || p === '/health') return json({ ok: true, firms: !!env.FIRMS_MAP_KEY, routes: ['/adsb/:lat/:lon/:nm', '/oasa?act=&p1=', '/oasa/locations?routes=', '/firms?days='] });

  let m = p.match(/^\/adsb\/(-?\d+(?:\.\d+)?)\/(-?\d+(?:\.\d+)?)\/(\d+(?:\.\d+)?)$/);
  if (m) {
    const [lat, lon, nm] = [+m[1], +m[2], Math.min(50, +m[3])];
    try {
      return await cached(ctx, `https://api.adsb.lol/v2/point/${lat}/${lon}/${nm}`, 8);
    } catch {
      return await cached(ctx, `https://opendata.adsb.fi/api/v2/lat/${lat}/lon/${lon}/dist/${nm}`, 8);
    }
  }

  if (p === '/oasa') {
    const act = url.searchParams.get('act') ?? '', p1 = url.searchParams.get('p1') ?? '';
    if (!(act in OASA_ACTS)) throw new HttpError(400, `act must be one of ${Object.keys(OASA_ACTS).join(', ')}`);
    if (p1 && !/^\d{1,6}$/.test(p1)) throw new HttpError(400, 'p1 must be numeric');
    return cached(ctx, `${OASA}?act=${act}${p1 ? `&p1=${p1}` : ''}`, OASA_ACTS[act]);
  }

  if (p === '/oasa/locations') {
    const codes = (url.searchParams.get('routes') ?? '').split(',').filter((c) => /^\d{1,6}$/.test(c));
    if (!codes.length || codes.length > 80) throw new HttpError(400, 'routes: 1–80 numeric route codes');
    // fan out to OASA, each route cached separately so overlapping requests share the edge cache
    const parts = await Promise.all(codes.map(async (c) => {
      try {
        const r = await cached(ctx, `${OASA}?act=getBusLocation&p1=${c}`, 15);
        const j = await r.json();
        return Array.isArray(j) ? j : [];
      } catch { return []; }
    }));
    return json(parts.flat(), 15);
  }

  if (p === '/firms') {
    if (!env.FIRMS_MAP_KEY) throw new HttpError(503, 'FIRMS_MAP_KEY secret not set');
    const days = Math.max(1, Math.min(3, Number(url.searchParams.get('days') ?? 1) || 1));
    const csvs = await Promise.all(FIRMS_SOURCES.map(async (src) => {
      const r = await cached(ctx, `https://firms.modaps.eosdis.nasa.gov/api/area/csv/${env.FIRMS_MAP_KEY}/${src}/${FIRMS_AREA}/${days}`, 900, `firms:${src}:${days}`);
      return r.text();
    }));
    const head = csvs.find((c) => c.startsWith('latitude'))?.split('\n')[0];
    if (!head) throw new HttpError(502, `FIRMS: ${csvs[0].slice(0, 120)}`);
    const rows = csvs.flatMap((c) => (c.startsWith('latitude') ? c.trim().split('\n').slice(1) : []));
    return new Response([head, ...rows].join('\n') + '\n', { headers: { 'content-type': 'text/csv', 'cache-control': 'public, max-age=900' } });
  }

  throw new HttpError(404, 'not found');
}

/** Fetch through the Cloudflare edge cache. `key` hides secrets (the FIRMS key) from the cache key. */
async function cached(ctx: ExecutionContext, upstream: string, ttl: number, key = upstream): Promise<Response> {
  const cache = (caches as unknown as { default: Cache }).default;
  const cacheKey = new Request(`https://cache.living-athens/${encodeURIComponent(key)}`);
  const hit = await cache.match(cacheKey);
  if (hit) return hit;
  const r = await fetch(upstream, { headers: UA, cf: { cacheTtl: ttl, cacheEverything: true } } as RequestInit);
  if (!r.ok) throw new HttpError(502, `${new URL(upstream).host}: HTTP ${r.status}`);
  const body = await r.arrayBuffer();
  const res = new Response(body, { headers: { 'content-type': r.headers.get('content-type') ?? 'application/json', 'cache-control': `public, max-age=${ttl}` } });
  ctx.waitUntil(cache.put(cacheKey, res.clone()));
  return res;
}

function json(v: unknown, ttl = 0) {
  return new Response(JSON.stringify(v), { headers: { 'content-type': 'application/json', 'cache-control': ttl ? `public, max-age=${ttl}` : 'no-store' } });
}

function corsHeaders(origin: string | null, env: Env): Record<string, string> | null {
  if (!origin) return {};
  const allowed = (env.ALLOWED_ORIGINS ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  const local = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin);
  if (!local && !allowed.includes(origin) && !allowed.includes('*')) return null;
  return { 'access-control-allow-origin': origin, 'access-control-allow-methods': 'GET, OPTIONS', vary: 'origin' };
}
