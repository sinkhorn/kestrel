import { collection, doc, onSnapshot, setDoc } from 'firebase/firestore';
import { getDb } from './firebase';
import { recordSpend, utf8Bytes } from './link';
import type { Candidate, Mission } from './mission';

/**
 * Incident command sees findings live, as *text*. The field laptop writes small
 * Firestore documents: one per noteworthy finding (only when it changes) and a
 * summary at most every 30 s. Firestore's offline cache queues writes while there
 * is no link. No photos are ever stored.
 */
export interface Summary {
  owner: string;
  name: string;
  subject: string;
  frames: number;
  tiles: number;
  inspected: number;
  candidates: number;
  bytesUp: number;
  updatedAtMs: number;
}

export interface Finding {
  owner: string;
  id: string;
  state: string;
  note: string;
  cloud: string;
  prio: number;
  atMs: number;
}

const sent = new Map<string, string>();
let lastSummaryAt = 0;
let lastSummaryKey = '';

/** Which findings are worth bytes: anything a human acted on, plus the top few new ones. */
function noteworthy(m: Mission): Candidate[] {
  const acted = m.candidates.filter((c) => ['found', 'confirmed', 'rejected', 'dismissed'].includes(c.state));
  const top = m.candidates.filter((c) => c.state === 'new' || c.state === 'sending').slice(0, 5);
  return [...acted, ...top];
}

export function syncBoard(missionId: string, m: Mission, uid: string, name: string, bytesUp: number, force = false): number {
  const db = getDb();
  if (!db) return 0;
  let bytes = 0;
  for (const c of noteworthy(m)) {
    const f: Finding = {
      owner: uid,
      id: c.id,
      state: c.state,
      note: c.look.note.slice(0, 100),
      cloud: c.cloud ? `${c.cloud.person ? c.cloud.posture : 'no person'}: ${c.cloud.description}`.slice(0, 120) : '',
      prio: Math.round(c.prio * 100) / 100,
      atMs: c.foundAt ?? 0,
    };
    const key = JSON.stringify(f);
    if (sent.get(c.id) === key) continue;
    sent.set(c.id, key);
    const b = utf8Bytes(key);
    bytes += b;
    // Not awaited: with no link the write waits in Firestore's local cache.
    setDoc(doc(db, 'kestrelMissions', missionId, 'findings', c.id), f).catch(() => sent.delete(c.id));
  }
  const s: Summary = {
    owner: uid,
    name,
    subject: `${m.subject.name}: ${m.subject.profile}`.slice(0, 140),
    frames: m.photos.length,
    tiles: m.stats.tilesTotal,
    inspected: m.stats.nanoDone,
    candidates: m.candidates.length,
    bytesUp,
    updatedAtMs: Date.now(),
  };
  const sKey = `${s.frames}/${s.tiles}/${s.candidates}`;
  if ((force || bytes > 0 || Date.now() - lastSummaryAt > 30_000) && (sKey !== lastSummaryKey || Date.now() - lastSummaryAt > 30_000)) {
    lastSummaryAt = Date.now();
    lastSummaryKey = sKey;
    const json = JSON.stringify(s);
    bytes += utf8Bytes(json);
    setDoc(doc(db, 'kestrelMissions', missionId), s).catch(() => (lastSummaryKey = ''));
  }
  if (bytes) recordSpend({ kind: 'sync', bytes, label: 'Findings to incident command', ok: true });
  return bytes;
}

export function watchBoard(missionId: string, cb: (s: Summary | null, findings: Finding[], fromCache: boolean) => void): () => void {
  const db = getDb();
  if (!db) {
    cb(null, [], true);
    return () => {};
  }
  let summary: Summary | null = null;
  let findings: Finding[] = [];
  let cache = true;
  const emit = () => cb(summary, findings, cache);
  const u1 = onSnapshot(
    doc(db, 'kestrelMissions', missionId),
    (d) => {
      summary = d.exists() ? (d.data() as Summary) : null;
      cache = d.metadata.fromCache;
      emit();
    },
    () => emit(),
  );
  const u2 = onSnapshot(
    collection(db, 'kestrelMissions', missionId, 'findings'),
    (q) => {
      findings = q.docs.map((d) => d.data() as Finding).sort((a, b) => (b.state === 'found' ? 1 : 0) - (a.state === 'found' ? 1 : 0) || b.prio - a.prio);
      emit();
    },
    () => emit(),
  );
  return () => {
    u1();
    u2();
  };
}
