"""Make pool.json: every place the daily game can pick from.

Usage: python3 make_pool.py <folder with the two swissTLMRegio .gpkg files>
Only needed once. See get_map.py for the download. Needs: pip install shapely

The places come from swisstopo's own data, sorted into five kinds. Each day gets
one of each kind. places.json holds a few well-known places with a hand-written
fact; they join the "city" list.
"""
import json
import random
import sqlite3
import sys
from pathlib import Path

import shapely

ROOT = Path(__file__).parent.parent
folder = Path(sys.argv[1])
product = sqlite3.connect(folder / "swissTLMRegio_Product_LV95.gpkg")
borders = sqlite3.connect(folder / "swissTLMRegio_BOUNDARIES_LV95.gpkg")
LANGUAGES = {"GER": "German", "FRE": "French", "ITA": "Italian", "ROH": "Romansh"}


def rows(database, table, columns, where):
    for blob, *rest in database.execute(f'SELECT geom, {columns} FROM "{table}" WHERE {where}'):
        envelope = {0: 0, 1: 32, 2: 48, 3: 48, 4: 64}[(blob[3] >> 1) & 7]
        yield shapely.force_2d(shapely.from_wkb(blob[8 + envelope:])), *rest


def finder(items):
    """Return a function that finds the item whose area contains a point."""
    tree = shapely.STRtree([item[0] for item in items])
    return lambda point: next((items[i] for i in tree.query(point, "within")), None)


cantons = [(shape, name) for shape, name in rows(borders, "swisstlmregio_kantonsgebiet", "name", "icc = 'CH'")]
canton_at = finder(cantons)
town_at = finder(list(rows(borders, "swisstlmregio_hoheitsgebiet", "name, einwohnerzahl",
                           "icc = 'CH' AND objektart = 'Gemeindegebiet'")))


def plain(name):
    """'Wald ZH' and 'Wald (ZH)' are both 'Wald'."""
    words = name.replace("(", "").replace(")", "").split()
    return " ".join(words[:-1] if len(words) > 1 and len(words[-1]) == 2 and words[-1].isupper() else words)


def place(name, point, language, fact, start):
    return {"name": name, "east": round(point.x), "north": round(point.y),
            "language": LANGUAGES[language], "fact": fact, "start": start}


pool = {"city": [], "town": [], "mountain village": [], "lake": [], "pass": []}
known = json.loads((ROOT / "places.json").read_text())
for item in known:
    pool["city"].append({key: item[key] for key in ("name", "east", "north", "language", "fact")} | {"start": 1.1})
taken = [shapely.Point(item["east"], item["north"]) for item in known]
free = lambda point: all(point.distance(other) > 2500 for other in taken)

seen = set()
for point, name, language, height in rows(product, "tlmregio_names_namedlocation", "namn1, nln1, altitude",
                                          "objval LIKE '%Ortschaft%'"):
    town, canton = town_at(point), canton_at(point)
    # Only the main place of a municipality: parts of a town have another name than the town.
    if not town or not canton or plain(town[1]) != plain(name) or language not in LANGUAGES or not free(point) or town[1] in seen:
        continue
    seen.add(town[1])
    people = town[2]
    rounded = round(people, -3 if people >= 10_000 else -2)
    fact = f"About {rounded:,} people live in this municipality in the canton of {canton[1]}."
    if people >= 15_000:
        pool["city"].append(place(name, point, language, fact, 1.1))
    elif height >= 1000 and people >= 400:
        pool["mountain village"].append(place(name, point, language, fact, 1.1))
    elif people >= 4000:
        pool["town"].append(place(name, point, language, fact, 1.1))

for shape, name, language, kind in rows(product, "tlmregio_names_namedlocation_ply", "namn1, nln1, objval",
                                        "objval IN ('GSee', 'Stausee')"):
    point, square_km = shape.centroid, shape.area / 1e6
    canton = canton_at(point)
    if canton and language in LANGUAGES and 0.15 <= square_km <= 7 and free(point):
        west, south, east, north = shape.bounds
        fact = f"{'A reservoir' if kind == 'Stausee' else 'A lake'} in the canton of {canton[1]}, about {square_km:.1f} km² in size."
        middle = shapely.Point((west + east) / 2, (south + north) / 2)
        pool["lake"].append(place(name, middle, language, fact, round(max(1.1, max(east - west, north - south) / 450), 1)))

for point, name, language, height in rows(product, "tlmregio_names_namedlocation", "namn1, nln1, altitude", "objval = 'Strassenpass'"):
    near = sorted(canton for shape, canton in cantons if shape.distance(point) < 400)
    if near and canton_at(point) and language in LANGUAGES and free(point):
        where = f"in the canton of {near[0]}" if len(near) == 1 else "between " + " and ".join(near)
        pool["pass"].append(place(name, point, language, f"A road pass at {height:,.0f} m, {where}.", 2))

for number, (kind, items) in enumerate(pool.items()):
    items.sort(key=lambda item: (item["name"], item["east"]))
    random.Random(number).shuffle(items)      # always the same "random" order
    print(f"{kind}: {len(items)} places, for example", ", ".join(item["name"] for item in items[:12]))
(ROOT / "pool.json").write_text("{\n" + ",\n".join(
    f'"{kind}": [\n' + ",\n".join(json.dumps(item, ensure_ascii=False) for item in items) + "\n]" for kind, items in pool.items()) + "\n}\n")
