import * as sp from './spotify.js';
import { initAudio, crackle, stopCrackle, thump, startScratch, scratchMove, stopScratch } from './audio.js';
import { themeFor, applyTheme } from './theme.js';

const $ = (id) => document.getElementById(id);
const PLAYLIST = import.meta.env.VITE_CRATE_PLAYLIST || 'Crate';

// Shown until Spotify is connected.
const DEMO = [
  { t: 'Low Tide Static', a: 'Marrow Coast', y: '2019', bg: '#E8D5B5', fg: '#1F3A5F' },
  { t: 'Neon Psalms', a: 'Kid Halogen', y: '2021', bg: '#1B1B2F', fg: '#E94F64' },
  { t: 'Paper Planets', a: 'Juno & the Wire', y: '2016', bg: '#F2C14E', fg: '#2B2D42' },
  { t: 'Velvet Engine', a: 'Okafor Lane', y: '2023', bg: '#3D5A40', fg: '#F1E3C8' },
  { t: 'Midnight Laundromat', a: 'The Soft Alarms', y: '2018', bg: '#9DB4E8', fg: '#14213D' },
  { t: 'Copper Sundays', a: 'Ria Monteiro', y: '2020', bg: '#C8553D', fg: '#F6E8D7' },
  { t: 'Glass Houses EP', a: 'Fennimore', y: '2022', bg: '#EDEDE9', fg: '#3C3C3C' },
  { t: 'Overpass Blues', a: 'DJ Tarmac', y: '2017', bg: '#264653', fg: '#E9C46A' },
  { t: 'Sugar Hours', a: 'Lumi Park', y: '2024', bg: '#F4ACB7', fg: '#6D2E46' },
  { t: 'Wire Garden', a: 'Hollow Fern', y: '2015', bg: '#2F2F2F', fg: '#7FB7A4' },
  { t: 'Blue Hour Radio', a: 'Sable & Co.', y: '2019', bg: '#1D3557', fg: '#A8DADC' },
  { t: 'Analog Hearts', a: 'Tess Vireo', y: '2021', bg: '#E07A5F', fg: '#3D405B' },
];

let records = [];
let els = [];
const S = {
  active: 0, playing: -1, on: false, music: false, stage: 'idle',
  pulling: -1, slide: false, liftOld: false, armOver: false, flyIdx: -1,
  elapsed: 0, duration: 0,
};
let timers = [];
let locked = false, lastMove = 0, lastWheel = 0, wheelAcc = 0, drag = null;
let mode = 'demo', player = null, deviceId = null, playlist = null, snapshot = null;
let themeKey = null, lastPos = 0;
let loop = false, shuffle = localStorage.getItem('crate.shuffle') !== 'off';
let scrub = null, scrubRot = 0;
const SECONDS_PER_TURN = 10; // one full turn of the record while dragging = 10 seconds
const played = new Set(); // songs shuffle has already played, so it doesn't repeat until all have

const set = (patch) => { Object.assign(S, patch); render(); };
const keyOf = (r) => r.id || r.t;
const fmt = (s) => { s = Math.max(0, Math.floor(s)); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); };
const demoDur = (i) => 150 + ((i * 37) % 90);

function notice(text) { const n = $('notice'); n.textContent = text || ''; n.hidden = !text; }

// ---------- Order: shuffle, then push records that led the crate earlier today to the back ----------
function order(list) {
  const a = list.slice();
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  try {
    const today = new Date().toDateString();
    const saved = JSON.parse(localStorage.getItem('crate.recent') || '{}');
    const recent = saved.day === today ? saved.ids : [];
    const fresh = a.filter((r) => !recent.includes(keyOf(r)));
    const out = fresh.length ? fresh.concat(a.filter((r) => recent.includes(keyOf(r)))) : a;
    if (out.length) localStorage.setItem('crate.recent', JSON.stringify({ day: today, ids: recent.concat([keyOf(out[0])]).slice(-5) }));
    return out;
  } catch (e) { return a; }
}

