/** Places metro and tram trains along their track from the STASY timetable (no live positions exist). */
import { athensClock } from '../adapters/athens-time.ts';

export interface Pattern { stops: string[]; s: number[]; path: number[]; tunnel: number[] }
export interface Service { p: number; start: number[]; arr: number[]; dwell: number[] }
export interface Line { id: string; colour: string; kind: 'subway' | 'tram'; patterns: Pattern[]; services: Record<string, Service[]> }
export interface MetroData { days: Record<string, string>; lines: Line[] }

export interface Train {
  id: string; line: Line; pattern: Pattern; patternIdx: number;
  /** distance along the pattern's path, metres */
  s: number;
  /** stop index it is at or just left */
  stop: number;
  dwelling: boolean;
}

/** All trains running at `ms`, including after-midnight trips from the previous service day. */
export function trainsAt(data: MetroData, ms: number): Train[] {
  const { secs, day, prev } = athensClock(ms);
  const out: Train[] = [];
  for (const line of data.lines) {
    for (const [dayKey, t] of [[day, secs], [prev, secs + 86400]] as const) {
      for (const svc of line.services[dayKey] ?? []) {
        const pat = line.patterns[svc.p];
        const last = svc.arr.length - 1, total = svc.arr[last];
        for (let i = 0; i < svc.start.length; i++) {
          const dt = t - svc.start[i];
          if (dt < 0 || dt > total) continue;
          // find the leg: dwell at stop k until arr[k]+dwell[k], then travel to k+1
          let k = 0;
          while (k < last && svc.arr[k + 1] <= dt) k++;
          const leave = svc.arr[k] + svc.dwell[k];
          let s: number, dwelling = false;
          if (k === last || dt <= leave) { s = pat.s[k]; dwelling = true; }
          else {
            const f = (dt - leave) / Math.max(1, svc.arr[k + 1] - leave);
            // ease in and out between stations, as trains do
            const e = f * f * (3 - 2 * f);
            s = pat.s[k] + (pat.s[k + 1] - pat.s[k]) * e;
          }
          out.push({ id: `${line.id}-${dayKey}-${svc.p}-${svc.start[i]}`, line, pattern: pat, patternIdx: svc.p, s, stop: k, dwelling });
        }
      }
    }
  }
  return out;
}

/** Point and heading along a flat [x,z,y,...] polyline at arc length s (cumulative lengths cached on the pattern). */
export function pointAt(p: Pattern & { _cum?: Float64Array }, s: number) {
  const P = p.path, n = P.length / 3;
  if (!p._cum) {
    const c = new Float64Array(n);
    for (let i = 1; i < n; i++) c[i] = c[i - 1] + Math.hypot(P[i * 3] - P[(i - 1) * 3], P[i * 3 + 1] - P[(i - 1) * 3 + 1]);
    p._cum = c;
  }
  const c = p._cum;
  let lo = 0, hi = n - 1;
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (c[m] <= s) lo = m; else hi = m; }
  const L = c[hi] - c[lo] || 1, f = Math.min(1, Math.max(0, (s - c[lo]) / L));
  const x0 = P[lo * 3], z0 = P[lo * 3 + 1], y0 = P[lo * 3 + 2], x1 = P[hi * 3], z1 = P[hi * 3 + 1], y1 = P[hi * 3 + 2];
  return { x: x0 + (x1 - x0) * f, z: z0 + (z1 - z0) * f, y: y0 + (y1 - y0) * f, dx: x1 - x0, dz: z1 - z0, tunnel: (p.tunnel[lo] && p.tunnel[hi]) === 1 };
}
