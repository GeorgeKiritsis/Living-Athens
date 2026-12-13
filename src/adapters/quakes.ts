import { defineAdapter, type Entity } from './types.ts';

// Greece and surrounding seas
const BOX = { minlat: 34, maxlat: 42, minlon: 19, maxlon: 30 };

export default defineAdapter({
  id: 'quakes',
  label: { en: 'Earthquakes (24 h)', el: 'Σεισμοί (24 ώρες)' },
  pollMs: 2 * 60e3,
  basis: 'live',
  attribution: [
    { name: 'EMSC', url: 'https://www.seismicportal.eu/', licence: 'CC BY 4.0' },
    { name: 'NOA Geodynamic Institute', url: 'https://bbnet.gein.noa.gr/', licence: 'Credit NOA-GI' },
  ],
  async fetch(ctx) {
    const since = new Date(Date.now() - 24 * 3600e3).toISOString().slice(0, 19);
    try {
      const q = new URLSearchParams({ format: 'json', start: since, limit: '400', ...Object.fromEntries(Object.entries(BOX).map(([k, v]) => [k, String(v)])) });
      const j = await (await ctx.get(`https://www.seismicportal.eu/fdsnws/event/1/query?${q}`)).json();
      const entities: Entity[] = j.features.map((f: any) => ({
        id: `q-${f.id}`, kind: 'quake', label: `M${f.properties.mag.toFixed(1)} ${title(f.properties.flynn_region)}`,
        lon: f.geometry.coordinates[0], lat: f.geometry.coordinates[1], t: Date.parse(f.properties.time),
        props: { mag: f.properties.mag, magtype: f.properties.magtype, depthKm: f.properties.depth, region: title(f.properties.flynn_region), source: 'EMSC' },
      }));
      return { entities };
    } catch (e) {
      // NOA's FDSN service is the Greek fallback (pipe-separated text, needs a start time)
      const q = new URLSearchParams({ format: 'text', starttime: since, minlatitude: String(BOX.minlat), maxlatitude: String(BOX.maxlat), minlongitude: String(BOX.minlon), maxlongitude: String(BOX.maxlon) });
      const txt = await (await ctx.get(`https://eida.gein.noa.gr/fdsnws/event/1/query?${q}`)).text();
      const entities: Entity[] = txt.split('\n').filter((l) => l && !l.startsWith('#')).map((l) => {
        const c = l.split('|');
        return { id: `q-${c[0]}`, kind: 'quake', label: `M${(+c[10]).toFixed(1)} ${title(c[12] ?? '')}`, lat: +c[2], lon: +c[3], t: Date.parse(c[1] + 'Z'),
          props: { mag: +c[10], magtype: c[9], depthKm: +c[4], region: title(c[12] ?? ''), source: 'NOA' } } as Entity;
      });
      return { entities };
    }
  },
});

const title = (s: string) => s.toLowerCase().replace(/\b\w/g, (m) => m.toUpperCase());
