// Progress banner: a picture across the top of the Progress tab that fades into the page, plus a flip clock.
// The built-in scenes are pixel art drawn here in code (no image files); the user can also upload a photo.
// Like the theme, banner settings stay on this device. An uploaded photo is kept in its own localStorage key,
// so it doesn't bloat the main state (which is saved on every change).
import * as store from './store.js';
import { ui } from './context.js';
import { esc, icon, openModal, toast } from './ui.js';

const IMG_KEY = 'cadence.banner.img';
export const BANNER_DEFAULTS = {
  on: true, scene: 'greenhouse', height: 'm', pos: 40, fade: 55, dim: 8, blur: 0,
  sway: true, tint: true, clock: true, clock24: false, tone: 'leaf',
  tabs: { habits: true }, // which tabs show it (Settings → Banner → Show on)
};
/** Tabs that can show the banner, in tab-bar order. */
export const BANNER_TABS = [
  ['calendar', 'Plan'], ['habits', 'Progress'], ['year', 'Year'], ['todos', 'Todos'], ['focus', 'Focus'], ['bucket', 'Bucket list'],
];
/** Is the banner on for this tab? */
export function bannerOn(tab) {
  const c = bannerCfg();
  return Boolean(c.on && c.tabs && c.tabs[tab]);
}
const HEIGHTS = { s: 200, m: 280, l: 370 };
export const SCENES = [
  { id: 'greenhouse', name: 'Greenhouse' },
  { id: 'forest', name: 'Pine valley' },
  { id: 'meadow', name: 'Meadow' },
  { id: 'rain', name: 'Night rain' },
];
const TONES = [['leaf', 'Leaf'], ['accent', 'Accent'], ['ink', 'Ink']];

let userImg = null;
try {
  userImg = globalThis.localStorage?.getItem(IMG_KEY) || null;
} catch {
  /* storage unavailable */
}

export function bannerCfg() {
  const b = store.state.settings.banner;
  const c = { ...BANNER_DEFAULTS, ...(b && typeof b === 'object' ? b : {}) };
  if (c.scene === 'photo' && !userImg) c.scene = BANNER_DEFAULTS.scene;
  if (c.scene !== 'photo' && !SCENES.some((s) => s.id === c.scene)) c.scene = BANNER_DEFAULTS.scene;
  return c;
}
const save = (patch) => store.setSetting('banner', { ...bannerCfg(), ...patch });
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, Number(v) || 0));

/** A warm, clear, rosy or blue cast that follows the time of day (blended softly over the picture). */
export function tintFor(h = new Date().getHours()) {
  if (h >= 5 && h < 8) return 'rgb(255 166 92 / .45)';
  if (h >= 8 && h < 16) return 'transparent';
  if (h >= 16 && h < 19) return 'rgb(255 112 120 / .38)';
  return 'rgb(36 58 150 / .55)';
}

/** Put the banner's look on `el` as CSS variables, so slider changes never need a redraw. */
export function applyVars(el, c = bannerCfg()) {
  if (!el) return;
  const photo = c.scene === 'photo' && userImg;
  const key = photo ? `photo:${userImg.length}` : c.scene;
  if (el.dataset.bnKey !== key) {
    el.style.setProperty('--bn-img', `url("${photo ? userImg : sceneURL(c.scene)}")`);
    el.dataset.bnKey = key;
  }
  el.style.setProperty('--bn-h', `${HEIGHTS[c.height] || HEIGHTS.m}px`);
  el.style.setProperty('--bn-pos', `${clamp(c.pos, 0, 100)}%`);
  el.style.setProperty('--bn-fade', `${clamp(c.fade, 10, 90)}%`);
  el.style.setProperty('--bn-dim', `${clamp(c.dim, 0, 70)}%`);
  el.style.setProperty('--bn-blur', `${clamp(c.blur, 0, 12)}px`);
  el.style.setProperty('--bn-tint', c.tint ? tintFor() : 'transparent');
  el.dataset.bnPixel = photo ? '0' : '1';
  el.dataset.bnSway = c.sway ? '1' : '0';
}
export const applyBanner = (main) => bannerOn('habits') && applyVars(main);

export function bannerHTML() {
  if (!bannerOn('habits')) return '';
  return `<div class="pg-banner" aria-hidden="true"><i class="pg-bn-tint"></i></div>
    <button type="button" class="icon-btn pg-bn-edit" data-banner-edit aria-label="Customize banner" title="Customize banner">${icon('image')}</button>`;
}