// ---------- Crate markup ----------
function build() {
  const rack = $('rack');
  rack.textContent = '';
  els = records.map((r, i) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'rec';

    const vinyl = document.createElement('div');
    vinyl.className = 'vinyl grooves';
    const vlabel = document.createElement('div');
    vlabel.className = 'label';
    paintLabel(vlabel, r);
    vinyl.append(vlabel);

    const sleeve = document.createElement('div');
    sleeve.className = 'sleeve';
    if (r.art) {
      const img = document.createElement('img');
      img.src = r.art; img.alt = ''; img.loading = 'lazy'; img.draggable = false;
      sleeve.append(img);
    } else {
      sleeve.style.background = r.bg;
      const txt = document.createElement('span');
      txt.className = 'sleeve-text';
      txt.style.color = r.fg;
      txt.textContent = r.t;
      sleeve.append(txt);
    }

    const flap = document.createElement('div');
    flap.className = 'flap';
    if (r.art) flap.style.backgroundImage = `url("${r.art}")`;
    else flap.style.background = r.bg;

    btn.append(vinyl, sleeve, flap);
    btn.addEventListener('click', () => pick(i));
    return { btn, vinyl, flap };
  });
  rack.append(...els.map((e) => e.btn));
  anchor();
  render();
}

function paintLabel(el, r) {
  const k = r ? keyOf(r) : '';
  if (el.dataset.k === k) return; // unchanged: don't make the browser repaint the cover
  el.dataset.k = k;
  if (!r) { el.style.backgroundImage = ''; el.style.backgroundColor = '#2A241D'; return; }
  if (r.art) { el.style.backgroundImage = `url("${r.art}")`; el.style.backgroundColor = ''; }
  else { el.style.backgroundImage = ''; el.style.backgroundColor = r.bg; }
}

function renderProgress() {
  $('bar').style.width = S.duration ? Math.min(100, (S.elapsed / S.duration) * 100) + '%' : '0%';
  $('time').textContent = fmt(S.elapsed) + ' / ' + fmt(S.duration);
}

