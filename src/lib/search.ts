import type { Part } from 'firebase/ai';
import { parseJson, run, type RunResult } from './ai';
import type { KestrelConfig } from './firebase';
import type { Tile } from './screen';
import type { Crop } from './tiles';

export interface Garment {
  item: string;
  color: string;
  hex: string;
}

export interface Subject {
  name: string;
  age: string;
  profile: string;
  garments: Garment[];
  gear: string;
  lastSeen: string;
  notes: string;
}

export const subjectLine = (s: Subject) =>
  [
    `${s.profile}${s.age ? `, ${s.age}` : ''}`,
    s.garments.map((g) => `${g.color} ${g.item}`).join(', '),
    s.gear,
  ]
    .filter(Boolean)
    .join('; ');

/* ------------------------------------------------------------------ stage 2: Nano */

export interface NanoLook {
  person: boolean;
  confidence: number;
  /** what Nano says it sees (evidence first, then the verdict) */
  signs: string[];
  colors: string[];
  where: string;
  /** 0..1, computed by the app: Nano's colours vs the subject's clothing */
  match: number;
  note: string;
}

export const BASIC_COLORS = ['red', 'orange', 'yellow', 'green', 'blue', 'purple', 'pink', 'white', 'grey', 'black', 'brown'] as const;

/**
 * Measured on labelled HERIDAL tiles: asking Nano to *list the objects it sees*
 * before the verdict cut false alarms from 16/18 to 1/18 at the same recall.
 * The subject's description is deliberately NOT in this prompt: telling a small
 * model "look for a red top" makes it see red tops. Matching is done in code.
 */
export const NANO_SCHEMA = {
  type: 'object',
  properties: {
    person: { type: 'boolean' },
    confidence: { type: 'number' },
    objects: { type: 'array', maxItems: 5, items: { type: 'string', maxLength: 30 } },
    where: { type: 'string', maxLength: 40 },
    colors: { type: 'array', maxItems: 3, items: { type: 'string', enum: [...BASIC_COLORS] } },
  },
  required: ['person', 'confidence', 'objects', 'where', 'colors'],
};

export function nanoPrompt(): string {
  return (
    'This is a tile from a search-and-rescue drone photo of wilderness, taken from about 50 m straight down (about 2 cm per pixel). ' +
    'A person would look small: a few dozen pixels, often a coloured blob of clothing with a head, sometimes lying down or partly hidden by trees. ' +
    'Look carefully. Is there a person, or a human-made object (backpack, clothing, tent, bag, vehicle)?'
  );
}

/** Map free-text clothing colours ("dark blue", "navy") to the basic palette. */
export function basicColor(c: string): string | null {
  const s = c.toLowerCase();
  const syn: Array<[RegExp, string]> = [
    [/red|maroon|crimson|burgundy|scarlet/, 'red'], [/orange/, 'orange'], [/yellow|gold/, 'yellow'], [/green|olive|khaki/, 'green'],
    [/blue|navy|denim|teal|cyan/, 'blue'], [/purple|violet/, 'purple'], [/pink|magenta/, 'pink'], [/white|cream/, 'white'],
    [/grey|gray|silver/, 'grey'], [/black/, 'black'], [/brown|tan|beige/, 'brown'],
  ];
  return syn.find(([r]) => r.test(s))?.[1] ?? null;
}

export function colorMatch(seen: string[], subject: Subject): number {
  const want = [...new Set(subject.garments.map((g) => basicColor(g.color)).filter(Boolean))] as string[];
  if (!want.length) return 0;
  const got = new Set(seen.map((c) => basicColor(c)).filter(Boolean));
  return want.filter((w) => got.has(w)).length / want.length;
}

export async function inspectTile(cfg: KestrelConfig, subject: Subject, crop: Crop, label: string, onDevice: boolean): Promise<{ look: NanoLook; run: RunResult }> {
  const req: Array<string | Part> = [nanoPrompt(), { type: 'inlineData', inlineData: { mimeType: 'image/jpeg', data: crop.base64 } }];
  const r = await run(onDevice ? 'inspect' : 'inspect_cloud', cfg, req, { kind: 'crop', label: `Inspect ${label} (no on-device model)` }, NANO_SCHEMA);
  const j = parseJson<{ person?: boolean; confidence?: number; objects?: unknown[]; where?: string; colors?: unknown[] }>(r.text);
  const signs = Array.isArray(j.objects) ? j.objects.map(String).slice(0, 5) : [];
  const colors = Array.isArray(j.colors) ? j.colors.map(String).slice(0, 3) : [];
  const where = String(j.where ?? '').slice(0, 40);
  const look: NanoLook = {
    person: Boolean(j.person),
    confidence: clamp01(Number(j.confidence ?? 0)),
    signs,
    colors,
    where,
    match: colorMatch(colors, subject),
    note: [j.person ? 'person' : signs.slice(0, 2).join(', '), colors.length ? colors.join('/') : '', where].filter(Boolean).join(' · ').slice(0, 110),
  };
  return { look, run: r };
}

