import type { KestrelConfig } from './firebase';
import { readExif, type PhotoMeta } from './exif';
import { screenPhoto, type Tile } from './screen';
import { cropTile } from './tiles';
import { confirmCrop, inspectTile, isCandidate, priority, secondLook, type CloudVerdict, type NanoLook, type SecondLook, type Subject } from './search';

export type PhotoStatus = 'queued' | 'screened' | 'inspecting' | 'done';

export interface Photo {
  id: string;
  name: string;
  url: string;
  /** small JPEG for the sector map (full-size photos compete with Nano for the GPU) */
  thumbUrl: string;
  bytes: number;
  w: number;
  h: number;
  meta: PhotoMeta;
  status: PhotoStatus;
  tiles?: Tile[];
  screenMs?: number;
  heatUrl?: string;
  /** ground-truth boxes (demo/benchmark photos only) */
  truth?: number[][];
}

export interface Inspection {
  key: string;
  photoId: string;
  tile: Tile;
  look: NanoLook;
  ms: number;
  where: 'in_cloud' | 'on_device';
  second?: SecondLook;
}

export type CandState = 'new' | 'dismissed' | 'sending' | 'confirmed' | 'rejected' | 'found';

export interface Candidate {
  id: string;
  photoId: string;
  tile: Tile;
  look: NanoLook;
  prio: number;
  thumbUrl: string;
  state: CandState;
  cloud?: CloudVerdict;
  cloudBytes?: number;
  cloudMs?: number;
  fusion?: { priority: number; why: string };
  second?: SecondLook;
  foundAt?: number;
}

export interface LogLine {
  at: number;
  src: 'PIX' | 'NANO' | 'CLOUD' | 'LINK' | 'CMD' | 'OPS';
  text: string;
  tone?: 'hot' | 'ok' | 'warn';
}

export interface Stats {
  tilesTotal: number;
  tilesKept: number;
  nanoDone: number;
  nanoMs: number;
  candidates: number;
  /** candidates Nano's second look rejected */
  secondRejected: number;
  startedAt?: number;
  firstCandidateAt?: number;
  finishedAt?: number;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * The mission engine: screens every photo, then lets Gemini Nano work through
 * the most suspicious tiles of the whole mission first (a global queue), so the
 * likeliest finds surface minutes earlier than a photo-by-photo sweep.
 */
export class Mission {
  photos: Photo[] = [];
  inspections = new Map<string, Inspection>();
  candidates: Candidate[] = [];
  log: LogLine[] = [];
  stats: Stats = { tilesTotal: 0, tilesKept: 0, nanoDone: 0, nanoMs: 0, candidates: 0, secondRejected: 0 };
  running = false;
  paused = false;
  /** photo whose tile Gemini Nano is looking at right now */
  current: string | null = null;
  version = 0;
  private blobs = new Map<string, Blob>();
  private bitmaps = new Map<string, ImageBitmap>();
  private listeners = new Set<() => void>();
  private stopFlag = false;

  cfg: KestrelConfig;
  subject: Subject;

  constructor(cfg: KestrelConfig, subject: Subject) {
    this.cfg = cfg;
    this.subject = subject;
  }

  subscribe = (l: () => void) => {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  };
  getVersion = () => this.version;
  emit() {
    this.version++;
    this.listeners.forEach((l) => l());
  }
  say(src: LogLine['src'], text: string, tone?: LogLine['tone']) {
    this.log = [...this.log.slice(-300), { at: Date.now(), src, text, tone }];
    this.emit();
  }

  async addPhotos(items: Array<{ name: string; blob: Blob; truth?: number[][] }>) {
    for (const it of items) {
      const id = `F${String(this.photos.length + 1).padStart(2, '0')}`;
      const buf = await it.blob.arrayBuffer();
      const meta = readExif(buf);
      const bmp = await createImageBitmap(it.blob);
      const tw = 480, th = Math.round((bmp.height / bmp.width) * tw);
      const cv = new OffscreenCanvas(tw, th);
      cv.getContext('2d')!.drawImage(bmp, 0, 0, tw, th);
      const thumb = await cv.convertToBlob({ type: 'image/jpeg', quality: 0.8 });
      this.blobs.set(id, it.blob);
      this.photos.push({ id, name: it.name, url: URL.createObjectURL(it.blob), thumbUrl: URL.createObjectURL(thumb), bytes: it.blob.size, w: bmp.width, h: bmp.height, meta, status: 'queued', truth: it.truth });
      bmp.close();
    }
    this.emit();
  }

