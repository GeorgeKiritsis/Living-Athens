# Data licences and attribution

Living Athens is an independent project. It is **not affiliated with, endorsed by or connected to** OASA, OSY, STASY,
HNMS/EMY, the National Observatory of Athens, EMSC, NASA, RainViewer, adsb.lol or any other provider listed here.
Every source is credited in the site's "About & sources" panel as well.

## Baked into the scene (`public/data/`)

| Data | Source | Licence / terms | How it's used |
|---|---|---|---|
| Buildings, roads, rail and tram lines, parks, mapped trees, coastline, place names | © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright), via the [Geofabrik](https://download.geofabrik.de/) Greece extract | [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/) | Extruded buildings, ground map, metro/tram track geometry. The baked files are a **Derivative Database** under the ODbL, and you may use them under the same licence. |
| Terrain | [Copernicus DEM GLO-30](https://spacedata.copernicus.eu/collections/copernicus-digital-elevation-model) (AWS Open Data) | © DLR e.V. 2010-2014 and © Airbus Defence and Space GmbH 2014-2018, provided under COPERNICUS by the European Union and ESA; all rights reserved. Free licence for any use with attribution | Height grid (buildings and trees filtered out in built-up areas) |
| Metro M1–M3, tram T6/T7 timetable | STASY GTFS on [data.gov.gr](https://data.gov.gr/) | CC BY 4.0 (Greek open-data portal terms) | Scheduled train positions |
| Greece outline (inset map) | [Natural Earth](https://www.naturalearthdata.com/) 1:10m land | Public domain | Earthquake inset |

## Fetched live

| Layer | Source | Licence / terms |
|---|---|---|
| Aircraft | [adsb.lol](https://adsb.lol/) (fallback [adsb.fi](https://adsb.fi/)) | ODbL 1.0 (adsb.lol); adsb.fi open data API terms, non-commercial |
| Buses & trolleys | [OASA telematics](https://telematics.oasa.gr/) | OASA open data; positions © OASA/OSY |
| Weather | [Open-Meteo](https://open-meteo.com/) | CC BY 4.0, free for non-commercial use |
| Rain radar | [RainViewer](https://www.rainviewer.com/api.html) | Free API, attribution required |
| Earthquakes | [EMSC / seismicportal.eu](https://www.seismicportal.eu/) and [NOA Geodynamic Institute](https://bbnet.gein.noa.gr/) FDSN | CC BY 4.0 (EMSC); credit NOA-GI |
| Fires | [NASA FIRMS](https://firms.modaps.eosdis.nasa.gov/) VIIRS active fires | NASA open data, no restrictions; please cite FIRMS |

## Code

The code is MIT licensed (see `LICENSE`). Parts are adapted from [Living Boston](https://github.com/RealMithrandir/living-boston)
(MIT); see `THIRD_PARTY_NOTICES.md`.
