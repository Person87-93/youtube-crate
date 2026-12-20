// Spotify sign-in (Authorization Code with PKCE, no server or secret needed),
// Web API helpers, and the Web Playback SDK that turns this page into a Spotify device.

const CLIENT_ID = import.meta.env.VITE_SPOTIFY_CLIENT_ID;
const REDIRECT = window.location.origin + import.meta.env.BASE_URL;
const SCOPES = [
  'streaming', 'user-read-email', 'user-read-private',
  'playlist-read-private', 'playlist-read-collaborative', 'user-library-read',
  'user-modify-playback-state', 'user-read-playback-state',
].join(' ');
const API = 'https://api.spotify.com/v1';
const API_ORIGIN = new URL(API).origin;
const KEY = 'crate.spotify';

export const configured = !!CLIENT_ID;

function randomString(n) {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  const bytes = crypto.getRandomValues(new Uint8Array(n));
  return Array.from(bytes, (b) => chars[b % chars.length]).join('');
}
async function challengeFor(verifier) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
  return btoa(String.fromCharCode(...new Uint8Array(digest))).replace(/\\+/g, '-').replace(/\\//g, '_').replace(/=+$/, '');
}

function saveTokens(d) {
  const old = JSON.parse(localStorage.getItem(KEY) || '{}');
  localStorage.setItem(KEY, JSON.stringify({
    access: d.access_token,
    refresh: d.refresh_token || old.refresh,
    exp: Date.now() + d.expires_in * 1000,
  }));
}
function tokens() { return JSON.parse(localStorage.getItem(KEY) || 'null'); }

export function isLoggedIn() { return !!tokens(); }
export function logout() { localStorage.removeItem(KEY); }

export async function login() {
  const verifier = randomString(96);
  localStorage.setItem('crate.verifier', verifier);
  const params = new URLSearchParams({
    client_id: CLIENT_ID,
    response_type: 'code',
    redirect_uri: REDIRECT,
    scope: SCOPES,
    code_challenge_method: 'S256',
    code_challenge: await challengeFor(verifier),
  });
  window.location.href = 'https://accounts.spotify.com/authorize?' + params;
}

async function tokenRequest(body) {
  const r = await fetch('https://accounts.spotify.com/api/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: CLIENT_ID, ...body }),
  });
  if (!r.ok) throw new Error('Spotify sign-in failed (' + r.status + ')');
  saveTokens(await r.json());
}

// Call once on load: finishes sign-in when Spotify sends the user back with ?code=…
export async function handleRedirect() {
  const p = new URLSearchParams(window.location.search);
  const error = p.get('error');
  const code = p.get('code');
  if (!code && !error) return;
  window.history.replaceState(null, '', import.meta.env.BASE_URL);
  if (error) throw new Error('Spotify sign-in was cancelled');
  await tokenRequest({
    grant_type: 'authorization_code',
    code,
    redirect_uri: REDIRECT,
    code_verifier: localStorage.getItem('crate.verifier') || '',
  });
  localStorage.removeItem('crate.verifier');
}

async function refresh() {
  const t = tokens();
  if (!t?.refresh) { logout(); throw new Error('Signed out'); }
  try { await tokenRequest({ grant_type: 'refresh_token', refresh_token: t.refresh }); }
  catch (e) { logout(); throw e; }
}

export async function accessToken() {
  const t = tokens();
  if (!t) throw new Error('Signed out');
  if (Date.now() > t.exp - 60_000) await refresh();
  return tokens().access;
}

