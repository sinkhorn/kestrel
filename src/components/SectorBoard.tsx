import { useState } from 'react';
import type { Mission, Photo } from '../lib/mission';

function layout(n: number) {
  const cols = Math.max(2, Math.min(6, n <= 16 ? Math.ceil(Math.sqrt(n)) : Math.ceil(Math.sqrt(n * 1.3))));
  return { cols, rows: Math.ceil(n / cols) };
}

/** Frames in serpentine (lawn-mower) flight order, like a real grid search. */
export function SectorBoard({ m, onOpen }: { m: Mission; onOpen: (id: string) => void }) {
  const n = m.photos.length;
  const { cols, rows } = layout(n);
  const order: Array<Photo | null> = [];
  for (let r = 0; r < rows; r++) {
    const row = m.photos.slice(r * cols, r * cols + cols);
    const padded = [...row, ...Array(cols - row.length).fill(null)];
    order.push(...(r % 2 ? padded.reverse() : padded));
  }
  // flight line through frame centres in capture order
  const pos = (i: number) => {
    const r = Math.floor(i / cols);
    const c = r % 2 ? cols - 1 - (i % cols) : i % cols;
    return [((c + 0.5) / cols) * 100, ((r + 0.5) / rows) * 100];
  };
  const pts = m.photos.map((_, i) => pos(i).join(',')).join(' ');
  return (
    <div className="sector">
      <div className="ticks-x">
        {Array.from({ length: cols }, (_, i) => (
          <span key={i}>{String.fromCharCode(65 + i)}</span>
        ))}
      </div>
      <div className="ticks-y">
        {Array.from({ length: rows }, (_, i) => (
          <span key={i}>{i + 1}</span>
        ))}
      </div>
      <div style={{ position: 'relative' }}>
        <div className="frames" style={{ gridTemplateColumns: `repeat(${cols}, 1fr)` }}>
          {order.map((p, i) =>
            p ? <Frame key={p.id} p={p} m={m} onOpen={onOpen} /> : <div key={`e${i}`} style={{ aspectRatio: '4 / 3', border: '1.5px dashed var(--rule)' }} />,
          )}
        </div>
        {n > 1 && (
          <svg className="flightline" viewBox="0 0 100 100" preserveAspectRatio="none">
            <polyline points={pts} fill="none" stroke="#1b2225" strokeOpacity="0.55" strokeWidth="0.35" strokeDasharray="1.2 1" vectorEffect="non-scaling-stroke" />
          </svg>
        )}
      </div>
    </div>
  );
}

function Frame({ p, m, onOpen }: { p: Photo; m: Mission; onOpen: (id: string) => void }) {
  const cands = m.candidates.filter((c) => c.photoId === p.id && c.state !== 'dismissed' && c.state !== 'rejected');
  const looked = [...m.inspections.values()].filter((x) => x.photoId === p.id).length;
  const kept = p.tiles ? Math.min(m.cfg.screenKeep, p.tiles.length) : 0;
  return (
    <button className={`frame ${m.current === p.id ? 'inspecting' : p.status === 'inspecting' ? 'screened' : p.status} ${cands.length ? 'hot' : ''}`} onClick={() => onOpen(p.id)} title={p.name}>
      <img src={p.thumbUrl} alt={p.name} />
      {m.current === p.id && <span className="scan" />}
      <span className="fid">{p.id}</span>
      <span className="fstat">{!p.tiles ? 'queued' : `${looked}/${kept} nano${cands.length ? ` · ${cands.length}!` : ''}`}</span>
      <span className="pins">
        {cands.map((c) => (
          <i
            key={c.id}
            className={`pin ${c.state === 'found' ? 'found' : ''}`}
            style={{ left: `${((c.tile.x + c.tile.w / 2) / p.w) * 100}%`, top: `${((c.tile.y + c.tile.h / 2) / p.h) * 100}%` }}
          />
        ))}
      </span>
    </button>
  );
}

