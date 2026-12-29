// @ts-check
// Dot-matrix numerals (5×7 LED grid) and dot progress bars for the habit dashboard.
import { esc } from './ui.js';

// Each glyph: 7 rows of 5 bits, top to bottom.
const FONT = {
  0: ['01110', '10001', '10011', '10101', '11001', '10001', '01110'],
  1: ['00100', '01100', '00100', '00100', '00100', '00100', '01110'],
  2: ['01110', '10001', '00001', '00010', '00100', '01000', '11111'],
  3: ['11110', '00001', '00001', '01110', '00001', '00001', '11110'],
  4: ['00010', '00110', '01010', '10010', '11111', '00010', '00010'],
  5: ['11111', '10000', '11110', '00001', '00001', '10001', '01110'],
  6: ['00110', '01000', '10000', '11110', '10001', '10001', '01110'],
  7: ['11111', '00001', '00010', '00100', '01000', '01000', '01000'],
  8: ['01110', '10001', '10001', '01110', '10001', '10001', '01110'],
  9: ['01110', '10001', '10001', '01111', '00001', '00010', '01100'],
  '%': ['11001', '11010', '00010', '00100', '01000', '01011', '10011'],
  '-': ['00000', '00000', '00000', '11111', '00000', '00000', '00000'],
  '/': ['00001', '00010', '00010', '00100', '01000', '01000', '10000'],
  ',': ['00000', '00000', '00000', '00000', '00110', '00100', '01000'],
  ':': ['00000', '01100', '01100', '00000', '01100', '01100', '00000'],
  ' ': ['00000', '00000', '00000', '00000', '00000', '00000', '00000'],
};

/**
 * A number drawn as a dot-matrix SVG. Unlit dots are drawn faintly, like an LED panel.
 * @param {string|number} value  digits and % - / , only
 * @param {string} label  spoken text (the SVG itself is an image)
 */
export function dotNumber(value, label, cls = '') {
  const chars = [...String(value)].filter((c) => FONT[c]);
  const w = chars.length * 6 - 1;
  let lit = '';
  let dim = '';
  chars.forEach((c, i) => {
    FONT[c].forEach((row, y) => {
      for (let x = 0; x < 5; x++) {
        const dot = `M${i * 6 + x + 0.5} ${y + 0.5}h0`;
        if (row[x] === '1') lit += dot;
        else dim += dot;
      }
    });
  });
  // Zero-length round-capped strokes draw circles with two paths instead of hundreds of elements.
  return `<svg class="dm ${cls}" viewBox="0 0 ${w} 7" role="img" aria-label="${esc(label)}" preserveAspectRatio="xMinYMid meet"><path class="dm-off" d="${dim}"/><path class="dm-on" d="${lit}"/></svg>`;
}

/**
 * A row of dots that fills from the left: a progress bar in the dashboard's dot language.
 * @param {number|null} pct 0..1, or null for "no data"
 */
export function dotBar(pct, { dots = 20, label = '', cls = '', color = '' } = {}) {
  const on = pct == null ? 0 : Math.round(Math.max(0, Math.min(1, pct)) * dots);
  const value = pct == null ? null : Math.round(pct * 100);
  const aria = label
    ? `role="progressbar" aria-label="${esc(label)}" aria-valuemin="0" aria-valuemax="100" ${value == null ? 'aria-valuetext="No data"' : `aria-valuenow="${value}"`}`
    : 'aria-hidden="true"';
  return `<span class="dotbar ${cls}" ${aria} style="--n:${dots};${color ? `--c:${color}` : ''}">${'<i class="on"></i>'.repeat(on)}${'<i></i>'.repeat(dots - on)}</span>`;
}

export const pctText = (p) => (p == null ? '–' : `${Math.round(p * 100)}%`);
