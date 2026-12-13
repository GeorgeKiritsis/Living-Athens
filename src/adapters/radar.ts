import { defineAdapter } from './types.ts';

const Z = 7; // RainViewer's free tiles stop at zoom 7 (≈1.2 km/px at 512 px)
const tileXY = (lat: number, lon: number, z: number) => {
  const n = 2 ** z;
  return [Math.floor(((lon + 180) / 360) * n), Math.floor(((1 - Math.asinh(Math.tan((lat * Math.PI) / 180)) / Math.PI) / 2) * n)];
};
const tileBox = (x: number, y: number, z: number): [number, number, number, number] => {
  const n = 2 ** z, lon = (i: number) => (i / n) * 360 - 180, lat = (j: number) => (Math.atan(Math.sinh(Math.PI * (1 - (2 * j) / n))) * 180) / Math.PI;
  return [lon(x), lat(y + 1), lon(x + 1), lat(y)]; // west, south, east, north
};

export default defineAdapter({
  id: 'radar',
  label: { en: 'Rain radar', el: 'Ραντάρ βροχής' },
  pollMs: 5 * 60e3,
  basis: 'live',
  attribution: [{ name: 'RainViewer', url: 'https://www.rainviewer.com/', licence: 'RainViewer API terms' }],
  async fetch(ctx) {
    const maps = await (await ctx.get('https://api.rainviewer.com/public/weather-maps.json')).json();
    const frame = maps.radar?.past?.at(-1);
    if (!frame) throw new Error('no radar frames');
    const [x, y] = tileXY(37.975, 23.735, Z);
    // colour scheme 2 (universal blue), smoothed, snow shown
    const url = `${maps.host}${frame.path}/512/${Z}/${x}/${y}/2/1_1.png`;
    return { raster: [{ id: 'radar', url, bbox: tileBox(x, y, Z), time: frame.time * 1000 }], env: { radarTime: frame.time * 1000 } };
  },
});
