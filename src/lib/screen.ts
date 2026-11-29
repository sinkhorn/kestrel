/**
 * Stage 1, the pixel screen. Free, instant, deterministic, runs on every tile.
 *
 * Two signals per pixel, computed on a ~1000 px wide copy of the photo:
 *  - RX anomaly (Reed–Xiaoli): Mahalanobis distance of the pixel colour from the
 *    photo's own background statistics. Small man-made colours on natural ground
 *    stand out. The standard first pass in aerial search imagery.
 *  - Subject affinity: closeness (CIE Lab) to the clothing / gear colours on the
 *    missing-person report, so "red jacket" ranks red blobs first.
 * A tile's score is the mean of its strongest pixels, so a 40-pixel figure in a
 * 300-pixel tile still counts.
 */
export interface Tile {
  /** index in row-major order */
  i: number;
  col: number;
  row: number;
  /** full-resolution pixel rectangle */
  x: number;
  y: number;
  w: number;
  h: number;
  rx: number;
  affinity: number;
  score: number;
  /** 1 = most suspicious tile in this photo */
  rank: number;
  /** grid label like "C4" */
  label: string;
}

export interface ScreenResult {
  tiles: Tile[];
  /** downscaled anomaly heat, 0..1, for the overlay */
  heat: Float32Array;
  heatW: number;
  heatH: number;
  ms: number;
}

const SRGB = (c: number) => {
  c /= 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
};
const LUT = Float32Array.from({ length: 256 }, (_, i) => SRGB(i));
const fLab = (t: number) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);

export function rgbToLab(r: number, g: number, b: number): [number, number, number] {
  const R = LUT[r], G = LUT[g], B = LUT[b];
  const X = (R * 0.4124 + G * 0.3576 + B * 0.1805) / 0.95047;
  const Y = R * 0.2126 + G * 0.7152 + B * 0.0722;
  const Z = (R * 0.0193 + G * 0.1192 + B * 0.9505) / 1.08883;
  const fx = fLab(X), fy = fLab(Y), fz = fLab(Z);
  return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
}

export function hexToRgb(hex: string): [number, number, number] {
  const h = hex.replace('#', '');
  const v = parseInt(h.length === 3 ? h.split('').map((c) => c + c).join('') : h, 16);
  return [(v >> 16) & 255, (v >> 8) & 255, v & 255];
}

const COLS = 'ABCDEFGHIJKLMNOP';
export const tileLabel = (col: number, row: number) => `${COLS[col]}${row + 1}`;

/** Mean of the k largest values (k small) without sorting everything. */
function topMean(vals: Float32Array, k: number): number {
  const top = new Float32Array(k).fill(-Infinity);
  for (let i = 0; i < vals.length; i++) {
    const v = vals[i];
    if (v > top[k - 1]) {
      let j = k - 1;
      while (j > 0 && top[j - 1] < v) {
        top[j] = top[j - 1];
        j--;
      }
      top[j] = v;
    }
  }
  let s = 0, n = 0;
  for (const v of top) if (v > -Infinity) { s += v; n++; }
  return n ? s / n : 0;
}

