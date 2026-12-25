"""Turn swisstopo's map data (swissTLMRegio) into map.js, which the game draws itself.

Usage: python3 get_map.py [folder with the two .gpkg files]
Without a folder it downloads them first (about 170 MB). Needs: pip install shapely

A .gpkg file is a normal SQLite database with shapes in it. This script picks what
a simple map needs, drops tiny details, and writes every shape as text.
All positions are LV95, the Swiss grid, saved in steps of 10 metres.
"""
import json
import sqlite3
import sys
import tempfile
import urllib.request
import zipfile
from pathlib import Path

import numpy as np
import shapely

ROOT = Path(__file__).parent.parent
URL = "https://data.geo.admin.ch/ch.swisstopo.swisstlmregio/swisstlmregio_2026/swisstlmregio_2026_2056.gpkg.zip"
WEST, EAST, SOUTH, NORTH = 2470000, 2850000, 1065000, 1305000
CELL = 20000                                    # shapes are grouped in squares of 20 km

if len(sys.argv) > 1:
    folder = Path(sys.argv[1])
else:
    folder = Path(tempfile.mkdtemp())
    urllib.request.urlretrieve(URL, folder / "map.zip")
    zipfile.ZipFile(folder / "map.zip").extractall(folder)
product = sqlite3.connect(folder / "swissTLMRegio_Product_LV95.gpkg")
borders = sqlite3.connect(folder / "swissTLMRegio_BOUNDARIES_LV95.gpkg")


def shape_bytes(blob):
    """A .gpkg shape is a short header followed by the standard format shapely reads."""
    envelope = {0: 0, 1: 32, 2: 48, 3: 48, 4: 64}[(blob[3] >> 1) & 7]
    return blob[8 + envelope:]


def read(database, table, where):
    rows = database.execute(f'SELECT geom FROM "{table}" WHERE {where}').fetchall()
    shapes = shapely.force_2d(shapely.from_wkb([shape_bytes(row[0]) for row in rows]))
    return shapes[shapely.intersects(shapes, shapely.box(WEST, SOUTH, EAST, NORTH))]


def write_line(points):
    """'x y dx dy dx dy ...': the start, then only the steps, which are short numbers."""
    grid = np.round((points - [WEST, NORTH]) / [10, -10]).astype(int)
    steps = np.diff(grid, axis=0)
    steps = steps[np.any(steps != 0, axis=1)]
    return " ".join(map(str, [*grid[0], *steps.ravel()]))