// ---------- flip clock ----------
const pad = (n) => String(n).padStart(2, '0');
function clockParts(d, h24) {
  const H = d.getHours();
  return {
    h: pad(h24 ? H : H % 12 || 12),
    m: pad(d.getMinutes()),
    tag: h24 ? '' : H < 12 ? 'AM' : 'PM',
    wd: d.toLocaleDateString([], { weekday: 'short' }).toUpperCase(),
    label: d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', hour12: !h24 }),
  };
}
export function clockHTML() {
  const c = bannerCfg();
  if (!c.clock) return '';
  const t = clockParts(new Date(), c.clock24);
  return `<div class="pg-clock" data-tone="${esc(c.tone)}" role="img" aria-label="${esc(t.label)}">
    <span class="pg-tile"><b data-clk="h">${t.h}</b><small data-clk="tag">${t.tag}</small></span>
    <span class="pg-tile"><b data-clk="m">${t.m}</b><small data-clk="wd" class="r">${esc(t.wd)}</small></span></div>`;
}
/**
 * Every tab except Progress (which draws its own, with the greeting and clock): lay the banner behind the
 * top of the tab after it renders. A redraw that replaces the tab's markup removes it, so this re-adds it.
 */
export function mountCover(main, tab) {
  if (!main) return;
  const on = tab !== 'habits' && bannerOn(tab) && !document.body.classList.contains('fc-immersive');
  const cur = main.querySelector(':scope > .pg-banner.is-cover');
  main.classList.toggle('has-cover', on);
  main.dataset.coverTab = on ? tab : '';
  if (!on) {
    cur?.remove();
    main.querySelector(':scope > .pg-bn-edit.is-cover')?.remove();
    return;
  }
  if (!cur) {
    main.insertAdjacentHTML('afterbegin', `<div class="pg-banner is-cover" aria-hidden="true"><i class="pg-bn-tint"></i></div>
      <button type="button" class="icon-btn pg-bn-edit is-cover" data-banner-edit aria-label="Customize banner" title="Customize banner">${icon('image')}</button>`);
  }
  applyVars(main);
}

let timer = 0;
export function startBannerClock() {
  if (timer) return;
  timer = setInterval(tickClock, 1000);
  // The customize button works on every tab that shows the banner.
  document.addEventListener('click', (e) => {
    if (/** @type {HTMLElement} */ (e.target).closest?.('[data-banner-edit]')) openBannerEditor();
  });
}
function tickClock() {
  if (document.hidden) return;
  if (ui.tab !== 'habits') return tickTint();
  const c = bannerCfg();
  const el = document.querySelector('#main .pg-clock');
  if (el) {
    const t = clockParts(new Date(), c.clock24);
    for (const k of ['h', 'm', 'tag', 'wd']) {
      const n = el.querySelector(`[data-clk="${k}"]`);
      if (!n || n.textContent === t[k]) continue;
      n.textContent = t[k];
      if (n.tagName === 'B') {
        n.classList.remove('is-flip');
        void n.offsetWidth; // restart the animation
        n.classList.add('is-flip');
      }
    }
    el.setAttribute('aria-label', t.label);
  }
  const main = document.getElementById('main');
  if (main && c.on) main.style.setProperty('--bn-tint', c.tint ? tintFor() : 'transparent');
}
function tickTint() {
  const c = bannerCfg();
  const main = document.getElementById('main');
  if (main?.classList.contains('has-cover')) main.style.setProperty('--bn-tint', c.tint ? tintFor() : 'transparent');
}

