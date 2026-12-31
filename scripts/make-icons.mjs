// Draws the library's icons into src/components/iconData.ts. Run it after changing a shape: node scripts/make-icons.mjs
// Each icon is lines on a 24 x 24 grid, saved as a small see-through PNG that the app tints. No dependencies.
import { writeFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';

const THUMB = 'M7 10.5 V20.5 H4.5 Q3 20.5 3 19 V12 Q3 10.5 4.5 10.5 H7 L11 3.5 Q13.8 3.5 13.8 6.3 V9 H19 Q21.3 9 20.9 11.2 L19.6 18.6 Q19.2 20.5 17.3 20.5 H7';
const MIC = 'M9 6 Q9 3 12 3 Q15 3 15 6 V11.5 Q15 14.5 12 14.5 Q9 14.5 9 11.5 Z M5.5 11.5 Q5.5 18 12 18 Q18.5 18 18.5 11.5 M12 18 V21';
// M L H V Q Z as in SVG (absolute). O cx cy r from to: an arc, in degrees.
const ICONS = {
  copy: { d: 'M11 9 H19 Q21 9 21 11 V19 Q21 21 19 21 H11 Q9 21 9 19 V11 Q9 9 11 9 Z M6 15 H5 Q3 15 3 13 V5 Q3 3 5 3 H13 Q15 3 15 5 V6' },
  thumbUp: { d: THUMB },
  thumbDown: { d: THUMB, flip: true },
  listen: { d: 'M11 5 L6.5 9 H3 V15 H6.5 L11 19 Z M15 9 Q17.4 12 15 15 M18 6 Q22.4 12 18 18' },
  stop: { d: 'M7.5 7.5 H16.5 V16.5 H7.5 Z', fill: true },
  refresh: { d: 'O 12 12 8.2 -21.5 -340 M20 4 V9 H15' },
  edit: { d: 'M4 20 L5 15.5 L16 4.5 Q17.5 3 19 4.5 L19.5 5 Q21 6.5 19.5 8 L8.5 19 Z M14 6.5 L17.5 10' },
  reply: { d: 'M9 5 L4 10 L9 15 M4 10 H14 Q20 10 20 16 V19' },
  trash: { d: 'M4 6.5 H20 M9 6.5 V5 Q9 3.5 10.5 3.5 H13.5 Q15 3.5 15 5 V6.5 M6 6.5 L7 19 Q7.1 20.5 8.6 20.5 H15.4 Q16.9 20.5 17 19 L18 6.5 M10 11 V16 M14 11 V16' },
  pin: { d: 'M8.5 3.5 H15.5 M10 3.5 V9.5 L6.5 14 H17.5 L14 9.5 V3.5 M12 14 V20.5' },
  share: { d: 'M12 15 V3.5 M7.5 8 L12 3.5 L16.5 8 M5 12 V18.5 Q5 20.5 7 20.5 H17 Q19 20.5 19 18.5 V12' },
  mic: { d: MIC },
  micOff: { d: `${MIC} M4 4 L20 20` },
};

const SIZE = 72;
const HALF_STROKE = 0.95;

function segments(d) {
  const t = d.match(/[A-Z]|-?[\d.]+/g);
  const out = [];
  let i = 0, x = 0, y = 0, sx = 0, sy = 0, cmd = '';
  const n = () => Number(t[i++]);
  const to = (nx, ny) => { out.push([x, y, nx, ny]); x = nx; y = ny; };
  while (i < t.length) {
    if (/[A-Z]/.test(t[i])) cmd = t[i++];
    if (cmd === 'M') { x = sx = n(); y = sy = n(); }
    else if (cmd === 'L') to(n(), n());
    else if (cmd === 'H') to(n(), y);
    else if (cmd === 'V') to(x, n());
    else if (cmd === 'Z') to(sx, sy);
    else if (cmd === 'Q') {
      const [x0, y0, cx, cy, ex, ey] = [x, y, n(), n(), n(), n()];
      for (let k = 1; k <= 12; k++) { const u = k / 12, v = 1 - u; to(v * v * x0 + 2 * u * v * cx + u * u * ex, v * v * y0 + 2 * u * v * cy + u * u * ey); }
    } else if (cmd === 'O') {
      const [cx, cy, r, a, b] = [n(), n(), n(), n(), n()];
      const at = (deg) => [cx + r * Math.cos((deg * Math.PI) / 180), cy + r * Math.sin((deg * Math.PI) / 180)];
      [x, y] = at(a);
      for (let k = 1; k <= 48; k++) to(...at(a + ((b - a) * k) / 48));
    } else throw new Error(`Unknown command ${cmd}`);
  }
  return out;
}

function alphaAt(px, py, segs, fill) {
  let best = Infinity, inside = false;
  for (const [x1, y1, x2, y2] of segs) {
    const dx = x2 - x1, dy = y2 - y1, len = dx * dx + dy * dy;
    const u = len ? Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / len)) : 0;
    best = Math.min(best, Math.hypot(px - x1 - u * dx, py - y1 - u * dy));
    if (y1 > py !== y2 > py && px < ((x2 - x1) * (py - y1)) / (y2 - y1) + x1) inside = !inside;
  }
  if (fill && inside) return 1;
  return Math.max(0, Math.min(1, (HALF_STROKE - best) * (SIZE / 24) + 0.5));
}

const crcTable = Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n >>> 0; });
function chunk(type, data) {
  const body = Buffer.concat([Buffer.from(type), data]);
  let c = 0xffffffff;
  for (const b of body) c = crcTable[(c ^ b) & 255] ^ (c >>> 8);
  const len = Buffer.alloc(4), crc = Buffer.alloc(4);
  len.writeUInt32BE(data.length); crc.writeUInt32BE((c ^ 0xffffffff) >>> 0);
  return Buffer.concat([len, body, crc]);
}

/** Black pixels in 16 levels of transparency. */
function png({ d, fill, flip }) {
  const segs = segments(d).map((s) => (flip ? [s[0], 24 - s[1], s[2], 24 - s[3]] : s));
  const rows = [];
  for (let y = 0; y < SIZE; y++) {
    const row = Buffer.alloc(1 + SIZE / 2);
    for (let x = 0; x < SIZE; x++) {
      const level = Math.round(15 * alphaAt(((x + 0.5) * 24) / SIZE, ((y + 0.5) * 24) / SIZE, segs, fill));
      row[1 + (x >> 1)] |= x & 1 ? level : level << 4;
    }
    rows.push(row);
  }
  const head = Buffer.alloc(13);
  head.writeUInt32BE(SIZE, 0); head.writeUInt32BE(SIZE, 4); head[8] = 4; head[9] = 3;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', head),
    chunk('PLTE', Buffer.alloc(48)),
    chunk('tRNS', Buffer.from(Array.from({ length: 16 }, (_, i) => i * 17))),
    chunk('IDAT', deflateSync(Buffer.concat(rows), { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

const lines = Object.entries(ICONS).map(([name, icon]) => `  ${name}: '${png(icon).toString('base64')}',`);
writeFileSync(
  new URL('../src/components/iconData.ts', import.meta.url),
  `// Made by scripts/make-icons.mjs. Change the shapes there, not here.\nexport const ICON_DATA = {\n${lines.join('\n')}\n} as const;\n`,
);
