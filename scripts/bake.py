# /// script
# requires-python = ">=3.11,<3.13"
# dependencies = [
#   "osmium>=4.0",
#   "shapely>=2.0",
#   "numpy>=1.26",
#   "scipy>=1.11",
#   "rasterio>=1.3",
#   "pillow>=10",
# ]
# ///
"""Bake the static Athens scene into public/data/.

    uv run scripts/bake.py            # everything

Inputs are downloaded once into .cache/ (Geofabrik Greece extract, Copernicus DEM, STASY GTFS).
Local frame: metres from CENTER, x east, z south, y up (same convention as Living Boston).
"""
from __future__ import annotations

import argparse
import csv
import gzip
import io
import json
import math
import struct
import sys
import time
import urllib.request
import zipfile
from collections import defaultdict
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parent.parent
CACHE = ROOT / ".cache"
OUT = ROOT / "public" / "data"

CENTER = (37.975, 23.735)  # lat, lon (between Syntagma and Monastiraki)
EXT = 10240  # half size of the whole map, metres
MID = 5000  # buildings stop here
CORE = 2000  # full-detail buildings inside this square
GRID = 20  # terrain spacing, metres
BUDGET_MB = 15

PBF_URL = "https://download.geofabrik.de/europe/greece-latest.osm.pbf"
GTFS_URL = "https://data.gov.gr/dataset/4e897a75-975a-4ce7-af65-f32ea01f93b9/resource/5e3858ee-d9ba-48c2-9015-744ea160976d/download/stasy_gtfs.zip"
DEM_URL = "https://copernicus-dem-30m.s3.amazonaws.com/Copernicus_DSM_COG_10_N{lat:02d}_00_E{lon:03d}_00_DEM/Copernicus_DSM_COG_10_N{lat:02d}_00_E{lon:03d}_00_DEM.tif"

# Acropolis summit: ordinary building extrusion skips it; its monuments are baked separately from their OSM parts.
ACROPOLIS = (37.9705, 23.7237, 37.9725, 23.7290)
ROCK = (37.9703, 23.7232, 37.9728, 23.7285)  # plateau box for the full-detail monuments
ROCK_TOP_MIN = 131.0  # metres: monuments at or above this stand on the plateau
TILE = 350  # metres per LOD tile
# Buildings replaced by hand-made models in the client (src/engine/landmarks.ts); their footprints are exported
HANDMADE = {"Tzistarakis Mosque": "mosque", "Παναγία Παντάνασσα": "pantanassa", "Lycabetos Theatre": "theatre"}
# OSM colours that read wrong once softened: the Parliament's ochre is really a pale cream-yellow
COLOUR_FIX = {0xEBBB8A: 0xD9C48C}
LYCABETTUS = (37.98193, 23.74339)  # summit chapel of St George

# --- geo -------------------------------------------------------------------
_p = math.radians(CENTER[0])
M_LAT = 111132.954 - 559.822 * math.cos(2 * _p) + 1.175 * math.cos(4 * _p)
M_LON = 111412.84 * math.cos(_p) - 93.5 * math.cos(3 * _p) + 0.118 * math.cos(5 * _p)


def to_xz(lat, lon):
    return (lon - CENTER[1]) * M_LON, -(lat - CENTER[0]) * M_LAT


def to_latlon(x, z):
    return -z / M_LAT + CENTER[0], x / M_LON + CENTER[1]


LAT0, LON0 = to_latlon(-EXT, EXT)  # south-west
LAT1, LON1 = to_latlon(EXT, -EXT)  # north-east


def log(*a):
    print(f"[{time.perf_counter() - T0:6.1f}s]", *a, flush=True)


def fetch(url: str, name: str) -> Path:
    CACHE.mkdir(exist_ok=True)
    path = CACHE / name
    if path.exists() and path.stat().st_size > 0:
        return path
    log(f"downloading {name} ...")
    tmp = path.with_suffix(".part")
    req = urllib.request.Request(url, headers={"User-Agent": "LivingAthens-bake/0.1"})
    with urllib.request.urlopen(req, timeout=120) as r, open(tmp, "wb") as f:
        while chunk := r.read(1 << 20):
            f.write(chunk)
    tmp.rename(path)
    return path


# --- container -------------------------------------------------------------
def write_pack(name: str, arrays: dict[str, np.ndarray], meta: dict | None = None) -> int:
    """Tiny binary container: 'LAT1', u32 header length, JSON header, 4-byte aligned arrays; gzipped."""
    header = {"meta": meta or {}, "arrays": {}}
    body = io.BytesIO()
    for k, a in arrays.items():
        a = np.ascontiguousarray(a)
        header["arrays"][k] = [a.dtype.str.lstrip("<|"), body.tell(), int(a.size)]
        body.write(a.tobytes())
        body.write(b"\0" * (-body.tell() % 4))
    hj = json.dumps(header, separators=(",", ":")).encode()
    hj += b" " * (-(len(hj) + 8) % 4)
    raw = b"LAT1" + struct.pack("<I", len(hj)) + hj + body.getvalue()
    data = gzip.compress(raw, 9, mtime=0)
    (OUT / name).write_bytes(data)
    log(f"wrote {name}: {len(data) / 1e6:.2f} MB ({len(raw) / 1e6:.2f} MB raw)")
    return len(data)


def write_json(name: str, obj) -> int:
    data = gzip.compress(json.dumps(obj, separators=(",", ":"), ensure_ascii=False).encode(), 9, mtime=0)
    (OUT / name).write_bytes(data)
    log(f"wrote {name}: {len(data) / 1e6:.2f} MB")
    return len(data)


# --- terrain ---------------------------------------------------------------
def bake_terrain(osm):
    import rasterio
    from rasterio.windows import Window, from_bounds
    from scipy import ndimage

    n = int(2 * EXT / GRID) + 1
    xs = np.linspace(-EXT, EXT, n)
    zs = np.linspace(-EXT, EXT, n)
    X, Z = np.meshgrid(xs, zs)
    LAT, LON = to_latlon(X, Z)
    H = np.full(X.shape, np.nan, np.float32)
    for tlat in range(int(math.floor(LAT0)), int(math.floor(LAT1)) + 1):
        for tlon in range(int(math.floor(LON0)), int(math.floor(LON1)) + 1):
            url = DEM_URL.format(lat=tlat, lon=tlon)
            try:
                src_path = fetch(url, f"dem_N{tlat}E{tlon:03d}.tif")
            except Exception as e:  # tile over open sea may not exist
                log(f"DEM tile N{tlat}E{tlon} unavailable: {e}")
                continue
            with rasterio.open(src_path) as src:
                b = (max(LON0, tlon) - 0.01, max(LAT0, tlat) - 0.01, min(LON1, tlon + 1) + 0.01, min(LAT1, tlat + 1) + 0.01)
                win = from_bounds(*b, transform=src.transform).round_offsets().round_lengths()
                win = win.intersection(Window(0, 0, src.width, src.height))  # outside the tile reads would shift the grid
                arr = src.read(1, window=win).astype(np.float32)
                tr = src.window_transform(win)
            inside = (LAT >= tlat) & (LAT < tlat + 1) & (LON >= tlon) & (LON < tlon + 1)
            col = (LON[inside] - tr.c) / tr.a - 0.5
            row = (LAT[inside] - tr.f) / tr.e - 0.5
            H[inside] = ndimage.map_coordinates(arr, [row, col], order=1, mode="nearest")
    H = np.nan_to_num(H, nan=0.0)
    # GLO-30 is a surface model. In built-up areas open it with a ~140 m footprint to strip buildings;
    # on hills, parks and rock (Acropolis, Lycabettus, Filopappou) keep the real relief, minus a little for the trees.
    opened = ndimage.gaussian_filter(ndimage.grey_opening(H, size=(7, 7)), 1.2)
    natural = natural_mask(osm, n)
    natural = ndimage.gaussian_filter(natural, 1.5)
    relief = np.maximum(ndimage.gaussian_filter(H, 0.7) - 4.0, opened)
    dtm = opened * (1 - natural) + relief * natural
    # the 30 m DEM shaves hilltops: raise each mapped peak to its surveyed `ele` with a smooth bump
    for lat, lon, ele, name in osm["peaks"]:
        px, pz = to_xz(lat, lon)
        if max(abs(px), abs(pz)) > EXT:
            continue
        cur = float(ndimage.map_coordinates(dtm, [[(pz + EXT) / GRID], [(px + EXT) / GRID]], order=1)[0])
        if ele - cur > 1:
            d2 = (X - px) ** 2 + (Z - pz) ** 2
            dtm += (ele - cur) * np.exp(-d2 / (2 * 55.0 ** 2))
            log(f"peak {name or '?'}: {cur:.0f} → {ele:.0f} m")
    global PLATEAU
    PLATEAU = acropolis_plateau(osm, Terrain(xs, zs, dtm.astype(np.float32)))
    dtm = sculpt(X, Z, dtm, PLATEAU)
    return xs, zs, dtm.astype(np.float32)


PLATEAU = None
TERRAIN = None