// ---------- Draw state ----------
function render() {
  const { active, playing, pulling, slide, flyIdx, stage } = S;
  const vis = visList();
  const posOf = new Map(vis.map((idx, p) => [idx, p]));
  const ap = posOf.get(active);
  els.forEach((el, i) => {
    const { btn, vinyl, flap } = el;
    const shown = posOf.has(i) && ap !== undefined;
    const d = shown ? posOf.get(i) - ap : 0;
    let tf, op = 1, z, br = 1;
    if (d < 0) { tf = `translateY(${170 - d * 4}px) translateZ(${40 - d * 6}px) rotateX(-72deg)`; z = 200 + d; op = d < -4 ? 0 : 0.9; br = 0.55; }
    else if (d === 0) { tf = pulling === i ? 'translateY(-70px) translateZ(30px) rotateX(0deg)' : 'translateY(-26px) translateZ(0px) rotateX(-4deg)'; z = 200; }
    else { tf = `translateY(${-d * 12}px) translateZ(${-d * 34}px) rotateX(-6deg)`; z = 199 - d; br = Math.max(0.35, 1 - d * 0.1); op = d > 8 ? 0 : 1; }
    if (!shown) { op = 0; z = 0; }
    const out = slide && pulling === i;
    const open = pulling === i && (slide || flyIdx === i || stage === 'return' || stage === 'sleeve');
    // Only touch records whose look changed; rewriting every record each update makes the page stutter.
    const key = [tf, z, op, br, d === 0, out, flyIdx === i, open].join('|');
    if (el.key === key) return;
    el.key = key;
    btn.style.transform = tf;
    btn.style.zIndex = z;
    btn.style.opacity = op;
    btn.style.visibility = op === 0 ? 'hidden' : 'visible';
    btn.style.filter = `brightness(${br})` + (d === 0 ? ' drop-shadow(0 18px 24px rgba(0,0,0,.55))' : '');
    btn.tabIndex = d === 0 ? 0 : -1;
    btn.setAttribute('aria-label', records[i].t + ' by ' + records[i].a + (d === 0 ? ', press to play' : ''));
    vinyl.style.transitionDelay = out ? '.25s' : '0s';
    vinyl.style.transform = `translateX(${out ? 175 : 0}px)`;
    vinyl.style.opacity = flyIdx === i ? 0 : 1;
    flap.classList.toggle('open', open);
  });

  const a = ap !== undefined ? records[active] : null;
  $('pos').textContent = !vis.length || ap === undefined ? ''
    : query ? `${ap + 1} of ${vis.length} matching “${query}”` : `Record ${ap + 1} of ${vis.length}`;
  $('title').textContent = a ? a.t : query ? `No songs match “${query}”` : 'Empty crate';
  $('put').disabled = !a;
  $('artist').textContent = a ? [a.a, a.y].filter(Boolean).join(' · ') : '';

  const p = records[playing];
  $('deck').classList.toggle('lifted', S.liftOld);
  $('disc').classList.toggle('on', S.on && !scrub);
  $('deck').classList.toggle('can-scrub', S.music);
  $('loop').setAttribute('aria-pressed', String(loop));
  $('shuffle').setAttribute('aria-pressed', String(shuffle));
  paintLabel($('deck-label'), p);
  $('arm').style.transform = `rotate(${!S.armOver ? 4 : stage === 'cue' ? 21 : 24}deg)`;
  $('np-title').textContent = p ? p.t : 'Nothing on the platter';
  $('np-artist').textContent = p ? p.a : 'Pull a record from the crate';
  $('toggle').textContent = S.on && S.music ? 'Pause' : 'Play';
  $('bar').style.width = S.duration ? Math.min(100, (S.elapsed / S.duration) * 100) + '%' : '0%';
  $('time').textContent = fmt(S.elapsed) + ' / ' + fmt(S.duration);

  const themed = p || a;
  if (themed && keyOf(themed) !== themeKey) {
    themeKey = keyOf(themed);
    const k = themeKey;
    themeFor(themed).then((hsl) => { if (k === themeKey) applyTheme(hsl); });
  }
}

// ---------- Flying record ----------
function fly(fromEl, toEl, rec, rot) {
  const f = $('flyer');
  if (!fromEl || !toEl) return;
  const a = fromEl.getBoundingClientRect(), b = toEl.getBoundingClientRect();
  paintLabel($('flyer-label'), rec);
  const e = 'cubic-bezier(.45,.05,.25,1)';
  Object.assign(f.style, { transition: 'none', left: a.left + 'px', top: a.top + 'px', width: a.width + 'px', height: a.height + 'px', transform: 'rotate(0deg)' });
  f.hidden = false;
  void f.offsetWidth;
  Object.assign(f.style, {
    transition: ['left', 'top', 'width', 'height', 'transform'].map((x) => `${x} .95s ${e}`).join(','),
    left: b.left + 'px', top: b.top + 'px', width: b.width + 'px', height: b.height + 'px', transform: `rotate(${rot}deg)`,
  });
}
const hideFlyer = () => { $('flyer').hidden = true; };

// ---------- Moving through the crate ----------
function go(i, force) {
  if (locked && !force) return;
  if (i < 0 || i >= records.length) return;
  set({ active: i });
}

