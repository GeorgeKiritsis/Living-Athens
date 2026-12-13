<div align="center">

<img src="docs/logo.svg" width="72" height="72" alt="Living Athens" />

# Living Athens

**Central Athens in 3D, brought to life by live open data.**
Planes, buses, trolleys, metro and tram move over a miniature of the city, under the real sun, weather and rain.

[✨ Features](#features) ·
[📸 Screenshots](#screenshots) ·
[🧭 How it works](#how-it-works) ·
[📚 Data](#data-what-is-live-and-what-isnt) ·
[🛠️ Run it locally](#run-it-locally) ·
[🚀 Deploy](#deploy) ·
[⚖️ License](#license) ·
[🇬🇷 Ελληνικά](#στα-ελληνικά)

![Live data](https://img.shields.io/badge/data-live%20·%20open-2e9d58)
![Map](https://img.shields.io/badge/map-OpenStreetMap%20·%20Copernicus-1877b8)
![Stack](https://img.shields.io/badge/Vite%20·%20TypeScript%20·%20three.js%20·%20Cloudflare%20Worker-informational)
![License](https://img.shields.io/badge/license-MIT-c9a236)

</div>

![Living Athens: the Acropolis and the city centre](docs/screenshots/la-01-acropolis.jpg)

> An independent personal project. Not affiliated with OASA, STASY, HNMS, NASA or any data provider.
> Inspired by Philip Anderson's [Living Boston](https://github.com/RealMithrandir/living-boston) and [Living DC](https://living-dc.fly.dev).

---

## What it is

**The map:** a 4×4 km miniature of central Athens with a ~10 km horizon. It covers:
- the Acropolis and Plaka;
- Syntagma and Omonia;
- Monastiraki and Kolonaki;
- Lycabettus.

**What moves on it, all from live open data:**
- ✈️ **Aircraft:** from community ADS-B receivers, at their real altitude.
- 🚌 **Buses and trolleys:** from OASA's telematics, gliding along their routes between reports.
- 🚇 **Metro and tram:** from the official STASY timetable. Trains under the streets show through a frosted ground.

**The sky:**
- It follows the real sun, moon and weather.
- Rain falls where the RainViewer radar sees it.
- Fire hotspots in Attica come from NASA FIRMS.

**Hosting:** the whole site is static, about 8 MB of baked data and no backend. One tiny Cloudflare Worker proxies the three feeds a browser can't call directly.

---

## Features

### The city

- **About 160,000 OpenStreetMap buildings:**
  - ~30,000 in full detail in the centre, the rest merged into blocks with levels of detail.
  - Procedural façades: storeys, windows and shop fronts, with lights at night.
- **5,400 Simple 3D Buildings parts:** gabled, hipped, domed and barrel roofs, and real OSM colours (softened).
  - Example: the Parliament, with its courtyards and portico.
- **The Acropolis:**
  - monuments at their real OSM heights;
  - the rock carved into the terrain: a level plateau, a short limestone cliff band and the fortification walls;
  - outcrops, olive trees and cypresses on the slopes;
  - floodlit at night, with the Greek flag waving on the belvedere.
- **Hand-made from photos:**
  - the Tzistarakis Mosque and Panagia Pantanassa (Monastiraki);
  - Omonia's fountain with its jets;
  - St George's chapel and the theatre on Lycabettus;
  - the columns of the Olympieion.
- **180,000 trees:** mapped OSM trees, tree rows, and scatter in the parks.
- **Street furniture:** lamps (lit at night), benches, Greek flags, kiosks, statues, metro entrances.
- **Terrain:**
  - Copernicus DEM on a 5 m grid in the centre.
  - Summits corrected to their surveyed height (Lycabettus 277 m, Strefi, Tourkovounia).
  - Relief exaggerated ×1.6 so the hills read from above.

### Live layers

| Layer | Source | What you see |
|---|---|---|
| ✈️ Aircraft | adsb.lol (ADS-B) | An airliner model at its real altitude, nav lights and a contrail. Click for callsign, altitude, speed, type. |
| 🚌 Buses & trolleys | OASA telematics | ~20 lines through the centre, snapped to their routes. Click for line, route, vehicle. |
| 🚇 Metro & tram | STASY GTFS | Trains on the real track, marked *scheduled*, visible under the streets. |
| 🌤️ Weather | Open-Meteo | Temperature, wind, cloud cover and clouds. |
| 🌧️ Rain | RainViewer | Rain falls where the radar shows it. |
| 🔥 Fires | NASA FIRMS | Hotspots in Attica with glow and smoke. |

### Interface (after Living DC)

- **Toolbar with shortcuts:**

  | Tour | Home | Search | Layers | Places | Time of day | Ambient | Settings | EL/EN | About |
  |---|---|---|---|---|---|---|---|---|---|
  |  | `R` | `/` | `L` | `P` | `T` | `M` | `,` | | `?` |

- **City activity** bottom left: the latest updates and *“N moving · N sources live”*.
- **Round map icons:** metro and tram stations, bike racks and bike lanes, museums, theatres and cinemas, viewpoints.
- **A slow 360° turn** around every place you fly to.
- **Search** in Greek or Latin script (*“akrop”* finds Ακρόπολη).
- **Guided tour**, a **day/night** slider, and **rendering quality** levels.
- English and Greek, desktop and mobile.

---

## Screenshots

| | |
|---|---|
| ![The city from above](docs/screenshots/la-02-overview.jpg) | ![Parliament and Syntagma](docs/screenshots/la-03-parliament.jpg) |
| **The city from above:** Lycabettus, the National Garden, the Acropolis, live icons and the activity feed. | **The Parliament:** built from 1,488 OSM building parts, in its real colour. |
| ![The Acropolis at night](docs/screenshots/la-04-night.jpg) | ![Lycabettus](docs/screenshots/la-05-lycabettus.jpg) |
| **Night:** lit windows, the floodlit Acropolis and the flag. | **Lycabettus:** pines, bare limestone at the top, the chapel and the theatre. |
| ![A live flight](docs/screenshots/la-09-aircraft.jpg) | ![A live bus](docs/screenshots/la-10-bus.jpg) |
| **A live flight:** easyJet A320neo climbing out of Athens, followed by the camera. | **A live bus:** line 224, with its route and last report. |
| ![Omonia](docs/screenshots/la-11-omonia.jpg) | ![Search](docs/screenshots/la-13-search.jpg) |
| **Omonia:** the round lawn, pool and fountain jets. | **Search:** places, stations and museums, in either script. |
| ![Layers](docs/screenshots/la-06-layers.jpg) | ![Settings](docs/screenshots/la-07-settings.jpg) |
| **Layers:** grouped switches with live counts. | **Settings:** rendering quality and controls. |

### On mobile

<img src="docs/screenshots/la-08-mobile.jpg" width="300" alt="Living Athens on a phone" />

---

## How it works

```
                      bake (Python, once, ~90 s)
OSM (Geofabrik) ─┐
Copernicus DEM ──┼──► scripts/bake.py ──► public/data/*.gz  (~8 MB: buildings, trees, terrain, metro, icons)
STASY GTFS ──────┘                                │
                                                  ▼
            browser: Vite + TypeScript + three.js (static, GitHub Pages)
                 ▲                ▲                        ▲
   Open-Meteo, RainViewer   Cloudflare Worker ◄── adsb.lol, OASA, NASA FIRMS
   (direct, CORS)           (proxy + 8–30 s edge cache only)
```

- **Adapters:** each source is one file in `src/adapters/` with a common interface (`id`, `pollMs`, `fetch()`, `attribution`).
  - A registry polls them with backoff.
  - A source that fails shows as *offline* and the scene keeps running.
- **Metro without live positions:** STASY's GTFS has no shapes, so trips are routed over the OSM track and trains move on the timetable.
- **Rendering:**
  - 350 m tiles with LOD and frustum culling;
  - instancing for trees and vehicles;
  - ambient occlusion by day, bloom by night;
  - adaptive resolution, ~60 fps on a laptop.
- **Credits:** the look, the Acropolis rock approach and the aircraft model grew out of the city scene in ThreadAI.

---

## Data: what is live and what isn't

| Data | Source | Status |
|---|---|---|
| Aircraft | adsb.lol (ODbL) | ✅ Live, every 10 s |
| Buses, trolleys | OASA telematics | ✅ Live, every 20 s |
| Metro, tram | STASY GTFS (data.gov.gr) | 🔵 Timetable, not a real position |
| Weather, radar | Open-Meteo (CC BY 4.0), RainViewer | ✅ Live |
| Fires | NASA FIRMS | ✅ Live (needs a free key) |
| Buildings, roads, trees, icons | © OpenStreetMap contributors (ODbL) | Static (baked) |
| Terrain | Copernicus DEM GLO-30 | Static (baked) |

More: [`DATA_SOURCES.md`](DATA_SOURCES.md) covers every feed, with CORS and limits. [`DATA_LICENSES.md`](DATA_LICENSES.md) covers licences and attribution.

---

## Repository layout

```
scripts/bake.py     bake: OSM + DEM + GTFS → public/data (uv script, inline deps)
scripts/probe.ts    npm run probe <adapter|all>: check each live feed
scripts/record.ts   record the fly-through video (Playwright)
public/data/        baked assets (~8 MB)
src/engine/         renderer, sky, terrain, buildings, roofs, trees, Acropolis, landmarks, street furniture
src/adapters/       one data source per file + registry
src/live/           vehicles, metro & tunnels, weather, fires, map icons
src/ui/             toolbar, layers, search, tour, activity feed, EN/EL
worker/             Cloudflare Worker (adsb.lol, OASA, FIRMS)
tests/              Playwright
docs/               logo and screenshots
```

## Run it locally

```bash
npm install
npm run dev                     # http://localhost:5173: the scene and the direct sources
npm run worker:dev              # proxy on :8787 for aircraft, buses, fires
cp .env.example .env.local      # VITE_PROXY_URL=http://localhost:8787

npm run bake                    # rebake (uv run scripts/bake.py), ~90 s, <2 GB RAM
npm run probe all               # every adapter against its live feed
npm run build && npm test       # Playwright: load, source status, every view, mobile
```

For fires, put a free `FIRMS_MAP_KEY` in `worker/.dev.vars`. Never commit keys.

## Deploy

- **Site (GitHub Pages):**
  - Every push to `main` builds and publishes (`.github/workflows/pages.yml`).
  - Custom domain: put it in `public/CNAME`.
  - Set `PROXY_URL` in the Actions variables.
- **Proxy:**

  ```bash
  npm run worker:deploy
  npx wrangler secret put FIRMS_MAP_KEY --config worker/wrangler.toml
  ```

## Known gaps

- **Metro:** there are no live positions. The current GTFS calendar covers July–August 2026, so a typical weekday, Saturday and Sunday are used.
- **Buildings:** where OSM has no height, 4–6 storeys are assumed (the typical Athenian apartment block).
- **Bikes:** OSM has little bike data in the centre.

---

## License

- **Code:** [MIT](LICENSE).
  - Parts adapted from Living Boston (MIT); see [`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md).
- **Third-party data** keeps its own licences; see [`DATA_LICENSES.md`](DATA_LICENSES.md):
  - © OpenStreetMap contributors (ODbL);
  - Copernicus DEM;
  - STASY GTFS (CC BY 4.0);
  - adsb.lol (ODbL);
  - Open-Meteo (CC BY 4.0);
  - RainViewer;
  - NASA FIRMS.

## Στα ελληνικά

Το **Living Athens** είναι μια τρισδιάστατη μινιατούρα του κέντρου της Αθήνας που ζωντανεύει με ανοιχτά δεδομένα.

**Τι κινείται:**
- αεροπλάνα από δέκτες ADS-B·
- λεωφορεία και τρόλεϊ από την τηλεματική του ΟΑΣΑ·
- μετρό και τραμ με το επίσημο πρόγραμμα της ΣΤΑΣΥ, που φαίνονται και κάτω από τους δρόμους.

**Ο ουρανός:** ακολουθεί τον πραγματικό ήλιο και καιρό, και η βροχή έρχεται από ραντάρ.

**Στον χάρτη:**
- ~160.000 κτήρια από το OpenStreetMap, με στέγες και χρώματα στα ορόσημα·
- 180.000 δέντρα·
- η Ακρόπολη με τη σημαία στο Belvedere.

Είναι στατικό site (Vite, TypeScript, three.js) με έναν μικρό Cloudflare Worker για τις πηγές χωρίς CORS. Ανεξάρτητο project, χωρίς σχέση με κανέναν πάροχο δεδομένων.