const clamp01 = (v: number) => (Number.isFinite(v) ? Math.max(0, Math.min(1, v > 1 && v <= 100 ? v / 100 : v)) : 0);

const HUMAN_OBJECTS = /person|human|body|clothing|cloth|jacket|backpack|bag|tent|tarp|sleeping|vehicle|car|bike|helmet/i;

/** Nano's verdict gates the queue; a strong human-made object counts too. */
export function isCandidate(look: NanoLook, _tile: Tile, minConf: number): boolean {
  if (look.person && look.confidence >= minConf) return true;
  return look.signs.some((s) => HUMAN_OBJECTS.test(s)) && look.confidence >= Math.max(0.7, minConf);
}

/* ---------------------------------------------- stage 2b: Nano second look */

export const SECOND_LOOK_THINGS = ['person', 'rock', 'log or branch', 'shadow', 'bush or plant', 'animal', 'litter or object', 'nothing'] as const;

const SECOND_SCHEMA = {
  type: 'object',
  properties: {
    features: { type: 'array', maxItems: 4, items: { type: 'string', maxLength: 30 } },
    thing: { type: 'string', enum: [...SECOND_LOOK_THINGS] },
    confidence: { type: 'number' },
  },
  required: ['features', 'thing', 'confidence'],
};

export interface SecondLook {
  thing: string;
  confidence: number;
  features: string[];
}

/** A forced choice framed as skepticism: most flags are false alarms. Only runs on candidates. */
export async function secondLook(cfg: KestrelConfig, crop: Crop, label: string): Promise<{ look: SecondLook; run: RunResult }> {
  const prompt =
    'Aerial drone photo tile, straight down from 50 m. A detector flagged something here as a possible person. Most flags are false alarms. ' +
    'Look at the flagged thing closely: a real person from above shows a head, a body in clothing, and often arms or legs and a shadow. What is it most likely?';
  const r = await run('inspect', cfg, [prompt, { type: 'inlineData', inlineData: { mimeType: 'image/jpeg', data: crop.base64 } }], { kind: 'crop', label: `Second look ${label}` }, SECOND_SCHEMA);
  const j = parseJson<{ thing?: string; confidence?: number; features?: unknown[] }>(r.text);
  return {
    look: { thing: String(j.thing ?? 'nothing'), confidence: clamp01(Number(j.confidence ?? 0)), features: Array.isArray(j.features) ? j.features.map(String).slice(0, 5) : [] },
    run: r,
  };
}

/** Priority used to order the review queue and the uplink. */
export const priority = (look: NanoLook, tile: Tile) =>
  (look.person ? 1 : 0.45) * (0.5 + 0.5 * look.confidence) * (0.6 + 0.4 * Math.max(look.match, tile.affinity)) + 0.05 * Math.min(2, tile.score);

/* ------------------------------------------------------------------ stage 3: cloud */

export interface CloudVerdict {
  person: boolean;
  confidence: number;
  posture: string;
  matches: 'yes' | 'partial' | 'no' | 'unclear';
  description: string;
}

const CONFIRM_SCHEMA = {
  type: 'object',
  properties: {
    person: { type: 'boolean' },
    confidence: { type: 'number', description: '0 to 1' },
    posture: { type: 'string', enum: ['lying', 'sitting', 'standing', 'walking', 'unknown', 'none'] },
    matches: { type: 'string', enum: ['yes', 'partial', 'no', 'unclear'], description: 'does it match the missing person description' },
    description: { type: 'string', description: 'under 20 words' },
  },
  required: ['person', 'confidence', 'posture', 'matches', 'description'],
};

export async function confirmCrop(cfg: KestrelConfig, subject: Subject, crop: Crop, label: string, nanoNote: string): Promise<{ verdict: CloudVerdict; run: RunResult }> {
  // Kept deliberately short: every byte of this prompt is paid for on the satellite link.
  const prompt = `SAR drone tile, top-down ~50m. Missing: ${subjectLine(subject)}. On-device model said: "${nanoNote}". Verify: is there a person? Posture? Match?`;
  const r = await run('confirm', cfg, [prompt, { type: 'inlineData', inlineData: { mimeType: 'image/jpeg', data: crop.base64 } }], { kind: 'crop', label: `Confirm ${label}` }, CONFIRM_SCHEMA);
  const j = parseJson<Partial<CloudVerdict>>(r.text);
  return {
    verdict: {
      person: Boolean(j.person),
      confidence: clamp01(Number(j.confidence ?? 0)),
      posture: String(j.posture ?? 'unknown'),
      matches: (['yes', 'partial', 'no', 'unclear'].includes(String(j.matches)) ? j.matches : 'unclear') as CloudVerdict['matches'],
      description: String(j.description ?? '').slice(0, 160),
    },
    run: r,
  };
}

