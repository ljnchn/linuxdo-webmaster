import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { inflateSync, deflateSync } from 'node:zlib';
import { dirname } from 'node:path';

// Pure-Node PNG decoder/encoder (8-bit RGB / RGBA, non-interlaced)
function readU32(buf, off) { return buf.readUInt32BE(off); }
function paeth(a, b, c) {
  const p = a + b - c;
  const pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
}

export function decodePNG(buf) {
  let off = 8, width = 0, height = 0, bitDepth = 0, colorType = 0;
  const idat = [];
  while (off < buf.length) {
    const len = readU32(buf, off);
    const type = buf.toString('ascii', off + 4, off + 8);
    const data = buf.subarray(off + 8, off + 8 + len);
    if (type === 'IHDR') {
      width = readU32(data, 0);
      height = readU32(data, 4);
      bitDepth = data[8];
      colorType = data[9];
    } else if (type === 'IDAT') {
      idat.push(data);
    } else if (type === 'IEND') {
      break;
    }
    off += 12 + len;
  }
  if (bitDepth !== 8 || ![2, 6].includes(colorType)) {
    throw new Error(`Unsupported PNG format: bitDepth=${bitDepth} colorType=${colorType}`);
  }
  const bpp = colorType === 6 ? 4 : 3;
  const raw = inflateSync(Buffer.concat(idat));
  const stride = width * bpp;
  const rgba = new Uint8Array(width * height * 4);
  const prev = new Uint8Array(stride);
  const curr = new Uint8Array(stride);

  let pos = 0;
  for (let y = 0; y < height; y++) {
    const filter = raw[pos++];
    for (let i = 0; i < stride; i++) {
      const x = raw[pos++];
      const a = i >= bpp ? curr[i - bpp] : 0;
      const b = prev[i];
      const c = i >= bpp ? prev[i - bpp] : 0;
      let v = x;
      if (filter === 1) v = (x + a) & 255;
      else if (filter === 2) v = (x + b) & 255;
      else if (filter === 3) v = (x + ((a + b) >> 1)) & 255;
      else if (filter === 4) v = (x + paeth(a, b, c)) & 255;
      curr[i] = v;
    }
    for (let x = 0; x < width; x++) {
      const si = x * bpp, di = (y * width + x) * 4;
      rgba[di] = curr[si];
      rgba[di + 1] = curr[si + 1];
      rgba[di + 2] = curr[si + 2];
      rgba[di + 3] = bpp === 4 ? curr[si + 3] : 255;
    }
    prev.set(curr);
  }
  return { width, height, data: rgba };
}

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const typeBuf = Buffer.from(type, 'ascii');
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const body = Buffer.concat([typeBuf, data]);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(body), 0);
  return Buffer.concat([lenBuf, body, crcBuf]);
}

export function encodePNG(width, height, rgba) {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) {
    const rowOff = y * (width * 4 + 1);
    raw[rowOff] = 1; // Sub filter compresses masks very well
    for (let x = 0; x < width; x++) {
      const si = (y * width + x) * 4;
      const di = rowOff + 1 + x * 4;
      for (let c = 0; c < 4; c++) {
        const left = x > 0 ? rgba[si - 4 + c] : 0;
        raw[di + c] = (rgba[si + c] - left) & 255;
      }
    }
  }
  const idat = deflateSync(raw, { level: 9 });
  return Buffer.concat([sig, pngChunk('IHDR', ihdr), pngChunk('IDAT', idat), pngChunk('IEND', Buffer.alloc(0))]);
}

