// YouTube Data API v3 metadata and IFrame Player API playback helpers.
// The API key is public in a static site, so restrict it by HTTP referrer and API in Google Cloud.

const API = 'https://www.googleapis.com/youtube/v3';
const API_ORIGIN = new URL(API).origin;
const ENV_API_KEY = import.meta.env.VITE_YOUTUBE_API_KEY || '';
const STORAGE_KEY = 'youtube-crate.api-key';
const cache = new Map();
let iframeApi = null;
let API_KEY = (() => {
  try { return localStorage.getItem(STORAGE_KEY) || ENV_API_KEY; }
  catch { return ENV_API_KEY; }
})();
export let configured = Boolean(API_KEY);

export function setApiKey(value) {
  const next = String(value || '').trim();
  try {
    if (next) localStorage.setItem(STORAGE_KEY, next);
    else localStorage.removeItem(STORAGE_KEY);
  } catch {
    throw new Error('Your browser would not allow the key to be saved. Check its site storage settings.');
  }
  API_KEY = next;
  configured = Boolean(next);
  cache.clear();
  return configured;
}

export function hasBrowserApiKey() {
  try { return Boolean(localStorage.getItem(STORAGE_KEY)); }
  catch { return false; }
}

function requireKey() {
  if (!API_KEY) throw new Error('Add a YouTube Data API key in API settings to enable search and playlists.');
}

async function request(path, params = {}) {
  requireKey();
  const url = new URL(String(path).replace(/^\/+/, ''), API + '/');
  if (url.origin !== API_ORIGIN || !url.pathname.startsWith('/youtube/v3/')) {
    throw new Error('Blocked request outside the YouTube Data API.');
  }
  for (const [key, value] of Object.entries({ ...params, key: API_KEY })) {
    if (value !== undefined && value !== null && value !== '') url.searchParams.set(key, String(value));
  }
  const cacheKey = url.toString().replace(API_KEY, '[key]');
  if (cache.has(cacheKey)) return cache.get(cacheKey);
  const response = await fetch(url);
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const reason = data.error?.errors?.[0]?.reason;
    const message = data.error?.message || 'YouTube request failed.';
    const error = new Error(message);
    error.status = response.status;
    error.reason = reason || '';
    throw error;
  }
  cache.set(cacheKey, data);
  return data;
}

function mapVideo(video) {
  const snippet = video.snippet || {};
  const thumbs = snippet.thumbnails || {};
  const thumbnail = thumbs.maxres || thumbs.standard || thumbs.high || thumbs.medium || thumbs.default;
  return {
    id: video.id?.videoId || video.id,
    t: snippet.title || 'Untitled video',
    a: snippet.channelTitle || 'Unknown channel',
    y: (snippet.publishedAt || '').slice(0, 4),
    art: thumbnail?.url || '',
    small: thumbs.default?.url || thumbnail?.url || '',
    description: snippet.description || '',
    channelId: snippet.channelId || '',
  };
}

export async function searchVideos(query, { maxResults = 25, pageToken = '' } = {}) {
  const term = String(query || '').trim();
  if (!term) return { items: [], nextPageToken: '' };
  const data = await request('/search', {
    part: 'snippet', type: 'video', q: term,
    maxResults: Math.max(1, Math.min(50, Number(maxResults) || 25)),
    pageToken,
    safeSearch: 'moderate',
  });
  return { items: (data.items || []).map(mapVideo).filter((v) => v.id), nextPageToken: data.nextPageToken || '' };
}

export async function getVideoDetails(ids) {
  const unique = [...new Set((ids || []).filter(Boolean))].slice(0, 50);
  if (!unique.length) return [];
  const data = await request('/videos', { part: 'snippet,contentDetails', id: unique.join(',') });
  return (data.items || []).map((v) => ({ ...mapVideo(v), duration: v.contentDetails?.duration || '' }));
}

export async function getPublicPlaylist(playlistId, { maxPages = 10 } = {}) {
  const id = String(playlistId || '').trim();
  if (!/^[A-Za-z0-9_-]{10,}$/.test(id)) throw new Error('That does not look like a valid YouTube playlist ID.');
  const videos = [];
  let pageToken = '';
  let playlistName = '';
  for (let page = 0; page < Math.max(1, Math.min(20, maxPages)); page++) {
    const data = await request('/playlistItems', {
      part: 'snippet,contentDetails', playlistId: id, maxResults: 50, pageToken,
    });
    if (!playlistName) playlistName = data.items?.[0]?.snippet?.playlistTitle || 'YouTube playlist';
    for (const item of data.items || []) {
      const videoId = item.contentDetails?.videoId || item.snippet?.resourceId?.videoId;
      if (!videoId || item.snippet?.title === 'Private video' || item.snippet?.title === 'Deleted video') continue;
      videos.push({
        id: videoId,
        t: item.snippet?.title || 'Untitled video',
        a: item.snippet?.videoOwnerChannelTitle || item.snippet?.channelTitle || 'Unknown channel',
        y: (item.snippet?.publishedAt || '').slice(0, 4),
        art: item.snippet?.thumbnails?.maxres?.url || item.snippet?.thumbnails?.high?.url || item.snippet?.thumbnails?.medium?.url || '',
        small: item.snippet?.thumbnails?.default?.url || '',
        channelId: item.snippet?.videoOwnerChannelId || item.snippet?.channelId || '',
      });
    }
    pageToken = data.nextPageToken || '';
    if (!pageToken) break;
  }
  return { id, name: playlistName, items: videos, truncated: Boolean(pageToken) };
}

export function playlistIdFromUrl(value) {
  const raw = String(value || '').trim();
  if (/^[A-Za-z0-9_-]{10,}$/.test(raw)) return raw;
  try {
    const url = new URL(raw);
    if (!['youtube.com', 'www.youtube.com', 'm.youtube.com', 'music.youtube.com'].includes(url.hostname)) return '';
    return url.searchParams.get('list') || '';
  } catch {
    return '';
  }
}

function loadIframeApi() {
  if (window.YT?.Player) return Promise.resolve(window.YT);
  if (iframeApi) return iframeApi;
  iframeApi = new Promise((resolve, reject) => {
    const previous = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => {
      try { previous?.(); } catch { /* another integration's callback */ }
      resolve(window.YT);
    };
    const script = document.createElement('script');
    script.src = 'https://www.youtube.com/iframe_api';
    script.onerror = () => { iframeApi = null; reject(new Error('Could not load the YouTube player.')); };
    document.head.append(script);
  });
  return iframeApi;
}

export async function createPlayer(element, { onStateChange = () => {}, onError = () => {} } = {}) {
  if (!element) throw new Error('A player container is required.');
  const YT = await loadIframeApi();
  return new Promise((resolve) => {
    const player = new YT.Player(element, {
      width: '100%', height: '100%',
      playerVars: { playsinline: 1, rel: 0, origin: window.location.origin },
      events: {
        onReady: () => resolve({
          play: (videoId) => player.loadVideoById(videoId),
          pause: () => player.pauseVideo(),
          resume: () => player.playVideo(),
          seek: (seconds) => player.seekTo(Math.max(0, seconds), true),
          getCurrentTime: () => player.getCurrentTime(),
          getDuration: () => player.getDuration(),
          getState: () => player.getPlayerState(),
          destroy: () => player.destroy(),
        }),
        onStateChange: (event) => onStateChange(event.data),
        onError: (event) => onError(event.data),
      },
    });
  });
}

export function clearCache() {
  cache.clear();
}