// ---------- editor ----------
export function openBannerEditor() {
  const c = bannerCfg();
  const thumb = (id, name, src) =>
    `<label class="bn-scene"><input type="radio" name="scene" value="${id}" ${c.scene === id ? 'checked' : ''}>
      <span class="bn-thumb ${id === 'photo' ? 'is-photo' : ''}" style="background-image:url('${src}')"></span><span class="bn-scene-name">${esc(name)}</span></label>`;
  const radio = (name, value, label) =>
    `<label class="seg-opt"><input type="radio" name="${name}" value="${value}" ${String(c[name]) === String(value) ? 'checked' : ''}><span>${label}</span></label>`;
  const range = (name, label, min, max, unit) =>
    `<label class="bn-range"><span class="bn-range-top"><span>${label}</span><output data-out="${name}">${c[name]}${unit}</output></span>
      <input type="range" name="${name}" min="${min}" max="${max}" value="${c[name]}" data-unit="${unit}"></label>`;
  const sw = (name, title, sub) =>
    `<label class="switch-row"><span><strong>${title}</strong>${sub ? `<span class="muted small">${sub}</span>` : ''}</span>
      <input type="checkbox" role="switch" name="${name}" class="switch" ${c[name] ? 'checked' : ''}></label>`;

  const m = openModal({
    className: 'modal-sm bn-editor',
    labelledBy: 'bnTitle',
    sheet: true,
    html: `<div class="dlg-head"><h2 class="dlg-title" id="bnTitle">Banner</h2><button type="button" class="icon-btn" data-close aria-label="Close">${icon('x')}</button></div>
    <form class="dlg-body settings-form" id="bnForm">
      <div class="bn-preview" aria-hidden="true"><div class="pg-banner"><i class="pg-bn-tint"></i></div><div class="bn-preview-clock"></div></div>
      ${sw('on', 'Show the banner', 'A picture across the top of the tabs you pick')}
      <fieldset class="field"><legend class="field-label">Show on</legend>
        <div class="bn-tabs">${BANNER_TABS.map(([id, name]) => `<label class="bn-tab"><input type="checkbox" name="tab-${id}" ${c.tabs?.[id] ? 'checked' : ''}><span>${esc(name)}</span></label>`).join('')}
          <button type="button" class="btn btn-ghost btn-sm" data-bn-all>All tabs</button></div>
        <p class="muted small">The clock and greeting stay on Progress; other tabs get the picture behind their heading.</p>
      </fieldset>
      <fieldset class="field"><legend class="field-label">Picture</legend>
        <div class="bn-scenes" id="bnScenes">${SCENES.map((s) => thumb(s.id, s.name, sceneURL(s.id))).join('')}${userImg ? thumb('photo', 'My photo', userImg) : ''}</div>
        <div class="btn-row">
          <label class="btn btn-soft btn-sm bn-upload">${icon('download')}<span>${userImg ? 'Replace photo' : 'Upload a photo'}</span><input type="file" accept="image/*" name="file" class="sr-only"></label>
          ${userImg ? `<button type="button" class="btn btn-ghost btn-sm btn-danger-text" data-bn-remove>${icon('trash')}<span>Remove photo</span></button>` : ''}
        </div>
      </fieldset>
      <fieldset class="field"><legend class="field-label">Height</legend>
        <div class="seg seg-full">${radio('height', 's', 'Short')}${radio('height', 'm', 'Medium')}${radio('height', 'l', 'Tall')}</div>
      </fieldset>
      ${range('pos', 'Position (which part shows)', 0, 100, '%')}
      ${range('fade', 'Fade length', 10, 90, '%')}
      ${range('dim', 'Dim', 0, 60, '%')}
      ${range('blur', 'Blur', 0, 12, 'px')}
      ${sw('sway', 'Gentle sway', 'Off automatically when reduced motion is on')}
      ${sw('tint', 'Time-of-day light', 'Warm at dawn, rosy at dusk, blue at night')}
      ${sw('clock', 'Flip clock', '')}
      ${sw('clock24', '24-hour clock', '')}
      <fieldset class="field"><legend class="field-label">Clock colour</legend>
        <div class="seg seg-full">${TONES.map(([v, l]) => radio('tone', v, l)).join('')}</div>
      </fieldset>
      <div class="btn-row"><button type="button" class="btn btn-ghost btn-sm" data-bn-reset>${icon('undo')}<span>Reset to default</span></button></div>
      <p class="muted small">The banner and your photo stay on this device.</p>
    </form>
    <div class="dlg-foot"><span class="spacer"></span><button type="button" class="btn btn-primary" data-close>Done</button></div>`,
  });
  const form = /** @type {HTMLFormElement} */ (m.el.querySelector('#bnForm'));
  const preview = /** @type {HTMLElement} */ (m.el.querySelector('.bn-preview'));
  const main = document.getElementById('main');

  const read = () => {
    const f = new FormData(form);
    const n = (k) => Number(f.get(k));
    return {
      ...bannerCfg(),
      on: f.has('on'), scene: String(f.get('scene') || BANNER_DEFAULTS.scene), height: String(f.get('height') || 'm'),
      pos: n('pos'), fade: n('fade'), dim: n('dim'), blur: n('blur'),
      sway: f.has('sway'), tint: f.has('tint'), clock: f.has('clock'), clock24: f.has('clock24'), tone: String(f.get('tone') || 'leaf'),
      tabs: Object.fromEntries(BANNER_TABS.map(([id]) => [id, f.has(`tab-${id}`)])),
    };
  };
  const live = () => {
    const c2 = read();
    applyVars(preview, c2);
    if (main && c2.on && (main.classList.contains('has-cover') || ui.tab === 'habits')) applyVars(main, c2);
    const pc = preview.querySelector('.bn-preview-clock');
    if (pc) {
      const t = clockParts(new Date(), c2.clock24);
      pc.innerHTML = c2.clock ? `<div class="pg-clock" data-tone="${esc(c2.tone)}"><span class="pg-tile"><b>${t.h}</b><small>${t.tag}</small></span><span class="pg-tile"><b>${t.m}</b><small class="r">${esc(t.wd)}</small></span></div>` : '';
    }
    form.querySelectorAll('input[type="range"]').forEach((r) => {
      const o = form.querySelector(`[data-out="${r.name}"]`);
      if (o) o.textContent = `${r.value}${r.dataset.unit}`;
    });
    preview.classList.toggle('is-off', !c2.on);
  };
  live();
  form.addEventListener('input', (e) => {
    if (/** @type {HTMLInputElement} */ (e.target).type !== 'file') live();
  });
  form.addEventListener('change', async (e) => {
    const t = /** @type {HTMLInputElement} */ (e.target);
    if (t.type === 'file') {
      const file = t.files?.[0];
      if (!file) return;
      try {
        const data = await compress(file);
        localStorage.setItem(IMG_KEY, data);
        userImg = data;
        save({ ...read(), scene: 'photo' });
        m.close();
        openBannerEditor();
        toast('Photo set as your banner.', { type: 'success' });
      } catch {
        toast('Couldn’t use that picture. Try a smaller JPEG or PNG.', { type: 'error' });
      }
      return;
    }
    save(read());
  });
  m.el.querySelector('[data-bn-remove]')?.addEventListener('click', () => {
    try {
      localStorage.removeItem(IMG_KEY);
    } catch {
      /* ignore */
    }
    userImg = null;
    save({ ...read(), scene: bannerCfg().scene === 'photo' ? BANNER_DEFAULTS.scene : read().scene });
    m.close();
    openBannerEditor();
  });
  m.el.querySelector('[data-bn-all]')?.addEventListener('click', () => {
    form.querySelectorAll('input[name^="tab-"]').forEach((i) => (/** @type {HTMLInputElement} */ (i).checked = true));
    save(read());
  });
  m.el.querySelector('[data-bn-reset]')?.addEventListener('click', () => {
    store.setSetting('banner', { ...BANNER_DEFAULTS });
    m.close();
    openBannerEditor();
  });
}

