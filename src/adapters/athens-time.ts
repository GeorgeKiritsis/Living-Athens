/** Wall-clock helpers for Europe/Athens (feeds report local time without an offset). */
const fmt = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Athens', hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', weekday: 'short' });

export function athensParts(ms: number) {
  const p = Object.fromEntries(fmt.formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
  return { y: +p.year, mo: +p.month, d: +p.day, h: +p.hour, mi: +p.minute, s: +p.second, weekday: p.weekday as string };
}

/** Offset of Athens from UTC in ms at a given instant (+2 h winter, +3 h summer). */
export function athensOffset(ms: number) {
  const p = athensParts(ms);
  return Date.UTC(p.y, p.mo - 1, p.d, p.h, p.mi, p.s) - Math.floor(ms / 1000) * 1000;
}

/** Parse "2026-12-13 18:03:57.000" as Athens local time. */
export function parseAthens(s: string) {
  const naive = Date.parse(s.replace(' ', 'T').replace(/\.\d+$/, '') + 'Z');
  return naive - athensOffset(naive);
}

/** Seconds since local midnight, and the GTFS day type. */
export function athensClock(ms: number) {
  const p = athensParts(ms);
  const day = p.weekday === 'Sat' ? 'saturday' : p.weekday === 'Sun' ? 'sunday' : 'weekday';
  const prev = p.weekday === 'Sun' ? 'saturday' : p.weekday === 'Mon' ? 'sunday' : 'weekday';
  return { secs: p.h * 3600 + p.mi * 60 + p.s + (ms % 1000) / 1000, day, prev } as const;
}