/* ------------------------------------------- "send words, not pixels": fusion */

export interface Report {
  id: string;
  line: string;
}

export interface Fusion {
  ranking: Array<{ id: string; priority: number; why: string }>;
  requestCrops: string[];
  summary: string;
}

const FUSION_SCHEMA = {
  type: 'object',
  properties: {
    ranking: {
      type: 'array',
      items: {
        type: 'object',
        properties: { id: { type: 'string' }, priority: { type: 'integer', description: '1 = check first, 5 = likely false alarm' }, why: { type: 'string', description: 'under 12 words' } },
        required: ['id', 'priority', 'why'],
      },
    },
    requestCrops: { type: 'array', items: { type: 'string' }, description: 'ids worth spending image bytes on, best first, at most 3' },
    summary: { type: 'string', description: 'under 160 characters, for the field team' },
  },
  required: ['ranking', 'requestCrops', 'summary'],
};

/** One compact line per candidate. ~60–90 bytes each instead of ~10 KB per crop. */
export function reportLine(id: string, look: NanoLook, tile: Tile): string {
  return `${id} p${look.person ? 1 : 0} c${look.confidence.toFixed(1)} m${Math.max(look.match, tile.affinity).toFixed(1)} ${look.signs.slice(0, 3).join('/')} | ${look.note}`.slice(0, 110);
}

export async function fuseReports(cfg: KestrelConfig, subject: Subject, reports: Report[], linkLabel: string, offline: boolean): Promise<{ fusion: Fusion; run: RunResult }> {
  const prompt =
    `SAR coordinator. Missing: ${subjectLine(subject)}. Last seen: ${subject.lastSeen}. ${subject.notes}\n` +
    `On-device detector reports (id p=person c=confidence m=match signs | note). Link: ${linkLabel}, images are expensive.\n` +
    reports.map((r) => r.line).join('\n') +
    '\nRank them, pick at most 3 worth an image crop, and write a summary for the field team.';
  const r = await run(offline ? 'fuse_local' : 'fuse', cfg, [prompt], { kind: 'words', label: `${reports.length} text reports` }, FUSION_SCHEMA);
  const j = parseJson<Partial<Fusion>>(r.text);
  const ids = new Set(reports.map((x) => x.id));
  return {
    fusion: {
      ranking: (j.ranking ?? []).filter((x) => ids.has(String(x.id))).map((x) => ({ id: String(x.id), priority: Math.max(1, Math.min(5, Number(x.priority) || 3)), why: String(x.why ?? '').slice(0, 90) })),
      requestCrops: (j.requestCrops ?? []).map(String).filter((x) => ids.has(x)).slice(0, 3),
      summary: String(j.summary ?? '').slice(0, 160),
    },
    run: r,
  };
}

/* ------------------------------------------------------------ dispatch (160) */

export function fallbackDispatch(f: { id: string; where: string; posture?: string; desc: string; time: string }): string {
  return `KESTREL ${f.id} ${f.where}: possible subject${f.posture && f.posture !== 'unknown' ? `, ${f.posture}` : ''}. ${f.desc}. Img ${f.time}. Send ground team.`.slice(0, 160);
}

export async function draftDispatch(
  cfg: KestrelConfig,
  subject: Subject,
  f: { id: string; where: string; posture?: string; desc: string; time: string },
): Promise<{ text: string; run?: RunResult }> {
  const prompt =
    `Write ONE satellite-messenger text, max 150 characters, for a search ground team. Plain text, no emoji. ` +
    `Start with "KESTREL ${f.id}". The search operator has confirmed this as the probable missing person. ` +
    `Include location "${f.where}", what was seen (posture, clothing), and end with the action: send the nearest ground team. ` +
    `Subject: ${subject.name}, ${subjectLine(subject)}. Seen: ${f.posture ?? ''} ${f.desc}. Photo time ${f.time}.`;
  try {
    const r = await run('dispatch', cfg, [prompt], { kind: 'dispatch', label: `Draft dispatch ${f.id}` });
    let t = r.text.replace(/\s+/g, ' ').replace(/^["']|["']$/g, '').trim();
    if (!t.startsWith('KESTREL')) t = `KESTREL ${f.id} ${t}`;
    return { text: t.length > 160 ? t.slice(0, 157).replace(/\s+\S*$/, '') + '...' : t, run: r };
  } catch {
    return { text: fallbackDispatch(f) };
  }
}