export async function api(path, opts = {}, retried = false) {
  // Spotify pagination may return absolute next-page URLs. Only ever attach the
  // bearer token to HTTPS requests under Spotify's official Web API origin.
  const url = new URL(path, API);
  if (
    url.protocol !== 'https:' ||
    url.origin !== API_ORIGIN ||
    (url.pathname !== '/v1' && !url.pathname.startsWith('/v1/'))
  ) {
    throw new Error('Blocked request outside the Spotify Web API');
  }

  const r = await fetch(url.toString(), {
    ...opts,
    headers: { Authorization: 'Bearer ' + (await accessToken()), 'Content-Type': 'application/json', ...(opts.headers || {}) },
  });
  if (r.status === 401 && !retried) { await refresh(); return api(path, opts, true); }
  if (!r.ok) {
    const err = new Error('Spotify request failed (' + r.status + ')');
    err.status = r.status;
    throw err;
  }
  const text = await r.text();
  return text ? JSON.parse(text) : null;
}

export const me = () => api('/me');

export async function findPlaylist(name) {
  let url = '/me/playlists?limit=50';
  while (url) {
    const page = await api(url);
    const hit = page.items.find((p) => p && p.name.trim().toLowerCase() === name.trim().toLowerCase());
    if (hit) return hit;
    url = page.next;
  }
  return null;
}

export async function playlistSnapshot(id) {
  return (await api('/playlists/' + id + '?fields=snapshot_id')).snapshot_id;
}

// Spotify renamed playlist "tracks" to "items" in early 2026; this reads either shape.
export async function playlistTracks(id) {
  let url = '/playlists/' + id + '/items?limit=50';
  let first;
  try { first = await api(url); }
  catch (e) {
    if (e.status !== 404) throw e;
    url = '/playlists/' + id + '/tracks?limit=50';
    first = await api(url);
  }
  return collect(first);
}

async function collect(first) {
  const out = [];
  let page = first;
  for (;;) {
    for (const entry of page.items) {
      const t = entry && (entry.item || entry.track);
      if (!t || t.type !== 'track' || !t.uri || t.is_local) continue;
      out.push({
        id: t.id,
        uri: t.uri,
        t: t.name,
        a: (t.artists || []).map((x) => x.name).join(', '),
        y: (t.album?.release_date || '').slice(0, 4),
        art: t.album?.images?.[0]?.url || '',
        small: t.album?.images?.[t.album.images.length - 1]?.url || '',
      });
    }
    if (!page.next) break;
    page = await api(page.next);
  }
  return out;
}

// Playlists whose songs Spotify lets this app read: ones you own or collaborate on.
export async function myPlaylists(userId) {
  const out = [];
  let url = '/me/playlists?limit=50';
  while (url) {
    const page = await api(url);
    for (const p of page.items) {
      if (p && (p.owner?.id === userId || p.collaborative)) out.push({ id: p.id, name: p.name });
    }
    url = page.next;
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

export async function likedTracks() {
  return collect(await api('/me/tracks?limit=50'));
}

export async function likedSnapshot() {
  const d = await api('/me/tracks?limit=1');
  return d.total + ':' + (d.items[0]?.added_at || '');
}

export function loadPlayer({ onReady, onState, onError }) {
  window.onSpotifyWebPlaybackSDKReady = () => {
    const player = new window.Spotify.Player({
      name: 'The Crate',
      getOAuthToken: (cb) => { accessToken().then(cb).catch(() => onError('auth', 'Signed out')); },
      volume: 0.8,
    });
    player.addListener('ready', ({ device_id }) => onReady(player, device_id));
    player.addListener('not_ready', () => onError('offline', 'The player went offline'));
    player.addListener('player_state_changed', (s) => onState(s));
    for (const ev of ['initialization_error', 'authentication_error', 'account_error', 'playback_error']) {
      player.addListener(ev, ({ message }) => onError(ev, message));
    }
    player.connect();
  };
  const s = document.createElement('script');
  s.src = 'https://sdk.scdn.co/spotify-player.js';
  document.head.appendChild(s);
}

export function playUri(deviceId, uri) {
  return api('/me/player/play?device_id=' + encodeURIComponent(deviceId), {
    method: 'PUT',
    body: JSON.stringify({ uris: [uri] }),
  });
}

export function setRepeat(deviceId, state) {
  return api('/me/player/repeat?state=' + state + '&device_id=' + encodeURIComponent(deviceId), { method: 'PUT' });
}