/** Shrink a picked image to a JPEG data URL small enough for localStorage (about 700 KB at most). */
async function compress(file) {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((res, rej) => {
      const i = new Image();
      i.onload = () => res(i);
      i.onerror = rej;
      i.src = url;
    });
    const s = Math.min(1, 1800 / img.naturalWidth);
    const cv = document.createElement('canvas');
    cv.width = Math.max(1, Math.round(img.naturalWidth * s));
    cv.height = Math.max(1, Math.round(img.naturalHeight * s));
    cv.getContext('2d')?.drawImage(img, 0, 0, cv.width, cv.height);
    let q = 0.85;
    let out = cv.toDataURL('image/jpeg', q);
    while (out.length > 700_000 && q > 0.4) {
      q -= 0.1;
      out = cv.toDataURL('image/jpeg', q);
    }
    return out;
  } finally {
    URL.revokeObjectURL(url);
  }
}

// =====================================================================
// Pixel-art scenes, drawn once per page load into a 320×120 canvas and
// scaled up with `image-rendering: pixelated`. Seeded, so they never change.
// =====================================================================
const W = 320;
const H = 120;
const cache = new Map();
export function sceneURL(id) {
  if (!cache.has(id)) cache.set(id, drawScene(id));
  return cache.get(id);
}

