import { defineAdapter, requireProxy, type AdapterContext, type Entity } from './types.ts';
import { parseAthens } from './athens-time.ts';

/** Lines through the centre (OASA LineCode → public line number). Trolleys are the 1–20 numbers. */
export const LINES: Record<number, string> = {
  938: '040', 819: '049', 1376: '060', 975: '230', 799: '224', 959: '550', 1421: 'Α2', 1422: 'Α3', 1025: 'Χ95',
  816: '035', 1375: '022', 750: '024', 817: '025', 818: '026', 1556: '054',
  1069: '1', 1070: '2', 1068: '3', 1072: '5', 1073: '6', 1079: '11', 1074: '15',
};
const isTrolley = (id: string) => /^\d{1,2}$/.test(id);

interface Route { code: number; line: string; descr: string }
let routes: Route[] | null = null;

async function getRoutes(ctx: AdapterContext): Promise<Route[]> {
  if (routes) return routes;
  const base = requireProxy(ctx);
  const all = await Promise.all(Object.entries(LINES).map(async ([lc, line]) => {
    const j = await (await ctx.get(`${base}/oasa?act=webGetRoutes&p1=${lc}`)).json();
    return (j ?? []).map((r: any) => ({ code: +r.RouteCode, line, descr: r.RouteDescrEng || r.RouteDescr }));
  }));
  return (routes = all.flat());
}

/** Route polyline for snapping buses to their street (cached by the Worker for a day). */
export async function routeShape(ctx: AdapterContext, code: number): Promise<[number, number][]> {
  const j = await (await ctx.get(`${requireProxy(ctx)}/oasa?act=webRouteDetails&p1=${code}`)).json();
  return (j ?? []).sort((a: any, b: any) => a.routed_order - b.routed_order).map((p: any) => [+p.routed_y, +p.routed_x]);
}

export default defineAdapter({
  id: 'buses',
  label: { en: 'Buses & trolleys', el: 'Λεωφορεία & τρόλεϊ' },
  pollMs: 20e3,
  basis: 'live',
  needsProxy: true,
  attribution: [{ name: 'OASA telematics', url: 'https://telematics.oasa.gr/', licence: 'OASA open data' }],
  async fetch(ctx) {
    const rs = await getRoutes(ctx);
    const byCode = new Map(rs.map((r) => [r.code, r]));
    // one Worker call fans out to every route (each cached at the edge for 15 s)
    const j = await (await ctx.get(`${requireProxy(ctx)}/oasa/locations?routes=${rs.map((r) => r.code).join(',')}`, { timeoutMs: 25000 })).json();
    const entities: Entity[] = [];
    for (const v of j as any[]) {
      const r = byCode.get(+v.ROUTE_CODE);
      if (!r) continue;
      entities.push({
        id: `bus-${v.VEH_NO}`, kind: isTrolley(r.line) ? 'trolley' : 'bus', label: r.line,
        lat: +v.CS_LAT, lon: +v.CS_LNG, heading: +v.VEH_HEADING, t: parseAthens(v.CS_DATE),
        props: { line: r.line, route: r.descr, routeCode: r.code, vehicle: v.VEH_NO },
      });
    }
    return { entities };
  },
});