def acropolis_plateau(osm, terrain):
    """The Acropolis plateau: concave hull of what stands on the summit (monuments and the fortification walls)."""
    from shapely import MultiPoint, Polygon, concave_hull

    pts = []
    for f in osm["rock"]:
        for r in f["rings"]:
            pts += [to_xz(*p) for p in r]
    wx0, wz1 = to_xz(ROCK[0], ROCK[1])
    wx1, wz0 = to_xz(ROCK[2], ROCK[3])
    for coords in osm["walls"]:
        pts += [p for p in (to_xz(*c) for c in coords) if wx0 <= p[0] <= wx1 and wz0 <= p[1] <= wz1]
    if not pts:
        return None
    a = np.array(pts)
    h = terrain.at(a[:, 0], a[:, 1])
    top_pts = a[h >= ROCK_TOP_MIN - 4]
    hull = concave_hull(MultiPoint(top_pts), ratio=0.5).buffer(4, join_style=1)
    hull = hull.buffer(10, join_style=1).buffer(-10, join_style=1).simplify(1.0)
    if hull.geom_type != "Polygon":
        hull = max(getattr(hull, "geoms", [hull]), key=lambda g: g.area)
    inside = terrain.at(*np.array(hull.exterior.coords).T)
    top = float(np.clip(np.percentile(terrain.at(top_pts[:, 0], top_pts[:, 1]), 85), 148, 158))
    log(f"acropolis plateau {hull.area:.0f} m², top {top:.0f} m (edge ground {inside.min():.0f}..{inside.max():.0f})")
    return {"poly": hull, "top": top}


def sculpt(X, Z, H, plat):
    """Carve the rock into the terrain: a level plateau, sheer cliffs, then a talus slope easing into the ground."""
    if plat is None:
        return H
    import shapely

    poly, top = plat["poly"], plat["top"]
    x0, z0, x1, z1 = poly.bounds
    m = (X > x0 - 140) & (X < x1 + 140) & (Z > z0 - 140) & (Z < z1 + 140)
    if not m.any():
        return H
    px, pz = X[m], Z[m]
    pts = shapely.points(px, pz)
    d = shapely.distance(pts, poly.exterior)
    d = np.where(shapely.contains(poly, pts), -d, d)
    noise = np.sin(px * 0.11 + np.cos(pz * 0.07) * 2.3) * np.cos(pz * 0.13 - px * 0.05) * 3.0
    # the west end (Propylaia) is the one gentle approach; everywhere else the rock falls in cliffs.
    # The visible cliff face is a 3D mesh in the client; the height field only has to stay inside it.
    c = poly.centroid
    ang = np.arctan2(pz - c.y, px - c.x)
    west = np.clip((np.cos(ang - np.pi) - 0.965) / 0.02, 0, 1)
    dd = np.maximum(0, d + noise * 0.4)
    cliff = 30 * (1 - np.exp(-dd / 2.2)) + 0.5 * dd
    ramp = 0.32 * dd + 4 * (1 - np.exp(-dd / 6))
    drop = cliff * (1 - west) + ramp * west
    target = top - drop
    h = H[m]
    # at the foot of the cliffs the DEM still has the old rounded hill, which would bury the cliff face:
    # cut it down to the cliff line, then blend back into the natural slope further out
    w = np.clip((dd - 14) / 40, 0, 1)
    w = w * w * (3 - 2 * w)
    carved = np.minimum(h, target) * (1 - w) + np.maximum(h * 0 + np.minimum(h, target), np.minimum(h, top - 30)) * 0 + h * w
    out = np.where(d <= 0, top, carved)
    H = H.copy()
    H[m] = out
    return H


def natural_mask(osm, n):
    from PIL import Image, ImageDraw

    img = Image.new("L", (n, n), 0)
    dr = ImageDraw.Draw(img)
    for cls, rings, _ in osm["areas"]:
        if cls in ("park", "wood", "scrub", "rock", "grass", "bare"):
            for ring in rings:
                if len(ring) >= 3:
                    dr.polygon([((x + EXT) / GRID, (z + EXT) / GRID) for x, z in (to_xz(*p) for p in ring)], fill=255)
    return np.asarray(img, np.float32) / 255


class Terrain:
    def __init__(self, xs, zs, h):
        self.x0, self.dx, self.h = xs[0], xs[1] - xs[0], h
        self.n = len(xs)
        self.fine = None  # (x0, dx, grid) over the centre, once built

    def at(self, x, z):
        from scipy import ndimage

        x0 = np.asarray(x, np.float64)
        shape = x0.shape
        x = x0.ravel()
        z = np.asarray(z, np.float64).ravel()
        out = ndimage.map_coordinates(self.h, [(z - self.x0) / self.dx, (x - self.x0) / self.dx], order=1, mode="nearest").astype(np.float64)
        if self.fine is not None:
            fx0, fdx, fh = self.fine
            ins = (np.abs(x) < -fx0 - fdx) & (np.abs(z) < -fx0 - fdx)
            if ins.any():
                out[ins] = ndimage.map_coordinates(fh, [(z[ins] - fx0) / fdx, (x[ins] - fx0) / fdx], order=1, mode="nearest")
        return out.reshape(shape)


# --- OSM -------------------------------------------------------------------
HEIGHT_DEFAULT_LEVELS = {"house": 2, "detached": 2, "semidetached_house": 2, "bungalow": 1, "garage": 1, "garages": 1, "shed": 1,
                         "kiosk": 1, "roof": 1, "hut": 1, "cabin": 1, "service": 1, "carport": 1, "greenhouse": 1, "toilets": 1}
BUILDING_KIND = {"church": 2, "chapel": 2, "cathedral": 2, "temple": 2, "mosque": 2, "monastery": 2,
                 "university": 3, "school": 3, "public": 3, "government": 3, "civic": 3, "hospital": 3, "museum": 3,
                 "commercial": 4, "retail": 4, "office": 4, "hotel": 4,
                 "ruins": 5, "roof": 6, "industrial": 7, "warehouse": 7}

GREEN = {
    ("leisure", "park"): "park", ("leisure", "garden"): "park", ("leisure", "playground"): "park", ("leisure", "pitch"): "pitch",
    ("leisure", "stadium"): "pitch", ("leisure", "track"): "pitch", ("leisure", "nature_reserve"): "wood",
    ("landuse", "grass"): "grass", ("landuse", "recreation_ground"): "park", ("landuse", "village_green"): "grass", ("landuse", "meadow"): "grass",
    ("landuse", "forest"): "wood", ("natural", "wood"): "wood", ("natural", "scrub"): "scrub", ("natural", "heath"): "scrub",
    ("natural", "grassland"): "grass", ("landuse", "cemetery"): "cemetery", ("amenity", "grave_yard"): "cemetery",
    ("landuse", "orchard"): "scrub", ("landuse", "vineyard"): "scrub",
    ("natural", "bare_rock"): "rock", ("natural", "rock"): "rock",
    ("natural", "water"): "water", ("water", "pond"): "water", ("leisure", "swimming_pool"): "pool",
    ("landuse", "residential"): "res", ("landuse", "commercial"): "com", ("landuse", "retail"): "com", ("landuse", "industrial"): "ind",
    ("landuse", "railway"): "ind", ("amenity", "parking"): "paved", ("place", "square"): "plaza", ("highway", "pedestrian"): "plaza",
    ("area:highway", "pedestrian"): "plaza", ("amenity", "university"): "campus", ("amenity", "school"): "campus", ("amenity", "hospital"): "campus",
    ("aeroway", "aerodrome"): "paved", ("landuse", "construction"): "bare", ("landuse", "brownfield"): "bare",
}
ROAD_W = {"motorway": 22, "trunk": 18, "primary": 15, "secondary": 12, "tertiary": 10, "motorway_link": 8, "trunk_link": 8,
          "primary_link": 8, "secondary_link": 7, "tertiary_link": 7, "unclassified": 7, "residential": 7, "living_street": 6,
          "service": 4, "pedestrian": 5, "footway": 2.5, "path": 2, "steps": 2.5, "cycleway": 2.5, "track": 3}
MAJOR = {"motorway", "trunk", "primary", "secondary", "motorway_link", "trunk_link", "primary_link"}


def parse_height(t) -> float | None:
    for key in ("height", "building:height"):
        v = t.get(key)
        if v:
            try:
                s = v.replace("m", "").replace(",", ".").strip()
                return float(s.split(";")[0].split()[0])
            except ValueError:
                pass
    v = t.get("building:levels")
    if v:
        try:
            lv = float(v.replace(",", ".").split(";")[0])
            roof = float(t.get("roof:levels", "0").replace(",", ".") or 0)
            return (lv + roof) * 3.2 + 0.8
        except ValueError:
            pass
    return None


def parse_num(v):
    try:
        return float(str(v).replace("m", "").replace(",", ".").strip())
    except (TypeError, ValueError):
        return None


def hash01(i: int) -> float:
    i = (i * 2654435761) & 0xFFFFFFFF
    i ^= i >> 15
    i = (i * 2246822519) & 0xFFFFFFFF
    i ^= i >> 13
    return (i & 0xFFFF) / 65535.0


def inside_ext(lat, lon, half=EXT):
    x, z = to_xz(lat, lon)
    return -half <= x <= half and -half <= z <= half