const clamp = (v, lo = 0, hi = 255) => Math.max(lo, Math.min(hi, Math.round(v)));
const clampF = (v, lo = 0, hi = 1) => Math.max(lo, Math.min(hi, v));
const smoothstep = (e0, e1, x) => {
  const t = clampF((x - e0) / (e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
};
const WORLD_W = 2823, WORLD_H = 941;
const MUSEUM = { x: 1346, y: 430, w: 238, h: 295 };

function sampleBilinear(img, fx, fy) {
  const x0 = Math.max(0, Math.min(img.width - 1, Math.floor(fx)));
  const y0 = Math.max(0, Math.min(img.height - 1, Math.floor(fy)));
  const x1 = Math.min(img.width - 1, x0 + 1);
  const y1 = Math.min(img.height - 1, y0 + 1);
  const tx = fx - x0, ty = fy - y0;
  const out = [0, 0, 0, 0];
  for (let c = 0; c < 4; c++) {
    const a = img.data[(y0 * img.width + x0) * 4 + c];
    const b = img.data[(y0 * img.width + x1) * 4 + c];
    const d = img.data[(y1 * img.width + x0) * 4 + c];
    const e = img.data[(y1 * img.width + x1) * 4 + c];
    out[c] = (a * (1 - tx) + b * tx) * (1 - ty) + (d * (1 - tx) + e * tx) * ty;
  }
  return out;
}

function rgbToHsv(r, g, b) {
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
  let h = 0;
  if (d > 1e-5) {
    if (max === r) h = ((g - b) / d + (g < b ? 6 : 0)) * 60;
    else if (max === g) h = ((b - r) / d + 2) * 60;
    else h = ((r - g) / d + 4) * 60;
  }
  return { h, s: max > 1e-5 ? d / max : 0, v: max };
}

function boxBlur(src, W, H, radius) {
  const tmp = new Float32Array(W * H);
  const dst = new Float32Array(W * H);
  for (let y = 0; y < H; y++) {
    let sum = 0, cnt = 0;
    for (let x = 0; x <= radius && x < W; x++) { sum += src[y * W + x]; cnt++; }
    for (let x = 0; x < W; x++) {
      tmp[y * W + x] = sum / cnt;
      const add = x + radius + 1, rem = x - radius;
      if (add < W) { sum += src[y * W + add]; cnt++; }
      if (rem >= 0) { sum -= src[y * W + rem]; cnt--; }
    }
  }
  for (let x = 0; x < W; x++) {
    let sum = 0, cnt = 0;
    for (let y = 0; y <= radius && y < H; y++) { sum += tmp[y * W + x]; cnt++; }
    for (let y = 0; y < H; y++) {
      dst[y * W + x] = sum / cnt;
      const add = y + radius + 1, rem = y - radius;
      if (add < H) { sum += tmp[add * W + x]; cnt++; }
      if (rem >= 0) { sum -= tmp[rem * W + x]; cnt--; }
    }
  }
  return dst;
}

export async function generateLightMask({
  scenePath = 'public/assets/community-sharing-day-v3.png',
  museumPath = 'public/assets/badge-museum.png',
  outPath = 'public/assets/scene-light-mask.png',
  geomPath = 'public/assets/scene-geom-mask.png',
  fgPath = 'public/assets/scene-foreground.png',
  previewDir = null,
} = {}) {
  const [sceneBuf, museumBuf] = await Promise.all([readFile(scenePath), readFile(museumPath)]);
  const scene = decodePNG(sceneBuf);
  const museum = decodePNG(museumBuf);

  // Target half-res: 1134 x 378 (exact 1/2 of 2268 x 756, exact 3:1 aspect ratio)
  const W = Math.round(scene.width / 2);
  const H = Math.round(scene.height / 2);
  const toWorldX = x => (x + 0.5) / W * WORLD_W;
  const toWorldY = y => (y + 0.5) / H * WORLD_H;

  // Composite scene + badge museum at half resolution for analysis
  const comp = new Uint8Array(W * H * 4);
  const lumArr = new Float32Array(W * H);
  const isMuseum = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) {
    const wy = toWorldY(y);
    for (let x = 0; x < W; x++) {
      const wx = toWorldX(x);
      const s = sampleBilinear(scene, x * 2 + 0.5, y * 2 + 0.5);
      let r = s[0], g = s[1], b = s[2];
      if (wx >= MUSEUM.x && wx <= MUSEUM.x + MUSEUM.w && wy >= MUSEUM.y && wy <= MUSEUM.y + MUSEUM.h) {
        const mx = (wx - MUSEUM.x) / MUSEUM.w * (museum.width - 1);
        const my = (wy - MUSEUM.y) / MUSEUM.h * (museum.height - 1);
        const m = sampleBilinear(museum, mx, my);
        const ma = m[3] / 255;
        if (ma > 0.35) {
          r = r * (1 - ma) + m[0] * ma;
          g = g * (1 - ma) + m[1] * ma;
          b = b * (1 - ma) + m[2] * ma;
          if (ma > 0.6) isMuseum[y * W + x] = 1;
        }
      }
      const idx = (y * W + x) * 4;
      comp[idx] = clamp(r); comp[idx + 1] = clamp(g); comp[idx + 2] = clamp(b); comp[idx + 3] = 255;
      lumArr[y * W + x] = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
    }
  }

  // 1. Sky Mask via top-down BFS flood fill on sky/cloud/distant-haze pixels
  const sky = new Float32Array(W * H);
  const visited = new Uint8Array(W * H);
  const queue = new Int32Array(W * H);
  let qHead = 0, qTail = 0;

  function skyAffinity(idx, y) {
    const wy = toWorldY(y);
    if (wy > 580 || isMuseum[idx]) return 0;
    const o = idx * 4;
    const r = comp[o], g = comp[o + 1], b = comp[o + 2];
    const { h, s, v } = rgbToHsv(r, g, b);
    const isBlueSky = h >= 175 && h <= 232 && v >= 0.62 && s <= 0.45 && b >= r - 8;
    const isCloud = v >= 0.78 && s <= 0.22 && (r + g + b) / 3 >= 198;
    const isDistantCity = wy < 555 && h >= 176 && h <= 228 && v >= 0.54 && v <= 0.86 && s <= 0.30 && b >= r - 6 && g >= r - 6;
    if (isBlueSky || isCloud) return 1.0;
    if (isDistantCity) return 0.62;
    return 0;
  }

  function seedSky(x, y) {
    if (x < 0 || x >= W || y < 0 || y >= H) return;
    const idx = y * W + x;
    if (visited[idx]) return;
    const aff = skyAffinity(idx, y);
    if (aff > 0) {
      visited[idx] = 1;
      sky[idx] = aff;
      queue[qTail++] = idx;
    }
  }

  for (let x = 0; x < W; x++) seedSky(x, 0);
  // Open-air sky visible through Benefits Pavilion arches & Resources Library 2F balcony
  for (const [wx, wy] of [
    [1720, 550], [1815, 550], [1900, 550], [1995, 550], [2060, 550],
    [1715, 535], [1890, 535], [2040, 535],
    [2295, 420], [2335, 420], [2370, 420], [2305, 405],
  ]) {
    const sx = Math.round(wx / WORLD_W * W), sy = Math.round(wy / WORLD_H * H);
    for (let dy = -3; dy <= 3; dy++) for (let dx = -3; dx <= 3; dx++) seedSky(sx + dx, sy + dy);
  }

  const dirs = [-1, 1, -W, W];
  while (qHead < qTail) {
    const idx = queue[qHead++];
    const x = idx % W, y = (idx - x) / W;
    for (const d of dirs) {
      const nx = x + (d === -1 ? -1 : d === 1 ? 1 : 0);
      const ny = y + (d === -W ? -1 : d === W ? 1 : 0);
      if (nx < 0 || nx >= W || ny < 0 || ny >= H) continue;
      const nidx = ny * W + nx;
      if (visited[nidx]) continue;
      const aff = skyAffinity(nidx, ny);
      if (aff > 0) {
        visited[nidx] = 1;
        sky[nidx] = aff;
        queue[qTail++] = nidx;
      }
    }
  }

  // Soft 1-pixel anti-alias on sky edges to avoid blue halo around roofs
  const skySmooth = new Float32Array(sky);
  for (let y = 1; y < H - 1; y++) {
    for (let x = 1; x < W - 1; x++) {
      const idx = y * W + x;
      if (sky[idx] === 0 && !isMuseum[idx] && toWorldY(y) < 555) {
        const nMax = Math.max(sky[idx - 1], sky[idx + 1], sky[idx - W], sky[idx + W]);
        if (nMax > 0.5 && lumArr[idx] > 0.61) skySmooth[idx] = nMax * 0.45;
      }
    }
  }

  // 2. Zone IDs & Curated Emissive Extraction (scene-light-mask.png)
  // Keep the first zone inside shader bucket 0 but nontransparent: Canvas
  // discards all the RGB channels of fully transparent pixels on readback.
  const ZONE = { lamp: 16, board: 36, cafe: 72, server: 108, museum: 144, benefits: 180, resources: 216, ground: 250 };
  const warm = new Float32Array(W * H);
  const tech = new Float32Array(W * H);
  const zone = new Uint8Array(W * H);

  for (let y = 0; y < H; y++) {
    const wy = toWorldY(y);
    for (let x = 0; x < W; x++) {
      const wx = toWorldX(x);
      const idx = y * W + x;
      if (wy >= 725) zone[idx] = ZONE.ground;
      else if (isMuseum[idx]) zone[idx] = ZONE.museum;
      else if (wx >= 145 && wx <= 440 && wy >= 440) zone[idx] = ZONE.board;
      else if (wx >= 440 && wx <= 1075 && wy >= 280) zone[idx] = ZONE.cafe;
      else if (wx >= 1075 && wx <= 1345 && wy >= 410) zone[idx] = ZONE.server;
      else if (wx >= 1595 && wx <= 2145 && wy >= 260) zone[idx] = ZONE.benefits;
      else if (wx >= 2210 && wx <= 2810 && wy >= 170) zone[idx] = ZONE.resources;
      else zone[idx] = ZONE.lamp;
    }
  }

  function addGlow(arr, cx, cy, rx, ry, strength, zoneOverride = null) {
    const x0 = Math.max(0, Math.floor((cx - rx) / WORLD_W * W));
    const x1 = Math.min(W - 1, Math.ceil((cx + rx) / WORLD_W * W));
    const y0 = Math.max(0, Math.floor((cy - ry) / WORLD_H * H));
    const y1 = Math.min(H - 1, Math.ceil((cy + ry) / WORLD_H * H));
    for (let y = y0; y <= y1; y++) {
      const dy = (toWorldY(y) - cy) / ry;
      for (let x = x0; x <= x1; x++) {
        const dx = (toWorldX(x) - cx) / rx;
        const d2 = dx * dx + dy * dy;
        if (d2 >= 1) continue;
        const idx = y * W + x;
        const falloff = Math.pow(1 - d2, 1.4) * strength;
        if (falloff > arr[idx]) arr[idx] = Math.min(1, falloff);
        if (zoneOverride !== null && falloff > 0.08) zone[idx] = zoneOverride;
      }
    }
  }

  function extractRegion(rect, channel, predicate, strength = 1.0, zoneOverride = null) {
    const x0 = Math.max(0, Math.floor(rect.x / WORLD_W * W));
    const x1 = Math.min(W - 1, Math.ceil((rect.x + rect.w) / WORLD_W * W));
    const y0 = Math.max(0, Math.floor(rect.y / WORLD_H * H));
    const y1 = Math.min(H - 1, Math.ceil((rect.y + rect.h) / WORLD_H * H));
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const idx = y * W + x;
        if (skySmooth[idx] > 0.5) continue;
        const o = idx * 4;
        const score = predicate(comp[o], comp[o + 1], comp[o + 2], toWorldX(x), toWorldY(y));
        if (score > 0) {
          const val = Math.min(1, score * strength);
          if (val > channel[idx]) channel[idx] = val;
          if (zoneOverride !== null && val > 0.05) zone[idx] = zoneOverride;
        }
      }
    }
  }

  const isWarmLit = (r, g, b) => {
    const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
    const warmness = (r - b) / 255;
    if (r < 175 || g < 125 || warmness < 0.14 || lum < 0.56) return 0;
    return Math.min(1, ((lum - 0.50) * 1.9 + (warmness - 0.12) * 1.3));
  };
  const isWindowPane = (r, g, b) => {
    const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
    const warmness = (r - b) / 255;
    if (r < 165 || g < 130 || lum < 0.55 || warmness < 0.08) return 0;
    return Math.min(1, (lum - 0.48) * 2.1);
  };
  const isServerLed = (r, g, b) => {
    const { h, s, v } = rgbToHsv(r, g, b);
    if (h >= 175 && h <= 228 && s >= 0.28 && v >= 0.58) return Math.min(1, (v - 0.45) * 2.2);
    if (b >= 175 && g >= 165 && b > r + 15) return Math.min(1, (b - 140) / 115);
    return 0;
  };
  const isMonitorGlow = (r, g, b) => {
    const { h, s, v } = rgbToHsv(r, g, b);
    if (h >= 170 && h <= 245 && v >= 0.34 && v <= 0.78 && s >= 0.10) return 0.75;
    if (b >= 115 && g >= 115 && b >= r - 6 && v >= 0.42) return 0.65;
    return 0;
  };

  // Light only the glass, not the sunlit leaves around the lantern caps.
  for (const [cx, cy] of [[81, 466], [2176, 472]]) {
    extractRegion({ x: cx-12, y: cy-17, w: 24, h: 34 }, warm, isWarmLit, 1.2, ZONE.lamp);
    addGlow(warm, cx, cy, 16, 22, 1.0, ZONE.lamp);
  }

  // Board
  extractRegion({ x: 225, y: 530, w: 165, h: 112 }, warm, (r, g, b) => isWindowPane(r, g, b) * 0.42, 0.85, ZONE.board);

  // Cafe
  extractRegion({ x: 718, y: 345, w: 102, h: 102 }, warm, (r, g, b, wx, wy) => {
    const dx = wx - 769, dy = wy - 396;
    return (dx * dx + dy * dy <= 44 * 44 && r > 195 && g > 145) ? 0.52 : 0;
  }, 0.9, ZONE.cafe);
  for (const cx of [640, 705, 769]) {
    addGlow(warm, cx, 574, 20, 13, 1.1, ZONE.cafe);
  }
  extractRegion({ x: 618, y: 558, w: 304, h: 145 }, warm, isWindowPane, 0.75, ZONE.cafe);

  // Server shack
  extractRegion({ x: 1120, y: 556, w: 68, h: 152 }, tech, isServerLed, 1.35, ZONE.server);
  extractRegion({ x: 1192, y: 548, w: 122, h: 140 }, warm, isWindowPane, 0.88, ZONE.server);
  addGlow(warm, 1252, 562, 24, 14, 0.72, ZONE.server);

  // Badge museum
  extractRegion({ x: 1380, y: 560, w: 42, h: 56 }, warm, isWindowPane, 1.15, ZONE.museum);
  extractRegion({ x: 1510, y: 560, w: 42, h: 56 }, warm, isWindowPane, 1.15, ZONE.museum);
  addGlow(warm, 1431, 667, 10, 12, 1.0, ZONE.museum);
  addGlow(warm, 1499, 667, 10, 12, 1.0, ZONE.museum);
  extractRegion({ x: 1438, y: 638, w: 54, h: 72 }, warm, isWindowPane, 1.05, ZONE.museum);
  extractRegion({ x: 1372, y: 644, w: 54, h: 66 }, warm, isWindowPane, 0.95, ZONE.museum);
  extractRegion({ x: 1504, y: 644, w: 54, h: 66 }, warm, isWindowPane, 0.95, ZONE.museum);

  // Benefits pavilion
  extractRegion({ x: 1852, y: 315, w: 72, h: 54 }, warm, isWarmLit, 1.05, ZONE.benefits);
  for (const [fx, fy] of [
    [1690,531],[1713,536],[1737,526],
    [1832,526],[1860,535],[1888,538],[1917,535],[1944,526],
    [2039,526],[2062,535],[2085,531],
  ]) {
    addGlow(warm, fx, fy, 9, 9, 0.98, ZONE.benefits);
  }
  extractRegion({ x: 1756, y: 572, w: 326, h: 140 }, warm, (r, g, b) => isWindowPane(r, g, b) * 0.55, 0.72, ZONE.benefits);

  // Resources library
  addGlow(warm, 2330, 386, 15, 12, 1.0, ZONE.resources);
  addGlow(warm, 2431, 386, 15, 12, 1.0, ZONE.resources);
  extractRegion({ x: 2613, y: 322, w: 100, h: 132 }, warm, (r, g, b, wx, wy) => {
    const cx = 2663, archY = 376;
    if (wy < archY) {
      const dx = (wx - cx) / 50, dy = (wy - archY) / 56;
      if (dx * dx + dy * dy > 1) return 0;
    }
    return isWindowPane(r, g, b);
  }, 1.15, ZONE.resources);
  addGlow(warm, 2360, 588, 22, 12, 0.88, ZONE.resources);
  extractRegion({ x: 2295, y: 615, w: 105, h: 55 }, tech, isMonitorGlow, 1.35, ZONE.resources);
  extractRegion({ x: 2436, y: 562, w: 96, h: 148 }, warm, (r, g, b, wx, wy) => {
    const cx = 2484, archY = 608;
    if (wy < archY) {
      const dx = (wx - cx) / 44, dy = (wy - archY) / 42;
      if (dx * dx + dy * dy > 1) return 0;
    }
    return isWindowPane(r, g, b);
  }, 1.05, ZONE.resources);
  extractRegion({ x: 2566, y: 554, w: 206, h: 162 }, warm, isWindowPane, 1.05, ZONE.resources);

  const lightOut = new Uint8Array(W * H * 4);
  for (let i = 0; i < W * H; i++) {
    lightOut[i * 4] = clamp(skySmooth[i] * 255);
    lightOut[i * 4 + 1] = clamp(warm[i] * 255);
    lightOut[i * 4 + 2] = clamp(tech[i] * 255);
    lightOut[i * 4 + 3] = zone[i];
  }

  // =========================================================================
  // 3. Architectural Geometry Map: Normal.xy + Height/Depth + AO (scene-geom-mask.png)
  // =========================================================================
  const heightMap = new Float32Array(W * H);
  const nxArr = new Float32Array(W * H);
  const nyArr = new Float32Array(W * H);
  const aoMap = new Float32Array(W * H).fill(1.0);

  // Only test vegetation in open bays. Plants climbing the roofs and planters
  // along the pavement belong to the same focal plane as the buildings.
  const trees = { h: 0.30, nx: 0.0, ny: 0.28 };
  function isFoliage(idx) {
    const i = idx * 4;
    const { h, s } = rgbToHsv(comp[i], comp[i + 1], comp[i + 2]);
    return h >= 50 && h <= 169 && s > 0.12;
  }

  // Architectural silhouettes in world coords (2823 x 941)
  function evalBuildingGeom(wx, wy, idx) {
    const sk = skySmooth[idx];
    if (sk > 0.78) return { h: 0.0, nx: 0.0, ny: 0.0 }; // Pure sky
    if (sk > 0.35) return { h: 0.12, nx: 0.0, ny: 0.05 }; // Distant city skyline

    // Foreground flowerbed & grass strip (bottom)
    if (wy >= 862) {
      const ny = 0.55 - (wy - 862) / 140;
      return { h: 0.96, nx: 0.0, ny };
    }
    // Brick sidewalk & stone curb (horizontal ground plane)
    if (wy >= 724) {
      const curbSlope = wy < 738 ? -0.18 : 0.0; // vertical curb lip faces viewer slightly
      return { h: 0.44 + (wy - 724) / 140 * 0.08, nx: 0.0, ny: 0.80 + curbSlope };
    }

    // 1. 社区公告: tapered roof, open posts, board and bench
    if (wx >= 124 && wx <= 472 && wy >= 436) {
      if (wy < 522) {
        const slope = Math.max(0, 508 - wy);
        if (wx < 132 + slope * 0.45 || wx > 472 - slope * 0.26) return trees;
        const edge = (wx - 302) / 170;
        return { h: 0.86, nx: edge * 0.25, ny: 0.64 }; // Terracotta tiled roof overhanging
      }
      if (wx >= 225 && wx <= 390 && wy >= 537 && wy <= 645) {
        return { h: 0.56, nx: 0.0, ny: 0.0 }; // Recessed notice board
      }
      if (wy < 654 && (wx < 158 || wx > 450 || (wx > 186 && wx < 418 && isFoliage(idx)))) return trees;
      const edge = Math.abs(wx - 295) > 125 ? Math.sign(wx - 295) * 0.32 : 0;
      return { h: 0.68, nx: edge, ny: 0.05 };
    }

    // 2. 搞七捻三: roof and gable overhang the walls and the two patio umbrellas.
    if (wx >= 470 && wx <= (wy < 428 ? 1065 : 1053) && wy >= 260) {
      const distGable = Math.abs(wx - 769);
      if (wy < 428) {
        const inStoneTriangle = wy > 296 + distGable * 0.78 && distGable < 164;
        if (!inStoneTriangle) {
          // Terracotta pitched roof & gable rafters
          return { h: 0.87, nx: Math.sign(wx - 769) * 0.24, ny: 0.64 };
        }
        // Central stone pediment wall + round emblem
        const edx = wx - 769, edy = wy - 396;
        if (edx * edx + edy * edy < 46 * 46) {
          return { h: 0.78, nx: edx / 68, ny: -edy / 68 }; // Raised circular emblem
        }
        return { h: 0.72, nx: 0.0, ny: 0.04 };
      }
      // Recess the walls behind the eaves; leave room for the patio on either side.
      if (wy < 562 && distGable > Math.max(272, 298 - (wy - 428) * .54)) return trees;
      if (wx >= 570 && wx <= 965 && wy >= 473 && wy <= 536) {
        const edge = (wx - 762) / 210;
        return { h: 0.87, nx: edge * 0.22, ny: 0.54 };
      }
      for (const ucx of [550, 978]) {
        const udx = (wx - ucx) / 75;
        if (wy <= 614 && Math.abs(udx) <= 1 && wy >= 562 + Math.abs(udx) * 34) {
          return { h: 0.84, nx: udx * 0.55, ny: 0.62 };
        }
      }
      if (distGable > 272 && wy < 665) return trees;
      // Recessed cafe counter & display interior
      if (wx >= 604 && wx <= 912 && wy >= 548 && wy <= 708) {
        return { h: 0.54, nx: 0.0, ny: 0.02 };
      }
      // Brick pilasters on left & right walls
      const sideBevel = wx < 515 ? -0.36 : wx > 1015 ? 0.36 : 0;
      return { h: 0.70, nx: sideBevel, ny: 0.04 };
    }

    // 3. 开发调优: AC unit and service lines above the parapet.
    if (wx >= 1053 && wx <= 1348 && wy >= 405) {
      if (wy < 452) {
        if (wx < 1100 || wx > (wy < 430 ? 1181 : 1198)) return trees;
        return { h: 0.80, nx: (wx - 1141) / 80, ny: wy < 424 ? 0.55 : 0.05 }; // AC unit box
      }
      if ((wx > 1333 && (wy < 508 || wy > 539)) || (wy > 540 && wx > 1327)) return trees;
      if (wy < 498) return { h: 0.78, nx: 0.0, ny: 0.45 }; // Flat parapet roof
      if (wx >= 1094 && wy >= 498 && wy <= 539) {
        return { h: 0.86, nx: (wx - 1215) / 160 * 0.25, ny: 0.56 }; // Projecting awning
      }
      if (wx >= 1118 && wx <= 1312 && wy >= 550 && wy <= 705) {
        return { h: 0.56, nx: 0.0, ny: 0.02 }; // Recessed server rack & workbench
      }
      const sideBevel = wx < 1105 ? -0.35 : wx > 1318 ? 0.35 : 0;
      return { h: 0.70, nx: sideBevel, ny: 0.04 };
    }

    // 4. 徽章馆 Badge Museum (exact sprite rect 1346..1584, y 430..725)
    if (isMuseum[idx]) {
      const mx = (wx - MUSEUM.x) / MUSEUM.w; // 0..1
      const my = (wy - MUSEUM.y) / MUSEUM.h; // 0..1
      if (my < 0.38) {
        const nx = (mx - 0.5) * 0.55;
        return { h: 0.88, nx, ny: 0.68 };
      }
      const inUpperWin = my >= 0.44 && my <= 0.62 && ((mx >= 0.15 && mx <= 0.32) || (mx >= 0.68 && mx <= 0.85));
      const inLowerRecess = my >= 0.70 && my <= 0.96 && mx >= 0.11 && mx <= 0.89;
      if (inUpperWin || inLowerRecess) {
        return { h: 0.57, nx: 0.0, ny: 0.0 };
      }
      const sideBevel = mx < 0.10 ? -0.40 : mx > 0.90 ? 0.40 : 0;
      return { h: 0.73, nx: sideBevel, ny: my >= 0.38 && my <= 0.43 ? 0.35 : 0.04 };
    }

    // 5. 福利羊毛: follow the canvas dome down to the scalloped hem.
    if (wx >= 1618 && wx <= 2152 && wy >= 270) {
      const cx = 1887;
      const dx = Math.abs(wx - cx);
      if (wy < 364 && dx < 58) {
        return { h: 0.92, nx: (wx - cx) / 55 * 0.65, ny: 0.58 };
      }
      const domeArcTop = 358 + Math.pow(dx / 258, 2.1) * 122;
      if (wy <= 505 + Math.cos((wx - cx) / 10) * 5) {
        if (dx > 259 || wy < domeArcTop) return trees;
        const nx = clampF((wx - cx) / 245, -1, 1) * 0.78;
        const domeT = clampF((506 - wy) / 148, 0, 1);
        const ny = 0.25 + domeT * 0.62;
        const h = 0.82 + Math.sqrt(Math.max(0, 1 - nx * nx)) * 0.11;
        return { h, nx, ny };
      }
      if (Math.abs(dx - 117) < 17 || Math.abs(dx - 221) < 8) return { h: 0.74, nx: 0.0, ny: 0.05 };
      if (Math.abs(dx - 183) < 10 || Math.abs(dx - 82) < 10) return { h: 0.61, nx: 0.0, ny: 0.03 };
      // The hedge is visible between the wheel, presents and stacks of crates.
      const wheel = Math.hypot(wx - 1828, wy - 618) < 52;
      const crates = (wx >= 1914 && wx <= 2030 && wy >= 584) || (wx >= 2018 && wx <= 2065 && wy >= 560) ||
                     (wx >= 1925 && wx <= 1957 && wy >= 562);
      if (wy < 644 && !wheel && !crates && (dx > 230 || isFoliage(idx))) return trees;
      return { h: 0.56, nx: 0.0, ny: 0.02 };
    }

    // 6. 资源荟萃: balcony at left, gable tower at right.
    if (wx >= 2250 && wx <= 2812 && wy >= 163) {
      if (wy < 311 && wx >= 2494) {
        const dx = wx - 2662;
        const ridgeY = 169 + Math.abs(dx) * 0.80;
        if (wy <= ridgeY + 29) {
          return { h: 0.90, nx: Math.sign(dx) * 0.52, ny: 0.68 };
        }
        return { h: 0.74, nx: 0.0, ny: 0.05 };
      }
      if (wx > 2790 || (wy < 311 && wx < 2494)) return trees;
      if (wx < 2536 && wy >= 311 && wy <= 368) {
        return { h: 0.86, nx: -0.12, ny: 0.62 };
      }
      if (wx >= 2265 && wx <= 2525 && wy > 368 && wy < 508) {
        return { h: 0.55, nx: 0.0, ny: 0.02 };
      }
      if (wy >= 506 && wy <= 556) {
        return { h: 0.82, nx: 0.0, ny: 0.38 };
      }
      const inBigArch = wx >= 2602 && wx <= 2710 && wy >= 325 && wy <= 470;
      const inLowerGlass = wy >= 558 && wy <= 715 && (
        (wx >= 2275 && wx <= 2405) || (wx >= 2436 && wx <= 2534) || (wx >= 2566 && wx <= 2774)
      );
      if (inBigArch || inLowerGlass) {
        return { h: 0.55, nx: 0.0, ny: 0.0 };
      }
      const sideBevel = wx < 2272 ? -0.38 : wx > 2780 ? 0.38 : 0;
      return { h: 0.73, nx: sideBevel, ny: 0.04 };
    }

    // Flowerpot beside the library
    if (wx >= 2208 && wx <= 2258 && wy >= 643) return { h: 0.62, nx: 0.0, ny: 0.12 };
    // Narrow poles with flared bases and pointed caps.
    for (const [lcx, top] of [[81, 411], [2176, 420]]) {
      const halfW = wy < top + 32 ? 5 + (wy - top) * .68 : wy < top + 84 ? 20 : wy > 670 ? 14 : 7;
      if (Math.abs(wx - lcx) < halfW && wy >= top) {
        return { h: 0.82, nx: (wx - lcx) / halfW * 0.55, ny: 0.15 };
      }
    }

    // Background trees & hedges behind the street
    return trees;
  }

  for (let y = 0; y < H; y++) {
    const wy = toWorldY(y);
    for (let x = 0; x < W; x++) {
      const wx = toWorldX(x);
      const idx = y * W + x;
      const g = evalBuildingGeom(wx, wy, idx);
      heightMap[idx] = g.h;
      nxArr[idx] = g.nx;
      nyArr[idx] = g.ny;
    }
  }

  // Smooth the macro height slightly (2px) so depth transitions & contact shadows stay crisp without stair-stepping
  const smoothH = boxBlur(heightMap, W, H, 1);

  // Add subtle Sobel micro-relief normals (bricks, roof tiles, tree leaves, sidewalk stones)
  for (let y = 1; y < H - 1; y++) {
    for (let x = 1; x < W - 1; x++) {
      const idx = y * W + x;
      if (skySmooth[idx] > 0.5) continue;
      // 3x3 Sobel on luminance
      const tl = lumArr[(y - 1) * W + (x - 1)], tc = lumArr[(y - 1) * W + x], tr = lumArr[(y - 1) * W + (x + 1)];
      const ml = lumArr[y * W + (x - 1)],                                      mr = lumArr[y * W + (x + 1)];
      const bl = lumArr[(y + 1) * W + (x - 1)], bc = lumArr[(y + 1) * W + x], br = lumArr[(y + 1) * W + (x + 1)];
      const gx = (tr + 2 * mr + br) - (tl + 2 * ml + bl);
      const gy = (bl + 2 * bc + br) - (tl + 2 * tc + tr);
      // Damp micro-relief on very dark pixel outlines so black linework doesn't create harsh bevel noise
      const reliefWeight = smoothstep(0.18, 0.42, lumArr[idx]) * (heightMap[idx] < 0.4 ? 0.08 : 0.42);
      const nx = clampF(nxArr[idx] - gx * reliefWeight, -0.95, 0.95);
      // Note: screen Y goes down, world-up normal Y is positive -> +gy means brighter below -> surface faces down (-ny)
      const ny = clampF(nyArr[idx] - gy * reliefWeight, -0.95, 0.95);
      nxArr[idx] = nx;
      nyArr[idx] = ny;
    }
  }

  // Compute Architectural Ambient Occlusion (AO):
  // 1) Local height-cavity AO: if surrounding pixels above/beside are higher than current pixel -> crease shadow!
  // 2) Curated deep overhang AO under awnings, roofs, eaves, wall-to-curb base & flowerbed edge!
  const wideH = boxBlur(heightMap, W, H, 5);
  for (let y = 0; y < H; y++) {
    const wy = toWorldY(y);
    for (let x = 0; x < W; x++) {
      const wx = toWorldX(x);
      const idx = y * W + x;
      if (skySmooth[idx] > 0.5) { aoMap[idx] = 1.0; continue; }

      let ao = 1.0;
      // Cavity AO when surrounded by higher geometry (roof overhangs, recessed windows, curb edge)
      const overhangDiff = Math.max(0, wideH[idx] - heightMap[idx]);
      ao -= clampF(overhangDiff * 1.45, 0, 0.42);

      // Specific overhanging eaves/awning contact darkening just below overhangs
      const aboveIdx = Math.max(0, y - 4) * W + x;
      const aboveOverhang = Math.max(0, heightMap[aboveIdx] - heightMap[idx]);
      ao -= clampF(aboveOverhang * 1.35, 0, 0.34);

      // Wall-to-sidewalk grounding contact AO right along the building foundation (y=718..738)
      if (wy >= 714 && wy <= 744) {
        const distFoundation = Math.abs(wy - 725) / 16;
        if (distFoundation < 1.0) ao -= (1.0 - distFoundation) * 0.24;
      }

      // Foreground flowerbed contact edge AO (y=852..872)
      if (wy >= 850 && wy <= 874) {
        const d = Math.abs(wy - 862) / 12;
        if (d < 1.0) ao -= (1.0 - d) * 0.20;
      }

      // Subtle micro-AO from dark surface cracks
      ao -= (1.0 - smoothstep(0.15, 0.48, lumArr[idx])) * 0.10;
      aoMap[idx] = clampF(ao, 0.28, 1.0);
    }
  }
  const smoothAO = boxBlur(aoMap, W, H, 1);

  // Mild 4-level quantization keeps bilinear GPU normals spotless while cutting PNG size ~45%
  const q4 = v => clamp(Math.round(v / 4) * 4);
  const geomOut = new Uint8Array(W * H * 4);
  for (let i = 0; i < W * H; i++) {
    geomOut[i * 4] = q4((nxArr[i] * 0.5 + 0.5) * 255);
    geomOut[i * 4 + 1] = q4((nyArr[i] * 0.5 + 0.5) * 255);
    geomOut[i * 4 + 2] = q4(smoothH[i] * 255);
    geomOut[i * 4 + 3] = q4(smoothAO[i] * 255);
  }

  // =========================================================================
  // 4. Foreground Flowerbed Strip for 1.16x Parallax (scene-foreground.png)
  // Bottom-up connected-component BFS keeps ONLY true foliage/flowers attached
  // to the foreground flowerbed, eliminating 100% of floating sidewalk specks!
  // =========================================================================
  const fgStartY = Math.floor(820 / WORLD_H * H);
  const fgH = H - fgStartY;
  const fgCand = new Uint8Array(W * fgH);
  const fgKeep = new Uint8Array(W * fgH);
  const fgQ = new Int32Array(W * fgH);
  let fHead = 0, fTail = 0;

  for (let fy = 0; fy < fgH; fy++) {
    const y = fgStartY + fy;
    const wy = toWorldY(y);
    for (let x = 0; x < W; x++) {
      const idx = (y * W + x) * 4;
      const r = comp[idx], g = comp[idx + 1], b = comp[idx + 2];
      const { h, s, v } = rgbToHsv(r, g, b);
      const fi = fy * W + x;
      if (wy >= 878) {
        fgCand[fi] = 1;
        fgKeep[fi] = 1;
        fgQ[fTail++] = fi;
      } else {
        const isGreenLeaf = h >= 58 && h <= 165 && s >= 0.16;
        const isFlowerPetal = ((h >= 8 && h <= 58 && s >= 0.42 && v >= 0.55) || ((h >= 325 || h <= 14) && s >= 0.34));
        const isDarkOutline = v < 0.34 && wy >= 838;
        if (isGreenLeaf || isFlowerPetal || isDarkOutline) fgCand[fi] = 1;
      }
    }
  }
  const fDirs = [-1, 1, -W, W, -W - 1, -W + 1, W - 1, W + 1];
  while (fHead < fTail) {
    const fi = fgQ[fHead++];
    const fx = fi % W, fy = (fi - fx) / W;
    for (const d of fDirs) {
      const nfi = fi + d;
      if (nfi < 0 || nfi >= W * fgH || fgKeep[nfi] || !fgCand[nfi]) continue;
      const nfx = nfi % W;
      if (Math.abs(nfx - fx) > 1) continue;
      fgKeep[nfi] = 1;
      fgQ[fTail++] = nfi;
    }
  }

  const fgOut = new Uint8Array(W * fgH * 4);
  for (let fy = 0; fy < fgH; fy++) {
    const y = fgStartY + fy;
    const wy = toWorldY(y);
    for (let x = 0; x < W; x++) {
      const fi = fy * W + x;
      const di = fi * 4;
      if (!fgKeep[fi]) continue;
      const idx = (y * W + x) * 4;
      fgOut[di] = comp[idx];
      fgOut[di + 1] = comp[idx + 1];
      fgOut[di + 2] = comp[idx + 2];
      fgOut[di + 3] = clamp((wy >= 878 ? 1.0 : smoothstep(822, 834, wy)) * 255);
    }
  }

  await mkdir(dirname(outPath), { recursive: true });
  const lightPng = encodePNG(W, H, lightOut);
  const geomPng = encodePNG(W, H, geomOut);
  const fgPng = encodePNG(W, fgH, fgOut);
  await Promise.all([
    writeFile(outPath, lightPng),
    writeFile(geomPath, geomPng),
    writeFile(fgPath, fgPng),
  ]);

  if (previewDir) {
    await mkdir(previewDir, { recursive: true });
    // Preview 1: Normal map visualization (R=nx, G=ny, B=nz)
    const normPrev = new Uint8Array(W * H * 4);
    const aoPrev = new Uint8Array(W * H * 4);
    for (let i = 0; i < W * H; i++) {
      const o = i * 4;
      const nx = nxArr[i], ny = nyArr[i];
      const nz = Math.sqrt(Math.max(0.05, 1 - Math.min(0.95, nx * nx + ny * ny)));
      normPrev[o] = clamp((nx * 0.5 + 0.5) * 255);
      normPrev[o + 1] = clamp((ny * 0.5 + 0.5) * 255);
      normPrev[o + 2] = clamp((nz * 0.5 + 0.5) * 255);
      normPrev[o + 3] = 255;

      // Preview 2: Depth + AO visualization
      const h = smoothH[i], ao = smoothAO[i];
      aoPrev[o] = clamp(h * ao * 255);
      aoPrev[o + 1] = clamp(ao * 255);
      aoPrev[o + 2] = clamp((1 - h) * 180 * ao);
      aoPrev[o + 3] = 255;
    }
    await Promise.all([
      writeFile(`${previewDir}/normal-preview.png`, encodePNG(W, H, normPrev)),
      writeFile(`${previewDir}/depth-ao-preview.png`, encodePNG(W, H, aoPrev)),
      writeFile(`${previewDir}/foreground-preview.png`, fgPng),
    ]);
  }

  return {
    width: W,
    height: H,
    lightBytes: lightPng.length,
    geomBytes: geomPng.length,
    fgBytes: fgPng.length,
    fgHeight: fgH,
  };
}

if (import.meta.url === `file://${process.argv[1].replace(/\\/g, '/')}` || process.argv[1]?.endsWith('build-light-masks.mjs')) {
  const previewDir = process.argv[2] || null;
  const info = await generateLightMask({ previewDir });
  console.log(`Generated masks (${info.width}x${info.height}):`);
  console.log(`  scene-light-mask.png: ${info.lightBytes} bytes`);
  console.log(`  scene-geom-mask.png:  ${info.geomBytes} bytes`);
  console.log(`  scene-foreground.png: ${info.fgBytes} bytes (${info.width}x${info.fgHeight})`);
}
