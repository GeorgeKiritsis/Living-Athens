import { defineAdapter } from './types.ts';

const VARS = 'temperature_2m,relative_humidity_2m,cloud_cover,precipitation,rain,showers,snowfall,weather_code,wind_speed_10m,wind_direction_10m,visibility,is_day';

export default defineAdapter({
  id: 'weather',
  label: { en: 'Weather', el: 'Καιρός' },
  pollMs: 10 * 60e3,
  basis: 'live',
  attribution: [{ name: 'Open-Meteo', url: 'https://open-meteo.com/', licence: 'CC BY 4.0' }],
  async fetch(ctx) {
    const r = await ctx.get(`https://api.open-meteo.com/v1/forecast?latitude=37.975&longitude=23.735&current=${VARS}&wind_speed_unit=ms&timezone=Europe%2FAthens`);
    const c = (await r.json()).current;
    return {
      env: {
        tempC: c.temperature_2m, humidity: c.relative_humidity_2m, cloud: c.cloud_cover / 100,
        precip: c.precipitation, snow: c.snowfall, code: c.weather_code, windMps: c.wind_speed_10m, windDir: c.wind_direction_10m,
        visibility: c.visibility, isDay: c.is_day, time: c.time,
      },
    };
  },
});
