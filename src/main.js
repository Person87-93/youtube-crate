import * as yt from './youtube.js';
import { initAudio, crackle, stopCrackle, thump, startScratch, scratchMove, stopScratch } from './audio.js';
import { themeFor, applyTheme } from './theme.js';

const $ = (id) => document.getElementById(id);
const DEMO = [
  { id: 'dQw4w9WgXcQ', t: 'Never Gonna Give You Up', a: 'Rick Astley', y: '1987', bg: '#B95B43', fg: '#F7E8D7' },
  { id: 'kJQP7kiw5Fk', t: 'Despacito', a: 'Luis Fonsi', y: '2017', bg: '#E8B34C', fg: '#2B2D42' },
  { id: 'JGwWNGJdvx8', t: 'Shape of You', a: 'Ed Sheeran', y: '2017', bg: '#315B4B', fg: '#F1E3C8' },
  { id: 'fJ9rUzIMcZQ', t: 'Bohemian Rhapsody', a: 'Queen', y: '1975', bg: '#26354A', fg: '#E9D8B4' },
  { id: 'hT_nvWreIhg', t: 'Counting Stars', a: 'OneRepublic', y: '2013', bg: '#B65D50', fg: '#F5E8D8' },
  { id: 'CevxZvSJLk8', t: 'Roar', a: 'Katy Perry', y: '2013', bg: '#E5A9A2', fg: '#3C3040' },
];

let records = [], els = [];
const S = { active: 0, playing: -1, on: false, music: false, stage: 'idle', pulling: -1, slide: false, liftOld: false, armOver: false, flyIdx: -1, elapsed: 0, duration: 0 };
let timers = [], locked = false, lastMove = 0, lastWheel = 0, wheelAcc = 0, drag = null;
let player = null, playerReady = null, playlist = null, themeKey = null, lastPos = 0;
let loop = false, shuffle = localStorage.getItem('crate.shuffle') !== 'off';
let scrub = null, scrubRot = 0, query = '';
const SECONDS_PER_TURN = 10;
const played = new Set();
const PLAYLIST_STORAGE_KEY = 'youtube-crate.loaded-playlist';

function savePlaylistState(value) {
  try {
    if (!value) localStorage.removeItem(PLAYLIST_STORAGE_KEY);
    else {
      const items = value.items.map(({ id, t, a, y, art, small, channelId }) => ({ id, t, a, y, art, small, channelId }));
      localStorage.setItem(PLAYLIST_STORAGE_KEY, JSON.stringify({ id: value.id, name: value.name, items, truncated: Boolean(value.truncated) }));
    }
  } catch {
    notice('This playlist could not be saved in browser storage. It may be too large or site storage may be disabled.');
  }
}

function restorePlaylistState() {
  try {
    const saved = JSON.parse(localStorage.getItem(PLAYLIST_STORAGE_KEY) || 'null');
    if (!saved || !Array.isArray(saved.items) || !saved.items.length) return false;
    playlist = { id: saved.id || '', name: saved.name || 'Saved YouTube playlist', items: saved.items, truncated: Boolean(saved.truncated) };
    records = saved.items;
    S.active = 0; S.playing = -1; S.on = false; S.music = false;
    return true;
  } catch {
    localStorage.removeItem(PLAYLIST_STORAGE_KEY);
    return false;
  }
}
const set = (patch) => { Object.assign(S, patch); render(); };
const keyOf = (r) => r.id || r.t;
const fmt = (s) => { s = Math.max(0, Math.floor(s || 0)); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); };
function notice(message) { const n = $('notice'); n.textContent = message || ''; n.hidden = !message; }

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
  } catch { return a; }
}

function paintLabel(el, r) {
  const k = r ? keyOf(r) : '';
  if (el.dataset.k === k) return;
  el.dataset.k = k;
  if (!r) { el.style.backgroundImage = ''; el.style.backgroundColor = '#2A241D'; return; }
  if (r.art) { el.style.backgroundImage = `url("${r.art}")`; el.style.backgroundColor = ''; }
  else { el.style.backgroundImage = ''; el.style.backgroundColor = r.bg || '#55483D'; }
}

