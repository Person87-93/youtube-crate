// Tints the whole page to match a record's cover: finds the cover's main color
// and turns it into dark background shades plus a lighter accent.

const cache = new Map();

function rgbToHsl(r, g, b) {
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h;
  if (max === r) h = (g - b) / d + (g < b ? 6 : 0);
  else if (max === g) h = (b - r) / d + 2;
  else h = (r - g) / d + 4;
  return [h * 60, s, l];
}

function hexToRgb(hex) {
  const n = parseInt(hex.replace('#', ''), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function loadImage(url) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = url;
  });
}

// Groups the cover's pixels by hue and picks the group with the most colorful
// pixels, so a mostly orange cover gives orange even if it has dark or grey areas.
function dominant(img) {
  const size = 32;
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(img, 0, 0, size, size);
  const px = ctx.getImageData(0, 0, size, size).data;
  const buckets = Array.from({ length: 12 }, () => ({ w: 0, r: 0, g: 0, b: 0 }));
  let ar = 0, ag = 0, ab = 0, n = 0;
  for (let i = 0; i < px.length; i += 4) {
    const r = px[i], g = px[i + 1], b = px[i + 2];
    ar += r; ag += g; ab += b; n++;
    const [h, s, l] = rgbToHsl(r, g, b);
    if (l < 0.12 || l > 0.92 || s < 0.15) continue;
    const w = s * s;
    const k = Math.floor(h / 30) % 12;
    buckets[k].w += w; buckets[k].r += r * w; buckets[k].g += g * w; buckets[k].b += b * w;
  }
  const best = buckets.reduce((a, b) => (b.w > a.w ? b : a));
  if (best.w > n * 0.02) return rgbToHsl(best.r / best.w, best.g / best.w, best.b / best.w);
  return rgbToHsl(ar / n, ag / n, ab / n);
}

export async function themeFor(record) {
  const key = record.id || record.t;
  if (cache.has(key)) return cache.get(key);
  let hsl;
  try {
    hsl = record.small || record.art
      ? dominant(await loadImage(record.small || record.art))
      : rgbToHsl(...hexToRgb(record.bg));
  } catch (e) {
    hsl = [30, 0.18, 0.5]; // image could not be read: warm neutral
  }
  cache.set(key, hsl);
  return hsl;
}

export function applyTheme([h, s]) {
  const root = document.documentElement.style;
  const sat = s * 100;
  const base = sat < 8 ? 6 : Math.min(sat, 55) * 0.75;
  root.setProperty('--bg', `hsl(${h} ${base}% 8%)`);
  root.setProperty('--bg-2', `hsl(${h} ${base}% 11%)`);
  root.setProperty('--bg-3', `hsl(${h} ${base}% 15%)`);
  root.setProperty('--line', `hsl(${h} ${base * 0.8}% 23%)`);
  root.setProperty('--accent', sat < 8 ? '#E9B872' : `hsl(${h} ${Math.max(sat, 50)}% 68%)`);
}
