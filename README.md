# Living Athens

A 3D miniature of central Athens that moves with live open data: planes overhead, buses and trolleys on their routes,
metro and tram trains on the timetable, real sun and weather, rain from radar, earthquakes across Greece and fires in Attica.

Inspired by [Living Boston](https://github.com/RealMithrandir/living-boston) by Philip Anderson and [Living DC](https://living-dc.fly.dev).

- **Scene:** about 161k OpenStreetMap buildings within 5 km of Syntagma (about 30k at full detail in the centre, the rest merged into blocks), 180k trees and terrain from Copernicus GLO-30. The Acropolis is modelled by hand. Everything is baked into about 7 MB of static files.
- **Live layers:** aircraft (adsb.lol), OASA buses and trolleys, scheduled metro and tram (STASY GTFS), weather (Open-Meteo), rain radar (RainViewer), earthquakes (EMSC/NOA) and fires (NASA FIRMS).
- **Stack:** Vite, TypeScript and three.js, with no map library. The site is static on GitHub Pages, plus one tiny Cloudflare Worker that proxies the three feeds browsers can't call directly.

See [DATA_SOURCES.md](DATA_SOURCES.md) for every feed: what was tested, CORS, limits. See [DATA_LICENSES.md](DATA_LICENSES.md) for attribution.

## Quick start

```sh
npm install
npm run dev              # http://localhost:5173 — the scene and all browser-direct layers work right away
```

Aircraft, buses and fires need the proxy. To run it locally in a second terminal:

```sh
npm run worker:dev       # http://localhost:8787 (wrangler on Node 24 via npx)
cp .env.example .env.local   # VITE_PROXY_URL=http://localhost:8787
```

For fires, get a free key at <https://firms.modaps.eosdis.nasa.gov/api/map_key/> and put `FIRMS_MAP_KEY=...` in `worker/.dev.vars`.

## Layout

```
scripts/bake.py          one-off bake: OSM + DEM + GTFS -> public/data (uv script, inline deps)
scripts/probe.ts         npm run probe <adapter|all>: hit one live feed from Node and summarise it
public/data/             baked assets (committed, about 7 MB)
src/engine/              renderer, sky/sun, terrain, buildings, trees, Acropolis
src/adapters/            one file per data source + registry.ts
src/live/                vehicles (instancing, interpolation), metro timetable, weather, quakes/fires
src/ui/                  toolbar, layers, inspect card, tour, inset map, labels, EN/EL strings
worker/                  Cloudflare Worker proxy (adsb.lol, OASA, FIRMS)
tests/e2e.spec.ts        Playwright checks
```

### Adding a data source

1. Create `src/adapters/<name>.ts` that exports `defineAdapter({ id, label, pollMs, basis, attribution, fetch })`. `fetch` returns `{ entities?, env?, raster? }`.
2. Add it to the `ADAPTERS` list in `src/adapters/registry.ts`.
3. Run `npm run probe <name>` against the live feed.

Nothing else changes. The registry polls each source on its own interval with backoff, and shows it as **live**, **scheduled** or **offline** in the Layers panel. A failing source never breaks the scene.

## Bake

The scene data is committed, so you only need to rebake to refresh it.

```sh
brew install uv          # or: curl -LsSf https://astral.sh/uv/install.sh | sh
npm run bake             # = uv run scripts/bake.py
```

What the bake does:
- On first run it downloads the Geofabrik Greece extract (about 330 MB), two Copernicus DEM tiles, the STASY GTFS feed and the Natural Earth land layer into `.cache/`.
- The full bake takes about 90 s on a laptop and peaks well under 4 GB of RAM. Reruns take about 20 s, because the parsed OSM data is cached.
- The bake fails if the output grows past 15 MB.

Notes on the source data:
- **Building heights.** These come from OSM `height` / `building:levels`. Untagged buildings default to 4 storeys (about 13 m), with a deterministic mix of 5–6 storey blocks typical of Athens.
- **Terrain.** Copernicus GLO-30 is a surface model, so buildings are filtered out of it in built-up areas. Parks and rock keep their real relief.
- **Trains.** STASY's GTFS has no `shapes.txt`. Train paths are routed over OSM track between consecutive stops. The current feed's calendar covers July–August 2026, so the bake keeps one representative weekday, Saturday and Sunday.

## Deploy

### 1. Proxy Worker (Cloudflare, free plan)

```sh
npx -y -p node@24 node node_modules/wrangler/bin/wrangler.js login
# set ALLOWED_ORIGINS in worker/wrangler.toml to your site, e.g. https://athens.example.com
npm run worker:deploy
npx -y -p node@24 node node_modules/wrangler/bin/wrangler.js secret put FIRMS_MAP_KEY --config worker/wrangler.toml
```

Note the Worker URL (for example `https://living-athens-proxy.<you>.workers.dev`). The Worker only passes requests through, with 8–30 s edge caching (route shapes are cached for a day), and only for these routes:
- `/adsb/:lat/:lon/:nm`
- `/oasa?act=…`
- `/oasa/locations?routes=…`
- `/firms`
- `/health`

### 2. Site (GitHub Pages, custom domain)

1. In the GitHub repo, go to **Settings → Pages → Source: GitHub Actions**.
2. Go to **Settings → Secrets and variables → Actions → Variables** and add `PROXY_URL` = your Worker URL.
3. Custom domain:
   - Put your domain in `public/CNAME` (one line, for example `athens.example.com`).
   - Add a DNS `CNAME` record pointing it to `<user>.github.io`.
   - Enable **Enforce HTTPS**.
4. Push to `main`. `.github/workflows/pages.yml` builds and deploys.

## Checks

```sh
npm run probe all        # every adapter against its live feed (PROXY_URL=... for proxied ones)
npm run build && npm test   # Playwright
npx tsx scripts/shoot.ts http://localhost:5173/ screenshots overview acropolis   # quick screenshots
```

`npm test` checks the following:
- It loads the built site in headless Chromium.
- It waits until every adapter reports a status.
- It fails on any console error.
- It screenshots every preset view, the layer panel, an inspect card, the tour, Greek mode and mobile, into `screenshots/`.

Useful URL parameters:
- `?view=acropolis|syntagma|omonia|lycabettus|overview|airport`
- `?hour=21` (preview a time of day)
- `?tour` (start the guided tour)
- `?q=low` (force low quality)

## Licence

The code is MIT, see [LICENSE](LICENSE). Parts are adapted from Living Boston (MIT), see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
Data licences are in [DATA_LICENSES.md](DATA_LICENSES.md). Map data © OpenStreetMap contributors (ODbL).