  private async bitmap(id: string): Promise<ImageBitmap> {
    const hit = this.bitmaps.get(id);
    if (hit) return hit;
    const bmp = await createImageBitmap(this.blobs.get(id)!);
    this.bitmaps.set(id, bmp);
    while (this.bitmaps.size > 3) {
      const [k, v] = this.bitmaps.entries().next().value as [string, ImageBitmap];
      v.close();
      this.bitmaps.delete(k);
    }
    return bmp;
  }

  rawBytes = () => this.photos.reduce((a, p) => a + p.bytes, 0);

  /** Stage 1 for every photo. */
  async screenAll() {
    const hex = this.subject.garments.map((g) => g.hex);
    let total = 0;
    let ms = 0;
    for (const p of this.photos) {
      const bmp = await this.bitmap(p.id);
      const r = screenPhoto(bmp, this.cfg.cols, this.cfg.rows, hex);
      p.tiles = r.tiles;
      p.screenMs = r.ms;
      p.heatUrl = heatToUrl(r.heat, r.heatW, r.heatH);
      p.status = 'screened';
      total += r.tiles.length;
      ms += r.ms;
      this.stats.tilesTotal = total;
      this.stats.tilesKept += Math.min(this.cfg.screenKeep, r.tiles.length);
      this.emit();
      await sleep(0);
    }
    this.say('PIX', `Pixel screen: ${total} tiles in ${ms} ms. Passing the top ${this.cfg.screenKeep} of each frame (${this.stats.tilesKept}) to Gemini Nano.`);
  }

  /** The global queue: every kept tile of every photo, most suspicious first. */
  queue(): Array<{ p: Photo; t: Tile }> {
    const q: Array<{ p: Photo; t: Tile }> = [];
    for (const p of this.photos) for (const t of p.tiles ?? []) if (t.rank <= this.cfg.screenKeep && !this.inspections.has(`${p.id}-${t.label}`)) q.push({ p, t });
    return q.sort((a, b) => b.t.score - a.t.score);
  }

  stop() {
    this.stopFlag = true;
  }

  /**
   * Stage 2. `onDevice=false` means this browser has no Gemini Nano: then only
   * `cloudTileBudget` tiles are inspected in the cloud, each one metered.
   */
  async sweep(onDevice: boolean, cloudTileBudget = 0, canSpend: () => boolean = () => true) {
    if (this.running) return;
    this.running = true;
    this.stopFlag = false;
    this.stats.startedAt ??= Date.now();
    if (!this.photos.some((p) => p.tiles)) await this.screenAll();
    this.say('OPS', onDevice ? 'Sweep started. Gemini Nano is inspecting on this laptop; nothing leaves it.' : `No on-device model here. Inspecting only the ${cloudTileBudget} most suspicious tiles in the cloud (metered).`, onDevice ? undefined : 'warn');
    let budget = onDevice ? Infinity : cloudTileBudget;
    try {
      while (!this.stopFlag && budget > 0) {
        if (!onDevice && !canSpend()) {
          this.say('LINK', 'Uplink budget spent: cloud inspection stops here. Raise the budget or use a browser with Gemini Nano.', 'warn');
          break;
        }
        while (this.paused && !this.stopFlag) await sleep(200);
        const next = this.queue()[0];
        if (!next) break;
        const { p, t } = next;
        p.status = 'inspecting';
        this.current = p.id;
        this.emit();
        const key = `${p.id}-${t.label}`;
        const bmp = await this.bitmap(p.id);
        const crop = onDevice ? await cropTile(bmp, t, 512, 0.9, Math.round(t.w * 0.06)) : await cropTile(bmp, t, this.cfg.cropPx, this.cfg.cropQuality);
        let look: NanoLook;
        let ms = 0;
        let where: 'in_cloud' | 'on_device' = 'on_device';
        try {
          // Chrome's on-device model occasionally throws a transient UnknownError: retry once.
          const r = await inspectTile(this.cfg, this.subject, crop, key, onDevice).catch(async (e) => {
            if (!onDevice) throw e;
            await sleep(1200);
            return inspectTile(this.cfg, this.subject, crop, key, onDevice);
          });
          look = r.look;
          ms = r.run.ms;
          where = r.run.where;
        } catch (e) {
          this.say(onDevice ? 'NANO' : 'CLOUD', `${key}: inspection failed (${(e instanceof Error ? e.message : String(e)).slice(0, 80)})`, 'warn');
          look = { person: false, confidence: 0, signs: [], colors: [], where: '', match: 0, note: 'inspection failed' };
          if (!onDevice) budget = 0;
        }
        budget--;
        const ins: Inspection = { key, photoId: p.id, tile: t, look, ms, where };
        this.inspections.set(key, ins);
        this.stats.nanoDone++;
        this.stats.nanoMs += ms;
        let keep = isCandidate(look, t, this.cfg.nanoMinConf);
        if (keep && onDevice && this.cfg.secondLook) {
          try {
            const s2 = await secondLook(this.cfg, crop, key);
            ins.second = s2.look;
            this.stats.nanoMs += s2.run.ms;
            if (s2.look.thing !== 'person' && !(s2.look.thing === 'litter or object' && look.signs.length)) {
              keep = false;
              this.stats.secondRejected++;
              this.say('NANO', `${key}: second look says ${s2.look.thing}, not a person. Dropped.`);
            }
          } catch {
            /* keep the candidate if the second look fails */
          }
        }
        if (keep) {
          const thumb = await cropTile(bmp, t, 420, 0.9, Math.round(t.w * 0.06));
          const c: Candidate = { id: key, photoId: p.id, tile: t, look, second: ins.second, prio: priority(look, t), thumbUrl: URL.createObjectURL(thumb.blob), state: 'new' };
          this.candidates = [...this.candidates, c].sort((a, b) => b.prio - a.prio);
          this.stats.candidates = this.candidates.length;
          this.stats.firstCandidateAt ??= Date.now();
          this.say(where === 'on_device' ? 'NANO' : 'CLOUD', `${key}: ${look.note || look.signs.join(', ')} (conf ${look.confidence.toFixed(2)}, match ${Math.max(look.match, t.affinity).toFixed(2)})`, 'hot');
        }
        if (!this.queue().some((x) => x.p.id === p.id)) p.status = 'done';
        this.emit();
      }
    } finally {
      this.running = false;
      this.current = null;
      if (!this.queue().length) {
        this.stats.finishedAt = Date.now();
        for (const p of this.photos) if (p.tiles) p.status = 'done';
        this.say('OPS', `Sweep complete: ${this.stats.nanoDone} tiles inspected, ${this.candidates.length} candidates for review.`, 'ok');
      } else this.emit();
    }
  }

