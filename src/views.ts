import { toX, toZ } from './engine/geo.ts';
import type { View } from './engine/scene.ts';

const at = (lat: number, lon: number, y: number, dist: number, polarDeg: number, azDeg: number): View =>
  ({ target: [toX(lon), y, toZ(lat)], dist, polar: (polarDeg * Math.PI) / 180, azimuth: (azDeg * Math.PI) / 180 });

/** Preset camera views. Azimuth 0 looks north (camera to the south of the target). */
export const VIEWS = {
  overview: at(37.976, 23.733, 80, 5200, 58, -25),
  acropolis: at(37.9715, 23.7262, 150, 620, 60, -40),
  syntagma: at(37.9755, 23.7350, 80, 700, 55, 160),
  lycabettus: at(37.9805, 23.7400, 120, 1800, 62, 200),
  omonia: at(37.9841, 23.7280, 80, 800, 55, 20),
  airport: at(37.955, 23.760, 200, 9000, 66, -60),
} satisfies Record<string, View>;
export type ViewName = keyof typeof VIEWS;