CORE_PAD = 200
_CORE_LAT = (CENTER[0] - (CORE + CORE_PAD) / M_LAT, CENTER[0] + (CORE + CORE_PAD) / M_LAT)
_CORE_LON = (CENTER[1] - (CORE + CORE_PAD) / M_LON, CENTER[1] + (CORE + CORE_PAD) / M_LON)


def in_core(lat, lon):
    return _CORE_LAT[0] <= lat <= _CORE_LAT[1] and _CORE_LON[0] <= lon <= _CORE_LON[1]


PROP_KINDS = {("highway", "street_lamp"): 0, ("amenity", "bench"): 1, ("man_made", "flagpole"): 2, ("amenity", "fountain"): 3,
              ("shop", "kiosk"): 4, ("amenity", "kiosk"): 4, ("tourism", "artwork"): 5, ("historic", "memorial"): 5, ("historic", "monument"): 5,
              ("railway", "subway_entrance"): 6}


POI_KINDS = [("bike", {("amenity", "bicycle_rental"), ("amenity", "bicycle_parking")}), ("museum", {("tourism", "museum"), ("tourism", "gallery")}),
             ("stage", {("amenity", "theatre"), ("amenity", "cinema"), ("amenity", "arts_centre")}), ("view", {("tourism", "viewpoint")})]


def poi_kind(t):
    for kind, tags in POI_KINDS:
        if any(t.get(k) == v for k, v in tags):
            return kind
    return None


def prop_kind(t):
    for (k, v), kind in PROP_KINDS.items():
        if t.get(k) == v:
            return kind
    return None


ROOF_SHAPES = {"flat": 0, "gabled": 1, "hipped": 2, "half-hipped": 2, "side_half-hipped": 2, "mansard": 2, "gambrel": 2,
               "pyramidal": 3, "skillion": 4, "round_skillion": 4, "dome": 5, "onion": 5, "round": 6}
CSS = {"white": "#ffffff", "black": "#222222", "grey": "#9a9a9a", "gray": "#9a9a9a", "silver": "#c0c0c0", "red": "#b4432f",
       "darkred": "#7d2a1e", "maroon": "#7d2a1e", "brown": "#8a5a3c", "orange": "#d98a3c", "yellow": "#e8cf6a", "beige": "#e6d8b8",
       "tan": "#d2b48c", "ivory": "#f4f0e0", "cream": "#f2e8cf", "green": "#5d8a4e", "darkgreen": "#3f6338", "blue": "#4a6f9a",
       "lightblue": "#a9c6e0", "lightgrey": "#d3d3d3", "lightgray": "#d3d3d3", "darkgrey": "#5a5a5a", "darkgray": "#5a5a5a",
       "pink": "#e6a9a0", "gold": "#cfae4f", "salmon": "#e08b6e", "sienna": "#a0522d", "terracotta": "#c06a45", "khaki": "#c3b091"}


def parse_colour(v):
    if not v:
        return None
    v = v.strip().lower().replace(" ", "")
    v = CSS.get(v, v)
    if v.startswith("#") and len(v) in (4, 7):
        if len(v) == 4:
            v = "#" + "".join(c * 2 for c in v[1:])
        try:
            return int(v[1:], 16)
        except ValueError:
            return None
    return None


def s3db(t):
    """Simple 3D Buildings tags: heights, roof shape and colours."""
    mh = parse_num(t.get("min_height"))
    if mh is None and t.get("building:min_level"):
        lv = parse_num(t.get("building:min_level"))
        mh = lv * 3.2 if lv is not None else None
    return {"h3": parse_height(t), "mh": mh or 0.0, "roof": ROOF_SHAPES.get(t.get("roof:shape", "flat"), 0),
            "roofh": parse_num(t.get("roof:height")), "wcol": parse_colour(t.get("building:colour")), "rcol": parse_colour(t.get("roof:colour"))}


