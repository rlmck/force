// Generates the PWA icons (no image dependencies): node tools/make-icons.mjs
import fs from 'node:fs';
import zlib from 'node:zlib';

const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc = (buf) => { let c = 0xffffffff; for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const c = Buffer.alloc(4); c.writeUInt32BE(crc(td));
  return Buffer.concat([len, td, c]);
}
function png(size, px) {
  const raw = Buffer.alloc(size * (size * 4 + 1));
  for (let y = 0; y < size; y++) { raw[y * (size * 4 + 1)] = 0; px.copy(raw, y * (size * 4 + 1) + 1, y * size * 4, (y + 1) * size * 4); }
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4); ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}
const hex = (s) => [1, 3, 5].map((i) => parseInt(s.slice(i, i + 2), 16));
const BG = hex('#121315'), TRACK = hex('#2a2d32'), AMBER = hex('#ffb21e'), CHALK = hex('#f1eee8');
const rad = (d) => (d * Math.PI) / 180;

function arcDist(x, y, R, a0, a1) {
  let a = (Math.atan2(y, x) * 180) / Math.PI;
  while (a < a0) a += 360;
  if (a <= a1) return Math.abs(Math.hypot(x, y) - R);
  const e = (ang) => Math.hypot(x - R * Math.cos(rad(ang)), y - R * Math.sin(rad(ang)));
  return Math.min(e(a0), e(a1));
}
function draw(size, scale) {
  const px = Buffer.alloc(size * size * 4);
  const S = 4;
  const R = 0.30 * scale, W = 0.105 * scale;
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    let acc = [0, 0, 0];
    for (let sy = 0; sy < S; sy++) for (let sx = 0; sx < S; sx++) {
      const u = (x + (sx + 0.5) / S) / size - 0.5, v = (y + (sy + 0.5) / S) / size - 0.5 - 0.045 * scale;
      let c = BG;
      if (arcDist(u, v, R, 135, 405) < W / 2) c = TRACK;
      if (arcDist(u, v, R, 135, 330) < W / 2) c = AMBER;
      // peak marker
      const pa = rad(352);
      const px0 = Math.cos(pa), py0 = Math.sin(pa);
      const along = u * px0 + v * py0, across = Math.abs(-u * py0 + v * px0);
      if (across < 0.018 * scale && along > R - W * 0.85 && along < R + W * 0.85) c = CHALK;
      acc = acc.map((s, i) => s + c[i]);
    }
    const o = (y * size + x) * 4;
    px[o] = acc[0] / (S * S); px[o + 1] = acc[1] / (S * S); px[o + 2] = acc[2] / (S * S); px[o + 3] = 255;
  }
  return png(size, px);
}
fs.mkdirSync('site/icons', { recursive: true });
fs.writeFileSync('site/icons/icon-192.png', draw(192, 1.05));
fs.writeFileSync('site/icons/icon-512.png', draw(512, 1.05));
fs.writeFileSync('site/icons/maskable-512.png', draw(512, 0.82));
console.log('icons written');
