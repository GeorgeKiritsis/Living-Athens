import { defineAdapter, requireProxy, type Entity } from './types.ts';

const FT = 0.3048, KT = 0.514444;

export default defineAdapter({
  id: 'aircraft',
  label: { en: 'Aircraft', el: 'Αεροσκάφη' },
  pollMs: 10e3,
  basis: 'live',
  needsProxy: true,
  attribution: [{ name: 'adsb.lol', url: 'https://adsb.lol/', licence: 'ODbL 1.0' }],
  async fetch(ctx) {
    // 25 nm around the centre catches approaches into Athens International (LGAV) over the city
    const j = await (await ctx.get(`${requireProxy(ctx)}/adsb/37.975/23.735/25`)).json();
    const now = Date.now();
    const entities: Entity[] = (j.ac ?? j.aircraft ?? [])
      .filter((a: any) => typeof a.lat === 'number' && typeof a.lon === 'number')
      .map((a: any) => {
        const ground = a.alt_baro === 'ground';
        const altFt = ground ? 0 : (a.alt_geom ?? a.alt_baro ?? 0);
        return {
          id: `ac-${a.hex}`, kind: 'aircraft', label: (a.flight ?? '').trim() || a.r || a.hex,
          lat: a.lat, lon: a.lon, alt: altFt * FT, heading: a.track ?? a.true_heading ?? 0, speed: (a.gs ?? 0) * KT,
          t: now - (a.seen_pos ?? a.seen ?? 0) * 1000,
          props: { callsign: (a.flight ?? '').trim(), reg: a.r, type: a.t, altFt: ground ? 'ground' : altFt, speedKt: a.gs, vsFpm: a.baro_rate ?? a.geom_rate, squawk: a.squawk, category: a.category },
        } satisfies Entity;
      });
    return { entities };
  },
});