  /** Stage 3: spend uplink bytes on one candidate. */
  async confirm(id: string) {
    const c = this.candidates.find((x) => x.id === id);
    if (!c) return;
    c.state = 'sending';
    this.emit();
    try {
      const bmp = await this.bitmap(c.photoId);
      const crop = await cropTile(bmp, c.tile, this.cfg.cropPx, this.cfg.cropQuality);
      this.say('LINK', `Uplinking ${c.id}: ${(crop.bytes / 1024).toFixed(1)} KB crop to Gemini in the cloud.`);
      const { verdict, run } = await confirmCrop(this.cfg, this.subject, crop, c.id, c.look.note);
      c.cloud = verdict;
      c.cloudBytes = run.bytesUp;
      c.cloudMs = run.ms;
      c.state = verdict.person && verdict.confidence >= 0.5 ? 'confirmed' : 'rejected';
      this.say('CLOUD', `${c.id}: ${verdict.person ? `person, ${verdict.posture}` : 'no person'} (${verdict.confidence.toFixed(2)}), matches subject: ${verdict.matches}. ${verdict.description}`, c.state === 'confirmed' ? 'hot' : undefined);
    } catch (e) {
      c.state = 'new';
      this.say('CLOUD', `${c.id}: cloud check failed (${(e instanceof Error ? e.message : String(e)).slice(0, 90)})`, 'warn');
    }
    this.emit();
  }

  setState(id: string, s: CandState) {
    const c = this.candidates.find((x) => x.id === id);
    if (!c) return;
    c.state = s;
    if (s === 'found') c.foundAt = Date.now();
    this.say('OPS', `${id} marked ${s.toUpperCase()} by operator.`, s === 'found' ? 'hot' : undefined);
  }

  photo(id: string) {
    return this.photos.find((p) => p.id === id);
  }
}

function heatToUrl(heat: Float32Array, w: number, h: number): string {
  const cv = document.createElement('canvas');
  cv.width = w;
  cv.height = h;
  const ctx = cv.getContext('2d')!;
  const img = ctx.createImageData(w, h);
  for (let i = 0; i < heat.length; i++) {
    const v = heat[i];
    const a = v < 0.25 ? 0 : Math.min(1, (v - 0.25) / 0.6);
    img.data[i * 4] = 255;
    img.data[i * 4 + 1] = Math.round(90 + 140 * (1 - v));
    img.data[i * 4 + 2] = 20;
    img.data[i * 4 + 3] = Math.round(a * 230);
  }
  ctx.putImageData(img, 0, 0);
  return cv.toDataURL('image/png');
}
