/* Draws the map from the shapes and names in map.js (made by tools/get_map.py).
   Names keep the same size at every zoom, and more of them appear as you get closer. */
{
const COLORS = {
  abroad: '#eceae4', land: '#faf9f5', woods: '#d5e8cd', towns: '#e7e3dc', ice: '#e6f1f7', water: '#a6d3ea',
  border: '#8f8a93', canton: '#c4bfca',
};
/* What to draw, from bottom to top. "far" and "near" limit a layer to a range of scales (metres per pixel).
   A line has a width in pixels: [from far away, close up]. "edge" adds a darker rim. */
const FAR = 110;
const LAYERS = [
  {name: 'land', fill: COLORS.land},
  {name: 'woodsFar', fill: COLORS.woods, near: FAR}, {name: 'woods', fill: COLORS.woods, far: FAR},
  {name: 'iceFar', fill: COLORS.ice, near: FAR}, {name: 'ice', fill: COLORS.ice, far: FAR},
  {name: 'townsFar', fill: COLORS.towns, near: FAR}, {name: 'towns', fill: COLORS.towns, far: FAR},
  {name: 'streams', line: COLORS.water, width: [0.5, 2], far: 35},
  {name: 'riversFar', line: COLORS.water, width: [1, 1.5], near: FAR}, {name: 'rivers', line: COLORS.water, width: [1.5, 5], far: FAR},
  {name: 'waterFar', fill: COLORS.water, near: FAR}, {name: 'water', fill: COLORS.water, far: FAR},
  {name: 'canton', line: COLORS.canton, width: [1, 1.5], dash: [5, 3]},
  {name: 'land', line: COLORS.border, width: [1.6, 2.5]},
  {name: 'tunnels', line: '#c9c4bb', width: [1, 2.5], dash: [4, 4], far: 60},
  {name: 'small', line: '#ffffff', edge: '#d5d0c6', width: [0.6, 4], far: 25},
  {name: 'middle', line: '#ffffff', edge: '#cbc5b9', width: [0.8, 6], far: 60},
  {name: 'rails', line: '#a9a6ae', width: [0.8, 1.8], far: 60},
  {name: 'mainFar', line: '#f3d78e', width: [0.8, 1.5], near: FAR, far: 330}, {name: 'main', line: '#fbe3a0', edge: '#dfbd66', width: [1.2, 8], far: FAR},
  {name: 'motorwaysFar', line: '#eda658', width: [1.3, 2.2], near: FAR}, {name: 'motorways', line: '#f6b56a', edge: '#d98a38', width: [2, 9], far: FAR},
];
const NAMES = {
  town: {font: '500', color: '#33312d'}, lake: {font: 'italic 500', color: '#2f7196'}, river: {font: 'italic 400', color: '#2f7196'},
  peak: {font: '400', color: '#6d5f50', sign: '▲'}, pass: {font: '400', color: '#6d5f50', sign: ')('},
};

/* "x y dx dy dx dy ..." becomes a path the browser can draw. Done once per square, when it is first seen. */
function path(cell, closed) {
  if (cell.path) return cell.path;
  const result = new Path2D();
  for (const text of cell[4].split(';')) {
    const n = text.split(' ').map(Number);
    let x = n[0], y = n[1];
    result.moveTo(x, y);
    for (let i = 2; i < n.length; i += 2) result.lineTo(x += n[i], y += n[i + 1]);
    if (closed) result.closePath();
  }
  cell[4] = '';
  return cell.path = result;
}

/* 0 when far away (110 m per pixel), 1 when close (5 m per pixel) */
const closeness = scale => Math.max(0, Math.min(1, Math.log(FAR / scale) / Math.log(FAR / 5)));

function drawShapes(pen, view) {
  const {width, height} = view.size, scale = view.scale, sharp = devicePixelRatio || 1;
  const a = view.toSwiss(0, height), b = view.toSwiss(width, 0);
  pen.fillStyle = COLORS.abroad;
  pen.fillRect(0, 0, width, height);
  /* The shapes count in steps of 10 m from the north-west corner. */
  const f = 10 / scale, corner = view.toScreen({east: MAP.west, north: MAP.north});
  pen.save();
  pen.setTransform(sharp * f, 0, 0, sharp * f, sharp * corner.x, sharp * corner.y);
  pen.lineJoin = 'round';
  for (const layer of LAYERS) {
    if (scale > (layer.far ?? Infinity) || scale <= (layer.near ?? 0)) continue;
    const cells = MAP.layers[layer.name].filter(c => c[0] < b.east && c[2] > a.east && c[1] < b.north && c[3] > a.north);
    if (layer.fill) {
      pen.fillStyle = layer.fill;
      for (const cell of cells) pen.fill(path(cell, true), 'evenodd');
      continue;
    }
    const [thin, thick] = layer.width, w = thin + (thick - thin) * closeness(scale) ** 1.5;
    pen.setLineDash((layer.dash || []).map(d => d / f));
    pen.lineCap = layer.dash ? 'butt' : 'round';
    const strokes = layer.edge && w > 1.5 ? [[layer.edge, w + 1.5], [layer.line, w]] : [[layer.edge && w <= 1.5 ? layer.edge : layer.line, w]];
    for (const [color, wide] of strokes) {
      pen.strokeStyle = color; pen.lineWidth = wide / f;
      for (const cell of cells) pen.stroke(path(cell, layer.name === 'land'));
    }
  }
  pen.restore();
}

/* Names are sorted by importance. Each one is written if it fits without touching an earlier one. */
const widths = new Map();
function drawNames(pen, view) {
  const {width, height} = view.size, taken = [], needed = view.scale ** 1.25 * 11;
  pen.save();
  pen.lineJoin = 'round'; pen.textBaseline = 'middle'; pen.strokeStyle = '#fffffff0'; pen.lineWidth = 3.5;
  for (const [text, x, y, kind, size] of MAP.names) {
    if (size < needed) break;
    const p = view.toScreen({east: MAP.west + x * 10, north: MAP.north - y * 10});
    if (p.x < -60 || p.y < -10 || p.x > width + 60 || p.y > height + 10) continue;
    const style = NAMES[kind], big = size / needed;
    const px = kind !== 'town' ? 13 : size >= 50000 && big > 2 ? 17 : big > 5 ? 15 : 13;
    const font = `${kind === 'town' && px > 13 ? 600 : style.font} ${px}px "Inter Tight", system-ui, sans-serif`;
    const words = style.sign ? `${style.sign} ${text}` : text;
    pen.font = font;
    const key = font + words;
    if (!widths.has(key)) widths.set(key, pen.measureText(words).width);
    const w = widths.get(key), dot = kind === 'town' && view.scale > 45;
    const left = p.x - w / 2, top = p.y - px / 2 - (dot ? 11 : 0);
    const box = [left - 6, top - 4, left + w + 6, top + px + (dot ? 12 : 4)];
    if (taken.some(t => box[0] < t[2] && box[2] > t[0] && box[1] < t[3] && box[3] > t[1])) continue;
    taken.push(box);
    if (dot) {
      pen.beginPath(); pen.arc(p.x, p.y, 2.6, 0, 7); pen.fillStyle = '#fff'; pen.fill();
      pen.save(); pen.lineWidth = 1.5; pen.strokeStyle = style.color; pen.stroke(); pen.restore();
    }
    pen.strokeText(words, left, top + px / 2);
    pen.fillStyle = style.color;
    pen.fillText(words, left, top + px / 2);
  }
  pen.restore();
}

window.drawMap = (pen, view) => { drawShapes(pen, view); drawNames(pen, view) };
document.fonts?.ready.then(() => widths.clear());
}