def pack(shapes, detail, smallest=0):
    """Simplify shapes and group them by square: [[west, south, east, north, text], ...]"""
    if smallest:
        shapes = shapes[shapely.area(shapes) >= smallest]
    shapes = shapely.simplify(shapes, detail)
    cells = {}
    for shape, box in zip(shapes, shapely.bounds(shapes)):
        if shape.is_empty:
            continue
        if smallest:
            lines = [ring for polygon in shapely.get_parts(shape)
                     for ring in [polygon.exterior, *polygon.interiors]
                     if abs(shapely.area(shapely.Polygon(ring))) >= smallest]
        else:
            lines = [shape]
        text = ";".join(write_line(shapely.get_coordinates(line)) for line in lines)
        key = (int((box[0] + box[2]) / 2 // CELL), int((box[1] + box[3]) / 2 // CELL))
        cells.setdefault(key, []).append((box, text))
    packed = []
    for content in cells.values():
        boxes = np.array([box for box, _ in content])
        packed.append([*map(int, [*boxes[:, :2].min(axis=0), *boxes[:, 2:].max(axis=0)]),
                       ";".join(text for _, text in content)])
    return packed


def lines(shapes, detail, shortest=0):
    """Join pieces that belong together, then pack them."""
    joined = shapely.get_parts(shapely.line_merge(shapely.union_all(shapes)))
    return pack(joined[shapely.length(joined) > shortest], detail)


country = shapely.union_all(read(borders, "swisstlmregio_landesgebiet", "icc = 'CH'"))
near = shapely.simplify(country.buffer(1500), 300)
shapely.prepare(near)
inside = lambda shapes: shapes[shapely.intersects(near, shapes)]

COVER, ROAD, RAIL = "tlmregio_landcover_landcover", "tlmregio_transportation_road", "tlmregio_transportation_railway"
water = read(product, COVER, "objval IN ('See', 'Stausee')")
woods = shapely.intersection(inside(read(product, COVER, "objval = 'Wald'")), near)
towns = read(product, COVER, "objval IN ('Siedl', 'Stadtzentr')")
ice = inside(read(product, COVER, "objval = 'Gletscher'"))
rivers = read(product, "tlmregio_hydrography_flowingwater", "objval = 'Fluss' AND klasse <= 7")
big_rivers = inside(read(product, "tlmregio_hydrography_flowingwater", "objval = 'Fluss' AND klasse <= 5"))
streams = inside(read(product, "tlmregio_hydrography_flowingwater", "objval = 'Fluss' AND klasse > 7"))
open_air = "construct <> 'Tunnel'"
MOTORWAY = "objval IN ('Autobahn', 'Autostr', 'Autob_Ri')"
MAIN = "objval IN ('HauptStrAB6', 'HauptStrAB4')"
motorways = read(product, ROAD, f"{MOTORWAY} AND {open_air}")
main = read(product, ROAD, f"{MAIN} AND {open_air}")
middle = inside(read(product, ROAD, f"objval IN ('VerbindStr6', 'VerbindStr4') AND {open_air}"))
small = inside(read(product, ROAD, f"objval IN ('NebenStr6', 'NebenStr3', 'Fahrstraes') AND {open_air}"))
rails = inside(read(product, RAIL, f"objval LIKE '%_Bahn%' AND {open_air}"))
tunnels = inside(np.concatenate([
    read(product, ROAD, f"({MOTORWAY} OR {MAIN}) AND construct = 'Tunnel'"),
    read(product, RAIL, "objval LIKE '%_Bahn%' AND construct = 'Tunnel'")]))
canton_lines = read(borders, "swisstlmregio_hoheitsgrenze", "objektart = 'Kantonsgrenze'")

layers = {
    "land": pack(np.array([country]), 60, 1),
    "canton": lines(canton_lines, 60),
    # rough versions for the view of the whole country, fine ones for close up
    "waterFar": pack(water, 150, 600_000), "water": pack(water, 12, 3000),
    "woodsFar": pack(woods, 200, 1_500_000), "woods": pack(woods, 25, 20_000),
    "townsFar": pack(towns, 150, 1_500_000), "towns": pack(towns, 20, 10_000),
    "iceFar": pack(ice, 150, 1_000_000), "ice": pack(ice, 25, 20_000),
    "riversFar": lines(big_rivers, 150, 3000), "rivers": lines(inside(rivers), 12), "streams": lines(streams, 20),
    "motorwaysFar": lines(motorways, 120), "motorways": lines(motorways, 10),
    "mainFar": lines(inside(main), 120), "main": lines(inside(main), 12),
    "middle": lines(middle, 15), "small": lines(small, 15),
    "rails": lines(rails, 12), "tunnels": lines(tunnels, 20),
}

# ---------- Names: [text, x, y, kind, importance], most important first ----------
def rows(database, table, columns, where="1"):
    for blob, *rest in database.execute(f'SELECT geom, {columns} FROM "{table}" WHERE {where}'):
        shape = shapely.force_2d(shapely.from_wkb(shape_bytes(blob)))
        point = shape.centroid
        if WEST < point.x < EAST and SOUTH < point.y < NORTH:
            yield shape, point, rest


people = {}
for _, point, (name, count) in rows(product, "tlmregio_miscellaneous_buildupp", "namn1, ppl", "ppl > 0"):
    people.setdefault(name, []).append((point, count))

names = []
LIMITS = {"HOrtschaft4": (100_000, 9e9), "HOrtschaft3": (100_000, 9e9), "HOrtschaft2": (50_000, 200_000),
          "HOrtschaft1": (10_000, 50_000), "GOrtschaft": (2000, 10_000), "MOrtschaft": (300, 2000), "KOrtschaft": (100, 300)}
for _, point, (kind, name) in rows(product, "tlmregio_names_namedlocation", "objval, namn1"):
    home = near.contains(point)
    if kind in LIMITS:
        close = [count for place, count in people.get(name, []) if place.distance(point) < 4000]
        low, high = LIMITS[kind]
        size = min(high, max(low, max(close, default=low)))
        if home or size >= 20_000:
            names.append([name, point, "town", size if home else size / 5])
    elif home and kind in ("HGipfel", "GGipfel"):
        names.append([name, point, "peak", 6000 if kind == "HGipfel" else 900])
    elif home and kind == "Strassenpass":
        names.append([name, point, "pass", 5000])
    elif home and kind == "Fluss":
        names.append([name, point, "river", 1500])
for shape, point, (name,) in rows(product, "tlmregio_names_namedlocation_ply", "namn1", "objval IN ('GSee', 'Stausee')"):
    if shape.intersects(near):
        spot = point if shape.contains(point) else shape.representative_point()
        names.append([name, spot, "lake", min(45_000, shape.area / 1500)])
names.sort(key=lambda item: -item[3])
labels = [[name, round((spot.x - WEST) / 10), round((NORTH - spot.y) / 10), kind, round(size)] for name, spot, kind, size in names]

target = ROOT / "map.js"
target.write_text("const MAP = " + json.dumps(
    {"west": WEST, "east": EAST, "south": SOUTH, "north": NORTH, "layers": layers, "names": labels},
    ensure_ascii=False, separators=(",", ":")) + ";\n")
for name, cells in layers.items():
    print(f"{name:13} {sum(len(cell[4]) for cell in cells) / 1e6:.2f} MB")
print(len(labels), "names;", round(target.stat().st_size / 1e6, 1), "MB in total")
