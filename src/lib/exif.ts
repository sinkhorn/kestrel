/**
 * Minimal EXIF reader for drone JPEGs: GPS position, altitude and capture time.
 * (DJI and most survey drones write these; Kestrel uses them to place each
 * frame and to turn a tile into a ground coordinate.)
 */
export interface PhotoMeta {
  lat?: number;
  lon?: number;
  alt?: number;
  takenAt?: string;
}

export function readExif(buf: ArrayBuffer): PhotoMeta {
  const v = new DataView(buf);
  if (v.byteLength < 4 || v.getUint16(0) !== 0xffd8) return {};
  let off = 2;
  while (off + 4 < v.byteLength) {
    const marker = v.getUint16(off);
    const len = v.getUint16(off + 2);
    if (marker === 0xffe1 && v.getUint32(off + 4) === 0x45786966) return parseTiff(v, off + 10);
    if ((marker & 0xff00) !== 0xff00 || marker === 0xffda) break;
    off += 2 + len;
  }
  return {};
}

function parseTiff(v: DataView, t: number): PhotoMeta {
  try {
    const le = v.getUint16(t) === 0x4949;
    const u16 = (o: number) => v.getUint16(t + o, le);
    const u32 = (o: number) => v.getUint32(t + o, le);
    const entries = (ifd: number) => {
      const n = u16(ifd);
      const out = new Map<number, { type: number; count: number; valOff: number }>();
      for (let i = 0; i < n; i++) {
        const e = ifd + 2 + i * 12;
        out.set(u16(e), { type: u16(e + 2), count: u32(e + 4), valOff: e + 8 });
      }
      return out;
    };
    const rational = (o: number) => u32(o) / (u32(o + 4) || 1);
    const ascii = (e: { count: number; valOff: number }) => {
      const o = e.count > 4 ? u32(e.valOff) : e.valOff;
      let s = '';
      for (let i = 0; i < e.count - 1; i++) s += String.fromCharCode(v.getUint8(t + o + i));
      return s;
    };
    const ifd0 = entries(u32(4));
    const meta: PhotoMeta = {};
    const exifPtr = ifd0.get(0x8769);
    if (exifPtr) {
      const ex = entries(u32(exifPtr.valOff));
      const dt = ex.get(0x9003) ?? ifd0.get(0x0132);
      if (dt) meta.takenAt = ascii(dt);
    } else if (ifd0.get(0x0132)) meta.takenAt = ascii(ifd0.get(0x0132)!);
    const gpsPtr = ifd0.get(0x8825);
    if (gpsPtr) {
      const g = entries(u32(gpsPtr.valOff));
      const dms = (tag: number) => {
        const e = g.get(tag);
        if (!e || e.count < 3) return undefined;
        const o = u32(e.valOff);
        return rational(o) + rational(o + 8) / 60 + rational(o + 16) / 3600;
      };
      const ref = (tag: number) => {
        const e = g.get(tag);
        return e ? String.fromCharCode(v.getUint8(e.valOff + t)) : '';
      };
      const lat = dms(2), lon = dms(4);
      if (lat !== undefined && lon !== undefined && (lat !== 0 || lon !== 0)) {
        meta.lat = ref(1) === 'S' ? -lat : lat;
        meta.lon = ref(3) === 'W' ? -lon : lon;
      }
      const alt = g.get(6);
      if (alt) meta.alt = rational(u32(alt.valOff));
    }
    return meta;
  } catch {
    return {};
  }
}

/** Offset a lat/lon by metres east/north (flat-earth approximation, fine at tile scale). */
export function offsetLatLon(lat: number, lon: number, east: number, north: number): [number, number] {
  const dLat = north / 111_320;
  const dLon = east / (111_320 * Math.cos((lat * Math.PI) / 180));
  return [lat + dLat, lon + dLon];
}
