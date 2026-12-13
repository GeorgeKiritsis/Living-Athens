import { defineAdapter, requireProxy, type Entity } from './types.ts';

export default defineAdapter({
  id: 'fires',
  label: { en: 'Active fires (Attica)', el: 'Ενεργές πυρκαγιές (Αττική)' },
  pollMs: 15 * 60e3,
  basis: 'live',
  needsProxy: true,
  attribution: [{ name: 'NASA FIRMS (VIIRS)', url: 'https://firms.modaps.eosdis.nasa.gov/', licence: 'NASA open data' }],
  async fetch(ctx) {
    const base = requireProxy(ctx);
    // ask first, so a missing key is a quiet "offline" rather than a failed request
    const health = await (await ctx.get(`${base}/health`)).json();
    if (!health.firms) throw new Error('FIRMS_MAP_KEY not configured on the proxy');
    const csv = await (await ctx.get(`${base}/firms?days=2`)).text();
    const [head, ...rows] = csv.trim().split('\n');
    if (!head?.startsWith('latitude')) throw new Error(`FIRMS: ${head?.slice(0, 80)}`);
    const cols = head.split(',');
    const entities: Entity[] = rows.filter(Boolean).map((line, i) => {
      const v = Object.fromEntries(line.split(',').map((x, j) => [cols[j], x]));
      const t = Date.parse(`${v.acq_date}T${v.acq_time.padStart(4, '0').replace(/(\d\d)(\d\d)/, '$1:$2')}:00Z`);
      return {
        id: `fire-${v.latitude}-${v.longitude}-${v.acq_date}-${v.acq_time}-${i}`, kind: 'fire', label: `Fire hotspot (${v.confidence})`,
        lat: +v.latitude, lon: +v.longitude, t,
        props: { frpMW: +v.frp, confidence: v.confidence, satellite: v.satellite, instrument: v.instrument, daynight: v.daynight, brightnessK: +(v.bright_ti4 ?? v.brightness) },
      };
    });
    return { entities };
  },
});