const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5].map((v) => (v + 0.5) / 16);
const rgbCache = new Map();
function rgb(c) {
  let v = rgbCache.get(c);
  if (!v) {
    const n = parseInt(c.slice(1), 16);
    v = [(n >> 16) & 255, (n >> 8) & 255, n & 255];
    rgbCache.set(c, v);
  }
  return v;
}
function seeded(seed) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function raster() {
  const d = new Uint8ClampedArray(W * H * 4);
  const p = {
    set(x, y, c) {
      x = Math.round(x);
      y = Math.round(y);
      if (x < 0 || y < 0 || x >= W || y >= H) return;
      const [r, g, b] = rgb(c);
      const i = (y * W + x) * 4;
      d[i] = r;
      d[i + 1] = g;
      d[i + 2] = b;
      d[i + 3] = 255;
    },
    /** Blend a colour over what's there (for light, mist and rain). */
    mix(x, y, c, a) {
      x = Math.round(x);
      y = Math.round(y);
      if (x < 0 || y < 0 || x >= W || y >= H) return;
      const [r, g, b] = rgb(c);
      const i = (y * W + x) * 4;
      d[i] += (r - d[i]) * a;
      d[i + 1] += (g - d[i + 1]) * a;
      d[i + 2] += (b - d[i + 2]) * a;
      d[i + 3] = 255;
    },
    rect(x, y, w, h, c) {
      for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) p.set(x + i, y + j, c);
    },
    /** Vertical gradient through `cols`, dithered with a Bayer matrix for the pixel-art look. */
    bands(x, y, w, h, cols) {
      const n = cols.length - 1;
      for (let j = 0; j < h; j++) {
        const t = (j / Math.max(1, h - 1)) * n;
        const k = Math.min(n - 1, Math.floor(t));
        const f = t - k;
        for (let i = 0; i < w; i++) {
          const gx = x + i;
          const gy = y + j;
          p.set(gx, gy, f > BAYER[(gy & 3) * 4 + (gx & 3)] ? cols[k + 1] : cols[k]);
        }
      }
    },
    disc(cx, cy, r, c) {
      for (let j = -r; j <= r; j++) for (let i = -r; i <= r; i++) if (i * i + j * j <= r * r + r * 0.6) p.set(cx + i, cy + j, c);
    },
    line(x0, y0, x1, y1, c) {
      const n = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0), 1);
      for (let s = 0; s <= n; s++) p.set(x0 + ((x1 - x0) * s) / n, y0 + ((y1 - y0) * s) / n, c);
    },
    /** A pointed leaf from (x0,y0), `len` long, `wid` half-width, at angle `ang` (radians, 0 = right). */
    leaf(x0, y0, len, wid, ang, pal) {
      const ca = Math.cos(ang);
      const sa = Math.sin(ang);
      const R = Math.ceil(len) + 1;
      for (let dy = -R; dy <= R; dy++)
        for (let dx = -R; dx <= R; dx++) {
          const u = dx * ca + dy * sa;
          const v = -dx * sa + dy * ca;
          if (u < 0 || u > len) continue;
          const half = wid * Math.sin((Math.PI * u) / len) ** 0.75;
          const av = Math.abs(v);
          if (av > half) continue;
          let c = v < 0 ? pal[2] : pal[1];
          if (av > half - 0.9) c = pal[0];
          else if (wid >= 3 && av < 0.5 && u > 1 && u < len - 1) c = pal[0];
          else if (v < -half * 0.35 && u < len * 0.55) c = pal[3];
          p.set(x0 + dx, y0 + dy, c);
        }
    },
    url() {
      const cv = document.createElement('canvas');
      cv.width = W;
      cv.height = H;
      const ctx = cv.getContext('2d');
      if (!ctx) return '';
      ctx.putImageData(new ImageData(d, W, H), 0, 0);
      return cv.toDataURL('image/png');
    },
  };
  return p;
}

// leaf palettes: [outline, shade, body, highlight]
const LEAF = ['#1a4a30', '#2c7348', '#3f9658', '#7fcb73'];
const LEAF2 = ['#1d4a2a', '#3a7a36', '#5a9c3c', '#a6d36a'];
const LEAF_DEEP = ['#0a2418', '#123a27', '#1a4f35', '#27694a'];

function drawScene(id) {
  const p = raster();
  const r = seeded(id.length * 9973 + id.charCodeAt(0) * 131);
  ({ greenhouse, forest, meadow, rain })[id]?.(p, r);
  return p.url();
}