export function PhotoView({ m, id, onBack, onCand }: { m: Mission; id: string; onBack: () => void; onCand: (cid: string) => void }) {
  const p = m.photo(id);
  const [heat, setHeat] = useState(true);
  const [truth, setTruth] = useState(false);
  const [sel, setSel] = useState<string | null>(null);
  if (!p) return null;
  const cols = m.cfg.cols;
  const rows = m.cfg.rows;
  const selIns = sel ? m.inspections.get(`${p.id}-${sel}`) : undefined;
  const selTile = sel ? p.tiles?.find((t) => t.label === sel) : undefined;
  return (
    <div>
      <div className="photo">
        <img className="base" src={p.url} alt={p.name} />
        {heat && p.heatUrl && <img className="heat" src={p.heatUrl} alt="" />}
        {truth &&
          p.truth?.map((b, i) => (
            <span key={i} className="truth" style={{ left: `${(b[0] / p.w) * 100}%`, top: `${(b[1] / p.h) * 100}%`, width: `${((b[2] - b[0]) / p.w) * 100}%`, height: `${((b[3] - b[1]) / p.h) * 100}%` }} />
          ))}
        <div className="grid-ov" style={{ gridTemplateColumns: `repeat(${cols}, 1fr)`, gridTemplateRows: `repeat(${rows}, 1fr)` }}>
          {(p.tiles ?? []).map((t) => {
            const key = `${p.id}-${t.label}`;
            const ins = m.inspections.get(key);
            const cand = m.candidates.find((c) => c.id === key);
            const cls = cand?.state === 'found' ? 'found' : cand && cand.state !== 'dismissed' && cand.state !== 'rejected' ? 'cand' : ins ? 'looked' : t.rank <= m.cfg.screenKeep ? 'kept' : 'out';
            return (
              <div
                key={t.i}
                className={`cell ${cls}`}
                onClick={() => (cand ? onCand(cand.id) : setSel(t.label))}
                title={`${t.label} · pixel rank ${t.rank} · rx ${t.rx.toFixed(2)} · colour ${t.affinity.toFixed(2)}`}
              >
                <span className="lb">{t.label}</span>
              </div>
            );
          })}
        </div>
      </div>
      <div className="photo-tools">
        <button className="btn sm" onClick={onBack}>
          ← Sector
        </button>
        <span className="cond" style={{ fontWeight: 700 }}>
          {p.id}
        </span>
        <span className="tiny muted">
          {p.name} · {p.w}×{p.h}
          {p.meta.lat !== undefined ? ` · ${p.meta.lat.toFixed(5)}, ${p.meta.lon?.toFixed(5)}` : ' · no GPS in file'}
          {p.screenMs !== undefined ? ` · screened in ${p.screenMs} ms` : ''}
        </span>
        <span style={{ flex: 1 }} />
        <label className="small">
          <input type="checkbox" checked={heat} onChange={(e) => setHeat(e.target.checked)} /> anomaly heat
        </label>
        {p.truth && (
          <label className="small">
            <input type="checkbox" checked={truth} onChange={(e) => setTruth(e.target.checked)} /> ground truth
          </label>
        )}
      </div>
      <div className="photo-tools legend">
        <span>
          <i style={{ background: 'rgba(28,34,36,.5)' }} />
          screened out (free)
        </span>
        <span>
          <i style={{ boxShadow: 'inset 0 0 0 1.5px #2fd1b3' }} />
          kept / inspected by Gemini Nano
        </span>
        <span>
          <i style={{ boxShadow: 'inset 0 0 0 3px var(--orange)' }} />
          candidate
        </span>
        {sel && selTile && (
          <span className="mono" style={{ color: 'var(--ink)' }}>
            {sel}: pixel rank {selTile.rank}
            {selIns ? ` · Nano: ${selIns.look.person ? 'person' : 'no person'} (${selIns.look.confidence.toFixed(2)}) ${selIns.look.note}` : selTile.rank <= m.cfg.screenKeep ? ' · waiting for Nano' : ' · screened out'}
          </span>
        )}
      </div>
    </div>
  );
}
