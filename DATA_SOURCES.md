# Data sources

Every candidate source was tested live with `curl` on **2026-12-13** (≈15:40 UTC), sending an `Origin:` header to check CORS.
"Browser" means the site calls the source directly. "Worker" means it goes through our Cloudflare Worker (`worker/`),
either because there is no CORS header or because it needs a secret key.

## v1 layers

| Layer | Source | Endpoint | Auth | CORS | Path | Limits / notes | Licence |
|---|---|---|---|---|---|---|---|
| Aircraft | adsb.lol | `https://api.adsb.lol/v2/point/{lat}/{lon}/{nm}` | none | **none** (OPTIONS 405) | Worker `/adsb` | no limit headers; we poll every 10 s, edge-cached 8 s | ODbL 1.0 |
| Aircraft (fallback) | adsb.fi | `https://opendata.adsb.fi/api/v2/lat/{lat}/lon/{lon}/dist/{nm}` | none | **none** | Worker `/adsbfi` | ≤1 req/s, non-commercial | adsb.fi terms |
| Buses & trolleys | OASA telematics | `https://telematics.oasa.gr/api/?act=getBusLocation&p1={routeCode}` | none | `getBusLocation`, `webRouteDetails`: **none**. `webGetLines`, `webGetRoutes`: `*` | Worker `/oasa` | https only (http times out); `CS_DATE` is local time; no published limit, so we poll only lines through the centre, every 20 s, edge-cached 15 s | OASA, credit "OASA telematics" |
| Metro M1–M3, Tram T6/T7 | STASY GTFS (data.gov.gr) | `https://data.gov.gr/dataset/4e897a75-975a-4ce7-af65-f32ea01f93b9/resource/5e3858ee-d9ba-48c2-9015-744ea160976d/download/stasy_gtfs.zip` | none | n/a (bake-time) | baked | 8.3 MB zip, stop_times for 5 routes. **No shapes.txt**, so track geometry comes from OSM route relations. Calendar covers 2026-07-01 → 2026-08-31 only, so the bake keeps one representative weekday, Saturday and Sunday service and the client labels trains **scheduled** | data.gov.gr open data (CC BY 4.0) |
| Weather | Open-Meteo | `https://api.open-meteo.com/v1/forecast?latitude=37.975&longitude=23.735&current=…` | none | `*` | Browser | `X-RateLimit-Limit: 600`/min; poll every 10 min | CC BY 4.0 |
| Sun & moon | computed locally | n/a | — | — | — | ephemeris adapted from Living Boston | MIT |
| Rain radar | RainViewer | `https://api.rainviewer.com/public/weather-maps.json` + `tilecache.rainviewer.com/v2/radar/{path}/256/{z}/{x}/{y}/2/1_1.png` | none | `*` (JSON and tiles) | Browser | free API v2; attribution required | RainViewer terms |
| Earthquakes | EMSC seismicportal | `https://www.seismicportal.eu/fdsnws/event/1/query?format=json&minlat=34&maxlat=42&minlon=19&maxlon=30&start=…` | none | `*` | Browser | GeoJSON | EMSC, CC BY 4.0 |
| Earthquakes (Greek) | NOA Geodynamic Institute | `https://eida.gein.noa.gr/fdsnws/event/1/query?format=text&starttime=…` | none | `*` | Browser | needs `starttime`; without it the server answers 400. Pipe-delimited text | NOA-GI, credit required |
| Fires | NASA FIRMS | `https://firms.modaps.eosdis.nasa.gov/api/area/csv/{MAP_KEY}/VIIRS_SNPP_NRT/{bbox}/1` | free `MAP_KEY` | **none** | Worker `/firms` (key is a Worker secret) | about 5000 transactions per 10 min; poll every 15 min | NASA open data |

## Tested and not used in v1

| Source | Result | Why not |
|---|---|---|
| airplanes.live `/v2/point` | 403 "Missing or invalid API key" | now needs a key and uses a credit system |
| IOC sea level, station `peir` (Piraeus) | 200 JSON, `ACAO *`; the codes `pire` and `pira` return `[]` | extent shrunk to about 10 km with no Piraeus, so the sea layer was dropped |
| aisstream.io (ships) | not tested | ships dropped: Piraeus is out of frame |
| HNMS EDR `edrapi.hnms.gr` | up, but 401 without `X-API-Key`; no CORS | needs a key; Open-Meteo is enough for v1 |
| OASA GTFS 2016 (`mdb-1228`) | M1–M3 but no tram, empty `shapes.txt`, expired 2017 | superseded by the STASY feed above |
| nextbike GBFS (`nextbike_gu/gv/gx/gy`) | 200, `ACAO *`, CC0 | coastal municipalities only, outside our extent |
| data.gov.gr road traffic Attica | 404 | API moved or needs a token; no keyless live traffic found |

## Bake-time sources

| Data | Source | Licence |
|---|---|---|
| Buildings, roads, rail/tram, parks, trees, landmarks | OpenStreetMap via Overpass API (`overpass-api.de`) | ODbL 1.0 |
| Terrain | Copernicus DEM GLO-30, tile `Copernicus_DSM_COG_10_N37_00_E023_00_DEM` from `copernicus-dem-30m.s3.amazonaws.com` | © DLR e.V. 2010-2014 and © Airbus Defence and Space GmbH 2014-2018, provided under COPERNICUS by the EU and ESA |
| Metro/tram timetable | STASY GTFS via data.gov.gr | CC BY 4.0 |

## Reproducing the checks
```sh
O='-s -m 15 -D - -o /dev/null -H Origin:https://example.com'
curl $O 'https://api.adsb.lol/v2/point/37.94/23.94/50'                      # no access-control-allow-origin
curl $O 'https://telematics.oasa.gr/api/?act=webGetLines'                    # access-control-allow-origin: *
curl $O 'https://telematics.oasa.gr/api/?act=getBusLocation&p1=3922'         # none
curl $O 'https://api.open-meteo.com/v1/forecast?latitude=37.975&longitude=23.735&current=temperature_2m'
curl $O 'https://api.rainviewer.com/public/weather-maps.json'
curl $O 'https://www.seismicportal.eu/fdsnws/event/1/query?format=json&limit=5'
curl $O 'https://eida.gein.noa.gr/fdsnws/event/1/query?format=text&starttime=2026-12-12'
```
Or run `npm run probe <adapter>` for any adapter.