function pot(p, x, y, w, h, kind) {
  const C = {
    clay: ['#d98a5c', '#b8653f', '#8c4a2e'],
    cream: ['#eee8da', '#d3cab5', '#a89f8a'],
    slate: ['#5b6d78', '#435460', '#2e3b44'],
  }[kind];
  p.rect(x - 1, y - h, w + 2, 2, C[0]);
  for (let j = 2; j < h; j++) {
    const ins = Math.floor(((j - 2) / h) * 2);
    p.rect(x + ins, y - h + j, w - ins * 2, 1, C[1]);
    p.set(x + w - ins - 1, y - h + j, C[2]);
    p.set(x + w - ins - 2, y - h + j, C[2]);
  }
}
function bush(p, r, x, y, size, pal) {
  const n = 5 + Math.floor(size / 3);
  for (let i = 0; i < n; i++) {
    const a = -Math.PI / 2 + (r() - 0.5) * 2.4;
    p.leaf(x, y, size * (0.6 + r() * 0.5), Math.max(2, size / 4), a, pal);
  }
}
function snake(p, r, x, y, h) {
  for (let i = 0; i < 5; i++) {
    const bx = x + i * 2 - 4;
    const bh = h * (0.6 + r() * 0.45);
    const lean = (i - 2) * 0.6;
    for (let j = 0; j < bh; j++) {
      const t = j / bh;
      const w = t > 0.85 ? 1 : 2;
      const cx = bx + lean * t * 3;
      p.rect(cx, y - j, w, 1, j % 5 === 0 ? '#5f9c4a' : '#2f6b3c');
      p.set(cx - 1, y - j, '#c8cf68');
    }
  }
}
function cactus(p, x, y, h) {
  p.rect(x, y - h, 5, h, '#4c8f4a');
  p.rect(x + 1, y - h, 1, h, '#74b866');
  p.rect(x + 4, y - h, 1, h, '#356b37');
  p.rect(x - 3, y - h + 6, 3, 2, '#4c8f4a');
  p.rect(x - 3, y - h + 2, 2, 5, '#4c8f4a');
  p.rect(x + 5, y - h + 9, 3, 2, '#4c8f4a');
  p.rect(x + 6, y - h + 5, 2, 5, '#4c8f4a');
  for (let j = 2; j < h; j += 3) p.set(x + 2 + (j % 2), y - h + j, '#d8e6b0');
  p.set(x + 2, y - h - 1, '#f08aa6');
}
function vines(p, r, x, y, n, len, pal) {
  for (let v = 0; v < n; v++) {
    const L = len * (0.5 + r() * 0.6);
    const ph = r() * 6;
    const ox = x + (v - (n - 1) / 2) * 3;
    for (let j = 0; j < L; j++) {
      const cx = ox + Math.sin(j * 0.25 + ph) * 1.6;
      p.set(cx, y + j, '#2a5a34');
      if (j % 4 === 2) p.leaf(cx, y + j, 4, 2, (j % 8 === 2 ? 0.5 : Math.PI - 0.5), pal);
    }
  }
}

function greenhouse(p, r) {
  p.bands(0, 0, W, H, ['#14211c', '#192a23', '#1e3229', '#22382e']);
  // window with a view of distant trees
  const wx = 150;
  const wy = 6;
  const ww = 150;
  const wh = 66;
  p.bands(wx, wy, ww, wh, ['#e3f4ea', '#c4e8d9', '#9fd5c3', '#7cc2ac']);
  for (let x = wx; x < wx + ww; x++) {
    const far = 16 + Math.round(5 * Math.sin(x * 0.11) + 3 * Math.sin(x * 0.31) + r() * 1.5);
    for (let y = wy + wh - far; y < wy + wh; y++) p.set(x, y, y < wy + wh - far + 2 ? '#7fbfa2' : '#69ad90');
    const near = 8 + Math.round(4 * Math.sin(x * 0.07 + 2) + 2 * Math.sin(x * 0.5));
    for (let y = wy + wh - near; y < wy + wh; y++) p.set(x, y, '#4f9578');
  }
  // light through the glass
  for (let y = wy + wh; y < H; y++)
    for (let x = 0; x < W; x++) {
      const s = x + (y - wy - wh) * 0.9;
      if (s > wx - 30 && s < wx + ww - 10 && (Math.floor(s / 10) % 3) !== 2) p.mix(x, y, '#fff2c2', 0.07);
    }
  const wood = '#5a4231';
  const woodHi = '#7d5d42';
  p.rect(wx - 3, wy - 3, ww + 6, 3, wood);
  p.rect(wx - 3, wy, 3, wh, wood);
  p.rect(wx + ww, wy, 3, wh, wood);
  p.rect(wx + Math.floor(ww / 3) - 1, wy, 2, wh, wood);
  p.rect(wx + Math.floor((2 * ww) / 3) - 1, wy, 2, wh, wood);
  p.rect(wx, wy + Math.floor(wh / 2) - 1, ww, 2, wood);
  p.rect(wx - 6, wy + wh, ww + 12, 2, woodHi);
  p.rect(wx - 6, wy + wh + 2, ww + 12, 2, wood);
  // window-sill plants
  pot(p, wx + 8, wy + wh, 10, 8, 'cream');
  bush(p, r, wx + 13, wy + wh - 8, 10, LEAF);
  pot(p, wx + 40, wy + wh, 8, 7, 'clay');
  cactus(p, wx + 41, wy + wh - 7, 14);
  pot(p, wx + 70, wy + wh, 12, 9, 'slate');
  snake(p, r, wx + 76, wy + wh - 9, 22);
  pot(p, wx + 110, wy + wh, 10, 8, 'clay');
  bush(p, r, wx + 115, wy + wh - 8, 12, LEAF2);
  // shelves on the left wall
  for (const [y, x0, x1] of [[40, 6, 132], [78, 0, 140]]) {
    p.rect(x0, y, x1 - x0, 2, woodHi);
    p.rect(x0, y + 2, x1 - x0, 2, wood);
    p.rect(x0, y + 4, x1 - x0, 2, '#0e1814');
    p.rect(x0 + 10, y + 4, 2, 5, wood);
    p.rect(x1 - 14, y + 4, 2, 5, wood);
  }
  pot(p, 14, 40, 10, 8, 'clay');
  bush(p, r, 19, 32, 11, LEAF);
  pot(p, 40, 40, 8, 7, 'cream');
  vines(p, r, 44, 42, 3, 30, LEAF2);
  bush(p, r, 44, 33, 7, LEAF2);
  pot(p, 64, 40, 9, 9, 'slate');
  snake(p, r, 69, 31, 18);
  pot(p, 92, 40, 10, 7, 'clay');
  cactus(p, 94, 33, 12);
  pot(p, 114, 40, 10, 8, 'cream');
  bush(p, r, 119, 32, 10, LEAF);
  vines(p, r, 119, 42, 2, 22, LEAF);
  pot(p, 10, 78, 12, 10, 'cream');
  bush(p, r, 16, 68, 15, LEAF2);
  pot(p, 46, 78, 10, 8, 'clay');
  vines(p, r, 51, 80, 4, 34, LEAF);
  bush(p, r, 51, 70, 9, LEAF);
  pot(p, 80, 78, 11, 9, 'slate');
  bush(p, r, 85, 69, 13, LEAF);
  pot(p, 112, 78, 9, 8, 'clay');
  snake(p, r, 116, 70, 16);
  // hanging baskets
  for (const [x, len] of [[30, 14], [140, 6], [228, 20], [296, 10]]) {
    p.line(x, 0, x - 5, len, '#b9a47c');
    p.line(x, 0, x + 5, len, '#b9a47c');
    p.rect(x - 6, len, 13, 4, '#9c7249');
    p.rect(x - 5, len + 4, 11, 2, '#7a5636');
    bush(p, r, x, len, 7, LEAF2);
    vines(p, r, x, len + 6, 3, 26 + len, LEAF2);
  }
  // big leaves in the corners, close to the viewer
  p.leaf(-14, H + 6, 70, 17, -0.95, LEAF_DEEP);
  p.leaf(-6, H + 2, 52, 12, -0.55, LEAF_DEEP);
  p.leaf(W + 12, H + 8, 64, 16, -2.2, LEAF_DEEP);
  p.leaf(W + 4, H - 4, 46, 11, -2.65, LEAF_DEEP);
  p.leaf(-8, -10, 44, 10, 0.75, LEAF_DEEP);
}