function build() {
  const rack = $('rack'); rack.textContent = '';
  els = records.map((r, i) => {
    const btn = document.createElement('button'); btn.type = 'button'; btn.className = 'rec';
    const vinyl = document.createElement('div'); vinyl.className = 'vinyl grooves';
    const label = document.createElement('div'); label.className = 'label'; paintLabel(label, r); vinyl.append(label);
    const sleeve = document.createElement('div'); sleeve.className = 'sleeve';
    if (r.art) { const img = document.createElement('img'); img.src = r.art; img.alt = ''; img.loading = 'lazy'; img.draggable = false; sleeve.append(img); }
    else { sleeve.style.background = r.bg || '#55483D'; const txt = document.createElement('span'); txt.className = 'sleeve-text'; txt.style.color = r.fg || '#fff'; txt.textContent = r.t; sleeve.append(txt); }
    const flap = document.createElement('div'); flap.className = 'flap';
    if (r.art) flap.style.backgroundImage = `url("${r.art}")`; else flap.style.background = r.bg || '#55483D';
    btn.append(vinyl, sleeve, flap); btn.addEventListener('click', () => pick(i));
    return { btn, vinyl, flap };
  });
  rack.append(...els.map((e) => e.btn)); anchor(); render();
}

function matches(r) {
  if (!query) return true;
  const q = query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp('(^|[^\\p{L}\\p{N}])' + q, 'iu');
  return re.test(r.t) || re.test(r.a || '');
}
function visList() { const out = []; records.forEach((r, i) => { if (matches(r) || i === S.pulling) out.push(i); }); return out; }
function anchor() { const vis = visList(); if (vis.length && !vis.includes(S.active) && ['idle', 'music'].includes(S.stage)) S.active = vis[0]; }
function renderProgress() { $('bar').style.width = S.duration ? Math.min(100, (S.elapsed / S.duration) * 100) + '%' : '0%'; $('time').textContent = fmt(S.elapsed) + ' / ' + fmt(S.duration); }

