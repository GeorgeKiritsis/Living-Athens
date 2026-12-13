import { toX, toZ } from './engine/geo.ts';
import type { View } from './engine/scene.ts';

const at = (lat: number, lon: number, y: number, dist: number, polarDeg: number, azDeg: number): View =>
  ({ target: [toX(lon), y, toZ(lat)], dist, polar: (polarDeg * Math.PI) / 180, azimuth: (azDeg * Math.PI) / 180 });

/** Preset camera views. Azimuth 0 looks north (camera to the south of the target). */
export const VIEWS = {
  overview: at(37.976, 23.733, 80, 5200, 58, -25),
  acropolis: at(37.9715, 23.7262, 150, 620, 60, -40),
  syntagma: at(37.9755, 23.7350, 80, 700, 55, 160),
  parliament: at(37.9756, 23.7368, 80, 260, 62, -95),
  monastiraki: at(37.9761, 23.7256, 80, 300, 58, 30),
  lycabettus: at(37.9819, 23.7433, 120, 700, 62, 200),
  city: at(37.9790, 23.7360, 120, 2600, 62, 200),
  omonia: at(37.9841, 23.7280, 80, 330, 56, 20),
  airport: at(37.955, 23.760, 200, 9000, 66, -60),
} satisfies Record<string, View>;
export type ViewName = keyof typeof VIEWS;