function pine(p, x, base, h, col, hi) {
  for (let j = 0; j < h; j++) {
    const w = Math.floor((j / h) * h * 0.26 + (j % 6) * 0.45);
    const y = base - h + j;
    p.rect(x - w, y, w * 2 + 1, 1, col);
    if (w > 1) p.set(x + w, y, hi);
  }
  p.rect(x, base, 1, 2, col);
}
function forest(p, r) {
  p.bands(0, 0, W, H, ['#3c5c96', '#5a77b0', '#9289bd', '#d49fb2', '#f3be98', '#fadcab']);
  p.disc(226, 66, 18, '#fbe6bd');
  p.disc(226, 66, 13, '#fff6dc');
  // two mountain ranges
  for (let x = 0; x < W; x++) {
    const m1 = 52 + Math.round(10 * Math.sin(x * 0.021 + 1.3) + 6 * Math.sin(x * 0.067) + 2 * Math.sin(x * 0.19));
    for (let y = m1; y < H; y++) p.set(x, y, y < m1 + 2 ? '#a59cc4' : '#8f8db8');
    const m2 = 66 + Math.round(8 * Math.sin(x * 0.03 + 4) + 4 * Math.sin(x * 0.11));
    for (let y = m2; y < H; y++) p.set(x, y, '#7181ad');
  }
  const layers = [
    { base: 82, h: [12, 22], col: '#58789a', hi: '#7b98b2', n: 30 },
    { base: 94, h: [18, 32], col: '#36616a', hi: '#4f8079', n: 26 },
    { base: 107, h: [26, 44], col: '#20473d', hi: '#2f6550', n: 20 },
    { base: 124, h: [40, 70], col: '#10291f', hi: '#1b3e2c', n: 13 },
  ];
  for (const L of layers) {
    p.rect(0, L.base, W, H - L.base, L.col);
    for (let i = 0; i < L.n; i++) {
      const x = Math.round((i + r() * 0.8) * (W / L.n));
      pine(p, x, L.base + Math.round(r() * 3), L.h[0] + Math.round(r() * (L.h[1] - L.h[0])), L.col, L.hi);
    }
    // mist between layers
    for (let y = L.base - 6; y < L.base; y++) for (let x = 0; x < W; x++) p.mix(x, y, '#f3d2c0', 0.06);
  }
  for (const [x, y] of [[96, 22], [106, 26], [118, 19], [60, 34]]) {
    p.set(x - 1, y - 1, '#2d3456');
    p.set(x, y, '#2d3456');
    p.set(x + 1, y - 1, '#2d3456');
  }
}

