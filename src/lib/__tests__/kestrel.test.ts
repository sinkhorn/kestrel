import { describe, expect, it } from 'vitest';
import { readExif } from '../exif';
import { fmtBytes, fmtDuration, linkById, transferSeconds } from '../link';
import { screenPixels } from '../screen';
import { basicColor, colorMatch, fallbackDispatch, isCandidate, type NanoLook, type Subject } from '../search';

/** A 160x120 "meadow" with one small red figure in tile F4 of an 8x6 grid. */
function meadow(withFigure: boolean) {
  const w = 160, h = 120;
  const d = new Uint8ClampedArray(w * h * 4);
  let s = 3;
  const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  for (let i = 0; i < w * h; i++) {
    d[i * 4] = 70 + rnd() * 30;
    d[i * 4 + 1] = 110 + rnd() * 30;
    d[i * 4 + 2] = 50 + rnd() * 20;
    d[i * 4 + 3] = 255;
  }
  if (withFigure) {
    // tile F4 = col 5, row 3 -> x 100..120, y 60..80
    for (let y = 68; y < 72; y++) for (let x = 108; x < 111; x++) {
      const i = y * w + x;
      d[i * 4] = 200; d[i * 4 + 1] = 40; d[i * 4 + 2] = 40;
    }
  }
  return { d, w, h };
}

const subject: Subject = {
  name: 'x', age: '', profile: 'hiker', gear: '', lastSeen: '', notes: '',
  garments: [{ item: 'top', color: 'red', hex: '#c8302e' }, { item: 'trousers', color: 'dark blue', hex: '#2a3550' }],
};

describe('pixel screen', () => {
  it('ranks the tile with a small red figure first', () => {
    const { d, w, h } = meadow(true);
    const r = screenPixels(d, w, h, 4000, 3000, 8, 6, ['#c8302e']);
    const top = r.tiles.find((t) => t.rank === 1)!;
    expect(top.label).toBe('F4');
    expect(r.tiles).toHaveLength(48);
    expect(top.x).toBe(2500);
    expect(top.w).toBe(500);
  });
  it('subject colour raises the matching tile', () => {
    const { d, w, h } = meadow(true);
    const plain = screenPixels(d, w, h, 160, 120, 8, 6, []).tiles.find((t) => t.label === 'F4')!;
    const tuned = screenPixels(d, w, h, 160, 120, 8, 6, ['#c8302e']).tiles.find((t) => t.label === 'F4')!;
    expect(tuned.affinity).toBeGreaterThan(0.5);
    expect(tuned.score).toBeGreaterThan(plain.score);
  });
});

describe('colour match is done in code, not by the model', () => {
  it('maps free-text colours to the basic palette', () => {
    expect(basicColor('dark blue')).toBe('blue');
    expect(basicColor('Navy')).toBe('blue');
    expect(basicColor('maroon')).toBe('red');
    expect(basicColor('chartreuse-ish')).toBeNull();
  });
  it('scores the fraction of the subject colours seen', () => {
    expect(colorMatch(['red', 'blue'], subject)).toBe(1);
    expect(colorMatch(['red', 'grey'], subject)).toBe(0.5);
    expect(colorMatch(['green'], subject)).toBe(0);
  });
});

describe('candidate gate', () => {
  const tile = { i: 0, col: 0, row: 0, x: 0, y: 0, w: 1, h: 1, rx: 0, affinity: 0, score: 0, rank: 1, label: 'A1' };
  const look = (o: Partial<NanoLook>): NanoLook => ({ person: false, confidence: 0, signs: [], colors: [], where: '', match: 0, note: '', ...o });
  it('needs a confident person, or a confident human-made object', () => {
    expect(isCandidate(look({ person: true, confidence: 0.9 }), tile, 0.6)).toBe(true);
    expect(isCandidate(look({ person: true, confidence: 0.4 }), tile, 0.6)).toBe(false);
    expect(isCandidate(look({ signs: ['backpack'], confidence: 0.8 }), tile, 0.6)).toBe(true);
    expect(isCandidate(look({ signs: ['rock', 'shadow'], confidence: 0.9 }), tile, 0.6)).toBe(false);
  });
});

describe('uplink maths', () => {
  it('times bytes on a 2.4 kbps satellite link', () => {
    const iridium = linkById('iridium');
    expect(transferSeconds(9000, iridium)).toBe(30);
    expect(fmtDuration(transferSeconds(15 * 1024 * 1024, iridium))).toBe('14.6 h');
    expect(transferSeconds(1, linkById('none'))).toBe(Infinity);
    expect(fmtBytes(1536)).toBe('1.5 KB');
  });
  it('dispatch fallback fits a satellite message', () => {
    const t = fallbackDispatch({ id: 'F07-C4', where: '43.71234,16.98765', posture: 'lying', desc: 'person in red top beside a pine, not moving, light day-pack', time: '08:39' });
    expect(t.length).toBeLessThanOrEqual(160);
    expect(t.startsWith('KESTREL F07-C4')).toBe(true);
  });
});

describe('EXIF', () => {
  it('reads GPS from a minimal JPEG APP1 block', () => {
    // Little-endian TIFF: IFD0 with a GPS pointer; GPS IFD with N 43°30'0", E 16°15'0", alt 50 m.
    const b: number[] = [];
    const u16 = (v: number) => b.push(v & 255, v >> 8);
    const u32 = (v: number) => b.push(v & 255, (v >> 8) & 255, (v >> 16) & 255, v >>> 24);
    b.push(0x49, 0x49); u16(42); u32(8); // header, IFD0 at 8
    u16(1); u16(0x8825); u16(4); u32(1); u32(26); u32(0); // IFD0: GPS pointer -> 26
    u16(5); // GPS IFD at 26, 5 entries
    const dataAt = 26 + 2 + 5 * 12 + 4; // after entries + next-IFD
    u16(1); u16(2); u32(2); b.push(78, 0, 0, 0); // GPSLatitudeRef 'N'
    u16(2); u16(5); u32(3); u32(dataAt); // GPSLatitude -> 3 rationals
    u16(3); u16(2); u32(2); b.push(69, 0, 0, 0); // GPSLongitudeRef 'E'
    u16(4); u16(5); u32(3); u32(dataAt + 24);
    u16(6); u16(5); u32(1); u32(dataAt + 48); // altitude
    u32(0);
    for (const [n, d] of [[43, 1], [30, 1], [0, 1], [16, 1], [15, 1], [0, 1], [50, 1]]) { u32(n); u32(d); }
    const app1 = [0x45, 0x78, 0x69, 0x66, 0, 0, ...b];
    const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe1, (app1.length + 2) >> 8, (app1.length + 2) & 255, ...app1, 0xff, 0xd9]);
    const m = readExif(jpeg.buffer);
    expect(m.lat).toBeCloseTo(43.5, 5);
    expect(m.lon).toBeCloseTo(16.25, 5);
    expect(m.alt).toBe(50);
  });
});

describe('model cache', () => {
  it('gives the second look its own model (schemas differ)', async () => {
    const { NANO_SCHEMA } = await import('../search');
    expect(JSON.stringify(NANO_SCHEMA)).not.toContain('"thing"');
  });
});