function render() {
  const { active, playing, pulling, slide, flyIdx, stage } = S;
  const vis = visList(), positions = new Map(vis.map((idx, p) => [idx, p])), ap = positions.get(active);
  els.forEach((el, i) => {
    const { btn, vinyl, flap } = el, shown = positions.has(i) && ap !== undefined, d = shown ? positions.get(i) - ap : 0;
    let tf, op = 1, z, br = 1;
    if (d < 0) { tf = `translateY(${170 - d * 4}px) translateZ(${40 - d * 6}px) rotateX(-72deg)`; z = 200 + d; op = d < -4 ? 0 : .9; br = .55; }
    else if (d === 0) { tf = pulling === i ? 'translateY(-70px) translateZ(30px) rotateX(0deg)' : 'translateY(-26px) translateZ(0px) rotateX(-4deg)'; z = 200; }
    else { tf = `translateY(${-d * 12}px) translateZ(${-d * 34}px) rotateX(-6deg)`; z = 199 - d; br = Math.max(.35, 1 - d * .1); op = d > 8 ? 0 : 1; }
    if (!shown) { op = 0; z = 0; }
    const out = slide && pulling === i, open = pulling === i && (slide || flyIdx === i || stage === 'return' || stage === 'sleeve');
    const key = [tf, z, op, br, d === 0, out, flyIdx === i, open].join('|');
    if (el.key === key) return;
    el.key = key; btn.style.transform = tf; btn.style.zIndex = z; btn.style.opacity = op; btn.style.visibility = op === 0 ? 'hidden' : 'visible';
    btn.style.filter = `brightness(${br})` + (d === 0 ? ' drop-shadow(0 18px 24px rgba(0,0,0,.55))' : '');
    btn.tabIndex = d === 0 ? 0 : -1; btn.setAttribute('aria-label', records[i].t + ' by ' + records[i].a);
    vinyl.style.transitionDelay = out ? '.25s' : '0s'; vinyl.style.transform = `translateX(${out ? 175 : 0}px)`;
    vinyl.style.opacity = flyIdx === i ? 0 : 1; flap.classList.toggle('open', open);
  });
  const a = ap !== undefined ? records[active] : null, p = records[playing];
  $('pos').textContent = !vis.length || ap === undefined ? '' : query ? `${ap + 1} of ${vis.length} matching “${query}”` : `Record ${ap + 1} of ${vis.length}`;
  $('title').textContent = a ? a.t : query ? `No videos match “${query}”` : 'Empty crate';
  $('put').disabled = !a; $('artist').textContent = a ? [a.a, a.y].filter(Boolean).join(' · ') : '';
  $('deck').classList.toggle('lifted', S.liftOld); $('disc').classList.toggle('on', S.on && !scrub);
  $('deck').classList.toggle('can-scrub', S.music); $('loop').setAttribute('aria-pressed', String(loop)); $('shuffle').setAttribute('aria-pressed', String(shuffle));
  paintLabel($('deck-label'), p); $('arm').style.transform = `rotate(${!S.armOver ? 4 : stage === 'cue' ? 21 : 24}deg)`;
  $('np-title').textContent = p ? p.t : 'Nothing on the platter'; $('np-artist').textContent = p ? p.a : 'Pull a record from the crate';
  $('toggle').textContent = S.on && S.music ? 'Pause' : 'Play'; renderProgress();
  const themed = p || a;
  if (themed && keyOf(themed) !== themeKey) { themeKey = keyOf(themed); const k = themeKey; themeFor(themed).then((hsl) => { if (k === themeKey) applyTheme(hsl); }); }
}

function fly(fromEl, toEl, rec, rot) {
  const f = $('flyer'); if (!fromEl || !toEl) return;
  const a = fromEl.getBoundingClientRect(), b = toEl.getBoundingClientRect(); paintLabel($('flyer-label'), rec);
  const easing = 'cubic-bezier(.45,.05,.25,1)';
  Object.assign(f.style, { transition: 'none', left: a.left + 'px', top: a.top + 'px', width: a.width + 'px', height: a.height + 'px', transform: 'rotate(0deg)' });
  f.hidden = false; void f.offsetWidth;
  Object.assign(f.style, { transition: ['left', 'top', 'width', 'height', 'transform'].map((x) => `${x} .95s ${easing}`).join(','), left: b.left + 'px', top: b.top + 'px', width: b.width + 'px', height: b.height + 'px', transform: `rotate(${rot}deg)` });
}
const hideFlyer = () => { $('flyer').hidden = true; };
function go(i, force = false) { if (locked && !force) return; if (i < 0 || i >= records.length) return; set({ active: i }); }
function stepFrom(p, n) { if (locked) return; const vis = visList(); if (vis.length) go(vis[Math.max(0, Math.min(vis.length - 1, p + n))]); }
const step = (n) => stepFrom(Math.max(0, visList().indexOf(S.active)), n);
function pick(i) { if (Date.now() - lastMove < 300) return; if (i === S.active) play(i); else go(i); }
const T = (ms, f) => timers.push(setTimeout(f, ms));
function clearTimers() { timers.forEach(clearTimeout); timers = []; }

function play(i) {
  if (!records[i] || !visList().includes(i)) return;
  clearTimers(); locked = false; initAudio();
  const old = S.playing;
  if (old < 0 || old === i || S.stage !== 'music') { playIn(i); return; }
  locked = true; stopCrackle(); player?.pause();
  set({ stage: 'lift', armOver: false, on: false, music: false });
  T(800, () => set({ stage: 'return', pulling: old, slide: true, flyIdx: old, active: old }));
  T(1550, () => { fly($('deck'), els[old]?.vinyl, records[old], -220); set({ liftOld: true }); });
  T(2600, () => { hideFlyer(); set({ flyIdx: -1, playing: -1, elapsed: 0, duration: 0, stage: 'sleeve' }); });
  T(2700, () => set({ slide: false })); T(3450, () => set({ pulling: -1 }));
  T(4000, () => { go(i, true); set({ stage: 'find' }); });
  T(4700, () => { locked = false; playIn(i); });
}