// ---------- Search: titles or artists with a word starting with what you typed ----------
let query = '';
function matches(r) {
  if (!query) return true;
  const q = query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp('(^|[^\\p{L}\\p{N}])' + q, 'iu');
  return re.test(r.t) || re.test(r.a || '');
}
// Records in the crate right now; one being put back stays in view until it's away.
function visList() {
  const out = [];
  records.forEach((r, i) => { if (matches(r) || i === S.pulling) out.push(i); });
  return out;
}
// Keep the front record inside the search results.
function anchor() {
  const vis = visList();
  if (vis.length && !vis.includes(S.active) && ['idle', 'music'].includes(S.stage)) S.active = vis[0];
}
// Move n records through the crate, counting only the ones in view.
function stepFrom(p, n) {
  if (locked) return;
  const vis = visList();
  if (!vis.length) return;
  go(vis[Math.max(0, Math.min(vis.length - 1, p + n))]);
}
const step = (n) => stepFrom(Math.max(0, visList().indexOf(S.active)), n);
function pick(i) {
  if (Date.now() - lastMove < 300) return;
  if (i === S.active) play(i); else go(i);
}

// ---------- Playing ----------
const T = (ms, f) => timers.push(setTimeout(f, ms));
function clearTimers() { timers.forEach(clearTimeout); timers = []; }

function play(i) {
  if (!records[i] || !visList().includes(i)) return;
  clearTimers();
  locked = false;
  initAudio();
  try { player?.activateElement(); } catch (e) { /* older SDK */ }
  const old = S.playing;
  if (old < 0 || old === i || S.stage !== 'music') { playIn(i); return; }

  // Put the current record back in its own sleeve first.
  locked = true;
  stopCrackle();
  if (mode === 'spotify') player?.pause().catch(() => {});
  set({ stage: 'lift', armOver: false, on: false, music: false });
  T(800, () => { set({ stage: 'return', pulling: old, slide: true, flyIdx: old, active: old }); });
  T(1550, () => { fly($('deck'), els[old]?.vinyl, records[old], -220); set({ liftOld: true }); });
  T(2600, () => { hideFlyer(); set({ flyIdx: -1, playing: -1, elapsed: 0, duration: 0, stage: 'sleeve' }); });
  T(2700, () => set({ slide: false }));
  T(3450, () => set({ pulling: -1 }));
  T(4000, () => { go(i, true); set({ stage: 'find' }); });
  T(4700, () => { locked = false; playIn(i); });
}

function playIn(i) {
  clearTimers();
  stopCrackle();
  hideFlyer();
  if (mode === 'spotify' && S.music) player?.pause().catch(() => {});
  played.add(keyOf(records[i]));
  set({ stage: 'pull', pulling: i, slide: false, liftOld: true, armOver: false, music: false, on: false, flyIdx: -1 });
  T(600, () => set({ stage: 'slide', slide: true }));
  T(1350, () => { fly(els[i]?.vinyl, $('deck'), records[i], 220); set({ stage: 'fly', playing: i, flyIdx: i, elapsed: 0, duration: mode === 'demo' ? demoDur(i) : 0 }); });
  T(2350, () => set({ stage: 'land', liftOld: false, pulling: -1, slide: false }));
  T(2600, () => { hideFlyer(); set({ flyIdx: -1, on: true }); });
  T(2900, () => set({ stage: 'cue', armOver: true }));
  T(3900, () => { thump(); crackle(0.45); set({ stage: 'needle' }); });
  T(5700, () => {
    // Fade the needle noise out as the song starts, then shut the sound engine off so nothing
    // plays alongside the song.
    crackle(0, 0.6);
    T(2500, () => stopCrackle());
    set({ stage: 'music', music: true });
    lastPos = 0;
    if (mode === 'spotify') {
      sp.playUri(deviceId, records[i].uri)
        .then(() => sp.setRepeat(deviceId, loop ? 'track' : 'off').catch(() => {}))
        .catch((e) => notice(e.status === 403 ? 'Spotify would not play this. Playback in the page needs Spotify Premium.' : 'Spotify could not start the song. Try again.'));
    }
  });
}

// A song finished: with Shuffle on, put a random record from the crate (search included) on next.
function endOfSide() {
  const next = shuffle ? pickNext() : -1;
  if (next >= 0) { play(next); return; }
  stopCrackle();
  set({ on: false, armOver: false, elapsed: 0 });
}

