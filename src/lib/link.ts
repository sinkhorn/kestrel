/**
 * The uplink is the scarce resource in a wilderness search. Kestrel treats every
 * byte that leaves the field laptop as a spend against a budget, and shows how
 * long it takes on the selected link. The link is simulated (no real throttling);
 * byte counts are real (exact JPEG / UTF-8 sizes of what is sent).
 */
export interface LinkProfile {
  id: string;
  label: string;
  /** bits per second; 0 = no link */
  bps: number;
  images: boolean;
  /** max characters per message for text-only links */
  maxChars?: number;
  note: string;
}

export const LINKS: LinkProfile[] = [
  { id: 'none', label: 'No link', bps: 0, images: false, note: 'Nothing leaves the laptop. Gemini Nano only.' },
  { id: 'messenger', label: 'Sat messenger', bps: 160, images: false, maxChars: 160, note: 'Text only, 160-character messages (inReach-class).' },
  { id: 'iridium', label: 'Iridium 2.4 kbps', bps: 2400, images: true, note: 'Satellite data. A 10 KB crop takes ~34 s.' },
  { id: 'edge', label: 'Weak cell 64 kbps', bps: 64000, images: true, note: 'One bar of EDGE at the trailhead.' },
  { id: 'broadband', label: 'Broadband', bps: 20_000_000, images: true, note: 'Starlink / LTE at command post.' },
];

export const linkById = (id: string) => LINKS.find((l) => l.id === id) ?? LINKS[2];

export const transferSeconds = (bytes: number, link: LinkProfile) => (link.bps > 0 ? (bytes * 8) / link.bps : Infinity);

export function fmtBytes(b: number): string {
  if (b < 1024) return `${b} B`;
  if (b < 1024 * 1024) return `${(b / 1024).toFixed(b < 10240 ? 1 : 0)} KB`;
  if (b < 1024 ** 3) return `${(b / 1024 / 1024).toFixed(1)} MB`;
  return `${(b / 1024 ** 3).toFixed(2)} GB`;
}

export function fmtDuration(s: number): string {
  if (!Number.isFinite(s)) return 'never';
  if (s < 1) return `${Math.max(1, Math.round(s * 1000))} ms`;
  if (s < 90) return `${s.toFixed(s < 10 ? 1 : 0)} s`;
  if (s < 5400) return `${Math.round(s / 60)} min`;
  if (s < 86400 * 2) return `${(s / 3600).toFixed(1)} h`;
  return `${(s / 86400).toFixed(1)} days`;
}

export const utf8Bytes = (s: string) => new TextEncoder().encode(s).length;

export type Spend = {
  id: string;
  at: number;
  kind: 'crop' | 'words' | 'sync' | 'dispatch';
  bytes: number;
  label: string;
  /** what the SDK reported for an AI call; undefined for non-AI traffic (Firestore sync) */
  inference?: 'in_cloud' | 'on_device';
  ok: boolean;
};

type Listener = (s: Spend[]) => void;
let spends: Spend[] = [];
const listeners = new Set<Listener>();

export function recordSpend(s: Omit<Spend, 'id' | 'at'>): Spend {
  const full = { ...s, id: Math.random().toString(36).slice(2, 9), at: Date.now() };
  spends = [...spends, full];
  listeners.forEach((l) => l(spends));
  return full;
}

export function resetSpends() {
  spends = [];
  listeners.forEach((l) => l(spends));
}

export function getSpends() {
  return spends;
}

export function onSpends(l: Listener): () => void {
  listeners.add(l);
  l(spends);
  return () => listeners.delete(l);
}

export const spentBytes = (list: Spend[]) => list.filter((s) => s.inference !== 'on_device').reduce((a, s) => a + s.bytes, 0);
