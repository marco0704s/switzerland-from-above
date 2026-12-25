/* A view you can drag and zoom. The game uses it twice: for the aerial photo,
   which is made of image tiles, and for the map, which drawmap.js draws.

   Positions are LV95, the Swiss grid: metres east and metres north.
   "scale" is how many metres one pixel on screen covers, so smaller = closer. */

class Viewer {
  constructor(canvas) {
    this.canvas = canvas;
    this.pen = canvas.getContext('2d');
    this.levels = [];           // the same picture from rough to sharp
    this.images = new Map();    // tiles loaded so far, by address
    this.background = () => {}; // draws the map
    this.marks = () => {};      // draws the pins
    this.onTap = null;
    this.addControls();
    this.listen();
    new ResizeObserver(() => this.resized()).observe(canvas);
  }

  /* levels: [{metres, tile, west, north, columns, rows, always, url(column, row)}], bounds: {west, east, south, north} */
  load(levels, bounds, closest) {
    this.levels = [...levels].sort((a, b) => b.metres - a.metres);
    this.bounds = bounds;
    this.closest = closest;
  }

  /* ---------- Where we are looking ---------- */
  get size() { return {width: this.canvas.clientWidth || 1, height: this.canvas.clientHeight || 1} }

  move(east, north, scale) {
    if (!this.bounds || east === undefined) return;
    const {width, height} = this.size, b = this.bounds;
    const all = [(b.east - b.west) / width, (b.north - b.south) / height];
    const widest = this.fill ? Math.min(...all) : Math.max(...all);
    this.scale = Math.min(widest, Math.max(this.closest, scale));
    this.width = width;
    this.showsAll = this.scale === widest;
    const keep = (value, low, high, half) => high - low <= half * 2 ? (low + high) / 2 : Math.min(high - half, Math.max(low + half, value));
    this.east = keep(east, b.west, b.east, width * this.scale / 2);
    this.north = keep(north, b.south, b.north, height * this.scale / 2);
    this.draw();
  }

  /* A view that changes size keeps showing the same area, if keepArea is set. */
  resized() {
    const scale = !this.keepArea ? this.scale : this.showsAll ? Infinity : this.scale * this.width / this.size.width;
    this.move(this.east, this.north, scale);
  }

  /* Glide to a new view. */
  glide(east, north, scale, time = 250) {
    cancelAnimationFrame(this.gliding);
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return this.move(east, north, scale);
    const from = [this.east, this.north, Math.log(this.scale)], to = [east, north, Math.log(scale)], start = performance.now();
    const step = now => {
      const t = Math.min(1, Math.max(0, (now - start) / time)), ease = 1 - (1 - t) ** 3;
      const [e, n, s] = from.map((value, i) => value + (to[i] - value) * ease);
      this.move(e, n, Math.exp(s));
      if (t < 1) this.gliding = requestAnimationFrame(step);
    };
    this.gliding = requestAnimationFrame(step);
  }

  /* Show all these points at once. "covered" is how many pixels at the bottom are hidden by something else. */
  fit(points, time, covered = 0) {
    const e = points.map(p => p.east), n = points.map(p => p.north), {width} = this.size, height = this.size.height - covered;
    const scale = Math.max((Math.max(...e) - Math.min(...e)) / (width * 0.6), (Math.max(...n) - Math.min(...n)) / (height * 0.6), 40);
    this.glide((Math.max(...e) + Math.min(...e)) / 2, (Math.max(...n) + Math.min(...n)) / 2 - covered / 2 * scale, scale, time);
  }

  /* Zoom while the spot under the pointer stays where it is. */
  zoom(factor, x = this.size.width / 2, y = this.size.height / 2) {
    cancelAnimationFrame(this.gliding);
    const spot = this.toSwiss(x, y);
    this.move(this.east, this.north, this.scale * factor);
    const now = this.toSwiss(x, y);
    this.move(this.east + spot.east - now.east, this.north + spot.north - now.north, this.scale);
  }

  toSwiss(x, y) {
    const {width, height} = this.size;
    return {east: this.east + (x - width / 2) * this.scale, north: this.north - (y - height / 2) * this.scale};
  }
  toScreen(p) {
    const {width, height} = this.size;
    return {x: width / 2 + (p.east - this.east) / this.scale, y: height / 2 - (p.north - this.north) / this.scale};
  }

  /* ---------- Drawing ---------- */
  draw() {
    if (this.waiting) return;
    this.waiting = requestAnimationFrame(() => { this.waiting = 0; this.paint() });
  }

  paint() {
    const {width, height} = this.size, sharp = devicePixelRatio || 1, pen = this.pen;
    if (this.canvas.width !== Math.round(width * sharp) || this.canvas.height !== Math.round(height * sharp)) {
      this.canvas.width = Math.round(width * sharp); this.canvas.height = Math.round(height * sharp);
    }
    pen.setTransform(sharp, 0, 0, sharp, 0, 0);
    pen.clearRect(0, 0, width, height);
    pen.imageSmoothingQuality = 'high';
    this.background(pen, this);
    /* Draw the rough levels first, so there is always something to see while the sharp one loads. */
    const best = Math.max(0, this.levels.findIndex((level, i) => level.metres <= this.scale * this.detail || i === this.levels.length - 1));
    this.levels.slice(0, best + 1).forEach((level, i) => this.paintLevel(level, i === best || level.always));
    this.marks(pen, this);
    this.showScale();
  }