function pickNext() {
  const pool = visList().filter((i) => i !== S.playing);
  if (!pool.length) return -1;
  let fresh = pool.filter((i) => !played.has(keyOf(records[i])));
  if (!fresh.length) { played.clear(); fresh = pool; }
  return fresh[Math.floor(Math.random() * fresh.length)];
}

function toggle() {
  if (S.playing < 0) { play(S.active); return; }
  if (!S.music) return;
  initAudio();
  const on = !S.on;
  set({ on, armOver: on });
  if (on) { if (mode === 'spotify') player?.resume().catch(() => {}); }
  else { stopCrackle(); if (mode === 'spotify') player?.pause().catch(() => {}); }
}

// Progress: counts in demo mode, reads the Spotify player otherwise.
setInterval(async () => {
  if (!S.on || !S.music || scrub) return;
  if (mode === 'demo') {
    if (S.elapsed + 1 < S.duration) { S.elapsed += 1; renderProgress(); }
    else if (loop) { S.elapsed = 0; renderProgress(); }
    else endOfSide();
    return;
  }
  const st = await player?.getCurrentState().catch(() => null);
  if (!st || scrub || !S.music) return;
  const pos = st.position / 1000;
  if (st.paused && st.position === 0 && lastPos > 1) { endOfSide(); return; }
  // Spotify sometimes moves on to a song of its own when ours ends; treat that as the end too.
  const cur = st.track_window?.current_track;
  const mine = records[S.playing]?.uri;
  if (cur && mine && cur.uri !== mine && cur.linked_from?.uri !== mine && lastPos > 1) {
    player.pause().catch(() => {});
    endOfSide();
    return;
  }
  lastPos = pos;
  S.elapsed = pos; S.duration = st.duration / 1000; renderProgress();
}, 500);