/** Pure function over RGBA pixels, so it is unit-testable without a canvas. */
export function screenPixels(
  data: Uint8ClampedArray,
  w: number,
  h: number,
  fullW: number,
  fullH: number,
  cols: number,
  rows: number,
  subjectHex: string[],
  affinityWeight = 1.2,
): Omit<ScreenResult, 'ms'> {
  const n = w * h;
  // Background statistics (mean + covariance of RGB).
  let m0 = 0, m1 = 0, m2 = 0;
  for (let p = 0; p < n; p++) {
    m0 += data[p * 4]; m1 += data[p * 4 + 1]; m2 += data[p * 4 + 2];
  }
  m0 /= n; m1 /= n; m2 /= n;
  let c00 = 0, c01 = 0, c02 = 0, c11 = 0, c12 = 0, c22 = 0;
  for (let p = 0; p < n; p++) {
    const a = data[p * 4] - m0, b = data[p * 4 + 1] - m1, c = data[p * 4 + 2] - m2;
    c00 += a * a; c01 += a * b; c02 += a * c; c11 += b * b; c12 += b * c; c22 += c * c;
  }
  const k = 1 / Math.max(1, n - 1);
  c00 = c00 * k + 1; c11 = c11 * k + 1; c22 = c22 * k + 1; c01 *= k; c02 *= k; c12 *= k;
  // Inverse of the symmetric 3x3 covariance.
  const det = c00 * (c11 * c22 - c12 * c12) - c01 * (c01 * c22 - c12 * c02) + c02 * (c01 * c12 - c11 * c02);
  const i00 = (c11 * c22 - c12 * c12) / det, i01 = (c02 * c12 - c01 * c22) / det, i02 = (c01 * c12 - c02 * c11) / det;
  const i11 = (c00 * c22 - c02 * c02) / det, i12 = (c01 * c02 - c00 * c12) / det, i22 = (c00 * c11 - c01 * c01) / det;

  const subj = subjectHex.map((hx) => rgbToLab(...hexToRgb(hx)));
  const rx = new Float32Array(n);
  const aff = new Float32Array(n);
  let rxMax = 0;
  for (let p = 0; p < n; p++) {
    const r = data[p * 4], g = data[p * 4 + 1], b = data[p * 4 + 2];
    const a = r - m0, bb = g - m1, c = b - m2;
    const d = a * (i00 * a + i01 * bb + i02 * c) + bb * (i01 * a + i11 * bb + i12 * c) + c * (i02 * a + i12 * bb + i22 * c);
    rx[p] = d;
    if (d > rxMax) rxMax = d;
    if (subj.length) {
      const [L, A, B] = rgbToLab(r, g, b);
      let best = Infinity;
      for (const s of subj) {
        // Weight chroma over lightness: shadows change L far more than hue.
        const dd = 0.35 * (L - s[0]) ** 2 + (A - s[1]) ** 2 + (B - s[2]) ** 2;
        if (dd < best) best = dd;
      }
      aff[p] = Math.exp(-best / (2 * 18 * 18));
    }
  }

  // Normalise RX by a robust high percentile of the whole photo.
  const sample = Float32Array.from({ length: Math.min(n, 20000) }, (_, i) => rx[Math.floor((i * n) / Math.min(n, 20000))]).sort();
  const p999 = Math.max(1e-6, sample[Math.floor(sample.length * 0.999)] || rxMax);

  const tiles: Tile[] = [];
  const tw = w / cols, th = h / rows;
  const fw = fullW / cols, fh = fullH / rows;
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      const x0 = Math.floor(col * tw), x1 = Math.floor((col + 1) * tw), y0 = Math.floor(row * th), y1 = Math.floor((row + 1) * th);
      const cnt = (x1 - x0) * (y1 - y0);
      const bufR = new Float32Array(cnt), bufA = new Float32Array(cnt);
      let q = 0;
      for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { bufR[q] = rx[y * w + x]; bufA[q] = aff[y * w + x]; q++; }
      const kk = Math.max(8, Math.round(cnt * 0.0013));
      const rxS = Math.min(3, topMean(bufR, kk) / p999);
      const afS = subj.length ? topMean(bufA, kk) : 0;
      tiles.push({
        i: row * cols + col, col, row,
        x: Math.round(col * fw), y: Math.round(row * fh), w: Math.round(fw), h: Math.round(fh),
        rx: rxS, affinity: afS, score: rxS + affinityWeight * afS, rank: 0, label: tileLabel(col, row),
      });
    }
  }
  [...tiles].sort((a, b) => b.score - a.score).forEach((t, r) => (t.rank = r + 1));

  const heat = new Float32Array(n);
  for (let p = 0; p < n; p++) heat[p] = Math.min(1, rx[p] / p999 / 1.5);
  return { tiles, heat, heatW: w, heatH: h };
}

/** Screen a decoded photo. ~10–40 ms per photo. */
export function screenPhoto(img: ImageBitmap, cols: number, rows: number, subjectHex: string[]): ScreenResult {
  const t0 = performance.now();
  const scale = Math.min(1, 1000 / img.width);
  const w = Math.round(img.width * scale), h = Math.round(img.height * scale);
  const cv = new OffscreenCanvas(w, h);
  const ctx = cv.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(img, 0, 0, w, h);
  const { data } = ctx.getImageData(0, 0, w, h);
  const r = screenPixels(data, w, h, img.width, img.height, cols, rows, subjectHex);
  return { ...r, ms: Math.round(performance.now() - t0) };
}
