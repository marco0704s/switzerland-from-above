"""Prepare the daily rounds: pick five places per day and download their photos.

Usage: python3 make_rounds.py [first day] [number of days]
Without arguments: from yesterday to the day after tomorrow, Swiss time.
Needs: pip install pillow

It writes rounds/<day>/round.json and the photos beside it, plus rounds/days.json
with all days available. Running it again skips what is already there.
"""
import io
import json
import sys
import time
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime, timedelta
from pathlib import Path
from zoneinfo import ZoneInfo

from PIL import Image

ROOT = Path(__file__).parent.parent
FIRST_DAY = date(2026, 12, 25)
SIZES = {2: 3072, 5: 2048, 20: 2048}    # metres per pixel: width of the photo in pixels (closer views come straight from swisstopo)
ORDER = ["city", "lake", "town", "pass", "mountain village"]


def download(url):
    """Fetch a page, and try again if the connection breaks."""
    for attempt in range(4):
        try:
            with urllib.request.urlopen(url, timeout=90) as answer:
                return answer.read()
        except OSError:
            if attempt == 3:
                raise
            time.sleep(2 ** attempt)


def pick(day, pool):
    """One place of each kind. Every list is used from top to bottom before anything repeats."""
    number = (day - FIRST_DAY).days
    return [pool[kind][number % len(pool[kind])] for kind in ORDER]


def height(place):
    query = urllib.parse.urlencode({"easting": place["east"], "northing": place["north"]})
    answer = json.loads(download(f"https://api3.geo.admin.ch/rest/services/height?{query}"))
    return int(round(float(answer["height"]), -1))


def save_photo(job):
    place, metres, target = job
    if target.exists():
        return
    pixels = SIZES[metres]
    east, north, half = place["east"], place["north"], pixels * metres / 2
    query = urllib.parse.urlencode({
        "SERVICE": "WMS", "VERSION": "1.3.0", "REQUEST": "GetMap",
        "LAYERS": "ch.swisstopo.swissimage", "STYLES": "", "CRS": "EPSG:2056",
        "BBOX": f"{east - half},{north - half},{east + half},{north + half}",
        "WIDTH": pixels, "HEIGHT": pixels, "FORMAT": "image/jpeg",
    })
    picture = Image.open(io.BytesIO(download(f"https://wms.geo.admin.ch/?{query}"))).convert("RGB")
    unfinished = target.with_suffix(".part")
    picture.save(unfinished, "WEBP", quality=74)
    unfinished.rename(target)                   # so a file under its real name is always complete


def make_round(day, pool):
    folder = ROOT / "rounds" / day.isoformat()
    folder.mkdir(parents=True, exist_ok=True)
    places = pick(day, pool)
    # Photos are only numbered, so their names don't give the answer away.
    jobs = [(place, metres, folder / f"{number}-{metres}.webp")
            for number, place in enumerate(places, start=1) for metres in SIZES]
    with ThreadPoolExecutor(4) as workers:
        list(workers.map(save_photo, jobs))
    if not (folder / "round.json").exists():
        finished = [place | {"height": height(place)} for place in places]
        (folder / "round.json").write_text(json.dumps(finished, ensure_ascii=False, indent=1) + "\n")


if __name__ == "__main__":
    today = datetime.now(ZoneInfo("Europe/Zurich")).date()
    first = date.fromisoformat(sys.argv[1]) if len(sys.argv) > 1 else max(FIRST_DAY, today - timedelta(days=1))
    count = int(sys.argv[2]) if len(sys.argv) > 2 else 4
    pool = json.loads((ROOT / "pool.json").read_text())
    for step in range(count):
        day = first + timedelta(days=step)
        make_round(day, pool)
        print(day, "ready")
    # A day counts only once its round.json is there, which is written last.
    days = sorted(file.parent.name for file in (ROOT / "rounds").glob("*/round.json"))
    (ROOT / "rounds" / "days.json").write_text(json.dumps(days) + "\n")