// ---------- Input ----------
function wireInput() {
  const stage = $('stage');
  stage.addEventListener('wheel', (e) => {
    e.preventDefault();
    // Add up scroll distance and flip one record per full wheel notch, at most one every 280ms.
    const t = Date.now();
    lastMove = t;
    wheelAcc += e.deltaMode === 1 ? (e.deltaY || e.deltaX) * 40 : (e.deltaY || e.deltaX);
    if (Math.abs(wheelAcc) < 100 || t - lastWheel < 280) return;
    lastWheel = t;
    const dir = wheelAcc > 0 ? 1 : -1;
    wheelAcc = 0;
    step(dir);
  }, { passive: false });
  stage.addEventListener('pointerdown', (e) => { drag = { x: e.clientX, y: e.clientY, p: Math.max(0, visList().indexOf(S.active)), moved: false, id: e.pointerId }; });
  stage.addEventListener('pointermove', (e) => {
    if (!drag) return;
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
    const d = Math.abs(dx) > Math.abs(dy) ? -dx : dy;
    if (Math.abs(d) > 8 && !drag.moved) { drag.moved = true; try { stage.setPointerCapture(drag.id); } catch (err) { /* ignore */ } }
    if (drag.moved) { lastMove = Date.now(); stepFrom(drag.p, Math.round(d / 75)); }
  });
  const end = () => { drag = null; };
  stage.addEventListener('pointerup', end);
  stage.addEventListener('pointercancel', end);

  // Drag the record on the turntable: clockwise skips ahead, counter-clockwise rewinds.
  const deck = $('deck');
  const angleAt = (e) => {
    const r = deck.getBoundingClientRect();
    return Math.atan2(e.clientY - (r.top + r.height / 2), e.clientX - (r.left + r.width / 2));
  };
  deck.addEventListener('pointerdown', (e) => {
    if (!S.music || locked || !S.duration) return;
    e.preventDefault();
    scrub = { a: angleAt(e), turned: 0, start: S.elapsed, wasOn: S.on, rot: scrubRot, t: performance.now() };
    startScratch();
    try { deck.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
    if (S.on && mode === 'spotify') player?.pause().catch(() => {});
    render();
  });
  deck.addEventListener('pointermove', (e) => {
    if (!scrub) return;
    const a = angleAt(e);
    let da = a - scrub.a;
    if (da > Math.PI) da -= 2 * Math.PI;
    if (da < -Math.PI) da += 2 * Math.PI;
    scrub.a = a;
    const now = performance.now();
    scratchMove(da / (2 * Math.PI));
    scrub.t = now;
    scrub.turned += da;
    scrubRot = scrub.rot + (scrub.turned * 180) / Math.PI;
    $('scrub').style.transform = `rotate(${scrubRot}deg)`;
    S.elapsed = Math.max(0, Math.min(S.duration - 1, scrub.start + (scrub.turned / (2 * Math.PI)) * SECONDS_PER_TURN));
    renderProgress();
  });
  const endScrub = () => {
    if (!scrub) return;
    const s = scrub;
    scrub = null;
    stopScratch();
    lastPos = S.elapsed;
    if (mode === 'spotify') {
      player?.seek(Math.round(S.elapsed * 1000))
        .then(() => (s.wasOn ? player.resume() : null))
        .catch(() => {});
    }
    render();
  };
  deck.addEventListener('pointerup', endScrub);
  deck.addEventListener('pointercancel', endScrub);

  $('loop').addEventListener('click', () => {
    loop = !loop;
    if (mode === 'spotify' && deviceId && S.music) sp.setRepeat(deviceId, loop ? 'track' : 'off').catch(() => {});
    render();
  });
  $('shuffle').addEventListener('click', () => {
    shuffle = !shuffle;
    localStorage.setItem('crate.shuffle', shuffle ? 'on' : 'off');
    render();
  });

  $('prev').addEventListener('click', () => step(-1));
  $('next').addEventListener('click', () => step(1));
  $('search').addEventListener('input', (e) => { query = e.target.value.trim(); anchor(); render(); });
  $('put').addEventListener('click', () => play(S.active));
  $('toggle').addEventListener('click', toggle);
  $('connect').addEventListener('click', () => sp.login());
}

// ---------- Keeping the crate in step with the playlist ----------
const sourceTracks = (src) => (src.kind === 'liked' ? sp.likedTracks() : sp.playlistTracks(src.id));
const sourceSnapshot = (src) => (src.kind === 'liked' ? sp.likedSnapshot() : sp.playlistSnapshot(src.id));
let loadSeq = 0;

// Swap the whole crate for another playlist.
async function loadSource(src) {
  const seq = ++loadSeq;
  clearTimers(); stopCrackle(); hideFlyer(); locked = false;
  if (S.music) player?.pause().catch(() => {});
  Object.assign(S, { active: 0, playing: -1, on: false, music: false, stage: 'idle', pulling: -1, slide: false, liftOld: false, armOver: false, flyIdx: -1, elapsed: 0, duration: 0 });
  notice('');
  $('sub').textContent = `Loading “${src.name}”…`;
  let tracks;
  try { tracks = await sourceTracks(src); }
  catch (e) {
    if (seq !== loadSeq) return;
    if (src.kind === 'liked' && e.status === 403) { notice('To use Liked Songs, click Connect Spotify once more and approve.'); $('connect').hidden = false; }
    else notice(`Could not load “${src.name}”. Try again.`);
    $('sub').textContent = '';
    return;
  }
  const snap = await sourceSnapshot(src).catch(() => null);
  if (seq !== loadSeq) return;
  playlist = src;
  snapshot = snap;
  localStorage.setItem('crate.source', JSON.stringify({ kind: src.kind, id: src.id }));
  records = order(tracks);
  build();
  setSub();
  if (!tracks.length) notice(`“${src.name}” has no songs yet. Add some in Spotify and they’ll show up here.`);
}

async function checkPlaylist() {
  if (mode !== 'spotify' || !playlist) return;
  if (!['idle', 'music'].includes(S.stage)) return; // never reshuffle mid-animation
  const src = playlist;
  try {
    const snap = await sourceSnapshot(src);
    if (snap === snapshot) return;
    const fresh = await sourceTracks(src);
    if (!['idle', 'music'].includes(S.stage) || src !== playlist) return;
    snapshot = snap;
    const freshIds = new Set(fresh.map((r) => r.id));
    const known = new Set(records.map((r) => r.id));
    const playingRec = records[S.playing];
    const activeRec = records[S.active];
    const next = records.filter((r) => freshIds.has(r.id) || r === playingRec);
    for (const r of fresh) {
      if (known.has(r.id)) continue;
      const after = Math.max(next.indexOf(activeRec), -1) + 1;
      next.splice(after + Math.floor(Math.random() * (next.length - after + 1)), 0, r);
    }
    records = next;
    S.playing = playingRec ? records.indexOf(playingRec) : -1;
    S.active = Math.max(0, activeRec && records.includes(activeRec) ? records.indexOf(activeRec) : Math.min(S.active, records.length - 1));
    build();
    setSub();
  } catch (e) { /* try again next time */ }
}

function setSub() {
  $('sub').textContent = mode === 'spotify'
    ? `${records.length} records from “${playlist.name}”`
    : 'Demo crate · connect Spotify to load your own playlists';
}

async function loadSpotify() {
  const user = await sp.me();
  $('who').textContent = user.display_name || 'Spotify';
  $('who').hidden = false;
  const lists = await sp.myPlaylists(user.id);
  const sources = [{ kind: 'liked', id: 'liked', name: 'Liked Songs' }, ...lists.map((p) => ({ kind: 'playlist', id: p.id, name: p.name }))];
  const pickEl = $('pick');
  pickEl.textContent = '';
  sources.forEach((s, i) => { const o = document.createElement('option'); o.value = String(i); o.textContent = s.name; pickEl.append(o); });
  let saved = null;
  try { saved = JSON.parse(localStorage.getItem('crate.source') || 'null'); } catch (e) { /* ignore */ }
  const start = sources.find((s) => saved && s.kind === saved.kind && s.id === saved.id)
    || sources.find((s) => s.name.trim().toLowerCase() === PLAYLIST.toLowerCase())
    || sources[1] || sources[0];
  pickEl.value = String(sources.indexOf(start));
  pickEl.addEventListener('change', () => loadSource(sources[Number(pickEl.value)]));
  $('pick-wrap').hidden = false;
  mode = 'spotify';
  await loadSource(start);
  sp.loadPlayer({
    onReady: (p, id) => { player = p; deviceId = id; },
    onState: () => {},
    onError: (kind, msg) => {
      if (kind === 'account_error') notice('Playing inside the page needs Spotify Premium.');
      else if (kind === 'auth' || kind === 'authentication_error') { notice('Your Spotify sign-in expired. Connect again.'); $('connect').hidden = false; }
      else notice('Spotify player: ' + msg);
    },
  });
  setInterval(checkPlaylist, 60_000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) checkPlaylist(); });
  return true;
}

async function init() {
  wireInput();
  try { await sp.handleRedirect(); } catch (e) { notice(e.message); }
  if (!sp.configured) notice('Add your Spotify Client ID to the .env file to load your own records.');
  else if (!sp.isLoggedIn()) $('connect').hidden = false;
  if (sp.configured && sp.isLoggedIn()) {
    try { if (await loadSpotify()) return; }
    catch (e) { notice('Could not load your Spotify crate: ' + e.message); if (!sp.isLoggedIn()) $('connect').hidden = false; }
  }
  mode = 'demo';
  records = order(DEMO);
  build();
  setSub();
}

init();
