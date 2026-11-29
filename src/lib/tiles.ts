import type { Tile } from './screen';

export interface Crop {
  blob: Blob;
  base64: string;
  bytes: number;
  w: number;
  h: number;
}

async function blobToBase64(b: Blob): Promise<string> {
  const buf = new Uint8Array(await b.arrayBuffer());
  let s = '';
  for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode(...buf.subarray(i, i + 0x8000));
  return btoa(s);
}

/**
 * Cut a tile out of the full-resolution photo and encode it as JPEG.
 * `maxPx` caps the longest side (Nano gets the tile near native resolution;
 * the cloud gets a small, cheap version sized for the uplink).
 */
export async function cropTile(img: ImageBitmap, t: Pick<Tile, 'x' | 'y' | 'w' | 'h'>, maxPx: number, quality: number, pad = 0): Promise<Crop> {
  const x = Math.max(0, t.x - pad), y = Math.max(0, t.y - pad);
  const w = Math.min(img.width - x, t.w + 2 * pad), h = Math.min(img.height - y, t.h + 2 * pad);
  const s = Math.min(1, maxPx / Math.max(w, h));
  const ow = Math.round(w * s), oh = Math.round(h * s);
  const cv = new OffscreenCanvas(ow, oh);
  const ctx = cv.getContext('2d')!;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, x, y, w, h, 0, 0, ow, oh);
  const blob = await cv.convertToBlob({ type: 'image/jpeg', quality });
  return { blob, base64: await blobToBase64(blob), bytes: blob.size, w: ow, h: oh };
}