function playIn(i) {
  clearTimers(); stopCrackle(); hideFlyer(); player?.pause(); played.add(keyOf(records[i]));
  set({ stage: 'pull', pulling: i, slide: false, liftOld: true, armOver: false, music: false, on: false, flyIdx: -1 });
  T(600, () => set({ stage: 'slide', slide: true }));
  T(1350, () => { fly(els[i]?.vinyl, $('deck'), records[i], 220); set({ stage: 'fly', playing: i, flyIdx: i, elapsed: 0, duration: 0 }); });
  T(2350, () => set({ stage: 'land', liftOld: false, pulling: -1, slide: false }));
  T(2600, () => { hideFlyer(); set({ flyIdx: -1, on: true }); });
  T(2900, () => set({ stage: 'cue', armOver: true }));
  T(3900, () => { thump(); crackle(.45); set({ stage: 'needle' }); });
  T(5700, async () => {
    crackle(0, .6); T(2500, () => stopCrackle());
    set({ stage: 'music', music: true }); lastPos = 0;
    try {
      await playerReady;
      if (S.playing !== i || !S.music) return;
      player.play(records[i].id);
    } catch (e) { notice('The YouTube player could not start. Refresh the page and try again.'); set({ on: false }); }
  });
}

function pickNext() {
  const pool = visList().filter((i) => i !== S.playing);
  if (!pool.length) return -1;
  let fresh = pool.filter((i) => !played.has(keyOf(records[i])));
  if (!fresh.length) { played.clear(); fresh = pool; }
  return fresh[Math.floor(Math.random() * fresh.length)];
}
function endOfSide() {
  if (loop && S.playing >= 0) { player?.seek(0); player?.resume(); return; }
  const next = shuffle ? pickNext() : -1;
  if (next >= 0) { play(next); return; }
  stopCrackle(); set({ on: false, armOver: false, elapsed: 0 });
}
function toggle() {
  if (S.playing < 0) { play(S.active); return; }
  if (!S.music) return;
  initAudio(); const on = !S.on; set({ on, armOver: on });
  if (on) player?.resume(); else { stopCrackle(); player?.pause(); }
}

setInterval(() => {
  if (!S.on || !S.music || scrub || !player) return;
  const duration = player.getDuration(), elapsed = player.getCurrentTime();
  if (Number.isFinite(duration) && duration > 0) S.duration = duration;
  if (Number.isFinite(elapsed) && elapsed >= 0) S.elapsed = elapsed;
  lastPos = S.elapsed; renderProgress();
}, 500);