def read_osm(pbf: Path):
    import osmium
    from osmium.filter import KeyFilter, EntityFilter
    from osmium.osm import NODE, WAY, AREA, RELATION

    pad = 0.005
    b = (LAT0 - pad, LON0 - pad, LAT1 + pad, LON1 + pad)

    def in_box(lat, lon):
        return b[0] <= lat <= b[2] and b[1] <= lon <= b[3]

    out = {"pois": [], "cycleways": [], "rock": [], "parts": [], "props": [], "fountains": [], "walls": [], "steps": [], "footways": [], "peaks": [], "cliffs": [], "buildings": [], "areas": [], "roads": [], "rails": {}, "trees": [], "tree_rows": [], "routes": [], "places": [], "coast": []}
    keys = ("building", "building:part", "historic", "highway", "railway", "landuse", "leisure", "natural", "amenity", "place", "area:highway", "aeroway", "route", "water",
            "man_made", "tourism", "shop", "barrier")
    fp = osmium.FileProcessor(str(pbf)).with_locations().with_areas().with_filter(KeyFilter(*keys))
    for o in fp:
        t = o.tags
        if o.is_node():
            loc = o.location
            if not loc.valid() or not in_box(loc.lat, loc.lon):
                continue
            nat = t.get("natural")
            if nat == "tree":
                out["trees"].append((loc.lat, loc.lon, t.get("leaf_type", ""), t.get("species", "") or t.get("genus", "")))
            elif nat == "peak" and parse_num(t.get("ele")):
                out["peaks"].append((loc.lat, loc.lon, parse_num(t.get("ele")), t.get("name:en") or t.get("name", "")))
            elif in_core(loc.lat, loc.lon) and (pk := poi_kind(t)) is not None:
                out["pois"].append((pk, loc.lat, loc.lon, t.get("name:en") or t.get("name", ""), t.get("name", "")))
                if (kind := prop_kind(t)) is not None:
                    out["props"].append((kind, loc.lat, loc.lon, parse_num(t.get("direction")) or 0.0))
            elif in_core(loc.lat, loc.lon) and (kind := prop_kind(t)) is not None:
                out["props"].append((kind, loc.lat, loc.lon, parse_num(t.get("direction")) or 0.0))
            elif t.get("place") in ("suburb", "neighbourhood", "quarter"):
                out["places"].append({"name": t.get("name", ""), "en": t.get("name:en", ""), "kind": t.get("place"), "lat": loc.lat, "lon": loc.lon})
        elif o.is_way():
            nodes = o.nodes
            if len(nodes) < 2:
                continue
            first = nodes[0].location
            last = nodes[len(nodes) - 1].location
            if not (first.valid() and (in_box(first.lat, first.lon) or in_box(last.lat, last.lon))):
                mid = nodes[len(nodes) // 2].location
                if not (mid.valid() and in_box(mid.lat, mid.lon)):
                    continue
            coords = [(n.location.lat, n.location.lon) for n in nodes if n.location.valid()]
            hw = t.get("highway")
            rw = t.get("railway")
            if t.get("natural") == "coastline":
                out["coast"].append(coords)
            if hw in ROAD_W and t.get("area") != "yes":
                out["roads"].append((hw, coords, t.get("tunnel") in ("yes", "building_passage") or t.get("layer", "0").startswith("-"), t.get("bridge") == "yes"))
            if rw in ("subway", "light_rail", "tram", "rail", "narrow_gauge") and t.get("service") not in ("yard", "siding", "spur"):
                tunnel = t.get("tunnel") in ("yes", "covered") or t.get("layer", "0").startswith("-") or t.get("location") == "underground"
                out["rails"][o.id] = {"kind": rw, "coords": coords, "ids": [n.ref for n in nodes], "tunnel": tunnel}
            if t.get("natural") == "tree_row":
                out["tree_rows"].append(coords)
            if in_core(*coords[0]) and (hw == "cycleway" or t.get("cycleway") in ("lane", "track") or t.get("cycleway:right") in ("lane", "track")
                                        or t.get("cycleway:left") in ("lane", "track") or t.get("cycleway:both") in ("lane", "track") or t.get("bicycle") == "designated"):
                out["cycleways"].append(coords)
            if t.get("natural") == "cliff":
                out["cliffs"].append(coords)
            if in_core(*coords[0]):
                if t.get("barrier") in ("wall", "retaining_wall"):
                    out["walls"].append(coords)
                elif hw == "steps":
                    out["steps"].append(coords)
                elif hw in ("footway", "path", "pedestrian") and t.get("area") != "yes":
                    out["footways"].append(coords)
        elif o.is_area():
            try:
                rings = [[(n.lat, n.lon) for n in ring] for ring in o.outer_rings()]
            except Exception:
                continue
            if not rings or not rings[0]:
                continue
            lat, lon = rings[0][0]
            if not in_box(lat, lon):
                continue
            holes = []
            for ring in o.outer_rings():
                holes += [[(n.lat, n.lon) for n in inner] for inner in o.inner_rings(ring)]
            if ROCK[0] <= lat <= ROCK[2] and ROCK[1] <= lon <= ROCK[3] and ("building" in t or "building:part" in t or t.get("historic") == "ruins"):
                out["rock"].append({"rings": rings, "part": "building:part" in t, "building": "building" in t, "h": parse_height(t),
                                    "mh": parse_num(t.get("min_height")), "name": t.get("name:en") or t.get("name", "")})
            if in_core(lat, lon) and (pk := poi_kind(t)) is not None:
                la = sum(p[0] for p in rings[0]) / len(rings[0])
                lo = sum(p[1] for p in rings[0]) / len(rings[0])
                out["pois"].append((pk, la, lo, t.get("name:en") or t.get("name", ""), t.get("name", "")))
            if t.get("amenity") == "fountain" and in_core(lat, lon):
                out["fountains"].append(rings)
            s3 = s3db(t)
            if "building:part" in t and "building" not in t and in_core(lat, lon) and t.get("building:part") not in ("no",):
                out["parts"].append({"id": o.id, "rings": rings, "name": t.get("name:en") or t.get("name", ""), **s3})
            if "building" in t and t.get("building") not in ("no", "construction", "demolished", "proposed"):
                h = parse_height(t)
                bt = t.get("building")
                if bt == "yes":
                    bt = t.get("amenity") or t.get("tourism") or t.get("historic") or "yes"
                out["buildings"].append({"id": o.id, "rings": rings, "h": h, "type": bt, "name": t.get("name:en") or t.get("name", ""), "historic": "historic" in t, **s3})
            for (k, v), cls in GREEN.items():
                if t.get(k) == v:
                    out["areas"].append((cls, rings, holes))
                    break
        elif o.is_relation():
            if t.get("route") in ("subway", "light_rail", "tram", "train") and t.get("type") == "route":
                out["routes"].append({"id": o.id, "route": t.get("route"), "ref": t.get("ref", ""), "name": t.get("name:en") or t.get("name", ""),
                                      "colour": t.get("colour", ""), "ways": [m.ref for m in o.members if m.type == "w"]})
    return out


# --- buildings -------------------------------------------------------------
def bake_buildings(osm, terrain: Terrain, stats):
    from shapely import Polygon, MultiPolygon, union_all, simplify, make_valid
    from shapely.geometry import box

    ax0, az1 = to_xz(ACROPOLIS[0], ACROPOLIS[1])
    ax1, az0 = to_xz(ACROPOLIS[2], ACROPOLIS[3])
    core, mid = [], defaultdict(list)
    named = []
    handmade = []
    for bld in osm["buildings"]:
        for ring in bld["rings"]:
            pts = [to_xz(lat, lon) for lat, lon in ring]
            if len(pts) < 4:
                continue
            xs = [p[0] for p in pts]
            zs = [p[1] for p in pts]
            cx, cz = sum(xs) / len(xs), sum(zs) / len(zs)
            if max(abs(cx), abs(cz)) > MID:
                continue
            if ax0 <= cx <= ax1 and az0 <= cz <= az1:
                continue
            if bld["name"] in HANDMADE and max(abs(cx), abs(cz)) <= CORE:
                handmade.append((HANDMADE[bld["name"]], Polygon(pts)))
                continue
            h = bld["h"] if bld["h"] and bld["h"] > 1 else None  # height=0 is a tagging mistake, not a flat building
            kind = BUILDING_KIND.get(bld["type"], 1 if bld["historic"] else 0)
            if h is None:
                lv = HEIGHT_DEFAULT_LEVELS.get(bld["type"], 4)
                if lv == 4:  # Athens' default: the 4-6 storey polykatoikia
                    lv = 4 + (1 if hash01(bld["id"]) > 0.55 else 0) + (1 if hash01(bld["id"] + 7) > 0.8 else 0)
                h = lv * 3.2 + (0.8 if lv > 1 else 0.3)
                if kind == 2:
                    h = 11.0
            h = float(min(max(h, 2.5), 250))
            poly = Polygon(pts)
            if not poly.is_valid:
                poly = make_valid(poly)
                if not isinstance(poly, (Polygon, MultiPolygon)):
                    parts = [g for g in getattr(poly, "geoms", []) if isinstance(g, Polygon)]
                    if not parts:
                        continue
                    poly = MultiPolygon(parts)
            if poly.area < 6:
                continue
            if max(abs(cx), abs(cz)) <= CORE:
                core.append((poly, h, kind, bld["id"], bld))
                if bld["name"] and kind in (1, 2, 3) and poly.area > 400:
                    named.append({"name": bld["name"], "x": round(cx), "z": round(cz), "h": round(h)})
            else:
                key = (int((cx + MID) // 500), int((cz + MID) // 500))
                mid[key].append((poly, h, kind))
    log(f"buildings: core {len(core)}, mid {sum(len(v) for v in mid.values())} (before merge)")

    tile_of = lambda x, z: min(63, max(0, int((z + MID) // TILE))) * 64 + min(63, max(0, int((x + MID) // TILE)))

    # Simple 3D Buildings: an outline that has building:parts inside is drawn as its parts instead
    from shapely import STRtree
    parts = []
    for prt in osm["parts"]:
        for ring in prt["rings"]:
            pts = [to_xz(lat, lon) for lat, lon in ring]
            if len(pts) < 4:
                continue
            pp = Polygon(pts).buffer(0)
            if pp.is_empty or pp.area < 0.02 or pp.geom_type != "Polygon":  # columns ~1 m², balusters ~0.1 m²
                continue
            c = pp.centroid
            if ax0 <= c.x <= ax1 and az0 <= c.y <= az1:
                continue  # the rock's own monuments are baked separately
            parts.append((pp, prt))
    tree = STRtree([pp.representative_point() for pp, _ in parts]) if parts else None

    def roof_frame(g):
        """Ridge angle (radians, along the longer side) and the short side of the minimum rotated rectangle."""
        r = np.asarray(g.minimum_rotated_rectangle.exterior.coords)
        e1, e2 = r[1] - r[0], r[2] - r[1]
        l1, l2 = np.hypot(*e1), np.hypot(*e2)
        long_e = e1 if l1 >= l2 else e2
        return float(np.arctan2(long_e[1], long_e[0]) % np.pi), float(min(l1, l2))

    def resolve(h, mh, roof, roofh, short):
        """Split a total height into walls and a roof (S3DB: height is the top of the roof)."""
        if roof == 0:
            return h, 0.0
        if roofh is None:
            roofh = {1: 0.29, 2: 0.25, 3: 0.35, 4: 0.15, 5: 0.5, 6: 0.5}[roof] * short
            roofh = min(roofh, 14.0 if roof == 5 else 9.0)
        roofh = max(0.0, min(roofh, max(0.5, (h - mh) * 0.8)))
        return h, roofh

    # lod: 0 = full detail only (near), 1 = merged block only (far), 2 = merged and shown at every distance
    outs = []
    core_tiles = defaultdict(list)
    n_parts = 0
    roof_count = defaultdict(int)

    def emit(g, h, kind, seed, lod, mh=0.0, roof=0, roofh=None, wcol=None, rcol=None):
        c = g.centroid
        ridge, short = roof_frame(g)
        h, roofh = resolve(h, mh, roof, roofh, short)
        roof_count[roof] += 1
        outs.append({"pts": np.asarray(g.exterior.coords)[:-1], "h": h, "kind": kind, "seed": seed, "tile": tile_of(c.x, c.y), "lod": lod,
                     "mh": mh, "roof": roof, "roofh": roofh, "wcol": wcol, "rcol": rcol, "ridge": ridge})

    used_parts = set()
    for poly, h, kind, bid, bld in core:
        inside = []
        if tree is not None:
            inside = [int(i) for i in tree.query(poly, predicate="contains")]
        p = simplify(poly, 0.25)
        for g in getattr(p, "geoms", [p]):
            if not (isinstance(g, Polygon) and g.area >= 6):
                continue
            c = g.centroid
            if inside:
                # parts replace the outline up close; the far block keeps the tallest part's height
                hmax = max([h] + [parts[i][1]["h3"] or 0 for i in inside])
                core_tiles[tile_of(c.x, c.y)].append((g, hmax))
                continue
            emit(g, h, kind, hash01(bid), 0, 0.0, bld.get("roof", 0), bld.get("roofh"), bld.get("wcol"), bld.get("rcol"))
            core_tiles[tile_of(c.x, c.y)].append((g, h))
        used_parts.update(inside)
    for i, (pp, prt) in enumerate(parts):
        c = pp.centroid
        if max(abs(c.x), abs(c.y)) > CORE + 100:
            continue
        h = prt["h3"] if prt["h3"] and prt["h3"] > 0.5 else (prt["mh"] + 3.2)
        mh = max(0.0, min(prt["mh"], h - 0.3))
        g = pp if pp.area < 1 else simplify(pp, 0.05 if pp.area < 20 else 0.15)
        if isinstance(g, Polygon) and g.area >= 0.02:
            emit(g, float(min(h, 250)), 1, hash01(prt["id"]), 0, float(mh), prt["roof"], prt["roofh"], prt["wcol"], prt["rcol"])
            n_parts += 1
            if i not in used_parts:
                core_tiles[tile_of(c.x, c.y)].append((g, h))
    n_core = len(outs)
    log(f"buildings: {n_parts} building:parts, roof shapes {dict(roof_count)}")

    def merged(items, lod, key):
        """Neighbours of similar height fused into block-sized masses."""
        groups = defaultdict(list)
        for poly, h in items:
            groups[int(h // 7)].append((poly, h))
        for _, g in groups.items():
            u = union_all([p.buffer(1.2, join_style="mitre") for p, _ in g]).buffer(-1.2, join_style="mitre")
            h = float(np.mean([hh for _, hh in g]))
            for piece in getattr(u, "geoms", [u]):
                if not isinstance(piece, Polygon) or piece.area < 60:
                    continue
                sp = simplify(piece, 2.0)
                if isinstance(sp, Polygon) and len(sp.exterior.coords) >= 4:
                    emit(sp, h, 0, hash01((key * 7919 + len(outs)) & 0xFFFFFF), lod)

    for t, items in core_tiles.items():
        merged(items, 1, t)
    for key, items in mid.items():
        merged([(p, h) for p, h, _ in items], 2, key[0] * 100 + key[1])
    log(f"buildings: {n_core} core + {len(outs) - n_core} merged blocks (LOD)")

    def rgb565(c):
        if c is None:
            return 0
        c = COLOUR_FIX.get(c, c)
        r, g, b = (c >> 16) & 255, (c >> 8) & 255, c & 255
        return max(1, ((r >> 3) << 11) | ((g >> 2) << 5) | (b >> 3))

    # pack: per building count, height (dm), base elevation (dm), kind, seed; vertices as int16 deltas at 0.5 m
    cnt = np.array([len(o["pts"]) for o in outs], np.uint16)
    hh = np.array([round(o["h"] * 10) for o in outs], np.uint16)
    kinds = np.array([o["kind"] for o in outs], np.uint8)
    seed = np.array([int(o["seed"] * 255) for o in outs], np.uint8)
    tiles = np.array([o["tile"] for o in outs], np.uint16)
    lods = np.array([o["lod"] for o in outs], np.uint8)
    minh = np.array([round(o["mh"] * 10) for o in outs], np.uint16)
    roofs = np.array([o["roof"] for o in outs], np.uint8)
    roofh = np.array([round(o["roofh"] * 10) for o in outs], np.uint16)
    ridge = np.array([round(o["ridge"] / np.pi * 255) for o in outs], np.uint8)
    wcol = np.array([rgb565(o["wcol"]) for o in outs], np.uint16)
    rcol = np.array([rgb565(o["rcol"]) for o in outs], np.uint16)
    allpts = np.concatenate([o["pts"] for o in outs])
    q = np.round(allpts * 2).astype(np.int32)
    starts = np.concatenate([[0], np.cumsum(cnt.astype(np.int64))[:-1]])
    base = np.round(np.minimum.reduceat(terrain.at(allpts[:, 0], allpts[:, 1]), starts) * 10)
    d = np.diff(q, axis=0, prepend=q[:1] * 0)
    d[starts] = q[starts]  # absolute first vertex, deltas after
    assert np.abs(d).max() < 32767
    size = write_pack("buildings.bin.gz", {"cnt": cnt, "h": hh, "base": base.astype(np.int16), "kind": kinds, "seed": seed, "tile": tiles, "lod": lods,
                       "minh": minh, "roof": roofs, "roofh": roofh, "ridge": ridge, "wcol": wcol, "rcol": rcol, "xz": d.astype(np.int16).ravel()},
                      {"q": 0.5, "core": n_core, "tile": TILE, "mid": MID})
    stats["buildings"] = n_core + int((lods == 2).sum())
    lm = []
    for kind, g in handmade:
        r = np.asarray(g.minimum_rotated_rectangle.exterior.coords)
        e1, e2 = r[1] - r[0], r[2] - r[1]
        l1, l2 = float(np.hypot(*e1)), float(np.hypot(*e2))
        ang = float(np.arctan2(*(e1 if l1 >= l2 else e2)[::-1]))
        c = g.centroid
        lm.append({"kind": kind, "x": round(c.x, 2), "z": round(c.y, 2), "len": round(max(l1, l2), 2), "wid": round(min(l1, l2), 2),
                   "ang": round(ang, 4), "g": round(float(terrain.at(np.array([c.x]), np.array([c.y]))[0]), 2)})
    lx, lz = to_xz(*LYCABETTUS)
    lm.append({"kind": "chapel", "x": round(lx, 2), "z": round(lz, 2), "len": 14, "wid": 7, "ang": 0.35, "g": round(float(terrain.at(np.array([lx]), np.array([lz]))[0]), 2)})
    for rings in osm["fountains"]:
        for ring in rings:
            g = Polygon([to_xz(*p) for p in ring])
            c = g.centroid
            if g.is_valid and g.area > 150 and max(abs(c.x), abs(c.y)) <= CORE:  # the big square fountains
                lm.append({"kind": "pool", "x": round(c.x, 2), "z": round(c.y, 2), "len": round((g.area / np.pi) ** 0.5, 2), "wid": 0, "ang": 0,
                           "g": round(float(terrain.at(np.array([c.x]), np.array([c.y]))[0]), 2)})
    write_json("landmarks.json.gz", lm)
    log(f"handmade landmarks: {[x['kind'] for x in lm]}")
    stats["buildings_osm"] = len(core) + sum(len(v) for v in mid.values())
    return size, named


# --- Acropolis monuments (approach from ThreadAI's osm_bake.py) -----------
def bake_monuments(osm, terrain: Terrain):
    """Buildings / building:parts on the rock with their real OSM heights, and the plateau as a pedestal."""
    from shapely import Polygon, Point, unary_union
    from shapely.prepared import prep

    def ring(poly, tol):
        p = poly.simplify(tol, preserve_topology=True)
        if p.geom_type != "Polygon" or p.area < 1:
            return None
        return [round(v, 1) for pt in list(p.exterior.coords)[:-1] for v in pt]

    feats = []
    for f in osm["rock"]:
        for r in f["rings"]:
            poly = Polygon([to_xz(*p) for p in r]).buffer(0)
            if not poly.is_empty and poly.geom_type == "Polygon":
                feats.append((f, poly))
    part_pts = [poly.representative_point() for f, poly in feats if f["part"]]
    monuments = []
    for f, poly in feats:
        if not f["part"] and f["building"] and any(poly.contains(p) for p in part_pts):
            continue  # an outline replaced by its parts (Simple 3D Buildings rule)
        if not f["part"] and not f["building"]:  # ruins without a building tag: low relief
            h, mh = 1.2, 0.0
        else:
            h = f["h"] or 3.2
            mh = f["mh"] or 0.0
        r = ring(poly, 0.15 if f["part"] else 0.4)
        if not r:
            continue
        xs, zs = r[0::2], r[1::2]
        ground = float(terrain.at(np.array(xs), np.array(zs)).min())
        monuments.append({"g": round(ground, 2), "h": round(h, 2), "mh": round(mh, 2), "r": r, **({"name": f["name"]} if f["name"] else {})})
    if not monuments:
        log("monuments: none found on the rock")
        return write_json("acropolis.json.gz", {"monuments": [], "rock": None})
    # monuments standing on the plateau sit on its level top; the rest (Odeon, theatre) on the carved slopes
    hp = prep(PLATEAU["poly"].buffer(2)) if PLATEAU else None
    rock_top = PLATEAU["top"] if PLATEAU else max(m["g"] for m in monuments)
    for m in monuments:
        if hp is not None and hp.contains(Point(m["r"][0], m["r"][1])):
            m["g"] = round(rock_top, 2)
    hull = PLATEAU["poly"] if PLATEAU else None
    rock = {"r": ring(hull, 1.0), "top": round(rock_top, 1), "base": round(rock_top - 30, 1)} if hull is not None else None
    log(f"monuments: {len(monuments)} on the plateau at {rock_top:.0f} m")
    return write_json("acropolis.json.gz", {"monuments": monuments, "rock": rock})


# --- ground map ------------------------------------------------------------
# Living DC's palette: warm stone ground, yellow-green parks, teal water, dark asphalt
COL = {
    "land": (212, 205, 189), "res": (212, 205, 189), "com": (208, 201, 185), "ind": (198, 192, 178), "campus": (214, 208, 190),
    "park": (178, 196, 112), "grass": (185, 196, 129), "pitch": (160, 187, 100), "wood": (129, 157, 76), "scrub": (167, 178, 112),
    "cemetery": (170, 186, 120), "rock": (206, 196, 172), "bare": (210, 202, 184), "paved": (192, 185, 170), "plaza": (222, 215, 198),
    "water": (43, 127, 120), "pool": (57, 140, 132), "sea": (43, 127, 120),
    "road": (120, 121, 117), "road_major": (98, 100, 98), "casing": (176, 169, 154), "foot": (214, 207, 190), "rail": (110, 104, 96),
    "steps": (226, 219, 202), "stepline": (170, 162, 146), "wall": (150, 142, 126),
}
AREA_ORDER = ["res", "com", "ind", "campus", "bare", "paved", "cemetery", "scrub", "grass", "wood", "park", "pitch", "rock", "plaza", "water", "pool"]


def sea_polygon(osm):
    """Sea = parts of the box on the water side of the coastline (OSM coastlines keep land on the left)."""
    from shapely import LineString, box, polygonize, unary_union, Point
    from shapely.ops import linemerge

    bx = box(-EXT, -EXT, EXT, EXT)
    lines = [LineString([to_xz(*p) for p in c]) for c in osm["coast"] if len(c) >= 2]
    if not lines:
        return None
    merged = linemerge(unary_union(lines))
    noded = unary_union([merged.intersection(bx.buffer(50)), bx.exterior])
    parts = list(polygonize(list(getattr(noded, "geoms", [noded]))).geoms)
    sea = []
    for poly in parts:
        if not poly.intersects(bx):
            continue
        # find the coastline segment nearest an interior point; water lies to its right
        pt = poly.representative_point()
        best, side = 1e18, 0
        for ln in getattr(merged, "geoms", [merged]):
            d = ln.distance(pt)
            if d < best:
                s = ln.project(pt)
                a = ln.interpolate(max(0, s - 1))
                b = ln.interpolate(min(ln.length, s + 1))
                cross = (b.x - a.x) * (pt.y - a.y) - (b.y - a.y) * (pt.x - a.x)
                best, side = d, cross
        # x east, z south: z points "down" in map view, so left/right flips relative to lat/lon
        if side > 0:
            sea.append(poly.intersection(bx))
    return unary_union(sea) if sea else None


def bake_ground(osm, stats, terrain=None):
    from PIL import Image, ImageDraw
    from shapely import Polygon

    sea = sea_polygon(osm)
    sizes = 0
    for name, half, px, minor in (("ground_far.png", EXT, 4096, False), ("ground_core.png", 2048, 6144, True)):
        s = px / (2 * half)
        img = Image.new("RGB", (px, px), COL["land"])
        dr = ImageDraw.Draw(img)

        def P(lat, lon):
            x, z = to_xz(lat, lon)
            return ((x + half) * s, (z + half) * s)

        def PX(x, z):
            return ((x + half) * s, (z + half) * s)

        if sea is not None:
            for g in getattr(sea, "geoms", [sea]):
                if isinstance(g, Polygon):
                    dr.polygon([PX(x, z) for x, z in g.exterior.coords], fill=COL["sea"])
        for cls in AREA_ORDER:
            for c, rings, holes in osm["areas"]:
                if c != cls:
                    continue
                for ring in rings:
                    if len(ring) >= 3:
                        dr.polygon([P(*p) for p in ring], fill=COL[cls])
                for ring in holes:
                    if len(ring) >= 3 and cls not in ("res", "com", "ind"):
                        dr.polygon([P(*p) for p in ring], fill=COL["land"])
        roads = sorted(osm["roads"], key=lambda r: ROAD_W[r[0]])
        for pass_ in ("casing", "fill"):
            for hw, coords, tunnel, bridge in roads:
                if tunnel:
                    continue
                if not minor and hw not in MAJOR and hw not in ("tertiary", "residential", "unclassified", "living_street"):
                    continue
                w = ROAD_W[hw]
                if hw in ("footway", "path", "steps", "cycleway", "track"):
                    if pass_ == "fill":
                        dr.line([P(*p) for p in coords], fill=COL["foot"], width=max(1, round(w * s)))
                    continue
                if pass_ == "casing":
                    dr.line([P(*p) for p in coords], fill=COL["casing"], width=max(1, round((w + 2.5) * s)), joint="curve")
                else:
                    dr.line([P(*p) for p in coords], fill=COL["road_major"] if hw in MAJOR else COL["road"], width=max(1, round(w * s)), joint="curve")
        if minor and terrain is not None:
            # Lycabettus' bare limestone crest, painted wherever the ground is high and close to the summit
            lx, lz = to_xz(*LYCABETTUS)
            n = 260
            gx = np.linspace(lx - 300, lx + 300, n)
            GX, GZ = np.meshgrid(gx, np.linspace(lz - 300, lz + 300, n))
            hgt = terrain.at(GX.ravel(), GZ.ravel()).reshape(GX.shape)
            rough = 0.5 + 0.5 * np.sin(GX * 0.09 + np.cos(GZ * 0.07) * 2) * np.cos(GZ * 0.11 - GX * 0.03)
            k = np.clip((hgt - 236 + rough * 14) / 14, 0, 1) * np.clip((190 - np.hypot(GX - lx, GZ - lz)) / 60, 0, 1)
            rock = Image.fromarray((k * 255).astype(np.uint8)).resize((round(600 * s), round(600 * s)), Image.BILINEAR)
            img.paste(Image.new("RGB", rock.size, (214, 206, 186)), (round((lx - 300 + half) * s), round((lz - 300 + half) * s)), rock)
        if minor and PLATEAU:
            from shapely import Polygon as SPoly
            for buf, colr in ((150, (176, 184, 122)), (60, (168, 178, 112)), (0, (226, 216, 194))):  # scrubby hillside, then the plateau
                g = PLATEAU["poly"].buffer(buf, join_style=1) if buf else PLATEAU["poly"]
                dr.polygon([PX(x, z) for x, z in g.exterior.coords], fill=colr)
        if minor:
            # squares and their furniture of the ground: footpaths, marble steps, low walls, fountain basins
            for coords in osm["footways"]:
                dr.line([P(*p) for p in coords], fill=COL["foot"], width=max(1, round(2.2 * s)), joint="curve")
            for coords in osm["steps"]:
                dr.line([P(*p) for p in coords], fill=COL["stepline"], width=max(2, round(4.2 * s)))
                dr.line([P(*p) for p in coords], fill=COL["steps"], width=max(1, round(3.0 * s)))
            for coords in osm["walls"]:
                dr.line([P(*p) for p in coords], fill=COL["wall"], width=max(1, round(0.8 * s)))
            for rings in osm["fountains"]:
                for ring in rings:
                    if len(ring) >= 3:
                        dr.polygon([P(*p) for p in ring], fill=COL["pool"], outline=COL["stepline"])
        for r in osm["rails"].values():
            if not r["tunnel"]:
                dr.line([P(*p) for p in r["coords"]], fill=COL["rail"], width=max(1, round(3 * s)))
        q = img.quantize(colors=96, method=Image.Quantize.MEDIANCUT, dither=Image.Dither.NONE)
        q.save(OUT / name, optimize=True)
        size = (OUT / name).stat().st_size
        log(f"wrote {name}: {size / 1e6:.2f} MB ({px}px over {2 * half / 1000:.1f} km)")
        sizes += size
    stats["roads"] = len(osm["roads"])
    return sizes, sea


# --- trees -----------------------------------------------------------------
def bake_trees(osm, terrain: Terrain, sea, stats, cap=180_000):
    from shapely import Polygon, prepared, Point
    from shapely import contains_xy

    rng = np.random.default_rng(1821)
    pts = []  # x, z, height, type(0 broadleaf,1 conifer/pine,2 cypress,3 olive/scrub)
    for lat, lon, leaf, sp in osm["trees"]:
        x, z = to_xz(lat, lon)
        if max(abs(x), abs(z)) <= EXT:
            typ = 1 if leaf == "needleleaved" or "Pinus" in sp else 2 if "Cupressus" in sp else 3 if "Olea" in sp else 0
            pts.append((x, z, 7 + rng.random() * 5, typ))
    n_osm = len(pts)
    for coords in osm["tree_rows"]:
        xz = np.array([to_xz(*p) for p in coords])
        for a, b in zip(xz[:-1], xz[1:]):
            L = float(np.hypot(*(b - a)))
            for t in np.arange(0, L, 8.0) / max(L, 1e-6):
                p = a + (b - a) * t
                pts.append((p[0], p[1], 7 + rng.random() * 4, 0))
    n_rows = len(pts) - n_osm
    density = {"park": 1 / 110, "wood": 1 / 55, "scrub": 1 / 380, "cemetery": 1 / 160, "grass": 1 / 900, "campus": 1 / 900}
    for cls, rings, holes in osm["areas"]:
        dens = density.get(cls)
        if not dens:
            continue
        for ring in rings:
            if len(ring) < 3:
                continue
            poly = Polygon([to_xz(*p) for p in ring])
            if not poly.is_valid:
                poly = poly.buffer(0)
            x0, z0, x1, z1 = poly.bounds
            if x1 < -EXT or x0 > EXT or z1 < -EXT or z0 > EXT:
                continue
            d = max(abs(poly.centroid.x), abs(poly.centroid.y))
            falloff = 1.0 if d < MID else 0.45  # thinner far away: fog hides them anyway
            n = int(poly.area * dens * falloff)
            if n == 0:
                continue
            cand = np.column_stack([rng.uniform(x0, x1, n * 3), rng.uniform(z0, z1, n * 3)])
            cand = cand[contains_xy(poly, cand[:, 0], cand[:, 1])][:n]
            typ = 1 if cls == "wood" else 3 if cls == "scrub" else 2 if cls == "cemetery" and rng.random() < 0.6 else 0
            for x, z in cand:
                t = typ if rng.random() > 0.25 else (1 if typ == 0 else 0)
                h = (4 + rng.random() * 3) if t == 3 else (8 + rng.random() * 7)
                pts.append((x, z, h, t))
    arr = np.array(pts, np.float32)
    arr = arr[(np.abs(arr[:, 0]) <= EXT) & (np.abs(arr[:, 1]) <= EXT)]
    if PLATEAU:
        from shapely import contains_xy
        arr = arr[~contains_xy(PLATEAU["poly"].buffer(14), arr[:, 0], arr[:, 1])]
        ring = PLATEAU["poly"].buffer(170).difference(PLATEAU["poly"].buffer(18))
        x0, z0, x1, z1 = ring.bounds
        cand = np.column_stack([rng.uniform(x0, x1, 9000), rng.uniform(z0, z1, 9000)])
        cand = cand[contains_xy(ring, cand[:, 0], cand[:, 1])]
        # keep it to open ground: not on buildings (the city buildings list is not here, so stay above the streets)
        hc = terrain.at(cand[:, 0], cand[:, 1])
        cand = cand[hc > 82][:1400]
        types = rng.choice([1, 3, 2, 0], size=len(cand), p=[0.4, 0.3, 0.15, 0.15])
        hts = np.where(types == 3, 4 + rng.random(len(cand)) * 3, np.where(types == 2, 9 + rng.random(len(cand)) * 5, 7 + rng.random(len(cand)) * 6))
        arr = np.vstack([arr, np.column_stack([cand, hts, types]).astype(np.float32)])
        log(f"acropolis slopes: {len(cand)} trees")
    # Lycabettus' crest is bare limestone: no trees above ~225 m within 260 m of the summit
    lx, lz = to_xz(*LYCABETTUS)
    ty = terrain.at(arr[:, 0], arr[:, 1])
    arr = arr[~((np.hypot(arr[:, 0] - lx, arr[:, 1] - lz) < 170) & (ty > 242))]
    if sea is not None:
        arr = arr[~contains_xy(sea, arr[:, 0], arr[:, 1])]
    if len(arr) > cap:  # keep every OSM tree, thin the scatter
        keep = np.concatenate([np.arange(min(n_osm + n_rows, len(arr))), rng.choice(np.arange(n_osm + n_rows, len(arr)), cap - (n_osm + n_rows), replace=False)])
        arr = arr[np.sort(keep)]
    # sort into 1 km cells so the client can build frustum-culled chunks
    cell = ((arr[:, 1] + EXT) // 1024).astype(int) * 64 + ((arr[:, 0] + EXT) // 1024).astype(int)
    arr = arr[np.argsort(cell, kind="stable")]
    y = terrain.at(arr[:, 0], arr[:, 1])
    size = write_pack("trees.bin.gz", {
        "x": np.round(arr[:, 0] * 2).astype(np.int16), "z": np.round(arr[:, 1] * 2).astype(np.int16),
        "y": np.round(y * 10).astype(np.int16), "h": np.round(arr[:, 2] * 10).astype(np.uint8), "t": arr[:, 3].astype(np.uint8)}, {"q": 0.5})
    stats.update(trees=int(len(arr)), trees_osm=n_osm, trees_rows=n_rows)
    log(f"trees: {len(arr)} ({n_osm} mapped, {n_rows} from tree rows, rest scattered in parks)")
    return size


# --- terrain file ----------------------------------------------------------
def write_terrain(xs, h, sea):
    from shapely import contains_xy

    X, Z = np.meshgrid(xs, xs)
    hh = h.copy()
    if sea is not None:
        m = contains_xy(sea, X.ravel(), Z.ravel()).reshape(X.shape)
        hh[m] = np.minimum(hh[m], -1.5)
    size = write_pack("terrain.bin.gz", {"h": np.round(hh * 10).astype(np.int16)}, {"n": len(xs), "ext": EXT, "step": GRID})
    # a 5 m grid for the centre (bicubic from the 20 m one), so slopes and summits stay sharp up close
    from scipy import ndimage

    half, step = 2048, 5
    n = int(2 * half / step) + 1
    fx = (np.linspace(-half, half, n) + EXT) / GRID
    FX, FZ = np.meshgrid(fx, fx)
    fine = ndimage.map_coordinates(hh, [FZ, FX], order=3, mode="nearest")
    gx = np.linspace(-half, half, n)
    GX, GZ = np.meshgrid(gx, gx)
    fine = sculpt(GX, GZ, fine, PLATEAU)  # the cliffs again, at 5 m they stay sharp
    if TERRAIN is not None:
        TERRAIN.fine = (-half, step, fine.astype(np.float32))
    return size + write_pack("terrain_core.bin.gz", {"h": np.round(fine * 10).astype(np.int16)}, {"n": n, "ext": half, "step": step})


# --- metro / tram from GTFS + OSM -----------------------------------------
LINES = {"M1": ("subway", "1", "#00a651"), "M2": ("subway", "2", "#e2231a"), "M3": ("subway", "3", "#0072bc"),
         "T6": ("tram", "6", "#f39200"), "T7": ("tram", "7", "#f39200")}
NAMES_EN = {}


def gtfs_secs(s):
    h, m, x = s.split(":")
    return int(h) * 3600 + int(m) * 60 + int(x)


def bake_metro(osm, terrain: Terrain, stats):
    from scipy.sparse import csr_matrix
    from scipy.sparse.csgraph import dijkstra

    z = zipfile.ZipFile(fetch(GTFS_URL, "stasy_gtfs.zip"))
    rd = lambda n: list(csv.DictReader(io.TextIOWrapper(z.open(n), "utf-8-sig")))
    routes = {r["route_id"]: r["route_short_name"] for r in rd("routes.txt")}
    stops = {s["stop_id"]: s for s in rd("stops.txt")}
    cal = defaultdict(set)
    for c in rd("calendar_dates.txt"):
        if c["exception_type"] == "1":
            cal[c["date"]].add(c["service_id"])
    import datetime as dt

    holidays = {"0815"}

    def pick(weekday_set):
        for d in sorted(cal):
            day = dt.date(int(d[:4]), int(d[4:6]), int(d[6:]))
            if day.weekday() in weekday_set and d[4:] not in holidays:
                return d
        return None

    service_days = {"weekday": pick({2}), "saturday": pick({5}), "sunday": pick({6})}
    log(f"gtfs service days: {service_days}")
    trips = {t["trip_id"]: t for t in rd("trips.txt")}
    times = defaultdict(list)
    with z.open("stop_times.txt") as f:
        for r in csv.DictReader(io.TextIOWrapper(f, "utf-8-sig")):
            times[r["trip_id"]].append((int(r["stop_sequence"]), r["stop_id"], gtfs_secs(r["arrival_time"]), gtfs_secs(r["departure_time"])))

    # rail graph per OSM line
    rails = osm["rails"]
    out_lines = []
    for code, (route_type, ref, colour) in LINES.items():
        rels = [r for r in osm["routes"] if (r["route"] == route_type or (route_type == "subway" and r["route"] in ("light_rail", "train"))) and r["ref"].lstrip("ΜMΤT ") == ref]
        way_ids = {w for r in rels for w in r["ways"] if w in rails}
        if not way_ids:  # fall back to every rail of that kind
            kinds = {"subway", "light_rail", "rail"} if route_type == "subway" else {"tram"}
            way_ids = {k for k, v in rails.items() if v["kind"] in kinds}
        node_xy, edges = {}, []
        for w in way_ids:
            r = rails[w]
            for (lat, lon), nid in zip(r["coords"], r["ids"]):
                node_xy[nid] = (*to_xz(lat, lon), r["tunnel"])
            for a, b in zip(r["ids"][:-1], r["ids"][1:]):
                edges.append((a, b))
        ids = list(node_xy)
        idx = {n: i for i, n in enumerate(ids)}
        P = np.array([node_xy[n][:2] for n in ids])
        T = np.array([node_xy[n][2] for n in ids], bool)
        ea = np.array([idx[a] for a, b in edges])
        eb = np.array([idx[b] for a, b in edges])
        w = np.hypot(*(P[ea] - P[eb]).T) + 1e-3
        G = csr_matrix((np.concatenate([w, w]), (np.concatenate([ea, eb]), np.concatenate([eb, ea]))), shape=(len(ids), len(ids)))

        # trip patterns for each service day
        rid = [k for k, v in routes.items() if v == code]
        services = {}
        pattern_ids = {}
        patterns = []
        for day, date in service_days.items():
            sids = cal.get(date, set())
            per = defaultdict(list)
            for tid, t in trips.items():
                if t["route_id"] in rid and t["service_id"] in sids and tid in times:
                    st = sorted(times[tid])
                    seq = tuple(s for _, s, _, _ in st)
                    per[seq].append([(a, d) for _, _, a, d in st])
            day_out = []
            for seq, runs in per.items():
                if seq not in pattern_ids:
                    pattern_ids[seq] = len(patterns)
                    patterns.append(seq)
                runs.sort()
                t0 = np.array([r[0][1] for r in runs])
                offs = np.median(np.array([[a - r[0][1] for a, _ in r] for r in runs]), axis=0)
                dwell = np.median(np.array([[d - a for a, d in r] for r in runs]), axis=0)
                day_out.append({"p": pattern_ids[seq], "start": t0.tolist(), "arr": offs.round().astype(int).tolist(), "dwell": dwell.round().astype(int).tolist()})
            services[day] = day_out

        # geometry for each pattern: chain stop-to-stop shortest paths
        pat_out = []
        for seq in patterns:
            pts, s_at, tun = [], [], []
            prev = None
            snapped = []
            for sid in seq:
                s = stops[sid]
                x, zz = to_xz(float(s["stop_lat"]), float(s["stop_lon"]))
                if len(P):
                    j = int(np.argmin(np.hypot(P[:, 0] - x, P[:, 1] - zz)))
                    snapped.append((j, float(np.hypot(P[j, 0] - x, P[j, 1] - zz)), x, zz))
                else:
                    snapped.append((None, 1e9, x, zz))
            for k, (j, dist, x, zz) in enumerate(snapped):
                if k == 0:
                    pts.append((x, zz) if j is None or dist > 300 else tuple(P[j]))
                    tun.append(bool(T[j]) if j is not None else False)
                    s_at.append(0.0)
                    continue
                pj = snapped[k - 1][0]
                seg = None
                if j is not None and pj is not None and dist < 300 and snapped[k - 1][1] < 300:
                    dmat, pred = dijkstra(G, indices=pj, return_predecessors=True, limit=15000)
                    if np.isfinite(dmat[j]):
                        path = [j]
                        while path[-1] != pj:
                            path.append(pred[path[-1]])
                        seg = path[::-1][1:]
                if seg is None:
                    seg_pts, seg_t = [(x, zz)], [False]
                else:
                    seg_pts, seg_t = [tuple(P[i]) for i in seg], [bool(T[i]) for i in seg]
                for p, tt in zip(seg_pts, seg_t):
                    pts.append(p)
                    tun.append(tt)
                L = 0.0
                for a, b in zip(pts[:-1], pts[1:]):
                    L += math.hypot(b[0] - a[0], b[1] - a[1])
                s_at.append(L)
            arr = np.array(pts)
            y = terrain.at(arr[:, 0], arr[:, 1])
            pat_out.append({
                "stops": [stops[s]["stop_name"] for s in seq],
                "s": [round(v, 1) for v in s_at],
                "path": np.round(np.column_stack([arr, y]), 1).ravel().tolist(),
                "tunnel": [1 if t else 0 for t in tun],
            })
        out_lines.append({"id": code, "colour": colour, "kind": route_type, "patterns": pat_out, "services": services})
        log(f"{code}: {len(rels)} OSM relations, {len(way_ids)} ways, {len(patterns)} patterns, trips/day {sum(len(s['start']) for s in services['weekday'])}")
    stats["metro_lines"] = len(out_lines)
    return write_json("metro.json.gz", {"days": service_days, "lines": out_lines})


# --- rails for drawing -----------------------------------------------------
def bake_rails(osm):
    lines = []
    for r in osm["rails"].values():
        xz = [to_xz(*p) for p in r["coords"]]
        if all(max(abs(x), abs(z)) > EXT for x, z in xz):
            continue
        lines.append({"k": r["kind"][0], "t": 1 if r["tunnel"] else 0, "p": [round(v, 1) for xy in xz for v in xy]})
    return write_json("rails.json.gz", lines)


def bake_props(osm, terrain: Terrain):
    """Street furniture in the core: lamps, benches, flagpoles, fountains, kiosks, artworks/memorials, metro entrances."""
    from shapely import Polygon

    items = [(k, *to_xz(lat, lon), d) for k, lat, lon, d in osm["props"]]
    for rings in osm["fountains"]:  # fountain areas: one prop at the centre, sized from the basin
        for ring in rings:
            if len(ring) >= 4:
                g = Polygon([to_xz(*p) for p in ring])
                if g.is_valid and g.area > 4:
                    c = g.centroid
                    items.append((3, c.x, c.y, min(255, (g.area / np.pi) ** 0.5 * 4)))
    arr = np.array(items, np.float32) if items else np.zeros((0, 4), np.float32)
    arr = arr[(np.abs(arr[:, 1]) <= CORE + 200) & (np.abs(arr[:, 2]) <= CORE + 200)]
    y = terrain.at(arr[:, 1], arr[:, 2])
    counts = {n: int((arr[:, 0] == k).sum()) for k, n in enumerate(["lamp", "bench", "flag", "fountain", "kiosk", "art", "metro"])}
    log(f"props: {counts}")
    return write_pack("props.bin.gz", {"k": arr[:, 0].astype(np.uint8), "x": np.round(arr[:, 1] * 2).astype(np.int16), "z": np.round(arr[:, 2] * 2).astype(np.int16),
                                       "y": np.round(y * 10).astype(np.int16), "d": np.round(arr[:, 3]).astype(np.uint8)}, {"q": 0.5, "counts": counts})


def bake_pois(osm, terrain: Terrain):
    """Round map icons: bikes, museums, theatres/cinemas, viewpoints (OSM) and metro/tram stations (STASY GTFS)."""
    seen, pois = set(), []
    for kind, lat, lon, en, el in osm["pois"]:
        x, z = to_xz(lat, lon)
        key = (kind, round(x / 15), round(z / 15))  # a node and its area, or duplicates: keep one
        if key in seen or max(abs(x), abs(z)) > CORE + 200:
            continue
        seen.add(key)
        pois.append({"k": kind, "x": round(x, 1), "z": round(z, 1), "en": en, "el": el or en})
    zf = zipfile.ZipFile(fetch(GTFS_URL, "stasy_gtfs.zip"))
    rd = lambda n: list(csv.DictReader(io.TextIOWrapper(zf.open(n), "utf-8-sig")))
    routes = {r["route_id"]: r["route_short_name"] for r in rd("routes.txt")}
    trip_route = {t["trip_id"]: routes[t["route_id"]] for t in rd("trips.txt")}
    stop_lines = defaultdict(set)
    with zf.open("stop_times.txt") as f:
        for r in csv.DictReader(io.TextIOWrapper(f, "utf-8-sig")):
            stop_lines[r["stop_id"]].add(trip_route.get(r["trip_id"], ""))
    by_name = {}
    for st in rd("stops.txt"):
        x, z = to_xz(float(st["stop_lat"]), float(st["stop_lon"]))
        if max(abs(x), abs(z)) > CORE + 600:
            continue
        b = by_name.setdefault(st["stop_name"], {"x": [], "z": [], "lines": set()})
        b["x"].append(x); b["z"].append(z); b["lines"] |= stop_lines[st["stop_id"]]
    for name, b in by_name.items():
        lines = sorted(l for l in b["lines"] if l)
        if lines:
            pois.append({"k": "tram" if all(l.startswith("T") for l in lines) else "metro", "x": round(float(np.mean(b["x"])), 1), "z": round(float(np.mean(b["z"])), 1),
                         "el": name.title(), "en": name.title(), "lines": lines})
    for p in pois:
        p["y"] = round(float(terrain.at(np.array([p["x"]]), np.array([p["z"]]))[0]), 1)
    cyc = [[round(v, 1) for la, lo in c for v in to_xz(la, lo)] for c in osm["cycleways"]]
    counts = defaultdict(int)
    for p in pois:
        counts[p["k"]] += 1
    log(f"pois: {dict(counts)}, cycleways {len(cyc)}")
    return write_json("pois.json.gz", {"pois": pois, "cycleways": cyc})


def bake_places(osm, named):
    places = []
    for p in osm["places"]:
        x, z = to_xz(p["lat"], p["lon"])
        if max(abs(x), abs(z)) <= MID and p["name"]:
            places.append({"el": p["name"], "en": p["en"] or p["name"], "kind": p["kind"], "x": round(x), "z": round(z)})
    return write_json("places.json.gz", {"places": places, "buildings": named[:400]})


def main():
    global T0
    T0 = time.perf_counter()
    ap = argparse.ArgumentParser()
    ap.add_argument("--pbf", help="use a local .osm.pbf instead of downloading the Greece extract")
    args = ap.parse_args()
    OUT.mkdir(parents=True, exist_ok=True)
    stats: dict = {}
    sizes = 0

    pbf = Path(args.pbf) if args.pbf else fetch(PBF_URL, "greece-latest.osm.pbf")
    import pickle

    pk = CACHE / f"osm_{int(pbf.stat().st_mtime)}_{EXT}.pickle"
    if pk.exists():
        osm = pickle.loads(pk.read_bytes())
    else:
        osm = read_osm(pbf)
        pk.write_bytes(pickle.dumps(osm, protocol=5))
    log("osm: " + ", ".join(f"{k} {len(v)}" for k, v in osm.items()))

    global TERRAIN
    xs, zs, h = bake_terrain(osm)
    terrain = TERRAIN = Terrain(xs, zs, h)
    log(f"terrain {h.shape}, {h.min():.0f}..{h.max():.0f} m")

    s, sea = bake_ground(osm, stats, terrain)
    sizes += s
    sizes += write_terrain(xs, h, sea)
    s, named = bake_buildings(osm, terrain, stats)
    sizes += s
    sizes += bake_monuments(osm, terrain)
    sizes += bake_trees(osm, terrain, sea, stats)
    sizes += bake_rails(osm)
    sizes += bake_metro(osm, terrain, stats)
    sizes += bake_places(osm, named)
    sizes += bake_props(osm, terrain)
    sizes += bake_pois(osm, terrain)

    meta = {"center": CENTER, "ext": EXT, "mid": MID, "core": CORE, "grid": GRID, "ground": {"far": EXT, "core": 2048},
            "acropolis": ACROPOLIS, "generated": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()), "stats": stats,
            "bytes": sizes}
    (OUT / "meta.json").write_text(json.dumps(meta, indent=1))
    log(f"total {sizes / 1e6:.2f} MB; stats {stats}")
    if sizes > BUDGET_MB * 1e6:
        sys.exit(f"over budget: {sizes / 1e6:.1f} MB > {BUDGET_MB} MB")


if __name__ == "__main__":
    main()
