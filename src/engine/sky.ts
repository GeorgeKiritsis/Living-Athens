/**
 * Sun, moon and sky colours.
 * The ephemeris and the keyframe palette are adapted from Living Boston's web/src/engine/sky.ts (MIT).
 */
import * as THREE from 'three';
import { CENTER } from './geo.ts';

const R = Math.PI / 180;

/** Low-precision solar/lunar ephemeris (better than 0.1° sun, ~0.5° moon). Azimuth from north, clockwise. */
export function sunMoon(ms: number, lat = CENTER.lat, lon = CENTER.lon) {
  const d = ms / 86400000 - 10957.5;
  const g = (357.529 + 0.98560028 * d) * R, q = 280.459 + 0.98564736 * d;
  const L = (q + 1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g)) * R, e = (23.439 - 0.00000036 * d) * R;
  const lst = ((18.697374558 + 24.06570982441908 * d) * 15 + lon) * R;
  const hz = (ra: number, dec: number) => {
    const H = lst - ra, f = lat * R;
    const alt = Math.asin(Math.sin(f) * Math.sin(dec) + Math.cos(f) * Math.cos(dec) * Math.cos(H));
    const az = Math.atan2(-Math.sin(H), Math.tan(dec) * Math.cos(f) - Math.sin(f) * Math.cos(H));
    return { alt: alt / R, az: (((az / R) % 360) + 360) % 360 };
  };
  const eq = (lam: number, b: number) => [
    Math.atan2(Math.sin(lam) * Math.cos(e) - Math.tan(b) * Math.sin(e), Math.cos(lam)),
    Math.asin(Math.sin(b) * Math.cos(e) + Math.cos(b) * Math.sin(e) * Math.sin(lam)),
  ] as const;
  const ml = 218.316 + 13.176396 * d, mm = (134.963 + 13.064993 * d) * R, mf = (93.272 + 13.22935 * d) * R;
  const ll = (ml + 6.289 * Math.sin(mm)) * R, mb = 5.128 * Math.sin(mf) * R;
  let ph = ((ll - L) / (2 * Math.PI)) % 1;
  if (ph < 0) ph += 1;
  return { sun: hz(...eq(L, 0)), moon: hz(...eq(ll, mb)), phase: ph, illum: (1 - Math.cos(ph * 2 * Math.PI)) / 2 };
}

/** Direction towards a body in our frame (x east, y up, z south). */
export const dirOf = (alt: number, az: number, o = new THREE.Vector3()) =>
  o.set(Math.cos(alt * R) * Math.sin(az * R), Math.sin(alt * R), -Math.cos(alt * R) * Math.cos(az * R));

const S = (a: number, b: number, x: number) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

/** Keyframes by solar altitude (linear-ish RGB, sun can exceed 1). */
const KEYS = [
  { a: -20, sun: [0, 0, 0], sky: [0.014, 0.021, 0.042], gnd: [0.016, 0.014, 0.016], hor: [0.020, 0.026, 0.046], zen: [0.004, 0.008, 0.020] },
  { a: -11, sun: [0, 0, 0], sky: [0.024, 0.035, 0.070], gnd: [0.024, 0.023, 0.032], hor: [0.060, 0.064, 0.115], zen: [0.012, 0.022, 0.058] },
  { a: -5, sun: [0.10, 0.055, 0.07], sky: [0.085, 0.115, 0.215], gnd: [0.05, 0.043, 0.055], hor: [0.46, 0.27, 0.25], zen: [0.05, 0.09, 0.22] },
  { a: -0.5, sun: [2.1, 0.86, 0.36], sky: [0.12, 0.165, 0.30], gnd: [0.12, 0.085, 0.075], hor: [0.95, 0.5, 0.3], zen: [0.11, 0.2, 0.44] },
  { a: 4, sun: [4.2, 2.05, 0.92], sky: [0.185, 0.235, 0.295], gnd: [0.185, 0.135, 0.100], hor: [0.98, 0.70, 0.49], zen: [0.22, 0.36, 0.58] },
  { a: 12, sun: [3.5, 2.45, 1.55], sky: [0.31, 0.37, 0.46], gnd: [0.22, 0.19, 0.17], hor: [0.90, 0.80, 0.68], zen: [0.28, 0.47, 0.70] },
  { a: 28, sun: [2.95, 2.48, 1.92], sky: [0.38, 0.46, 0.56], gnd: [0.27, 0.245, 0.215], hor: [0.80, 0.85, 0.88], zen: [0.28, 0.51, 0.77] },
  { a: 60, sun: [2.7, 2.46, 2.1], sky: [0.45, 0.55, 0.66], gnd: [0.30, 0.28, 0.25], hor: [0.78, 0.86, 0.92], zen: [0.26, 0.50, 0.78] },
];
type Key = 'sun' | 'sky' | 'gnd' | 'hor' | 'zen';

