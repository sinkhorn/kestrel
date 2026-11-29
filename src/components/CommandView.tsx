import { useEffect, useState } from 'react';
import { watchBoard, type Finding, type Summary } from '../lib/command';
import { fmtBytes } from '../lib/link';
import { watchUser } from '../lib/firebase';
import { Mark, hhmmss } from './bits';

/** What incident command sees: text only, live from Firestore. */
export function CommandView({ id }: { id: string }) {
  const [b, setB] = useState<Summary | null>(null);
  const [findings, setFindings] = useState<Finding[]>([]);
  const [cache, setCache] = useState(true);
  const [uid, setUid] = useState<string | null>(null);
  useEffect(() => watchUser((u) => setUid(u?.uid ?? null)), []);
  // Reads need a signed-in user (anonymous is enough), so subscribe after sign-in.
  useEffect(() => (uid ? watchBoard(id, (x, f, c) => (setB(x), setFindings(f), setCache(c))) : undefined), [id, uid]);
  return (
    <div>
      <header className="topbar">
        <div className="brand">
          <Mark />
          <div>
            <div className="word">KESTREL</div>
            <div className="sub">Incident command board</div>
          </div>
        </div>
        <div className="tb-cell">
          <span className="k">Mission</span>
          <span className="v">{b?.name ?? id}</span>
        </div>
        <div className="tb-cell">
          <span className="k">Feed</span>
          <span className="v">
            <span className={`dot ${cache ? 'warn' : 'nano'}`} />
            {cache ? 'waiting for field link' : 'live'}
          </span>
        </div>
      </header>
      <div style={{ padding: 14, maxWidth: 900 }}>
        {!b && <p className="muted">No board yet. It appears when the field laptop has a link.</p>}
        {b && (
          <>
            <section className="sheet reg">
              <div className="sheet-h">
                <h2>{b.subject}</h2>
                <span className="form">updated {hhmmss(b.updatedAtMs)}</span>
              </div>
              <div className="sheet-b kpis">
                <div className="kpi">
                  <div className="n">{b.frames}</div>
                  <div className="l">frames flown</div>
                </div>
                <div className="kpi">
                  <div className="n">{b.tiles}</div>
                  <div className="l">tiles screened</div>
                </div>
                <div className="kpi">
                  <div className="n">{b.inspected}</div>
                  <div className="l">suspicious tiles inspected</div>
                </div>
                <div className="kpi">
                  <div className="n">{b.candidates}</div>
                  <div className="l">candidates</div>
                </div>
                <div className="kpi">
                  <div className="n">{fmtBytes(b.bytesUp)}</div>
                  <div className="l">sent over the link</div>
                </div>
              </div>
            </section>
            <section className="sheet reg">
              <div className="sheet-h">
                <h2>Findings</h2>
                <span className="form">text only: no photos leave the field</span>
              </div>
              <div className="sheet-b">
                <table className="bench">
                  <thead>
                    <tr>
                      <th>Tile</th>
                      <th>Status</th>
                      <th>Field note</th>
                      <th>Cloud check</th>
                    </tr>
                  </thead>
                  <tbody>
                    {findings.map((f) => (
                      <tr key={f.id} style={f.state === 'found' ? { background: '#ffe3d3' } : undefined}>
                        <td className="mono">{f.id}</td>
                        <td className="cond" style={{ fontWeight: 700, color: f.state === 'found' ? 'var(--orange-ink)' : undefined }}>
                          {f.state}
                        </td>
                        <td>{f.note}</td>
                        <td className="small">{f.cloud || '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          </>
        )}
      </div>
    </div>
  );
}
