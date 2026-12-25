# Switzerland from above

A daily guessing game: explore five aerial photos of places in Switzerland and pin them on the map.
Play it: https://marco0704s.github.io/switzerland-from-above/

Everyone gets the same five places, and new ones come at midnight.

How it works:

- `tools/make_rounds.py` picks each day's places and downloads their photos. Close-up views load straight from swisstopo while you play. GitHub runs it every night (`.github/workflows/daily.yml`).
- `pool.json` holds the 687 places it picks from: cities, towns, mountain villages, lakes and passes. `tools/make_pool.py` made it from swisstopo's data.
- `game.js` has the rules, clues and points. `viewer.js` does the dragging and zooming, and `drawmap.js` draws the map.
- `map.js` holds the shapes and names on the map, made by `tools/get_map.py`.

Try it on your computer:

    pip install pillow
    python3 tools/make_rounds.py
    python3 -m http.server

Then open http://localhost:8000.

Photos and map data: ©swisstopo.
