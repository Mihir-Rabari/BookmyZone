import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";

// Exact geometry from frontend/src/app/icon.svg:
// viewBox="-70 -70 342 429"
// Outer shape: 0..202.5 x 0..289.286 (7 cols x 10 rows of unit ~28.9285)
// Inner cutouts: [57.8571..144.643, 57.8571..115.714] and [57.8571..144.643, 173.571..231.428]
// Top-right, middle-right, bottom-right notches:
//   [173.571..202.5, 0..28.9285], [173.571..202.5, 115.714..144.643], [173.571..202.5, 260.357..289.286]
const B_W = 202.5;
const B_H = 289.286;

const BG_COLOR = [0x0f, 0x17, 0x2a, 0xff]; // #0F172A
const WHITE = [0xff, 0xff, 0xff, 0xff];
const TRANSPARENT = [0x00, 0x00, 0x00, 0x00];

function isInsideB(x, y) {
  if (x < 0 || x >= B_W || y < 0 || y >= B_H) return false;
  // Top-right notch
  if (x >= 173.571 && y < 28.9285) return false;
  // Middle-right notch
  if (x >= 173.571 && y >= 115.714 && y < 144.643) return false;
  // Bottom-right notch
  if (x >= 173.571 && y >= 260.357) return false;
  // Upper counter hole
  if (x >= 57.8571 && x < 144.643 && y >= 57.8571 && y < 115.714) return false;
  // Lower counter hole
  if (x >= 57.8571 && x < 144.643 && y >= 173.571 && y < 231.428) return false;
  return true;
}

function isInsideRoundedRect(px, py, size, r) {
  if (r <= 0) return true;
  if (px >= r && px < size - r) return true;
  if (py >= r && py < size - r) return true;
  const cx = px < r ? r : size - r;
  const cy = py < r ? r : size - r;
  const dx = px - cx;
  const dy = py - cy;
  return dx * dx + dy * dy <= r * r;
}

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) {
      c = (c >>> 1) ^ (c & 1 ? 0xedb88320 : 0);
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

function makeChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, "ascii");
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function encodePng(width, height, rgba) {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // color type RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0; // filter type None
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }
  const idat = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([
    sig,
    makeChunk("IHDR", ihdr),
    makeChunk("IDAT", idat),
    makeChunk("IEND", Buffer.alloc(0)),
  ]);
}

function renderIcon({ size, bg, fg, bHeightFraction, cornerRadius = 0 }) {
  const rgba = Buffer.alloc(size * size * 4);
  const scale = (size * bHeightFraction) / B_H;
  const drawW = B_W * scale;
  const drawH = B_H * scale;
  const ox = (size - drawW) / 2;
  const oy = (size - drawH) / 2;

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const idx = (y * size + x) * 4;
      if (cornerRadius > 0 && !isInsideRoundedRect(x + 0.5, y + 0.5, size, cornerRadius)) {
        rgba[idx] = 0;
        rgba[idx + 1] = 0;
        rgba[idx + 2] = 0;
        rgba[idx + 3] = 0;
        continue;
      }
      // 2x2 supersampling for crisp edges
      let fgHits = 0;
      for (const sy of [0.25, 0.75]) {
        for (const sx of [0.25, 0.75]) {
          const bx = (x + sx - ox) / scale;
          const by = (y + sy - oy) / scale;
          if (isInsideB(bx, by)) fgHits++;
        }
      }
      const t = fgHits / 4;
      const bgA = bg[3] / 255;
      const fgA = fg[3] / 255 * t;
      const outA = fgA + bgA * (1 - fgA);
      if (outA <= 0) {
        rgba[idx] = 0;
        rgba[idx + 1] = 0;
        rgba[idx + 2] = 0;
        rgba[idx + 3] = 0;
      } else {
        rgba[idx] = Math.round((fg[0] * fgA + bg[0] * bgA * (1 - fgA)) / outA);
        rgba[idx + 1] = Math.round((fg[1] * fgA + bg[1] * bgA * (1 - fgA)) / outA);
        rgba[idx + 2] = Math.round((fg[2] * fgA + bg[2] * bgA * (1 - fgA)) / outA);
        rgba[idx + 3] = Math.round(outA * 255);
      }
    }
  }
  return encodePng(size, size, rgba);
}

const outDir = path.resolve(import.meta.dirname, "..", "assets");
fs.mkdirSync(outDir, { recursive: true });

fs.writeFileSync(
  path.join(outDir, "icon.png"),
  renderIcon({ size: 1024, bg: BG_COLOR, fg: WHITE, bHeightFraction: 0.56 }),
);
fs.writeFileSync(
  path.join(outDir, "android-icon-foreground.png"),
  renderIcon({ size: 1024, bg: TRANSPARENT, fg: WHITE, bHeightFraction: 0.44 }),
);
fs.writeFileSync(
  path.join(outDir, "android-icon-background.png"),
  renderIcon({ size: 1024, bg: BG_COLOR, fg: BG_COLOR, bHeightFraction: 0 }),
);
fs.writeFileSync(
  path.join(outDir, "android-icon-monochrome.png"),
  renderIcon({ size: 1024, bg: TRANSPARENT, fg: WHITE, bHeightFraction: 0.44 }),
);
fs.writeFileSync(
  path.join(outDir, "favicon.png"),
  renderIcon({ size: 64, bg: BG_COLOR, fg: WHITE, bHeightFraction: 0.62, cornerRadius: 12 }),
);

console.log("Generated icon assets in", outDir);