  paintLevel(level, fetch) {
    const size = level.tile * level.metres, {width, height} = this.size;
    const a = this.toSwiss(0, 0), b = this.toSwiss(width, height);
    for (let column = Math.max(0, Math.floor((a.east - level.west) / size)); column < level.columns && level.west + column * size < b.east; column++)
      for (let row = Math.max(0, Math.floor((level.north - a.north) / size)); row < level.rows && level.north - row * size > b.north; row++) {
        const image = this.tile(level.url(column, row), fetch);
        if (!image) continue;
        const p = this.toScreen({east: level.west + column * size, north: level.north - row * size}), f = level.metres / this.scale;
        this.pen.drawImage(image, p.x, p.y, image.naturalWidth * f + 0.6, image.naturalHeight * f + 0.6);
      }
  }

  tile(url, fetch) {
    let image = this.images.get(url);
    if (!image && fetch) {
      image = new Image();
      image.onload = () => this.draw();
      image.src = url;
      this.images.set(url, image);
    }
    return image && image.complete && image.naturalWidth ? image : null;
  }

  showScale() {
    const metres = [25, 50, 100, 200, 500, 1000, 2000, 5000, 10000, 20000, 50000, 100000].filter(m => m / this.scale <= 110).pop() || 25;
    this.scaleBar.textContent = metres < 1000 ? `${metres} m` : `${metres / 1000} km`;
    this.scaleBar.style.width = `${metres / this.scale + 4}px`;
  }

  addControls() {
    const box = this.canvas.parentElement;
    box.insertAdjacentHTML('beforeend', `<div class="zoom"><button aria-label="Zoom in">+</button><button aria-label="Zoom out">−</button></div>
      <div class="scale"></div><small>©swisstopo</small>`);
    const [closer, wider] = box.querySelectorAll('.zoom button');
    closer.onclick = () => this.glide(this.east, this.north, this.scale / 2);
    wider.onclick = () => this.glide(this.east, this.north, this.scale * 2);
    this.scaleBar = box.querySelector('.scale');
  }

  /* ---------- Mouse, fingers and keys ---------- */
  listen() {
    const c = this.canvas, fingers = new Map();
    let moved = 0;
    const at = e => { const r = c.getBoundingClientRect(); return {x: e.clientX - r.left, y: e.clientY - r.top} };

    c.addEventListener('wheel', e => {
      e.preventDefault();
      const lines = e.deltaMode === 1 ? 20 : 1, turn = Math.max(-60, Math.min(60, e.deltaY * lines));
      const p = at(e);
      this.zoom(Math.exp(turn * (e.ctrlKey ? 0.025 : 0.01)), p.x, p.y);    // ctrlKey: pinching on a trackpad
    }, {passive: false});

    c.addEventListener('pointerdown', e => {
      c.classList.remove('keys');
      if (!fingers.size) moved = 0;
      cancelAnimationFrame(this.gliding);
      fingers.set(e.pointerId, at(e));
      c.setPointerCapture(e.pointerId);
    });
    c.addEventListener('pointermove', e => {
      const last = fingers.get(e.pointerId), now = at(e);
      if (!last) return;
      const other = [...fingers.entries()].find(([id]) => id !== e.pointerId)?.[1];
      fingers.set(e.pointerId, now);
      moved += Math.hypot(now.x - last.x, now.y - last.y) + (other ? 10 : 0);
      if (other) {
        const gap = p => Math.max(1, Math.hypot(p.x - other.x, p.y - other.y));
        this.zoom(gap(last) / gap(now), (now.x + other.x) / 2, (now.y + other.y) / 2);
      } else if (moved > 6) {
        this.move(this.east - (now.x - last.x) * this.scale, this.north + (now.y - last.y) * this.scale, this.scale);
      }
    });
    c.addEventListener('pointerup', e => {
      if (fingers.delete(e.pointerId) && !fingers.size && moved <= 6) { const p = at(e); this.onTap?.(this.toSwiss(p.x, p.y)) }
    });
    c.addEventListener('pointercancel', e => fingers.delete(e.pointerId));

    c.addEventListener('keydown', e => {
      const step = {ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1]}[e.key];
      if (step) this.move(this.east + step[0] * 60 * this.scale, this.north + step[1] * 60 * this.scale, this.scale);
      else if (e.key === '+' || e.key === '=') this.zoom(0.6);
      else if (e.key === '-') this.zoom(1 / 0.6);
      else if (e.key === ' ') this.onTap?.({east: this.east, north: this.north});
      else return;
      c.classList.add('keys');
      e.preventDefault();
    });
  }
}