function cloud(p, cx, cy, s) {
  for (const [dx, dy, rr] of [[0, 0, s], [s, 2, s * 0.8], [-s, 3, s * 0.7], [s * 1.8, 4, s * 0.5]]) p.disc(cx + dx, cy + dy, Math.round(rr), '#ffffff');
  p.rect(cx - s * 1.6, cy + s * 0.6, s * 4, 2, '#d8eaf4');
}
function meadow(p, r) {
  p.bands(0, 0, W, H, ['#4ea7e6', '#6fbcee', '#98cff2', '#c4e5f6', '#e6f4f4']);
  cloud(p, 60, 18, 7);
  cloud(p, 190, 12, 5);
  cloud(p, 272, 28, 6);
  const hill = (base, a, f, ph, top, body) => {
    for (let x = 0; x < W; x++) {
      const y0 = Math.round(base + a * Math.sin(x * f + ph) + (a / 3) * Math.sin(x * f * 3.1 + ph));
      for (let y = y0; y < H; y++) p.set(x, y, y < y0 + 1 ? top : body);
    }
  };
  hill(66, 7, 0.018, 1, '#b6dc9a', '#9ccf89');
  // tree on the middle hill
  p.rect(232, 58, 3, 16, '#5b3d2a');
  p.rect(233, 58, 1, 16, '#7a5338');
  for (const [dx, dy, rr, c] of [[0, -2, 10, '#2f7a3f'], [-7, 4, 7, '#2f7a3f'], [8, 3, 7, '#2f7a3f'], [-2, -5, 7, '#3f9650'], [4, -1, 5, '#56ad5f'], [-4, 1, 3, '#7cc56f']])
    p.disc(233 + dx, 50 + dy, rr, c);
  hill(82, 9, 0.014, 3, '#8cc97a', '#6db864');
  hill(98, 6, 0.022, 5, '#5cab57', '#43964b');
  for (let i = 0; i < 260; i++) {
    const x = Math.floor(r() * W);
    const y = 100 + Math.floor(r() * 20);
    const c = ['#ffd166', '#ff8fab', '#ffffff', '#c3a6ff'][i % 4];
    if (i % 3 === 0) {
      p.set(x, y, '#2f7a3f');
      p.set(x, y - 1, '#2f7a3f');
    } else p.set(x, y, c);
  }
}

function rain(p, r) {
  p.bands(0, 0, W, H, ['#0a1121', '#0e1930', '#14223d', '#1b2c4b']);
  p.disc(62, 22, 8, '#e7ebf5');
  p.disc(66, 19, 8, '#0c1529');
  for (let x = 0; x < W; ) {
    const bw = 10 + Math.floor(r() * 18);
    const bh = 26 + Math.floor(r() * 46);
    const top = 104 - bh;
    p.rect(x, top, bw - 1, bh, r() < 0.5 ? '#0a1222' : '#0d172b');
    for (let y = top + 3; y < 102; y += 4)
      for (let i = x + 2; i < x + bw - 3; i += 3) if (r() < 0.22) p.set(i, y, r() < 0.7 ? '#f2cb76' : '#9cc2ff');
    x += bw;
  }
  for (let i = 0; i < 520; i++) {
    const x = r() * W;
    const y = r() * H;
    const len = 3 + Math.floor(r() * 4);
    for (let j = 0; j < len; j++) p.mix(x - j / 3, y + j, '#8fa9d6', 0.35);
  }
  // window frame and sill
  const f = '#04070e';
  p.rect(0, 0, W, 3, f);
  p.rect(158, 0, 4, H, f);
  p.rect(0, 56, W, 3, f);
  p.rect(0, 104, W, H - 104, '#0b101b');
  p.rect(0, 104, W, 1, '#1a2336');
  for (let i = 0; i < 40; i++) p.set(r() * W, r() * 100, '#b4c8ec');
  const sil = ['#040b08', '#07130d', '#0b1d14', '#10291c'];
  for (const [x, s] of [[24, 16], [70, 10], [120, 13], [200, 15], [258, 11], [300, 14]]) {
    p.rect(x - 5, 98, 10, 6, '#0a0f18');
    bush(p, r, x, 98, s, sil);
  }
  vines(p, r, 120, 0, 3, 34, sil);
}