function wireInput() {
  document.addEventListener('keydown', (event) => {
    if (event.key.toLowerCase() !== 'f' || event.repeat || event.ctrlKey || event.metaKey || event.altKey) return;
    const target = event.target;
    if (target instanceof Element && target.closest('input, textarea, select, [contenteditable="true"]')) return;
    if ($('api-settings').open) return;
    event.preventDefault();
    const frame = document.querySelector('.youtube-frame');
    if (!frame) return;
    if (document.fullscreenElement) {
      document.exitFullscreen?.().catch(() => notice('Could not exit fullscreen.'));
      return;
    }
    if (!frame.requestFullscreen) {
      notice('Fullscreen is not supported by this browser.');
      return;
    }
    frame.requestFullscreen().catch(() => notice('Could not enter fullscreen. Try pressing F again.'));
  });
  const settings = $('api-settings');
  const keyInput = $('api-key');
  const keyStatus = $('api-key-status');
  const updateKeyStatus = () => {
    keyStatus.textContent = yt.hasBrowserApiKey()
      ? 'A browser API key is saved on this device.'
      : yt.configured ? 'Using the API key supplied by the site configuration.' : 'No API key configured yet.';
  };
  $('api-settings-open').addEventListener('click', () => {
    keyInput.value = '';
    updateKeyStatus();
    settings.showModal();
    keyInput.focus();
  });
  $('api-settings-close').addEventListener('click', () => settings.close());
  settings.addEventListener('click', (event) => {
    if (event.target === settings) settings.close();
  });
  $('api-settings-form').addEventListener('submit', (event) => {
    event.preventDefault();
    const value = keyInput.value.trim();
    if (!value) {
      keyStatus.textContent = 'Paste an API key first. Use Remove key to clear a saved key.';
      return;
    }
    try {
      yt.setApiKey(value);
      keyInput.value = '';
      updateKeyStatus();
      setSub();
      notice('API key saved in this browser. You can now search YouTube and import public playlists.');
      settings.close();
    } catch (error) {
      keyStatus.textContent = error.message;
    }
  });
  $('api-key-clear').addEventListener('click', () => {
    try {
      yt.setApiKey('');
      keyInput.value = '';
      updateKeyStatus();
      setSub();
      notice('The browser API key was removed.');
    } catch (error) {
      keyStatus.textContent = error.message;
    }
  });
  const stage = $('stage');
  stage.addEventListener('wheel', (e) => {
    e.preventDefault(); const t = Date.now(); lastMove = t;
    wheelAcc += e.deltaMode === 1 ? (e.deltaY || e.deltaX) * 40 : (e.deltaY || e.deltaX);
    if (Math.abs(wheelAcc) < 100 || t - lastWheel < 280) return;
    lastWheel = t; const dir = wheelAcc > 0 ? 1 : -1; wheelAcc = 0; step(dir);
  }, { passive: false });
  stage.addEventListener('pointerdown', (e) => { drag = { x: e.clientX, y: e.clientY, p: Math.max(0, visList().indexOf(S.active)), moved: false, id: e.pointerId }; });
  stage.addEventListener('pointermove', (e) => {
    if (!drag) return; const dx = e.clientX - drag.x, dy = e.clientY - drag.y, d = Math.abs(dx) > Math.abs(dy) ? -dx : dy;
    if (Math.abs(d) > 8 && !drag.moved) { drag.moved = true; try { stage.setPointerCapture(drag.id); } catch {} }
    if (drag.moved) { lastMove = Date.now(); stepFrom(drag.p, Math.round(d / 75)); }
  });
  const end = () => { drag = null; }; stage.addEventListener('pointerup', end); stage.addEventListener('pointercancel', end);
  const deck = $('deck');
  const angleAt = (e) => { const r = deck.getBoundingClientRect(); return Math.atan2(e.clientY - (r.top + r.height / 2), e.clientX - (r.left + r.width / 2)); };
  deck.addEventListener('pointerdown', (e) => {
    if (!S.music || locked || !S.duration) return;
    e.preventDefault(); scrub = { a: angleAt(e), turned: 0, start: S.elapsed, wasOn: S.on, rot: scrubRot };
    startScratch(); try { deck.setPointerCapture(e.pointerId); } catch {}
    if (S.on) player?.pause(); render();
  });
  deck.addEventListener('pointermove', (e) => {
    if (!scrub) return; const a = angleAt(e); let da = a - scrub.a;
    if (da > Math.PI) da -= 2 * Math.PI; if (da < -Math.PI) da += 2 * Math.PI;
    scrub.a = a; scratchMove(da / (2 * Math.PI)); scrub.turned += da;
    scrubRot = scrub.rot + scrub.turned * 180 / Math.PI; $('scrub').style.transform = `rotate(${scrubRot}deg)`;
    S.elapsed = Math.max(0, Math.min(S.duration - 1, scrub.start + scrub.turned / (2 * Math.PI) * SECONDS_PER_TURN)); renderProgress();
  });
  const endScrub = () => {
    if (!scrub) return; const s = scrub; scrub = null; stopScratch(); lastPos = S.elapsed;
    player?.seek(S.elapsed); if (s.wasOn) player?.resume(); render();
  };
  deck.addEventListener('pointerup', endScrub); deck.addEventListener('pointercancel', endScrub);
  $('loop').addEventListener('click', () => { loop = !loop; render(); });
  $('shuffle').addEventListener('click', () => { shuffle = !shuffle; localStorage.setItem('crate.shuffle', shuffle ? 'on' : 'off'); render(); });
  $('prev').addEventListener('click', () => step(-1)); $('next').addEventListener('click', () => step(1));
  $('search').addEventListener('input', (e) => { query = e.target.value.trim(); anchor(); render(); });
  $('search').addEventListener('keydown', (e) => { if (e.key === 'Enter') searchYouTube(); });
  $('search-button').addEventListener('click', searchYouTube);
  $('playlist-load').addEventListener('click', importPlaylist);
  $('playlist-url').addEventListener('keydown', (e) => { if (e.key === 'Enter') importPlaylist(); });
  $('put').addEventListener('click', () => play(S.active)); $('toggle').addEventListener('click', toggle);
}

