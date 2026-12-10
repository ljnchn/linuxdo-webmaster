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

export async function generateLightMask({
  scenePath = 'public/assets/community-sharing-day-v2.png',
  museumPath = 'public/assets/badge-museum.png',
  outPath = 'public/assets/scene-light-mask.png',
  previewPath = null,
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
    }
  }

  // 1. Sky Mask via top-down BFS flood fill on sky/cloud/distant-haze pixels
  // Also seed known open-air sky pockets visible through the Benefits Pavilion & Library Balcony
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
    // Pure blue/cyan sky & warm sunlit white clouds
    const isBlueSky = h >= 175 && h <= 232 && v >= 0.62 && s <= 0.45 && b >= r - 8;
    const isCloud = v >= 0.78 && s <= 0.22 && (r + g + b) / 3 >= 198;
    // Distant hazy blue-grey city towers & horizon mist (only above y=555)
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

  // Soft 1-pixel dilate/smooth on sky edges to eliminate bright blue sky fringes around rooftops
  const skySmooth = new Float32Array(sky);
  for (let y = 1; y < H - 1; y++) {
    for (let x = 1; x < W - 1; x++) {
      const idx = y * W + x;
      if (sky[idx] === 0 && !isMuseum[idx] && toWorldY(y) < 555) {
        const nMax = Math.max(sky[idx - 1], sky[idx + 1], sky[idx - W], sky[idx + W]);
        if (nMax > 0.5) {
          const o = idx * 4;
          const lum = (comp[o] + comp[o + 1] + comp[o + 2]) / 3;
          // Only feather bright border pixels, never dark roof outlines
          if (lum > 155) skySmooth[idx] = nMax * 0.45;
        }
      }
    }
  }

  // 2. Zone IDs & Curated Emissive Extraction (World coordinates: 2823 x 941)
  // Zone encoding in Alpha:
  // 0: Streetlamps / public outdoor lamps
  // 36: Board (社区公告)
  // 72: Cafe (搞七捻三)
  // 108: Server shack (开发调优)
  // 144: Badge Museum (徽章馆)
  // 180: Benefits Pavilion (福利羊毛)
  // 216: Resources Library (资源荟萃)
  // 250: Sidewalk / ground surface (y >= 725)
  const ZONE = { lamp: 0, board: 36, cafe: 72, server: 108, museum: 144, benefits: 180, resources: 216, ground: 250 };

  const warm = new Float32Array(W * H);
  const tech = new Float32Array(W * H);
  const zone = new Uint8Array(W * H);

  // Assign base zone map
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

  // Helper to paint radial emissive glow in world coordinates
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

  // Helper to extract lit pixels within a world rectangle matching a color predicate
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

  // Warm lamp/window pixel predicate: bright warm yellows/oranges/creams, ignoring dark frames
  const isWarmLit = (r, g, b) => {
    const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
    const warmness = (r - b) / 255;
    if (r < 175 || g < 125 || warmness < 0.14 || lum < 0.56) return 0;
    return Math.min(1, ((lum - 0.50) * 1.9 + (warmness - 0.12) * 1.3));
  };

  // Bright interior window glass (including cream/gold panes)
  const isWindowPane = (r, g, b) => {
    const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
    const warmness = (r - b) / 255;
    if (r < 165 || g < 130 || lum < 0.55 || warmness < 0.08) return 0;
    return Math.min(1, (lum - 0.48) * 2.1);
  };

  // Server rack cyan/blue LEDs
  const isServerLed = (r, g, b) => {
    const { h, s, v } = rgbToHsv(r, g, b);
    if (h >= 175 && h <= 228 && s >= 0.28 && v >= 0.58) return Math.min(1, (v - 0.45) * 2.2);
    // Bright white-cyan LED dots
    if (b >= 175 && g >= 165 && b > r + 15) return Math.min(1, (b - 140) / 115);
    return 0;
  };

  // Computer monitor screens (cool blue-grey / backlit glass)
  const isMonitorGlow = (r, g, b) => {
    const { h, s, v } = rgbToHsv(r, g, b);
    if (h >= 170 && h <= 245 && v >= 0.34 && v <= 0.78 && s >= 0.10) return 0.75;
    if (b >= 115 && g >= 115 && b >= r - 6 && v >= 0.42) return 0.65;
    return 0;
  };

  // === Streetlamps (Zone 0: lamp) ===
  // Left streetlamp head (~x=81, y=462) and right streetlamp head (~x=2174, y=468)
  extractRegion({ x: 56, y: 425, w: 50, h: 68 }, warm, isWarmLit, 1.2, ZONE.lamp);
  addGlow(warm, 81, 462, 16, 22, 1.0, ZONE.lamp);
  extractRegion({ x: 2150, y: 432, w: 48, h: 68 }, warm, isWarmLit, 1.2, ZONE.lamp);
  addGlow(warm, 2174, 468, 16, 22, 1.0, ZONE.lamp);

  // === 社区公告 (Zone 1: board) ===
  // Soft warm spotlight illuminating the notice board from under the tiled eaves
  extractRegion({ x: 225, y: 530, w: 165, h: 112 }, warm, (r, g, b) => isWindowPane(r, g, b) * 0.42, 0.85, ZONE.board);

  // === 搞七捻三 Cafe (Zone 2: cafe) ===
  // Round Linux.do emblem soft backlit rim (strictly clipped to circular emblem)
  extractRegion({ x: 718, y: 345, w: 102, h: 102 }, warm, (r, g, b, wx, wy) => {
    const dx = wx - 769, dy = wy - 396;
    if (dx * dx + dy * dy > 44 * 44) return 0;
    return (r > 195 && g > 145) ? 0.52 : 0;
  }, 0.9, ZONE.cafe);
  // 3 hanging pendant lamps under orange-striped awning
  extractRegion({ x: 610, y: 532, w: 200, h: 52 }, warm, isWarmLit, 1.25, ZONE.cafe);
  addGlow(warm, 643, 567, 16, 13, 0.95, ZONE.cafe);
  addGlow(warm, 706, 567, 16, 13, 0.95, ZONE.cafe);
  addGlow(warm, 770, 567, 16, 13, 0.95, ZONE.cafe);
  // Warm interior counter & pastry display case
  extractRegion({ x: 604, y: 558, w: 306, h: 145 }, warm, isWindowPane, 0.82, ZONE.cafe);

  // === 开发调优 Server Shack (Zone 3: server) ===
  // Server rack blue LEDs on left bay
  extractRegion({ x: 1120, y: 556, w: 68, h: 152 }, tech, isServerLed, 1.35, ZONE.server);
  // Warm workbench & overhead shop light on right bay
  extractRegion({ x: 1192, y: 548, w: 122, h: 140 }, warm, isWindowPane, 0.88, ZONE.server);
  addGlow(warm, 1252, 562, 24, 14, 0.72, ZONE.server);

  // === 徽章馆 Badge Museum (Zone 4: museum) ===
  // Exact regions inside museum rect (1346, 430, 238, 295):
  // Upper left & right arched windows
  extractRegion({ x: 1380, y: 560, w: 42, h: 56 }, warm, isWindowPane, 1.15, ZONE.museum);
  extractRegion({ x: 1510, y: 560, w: 42, h: 56 }, warm, isWindowPane, 1.15, ZONE.museum);
  // Two wall sconces flanking doorway
  addGlow(warm, 1431, 667, 10, 12, 1.0, ZONE.museum);
  addGlow(warm, 1499, 667, 10, 12, 1.0, ZONE.museum);
  // Arched transom + double glass doors
  extractRegion({ x: 1438, y: 638, w: 54, h: 72 }, warm, isWindowPane, 1.05, ZONE.museum);
  // Left & right trophy display showcases
  extractRegion({ x: 1372, y: 644, w: 54, h: 66 }, warm, isWindowPane, 0.95, ZONE.museum);
  extractRegion({ x: 1504, y: 644, w: 54, h: 66 }, warm, isWindowPane, 0.95, ZONE.museum);

  // === 福利羊毛 Benefits Pavilion (Zone 5: benefits) ===
  // Top cupola lantern
  extractRegion({ x: 1852, y: 315, w: 72, h: 54 }, warm, isWarmLit, 1.05, ZONE.benefits);
  // Fairy light garland bulbs under canopy (exact bulbs, avoiding open sky behind pavilion)
  for (const [fx, fy] of [
    [1688,529],[1712,533],[1741,525],[1767,521],
    [1842,519],[1872,530],[1901,533],[1926,527],[1949,518],
    [2018,520],[2045,530],[2072,526],
  ]) {
    addGlow(warm, fx, fy, 9, 9, 0.98, ZONE.benefits);
  }
  // Warm interior stalls & prize wheel soft glow (strictly below horizon line y=572)
  extractRegion({ x: 1756, y: 572, w: 326, h: 140 }, warm, (r, g, b) => isWindowPane(r, g, b) * 0.55, 0.72, ZONE.benefits);

  // === 资源荟萃 Resources Library (Zone 6: resources) ===
  // Upper-left balcony 2 pendant lamps
  addGlow(warm, 2328, 386, 15, 12, 1.0, ZONE.resources);
  addGlow(warm, 2418, 386, 15, 12, 1.0, ZONE.resources);
  // Upper-right big arched window (clipped strictly to arch interior so stone trim stays unlit)
  extractRegion({ x: 2600, y: 322, w: 112, h: 146 }, warm, (r, g, b, wx, wy) => {
    const cx = 2656, archY = 382;
    if (wy < archY) {
      const dx = (wx - cx) / 50, dy = (wy - archY) / 56;
      if (dx * dx + dy * dy > 1) return 0;
    } else if (wx < 2606 || wx > 2706) {
      return 0;
    }
    return isWindowPane(r, g, b);
  }, 1.15, ZONE.resources);
  // Lower-left computer desk: overhead warm lamp + 2 cool glowing monitors
  addGlow(warm, 2360, 588, 22, 12, 0.88, ZONE.resources);
  extractRegion({ x: 2295, y: 615, w: 105, h: 55 }, tech, isMonitorGlow, 1.35, ZONE.resources);
  // Lower-center arched glass doorway
  extractRegion({ x: 2436, y: 562, w: 96, h: 158 }, warm, (r, g, b, wx, wy) => {
    const cx = 2484, archY = 608;
    if (wy < archY) {
      const dx = (wx - cx) / 44, dy = (wy - archY) / 42;
      if (dx * dx + dy * dy > 1) return 0;
    }
    return isWindowPane(r, g, b);
  }, 1.05, ZONE.resources);
  // Lower-right wide bookshelf windows
  extractRegion({ x: 2566, y: 554, w: 206, h: 162 }, warm, isWindowPane, 1.05, ZONE.resources);

  // Pack RGBA mask PNG
  const out = new Uint8Array(W * H * 4);
  for (let i = 0; i < W * H; i++) {
    out[i * 4] = clamp(skySmooth[i] * 255);
    out[i * 4 + 1] = clamp(warm[i] * 255);
    out[i * 4 + 2] = clamp(tech[i] * 255);
    out[i * 4 + 3] = zone[i];
  }

  await mkdir(dirname(outPath), { recursive: true });
  const png = encodePNG(W, H, out);
  await writeFile(outPath, png);

  if (previewPath) {
    // Generate visual debug preview: darkened scene with blue sky overlay, bright amber warm glow, bright cyan tech glow
    const prev = new Uint8Array(W * H * 4);
    for (let i = 0; i < W * H; i++) {
      const o = i * 4;
      const sk = skySmooth[i], wm = warm[i], tc = tech[i];
      let r = comp[o] * 0.28, g = comp[o + 1] * 0.30, b = comp[o + 2] * 0.42;
      r = r * (1 - sk) + 18 * sk;
      g = g * (1 - sk) + 34 * sk;
      b = b * (1 - sk) + 86 * sk;
      r += wm * 245 + tc * 20;
      g += wm * 175 + tc * 210;
      b += wm * 65 + tc * 255;
      prev[o] = clamp(r); prev[o + 1] = clamp(g); prev[o + 2] = clamp(b); prev[o + 3] = 255;
    }
    await mkdir(dirname(previewPath), { recursive: true });
    await writeFile(previewPath, encodePNG(W, H, prev));
  }

  return { width: W, height: H, bytes: png.length };
}

if (import.meta.url === `file://${process.argv[1].replace(/\\/g, '/')}` || process.argv[1]?.endsWith('build-light-masks.mjs')) {
  const preview = process.argv[2] || null;
  const info = await generateLightMask({ previewPath: preview });
  console.log(`Generated public/assets/scene-light-mask.png (${info.width}x${info.height}, ${info.bytes} bytes)`);
}
