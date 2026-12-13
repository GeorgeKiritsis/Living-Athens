import { defineAdapter, type Entity } from './types.ts';
import { trainsAt, pointAt, type MetroData } from '../live/metro-sim.ts';
import { toLat, toLon } from '../engine/geo.ts';

let cache: MetroData | null = null;
export async function metroData(ctx: { data(name: string): Promise<ArrayBuffer> }) {
  return (cache ??= JSON.parse(new TextDecoder().decode(await ctx.data('metro.json.gz'))) as MetroData);
}

export default defineAdapter({
  id: 'metro',
  label: { en: 'Metro & tram', el: 'Μετρό & τραμ' },
  pollMs: 30e3,
  basis: 'scheduled',
  attribution: [
    { name: 'STASY timetable via data.gov.gr', url: 'https://data.gov.gr/', licence: 'CC BY 4.0' },
    { name: 'Track geometry © OpenStreetMap contributors', url: 'https://www.openstreetmap.org/copyright', licence: 'ODbL 1.0' },
  ],
  async fetch(ctx) {
    const data = await metroData(ctx);
    const now = Date.now();
    const entities: Entity[] = trainsAt(data, now).map((t) => {
      const p = pointAt(t.pattern, t.s);
      return {
        id: t.id, kind: t.line.kind === 'tram' ? 'tram' : 'metro', label: t.line.id, lat: toLat(p.z), lon: toLon(p.x), t: now,
        props: { line: t.line.id, towards: t.pattern.stops.at(-1), next: t.pattern.stops[Math.min(t.stop + (t.dwelling ? 0 : 1), t.pattern.stops.length - 1)], underground: p.tunnel },
      };
    });
    return { entities, env: { serviceDay: data.days.weekday } };
  },
});