export interface Weather { cloud: number; precip: number; visibility?: number; windMps?: number; windDir?: number; code?: number; tempC?: number }

export interface SkyState {
  sunDir: THREE.Vector3; sunCol: THREE.Color; skyCol: THREE.Color; gndCol: THREE.Color; horizon: THREE.Color; zenith: THREE.Color; fog: THREE.Color;
  moonDir: THREE.Vector3; moon: number; night: number; lamps: number; sunAlt: number; fogDensity: number;
}

export function skyAt(ms: number, w: Weather): SkyState {
  const { sun, moon, illum } = sunMoon(ms), a = sun.alt;
  let i = 0;
  while (i < KEYS.length - 2 && KEYS[i + 1].a < a) i++;
  const k0 = KEYS[i], k1 = KEYS[i + 1], t = Math.min(1, Math.max(0, (a - k0.a) / (k1.a - k0.a)));
  const mix = (n: Key) => k0[n].map((v, j) => v + (k1[n][j] - v) * t);
  const cl = Math.min(1, w.cloud), ov = S(0.55, 1, cl), thick = Math.max(ov, Math.min(1, w.precip * 0.35));
  const day = S(-4, 10, a);
  const lum = (c: number[]) => c[0] * 0.3 + c[1] * 0.59 + c[2] * 0.11;
  const gray = (c: number[], k: number, m = 1) => { const l = lum(c); return c.map((v, j) => (v + (l * [0.96, 1, 1.05][j] - v) * k) * m); };
  const col = (c: number[]) => new THREE.Color().setRGB(c[0], c[1], c[2], THREE.LinearSRGBColorSpace);
  const s = mix('sun'), sk = mix('sky'), gd = mix('gnd'), ho = mix('hor'), ze = mix('zen');
  const tw = 0.34 * S(9, 1, a) * S(-12, -4, a);
  const fogc = gray(ho, thick * 0.8 + 0.1, 0.92 - thick * 0.12).map((v, j) => v * (0.72 - tw) + ze[j] * (0.28 + tw));
  const vis = w.visibility ?? 20000;
  return {
    sunDir: dirOf(Math.max(a, 3.2), sun.az),
    sunCol: col(gray(s, thick * 0.8, 1 - thick * 0.86)),
    skyCol: col(gray(sk, thick * 0.75, 1 + thick * 0.5 * day)),
    gndCol: col(gray(gd, thick * 0.6, 1 + thick * 0.25)),
    horizon: col(gray(ho, thick * 0.85, 1 - thick * 0.2)),
    zenith: col(gray(ze, thick * 0.85, 1 + thick * 0.2 * day)),
    fog: col(fogc),
    moonDir: dirOf(moon.alt, moon.az),
    moon: S(-2, 12, moon.alt) * illum * (1 - thick * 0.9) * (1 - day),
    night: S(0, -10, a),
    lamps: S(3.5, -3.5, a + (thick > 0.6 ? -2.5 : 0)),
    sunAlt: a,
    fogDensity: 0.000035 + S(12000, 500, vis) * 0.00022 + thick * 0.00002,
  };
}
