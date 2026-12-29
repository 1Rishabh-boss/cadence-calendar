// Runs before first paint to avoid a light/dark/palette flash. Kept tiny and non-module on purpose.
// Mirrors applyTheme() in settings.js.
(function () {
  var root = document.documentElement;
  try {
    var raw = localStorage.getItem('cadence.calendar.v1');
    var s = (raw && JSON.parse(raw).settings) || {};
    var t = s.theme || 'system';
    var dark = t === 'dark' || (t === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches);
    root.dataset.theme = dark ? 'dark' : 'light';
    if (s.contrast) root.dataset.contrast = 'high';
    if (!(s.design >= 2)) s.palette = 'slate'; // one-time move to the glass redesign (see store.js)
    if (s.palette && s.palette !== 'cadence' && /^[a-z]+$/.test(s.palette)) root.dataset.palette = s.palette;
    var a = s.accent;
    if (typeof a === 'string' && /^#[0-9a-f]{6}$/i.test(a)) {
      var n = parseInt(a.slice(1), 16);
      var lin = function (c) { c /= 255; return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); };
      var L = 0.2126 * lin((n >> 16) & 255) + 0.7152 * lin((n >> 8) & 255) + 0.0722 * lin(n & 255);
      root.dataset.accent = 'custom';
      root.style.setProperty('--user-accent', a);
      root.style.setProperty('--user-on-accent', L > 0.18 ? '#0b0f0e' : '#ffffff');
    }
  } catch (e) {
    root.dataset.theme = 'light';
  }
})();
