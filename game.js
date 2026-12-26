/* The game: five places a day, a photo to explore, clues, a pin on the map, and points. */
{
const $ = id => document.getElementById(id);
const CLUE_COST = 100;
const PHOTO_SIZES = {2: 3072, 5: 2048, 20: 2048};    // metres per pixel: photo width in pixels (see tools/make_rounds.py)
const CLOSE_UP = {1: 25, 0.5: 26, 0.25: 27, 0.1: 28};    // metres per pixel: swisstopo's number for that zoom level
const km = d => d < 10 ? `${d.toFixed(1)} km` : `${Math.round(d)} km`;

/* ---------- Scoring: full points within 1 km, then fewer the further away ---------- */
const distance = (a, b) => Math.hypot(a.east - b.east, a.north - b.north) / 1000;
const worth = clues => 1000 - clues * CLUE_COST;
const points = (d, clues) => Math.round(worth(clues) * Math.exp(-Math.max(0, d - 1) / 60));

/* ---------- The round of the day ---------- */
/* Everyone gets the same places, and the day changes at midnight in Switzerland. */
const swissDay = () => new Intl.DateTimeFormat('sv-SE', {timeZone: 'Europe/Zurich'}).format(new Date());    // like 2026-12-25
const nice = (day, month = 'long') => new Date(`${day}T12:00:00`).toLocaleDateString('en-GB', {day: 'numeric', month});
const load = async file => { const answer = await fetch(file, {cache: 'no-cache'}); if (!answer.ok) throw Error(file); return answer.json() };
let days = [], day = '', PLACES = [];

/* ---------- State: one game per day, kept in this browser ---------- */
const fresh = () => ({round: 0, clues: 0, pin: null, results: []});
let s = fresh();
const read = which => { try { return JSON.parse(localStorage.getItem(`above-${which}`)) } catch { return null } };
const save = () => { try { localStorage.setItem(`above-${day}`, JSON.stringify(s)) } catch {} };
const total = () => s.results.reduce((sum, r) => sum + r.points, 0);
const over = () => s.round >= PLACES.length;
const answer = () => s.results[s.round];
const before = () => days.filter(d => d < day).pop();    // the round before this one

async function openDay(which) {
  PLACES = await load(`rounds/${which}/round.json`);
  day = which;
  s = read(day) || fresh();
  show(); start();
  if (answer()) showAnswer(0);
}

/* ---------- The map ---------- */
const map = new Viewer($('map'));
map.background = drawMap;
map.keepArea = true;
map.load([], MAP, 4);
const wholeCountry = () => {
  cancelAnimationFrame(map.gliding);
  map.move((MAP.west + MAP.east) / 2, (MAP.south + MAP.north) / 2, 9999);
};
const showAnswer = time => map.fit([answer().guess, PLACES[s.round]], time, $('panel').offsetHeight + 34);
map.onTap = spot => { if (!over() && !answer()) { s.pin = spot; save(); show() } };
map.marks = (pen, view) => {
  const results = over() ? s.results : answer() ? [answer()] : [];
  const dot = (p, color) => {
    const {x, y} = view.toScreen(p);
    pen.beginPath(); pen.arc(x, y, 9, 0, 7); pen.fillStyle = color; pen.fill();
    pen.lineWidth = 3; pen.strokeStyle = '#fff'; pen.stroke();
  };
  for (const r of results) {
    const a = view.toScreen(r.guess), b = view.toScreen(PLACES[r.place]);
    for (const [color, width] of [['#fff', 6], ['#1a1a18', 2.5]]) {
      pen.beginPath(); pen.moveTo(a.x, a.y); pen.lineTo(b.x, b.y); pen.lineWidth = width; pen.strokeStyle = color; pen.stroke();
    }
    dot(r.guess, '#1a1a18'); dot(PLACES[r.place], '#c2452d');
  }
  if (!results.length && s.pin) dot(s.pin, '#1a1a18');
};

/* The map is small until you point at it. On a touch screen you tap it to open it,
   and tap the photo or the cross to close it. */
const corner = $('right');
let closing;
const open = (yes, touch = false) => {
  clearTimeout(closing);
  corner.classList.toggle('open', yes);
  corner.classList.toggle('touch', yes && touch);
};
for (const event of ['pointerenter', 'pointermove'])    // move too: the corner can shrink with the mouse still inside it
  corner.addEventListener(event, e => { if (e.pointerType !== 'touch') open(true) });
corner.addEventListener('pointerleave', e => { if (e.pointerType !== 'touch') { clearTimeout(closing); closing = setTimeout(open, 350, false) } });
corner.addEventListener('focusin', e => { if (e.target.matches(':focus-visible')) open(true) });
corner.addEventListener('focusout', e => { if (e.relatedTarget && !corner.contains(e.relatedTarget) && !corner.matches(':hover')) open(false) });
$('open').onclick = () => open(true, true);
$('shut').onclick = () => open(false);
$('photo').addEventListener('pointerdown', () => open(false));

/* ---------- The photo ---------- */
const photo = new Viewer($('photo'));
photo.detail = 1.3 / (window.devicePixelRatio || 1);    // sharp screens need finer pictures
photo.fill = true;    // never show anything beyond the edge of the photo
function loadPhoto(place, wide) {
  const number = PLACES.indexOf(place) + 1;
  const square = metres => { const half = PHOTO_SIZES[metres] * metres / 2;
    return {west: place.east - half, east: place.east + half, south: place.north - half, north: place.north + half} };
  const levels = Object.keys(PHOTO_SIZES).map(Number).filter(m => wide || m < 20);
  const rough = levels.map(metres => ({
    metres, tile: PHOTO_SIZES[metres], columns: 1, rows: 1, ...square(metres),
    always: true, url: () => `rounds/${day}/${number}-${metres}.webp`,
  }));
  /* Close up, the picture comes straight from swisstopo in small tiles, down to 10 cm per pixel. */
  const sharp = Object.entries(CLOSE_UP).map(([metres, zoom]) => ({
    metres: Number(metres), tile: 256, west: 2420000, north: 1350000, columns: Infinity, rows: Infinity,
    url: (column, row) => `https://wmts.geo.admin.ch/1.0.0/ch.swisstopo.swissimage/default/current/2056/${zoom}/${column}/${row}.jpeg`,
  }));
  photo.load([...rough, ...sharp], square(wide ? 20 : 5), 0.15);
}

/* ---------- Clues ---------- */
const clues = place => [
  `You are about ${place.height.toLocaleString('en')} m above sea level.`,
  `The name of this place is ${place.language}.`,
  'You can now zoom out much further in the photo.',
];
$('clue').onclick = () => {
  s.clues++; save(); show();
  if (s.clues === 3) { loadPhoto(PLACES[s.round], true); photo.glide(PLACES[s.round].east, PLACES[s.round].north, 9999, 700) }
};

/* ---------- Playing ---------- */
$('go').onclick = () => {
  if (answer()) { s.round++; s.clues = 0; s.pin = null; save(); show(); start() }
  else {
    const place = PLACES[s.round], d = distance(s.pin, place);
    s.results.push({place: s.round, guess: s.pin, km: d, points: points(d, s.clues)});
    save(); show(); showAnswer(700);
  }
};
$('other').onclick = () => openDay(before() || days.at(-1)).catch(failed);
$('copy').onclick = async () => {
  const square = p => p >= 800 ? '🟩' : p >= 500 ? '🟨' : p >= 200 ? '🟧' : '⬜';
  const text = `TopoGuessr, ${nice(day)}: ${total().toLocaleString('en')} / 5,000\n${s.results.map(r => square(r.points)).join('')}\nhttps://marco0704s.github.io/switzerland-from-above/`;
  try { await navigator.clipboard.writeText(text); $('copy').textContent = 'Copied' } catch { $('copy').textContent = 'Copying was blocked' }
  setTimeout(() => $('copy').textContent = 'Copy result', 1800);
};

/* Begin a round (or the final screen) with fresh views. */
function start() {
  open(false);
  wholeCountry();
  if (over()) return;
  const place = PLACES[s.round];
  photo.images.clear();
  cancelAnimationFrame(photo.gliding);
  loadPhoto(place, s.clues > 2);
  photo.move(place.east, place.north, place.start);
}

const say = (box, title, note) => {
  const b = document.createElement('b'), i = document.createElement('span');
  b.textContent = title; i.textContent = note; box.replaceChildren(b, i);
};
function show() {
  $('game').classList.toggle('done', over());
  $('game').classList.toggle('answer', !over() && !!answer());
  $('left').inert = over() || !!answer();
  corner.classList.toggle('pinned', !!s.pin);
  $('end').hidden = !over(); $('panel').hidden = over();
  if (over()) {
    $('status').textContent = nice(day);
    $('next').textContent = day === days.at(-1) ? 'New places at midnight, Swiss time.' : '';
    $('other').hidden = !before() && day === days.at(-1);
    $('other').textContent = before() ? `Play ${nice(before())}` : "Back to today";
    $('total').textContent = total().toLocaleString('en');
    $('list').replaceChildren(...s.results.map(r => {
      const row = document.createElement('li');
      row.innerHTML = `<b></b><b>${r.points}</b><span>${km(r.km)} away</span><i style="--w:${r.points / 10}%"></i>`;
      row.firstChild.textContent = PLACES[r.place].name;
      return row;
    }));
  } else {
    const place = PLACES[s.round], r = answer();
    $('status').textContent = `${s.round + 1} of ${PLACES.length} · ${total().toLocaleString('en')} points`;
    $('clue').hidden = !!r || s.clues > 2;
    $('clue').textContent = `Clue (−${CLUE_COST})`;
    say($('hint'), r ? '' : `Worth up to ${worth(s.clues).toLocaleString('en')} points`, s.clues ? clues(place).slice(0, s.clues).join(' ') : 'Drag and zoom to look around.');
    $('go').disabled = !r && !s.pin;
    $('go').textContent = !r ? (s.pin ? 'Guess' : 'Place your pin on the map') : s.round + 1 < PLACES.length ? 'Next place' : 'See result';
    if (r) say($('text'), place.name, `${km(r.km)} away, ${r.points} points. ${place.fact}`);
    else $('text').replaceChildren();
  }
  map.draw();
}

/* ---------- Begin ---------- */
const failed = () => { $('status').textContent = 'The round could not be loaded. Please try again.' };
load('rounds/days.json').then(all => {
  days = all.filter(d => d <= swissDay());
  if (!days.length) days = all.slice(0, 1);
  return openDay(days.at(-1));
}).catch(failed);

/* A page left open overnight moves on to the new day by itself, unless a game is under way. */
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && day && swissDay() > days.at(-1) && (over() || !s.results.length)) location.reload();
});
}
