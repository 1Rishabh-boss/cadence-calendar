// @ts-check
// Blip's seasonal and holiday outfits, chosen automatically by date. The first match wins, so put specific
// holidays above broad seasons.
//
// To add an outfit, add an entry:
//   id     a short name (also set as data-outfit on Blip, for CSS)
//   name   shown in Settings / spoken text
//   when   (iso 'YYYY-MM-DD') => boolean
//   hat    true if it replaces the antenna
//   skin   SVG drawn on Blip's body, under the face (clipped to the body)
//   front  SVG drawn in front of everything (hats, scarves, props)
//   hello  what Blip says the first time it wears it each day
// Blip's body is the rounded rect x 9–55, y 13–52 in a 64×64 box; its eyes sit at y≈30, mouth at y≈41.

const md = (iso) => iso.slice(5); // 'MM-DD'
const near = (iso, dates, before, after) =>
  dates.some((d) => {
    const t = Date.parse(`${iso}T12:00:00`);
    const c = Date.parse(`${d}T12:00:00`);
    return t >= c - before * 864e5 && t <= c + after * 864e5;
  });

// Festival days move with the lunar calendar: extend these lists for later years.
const DIWALI = ['2025-10-20', '2026-11-08', '2027-10-29', '2028-10-17', '2029-11-05', '2030-10-26'];
const HOLI = ['2026-03-04', '2027-03-22', '2028-03-11', '2029-03-01', '2030-03-20'];

/** @type {{ id: string, name: string, when: (iso: string) => boolean, hat?: boolean, skin?: string, front?: string, hello?: string }[]} */
export const OUTFITS = [
  {
    id: 'newyear',
    name: 'New Year',
    when: (d) => md(d) >= '12-31' || md(d) <= '01-02',
    hat: true,
    front: `<path class="o-party" d="M23 16 33 -5 43 16z"/><path class="o-party-stripe" d="M26.5 9l9 3.4M29.5 2.6l7.2 2.8"/>
      <circle class="o-pom-gold" cx="33" cy="-5.5" r="2.6"/>
      <g class="o-confetti"><rect x="2" y="6" width="3" height="1.6" rx=".6" transform="rotate(25 3 7)"/><rect x="58" y="4" width="3" height="1.6" rx=".6" transform="rotate(-30 59 5)"/>
      <circle cx="7" cy="-1" r="1.2"/><circle cx="56" cy="-3" r="1.2"/><rect x="61" y="18" width="2.6" height="1.4" rx=".6"/></g>`,
    hello: 'Happy New Year!',
  },
  {
    id: 'christmas',
    name: 'Christmas',
    when: (d) => md(d) >= '12-20' && md(d) <= '12-26',
    hat: true,
    front: `<path class="o-santa" d="M14 17C16 6 27 1 37 2c9 1 15 6 18 12l-5 3z"/><circle class="o-fur" cx="55.5" cy="15" r="3.6"/>
      <rect class="o-fur" x="11" y="14" width="42" height="7" rx="3.5"/>`,
    hello: 'Merry Christmas!',
  },
  {
    id: 'diwali',
    name: 'Diwali',
    when: (d) => near(d, DIWALI, 2, 2),
    skin: `<circle class="o-tilak" cx="32" cy="21" r="1.6"/>`,
    front: `<g class="o-garland">${[13, 19, 25, 32, 39, 45, 51].map((x, i) => `<circle cx="${x}" cy="${14 + (i === 0 || i === 6 ? 3 : i === 1 || i === 5 ? 1 : 0)}" r="2.4"/>`).join('')}</g>
      <path class="o-diya" d="M50 57q7 6 14 0z"/><path class="o-diya-rim" d="M49.5 57h15"/>
      <path class="o-flame" d="M57 56c-2.4-2-2.6-5 0-8 2.6 3 2.4 6 0 8z"/>`,
    hello: 'Happy Diwali! 🪔',
  },
  {
    id: 'holi',
    name: 'Holi',
    when: (d) => near(d, HOLI, 1, 1),
    skin: `<g class="o-holi"><circle cx="15" cy="21" r="5" fill="#ec4899"/><circle cx="50" cy="47" r="5" fill="#22c55e"/>
      <circle cx="47" cy="18" r="3.6" fill="#facc15"/><circle cx="13" cy="48" r="4" fill="#3b82f6"/><circle cx="31" cy="50" r="2.6" fill="#f97316"/></g>`,
    front: `<g class="o-powder"><circle cx="3" cy="22" r="1.6" fill="#ec4899"/><circle cx="61" cy="30" r="1.6" fill="#22c55e"/><circle cx="58" cy="8" r="1.3" fill="#facc15"/><circle cx="5" cy="40" r="1.3" fill="#8b5cf6"/></g>`,
    hello: 'Happy Holi! 🎨',
  },
  {
    id: 'winter',
    name: 'Winter',
    when: (d) => md(d) >= '12-01' || md(d) <= '02-15',
    hat: true,
    front: `<path class="o-beanie" d="M12 19Q12 4 32 4t20 15z"/><rect class="o-beanie-band" x="10.5" y="14.5" width="43" height="6.5" rx="3.2"/>
      <circle class="o-beanie-pom" cx="32" cy="3.5" r="3.6"/>
      <path class="o-scarf" d="M10 44h44v6H10z"/><path class="o-scarf" d="M40 48l3 12h6l-3-12z"/><path class="o-scarf-stripe" d="M14 44v6M20 44v6M44 52.5h3.2M45 56h3.2"/>`,
    hello: 'Brr, scarf weather.',
  },
  {
    id: 'summer',
    name: 'Summer',
    when: (d) => md(d) >= '04-15' && md(d) <= '06-30',
    hat: true,
    front: `<ellipse class="o-straw" cx="32" cy="15" rx="25" ry="4.2"/><path class="o-straw" d="M20 15Q20 3 32 3t12 12z"/><path class="o-straw-band" d="M20.5 11.5h23"/>`,
    hello: 'Sunny days! Remember water.',
  },
];

/** The outfit for a date, or null. */
export const outfitFor = (iso) => OUTFITS.find((o) => o.when(iso)) || null;