async function searchYouTube() {
  const term = $('search').value.trim(); if (!term) return;
  if (!yt.configured) { notice('Open API settings and add a YouTube Data API key to enable search and playlist imports.'); return; }
  notice('Searching YouTube…');
  try {
    const result = await yt.searchVideos(term, { maxResults: 24 });
    query = ''; $('search').value = ''; playlist = null; savePlaylistState(null);
    records = order(result.items); S.active = 0; S.playing = -1; S.on = false; S.music = false;
    build(); setSub(); notice(result.items.length ? '' : 'No videos found for that search.');
  } catch (e) { notice(e.message || 'YouTube search failed.'); }
}

async function importPlaylist() {
  const value = $('playlist-url').value.trim(); if (!value) return;
  if (!yt.configured) { notice('Open API settings and add a YouTube Data API key to enable playlist imports.'); return; }
  const id = yt.playlistIdFromUrl(value);
  if (!id) { notice('Paste a valid YouTube playlist URL or playlist ID.'); return; }
  notice('Loading public playlist…');
  try {
    const result = await yt.getPublicPlaylist(id, { maxPages: 20 });
    playlist = result; savePlaylistState(result); query = ''; $('search').value = '';
    records = order(result.items); S.active = 0; S.playing = -1; S.on = false; S.music = false;
    build(); setSub();
    notice(result.truncated ? 'Loaded the first 1,000 videos. This playlist has more.' : result.items.length ? '' : 'That playlist did not return any playable public videos.');
  } catch (e) { notice(e.message || 'Could not load that playlist.'); }
}

function setSub() {
  $('sub').textContent = playlist
    ? `${records.length} videos from “${playlist.name}”`
    : yt.configured ? `${records.length} demo records · search YouTube or import a public playlist`
      : `${records.length} demo records · add an API key in API settings to enable YouTube search and playlists`;
}

async function init() {
  wireInput();
  if (restorePlaylistState()) {
    build(); setSub();
    notice('Restored your previously loaded playlist from this browser.');
  } else {
    records = order(DEMO); build(); setSub();
  }
  try {
    playerReady = yt.createPlayer($('youtube-player'), {
      onStateChange: (state) => {
        if (state === 1) { S.on = true; S.music = true; const d = player?.getDuration(); if (d > 0) S.duration = d; render(); }
        else if (state === 2) { S.on = false; render(); }
        else if (state === 0 && S.music) endOfSide();
      },
      onError: (code) => notice(code === 101 || code === 150 ? 'This video does not allow playback in the embedded YouTube player.' : 'YouTube player error: ' + code),
    });
    player = await playerReady;
  } catch (e) { notice('The YouTube player could not load. Check your connection and refresh.'); }
}
init();
