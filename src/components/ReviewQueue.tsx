import { useState } from 'react';
import { fmtBytes, fmtDuration, transferSeconds, type LinkProfile } from '../lib/link';
import type { Candidate, Mission } from '../lib/mission';

export interface QueueProps {
  m: Mission;
  link: LinkProfile;
  budgetLeft: number;
  estCropBytes: number;
  onConfirm: (id: string) => void;
  onWords: () => void;
  wordsBytes: number;
  wordsBusy: boolean;
  onFound: (c: Candidate) => void;
  onOpenPhoto: (photoId: string) => void;
  focus: string | null;
}

export function ReviewQueue(p: QueueProps) {
  const { m, link } = p;
  const [zoom, setZoom] = useState<string | null>(null);
  const live = m.candidates.filter((c) => c.state !== 'dismissed');
  const done = m.candidates.filter((c) => c.state === 'dismissed');
  const canImg = link.images && link.bps > 0;
  const cropBlock = !canImg ? (link.bps ? 'Text-only link: send words instead' : 'No link') : p.budgetLeft < p.estCropBytes ? 'Over uplink budget' : '';
  const pending = live.filter((c) => c.state === 'new').length;
  return (
    <section className="sheet reg">
      <div className="sheet-h">
        <h2>Review queue</h2>
        <span className="form">{live.length} candidates</span>
      </div>
      <div className="sheet-b">
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', marginBottom: 10 }}>
          <button className="btn sm nano" disabled={!pending || p.wordsBusy} onClick={p.onWords} title="Send Nano's one-line reports (not images) for the cloud to rank">
            {p.wordsBusy ? 'Ranking…' : `Send words, not pixels · ${fmtBytes(p.wordsBytes)}`}
          </button>
          <span className="tiny muted">
            {link.bps ? `≈ ${fmtDuration(transferSeconds(p.wordsBytes, link))} on ${link.label}` : 'link down: Gemini Nano ranks locally'}
          </span>
        </div>
        {live.length === 0 && <p className="small muted">Nothing yet. Candidates appear here as Gemini Nano flags them, most promising first.</p>}
        <div className="queue">
          {live.map((c, i) => (
            <div key={c.id} className={`cand ${i === 0 && c.state === 'new' ? 'top' : ''} ${p.focus === c.id ? 'top' : ''}`} id={`cand-${c.id}`}>
              <img src={c.thumbUrl} alt={c.id} onClick={() => setZoom(c.thumbUrl)} />
              <div style={{ minWidth: 0 }}>
                <div className="id">
                  <a onClick={() => p.onOpenPhoto(c.photoId)} style={{ cursor: 'pointer', color: 'inherit' }}>
                    {c.id}
                  </a>
                </div>
                <div className="note">{c.look.note || c.look.signs.join(', ') || 'possible sign of a person'}</div>
                <div className="meter">
                  <span>nano {c.look.person ? 'person' : 'sign'} {c.look.confidence.toFixed(2)}</span>
                  <span>match {Math.max(c.look.match, c.tile.affinity).toFixed(2)}</span>
                  <span>pixel #{c.tile.rank}</span>
                  {c.second && <span>2nd look: {c.second.thing}</span>}
                </div>
                {c.fusion && (
                  <div className="fusionnote">
                    P{c.fusion.priority}: {c.fusion.why}
                  </div>
                )}
                {c.cloud && (
                  <div className={`verdict ${c.cloud.person ? '' : 'no'}`}>
                    <b>Gemini cloud:</b> {c.cloud.person ? `person, ${c.cloud.posture}` : 'no person'} ({c.cloud.confidence.toFixed(2)}), match {c.cloud.matches}. {c.cloud.description}
                    <div className="tiny muted">
                      {fmtBytes(c.cloudBytes ?? 0)} up · {((c.cloudMs ?? 0) / 1000).toFixed(1)} s model time
                    </div>
                  </div>
                )}
                <div className="acts">
                  {c.state === 'new' && (
                    <button className="btn sm cloud" disabled={Boolean(cropBlock)} onClick={() => p.onConfirm(c.id)} title={cropBlock || 'Send a small crop to Gemini in the cloud'}>
                      {cropBlock || `Send crop ≈${fmtBytes(p.estCropBytes)} · ${fmtDuration(transferSeconds(p.estCropBytes, link))}`}
                    </button>
                  )}
                  {c.state === 'sending' && <span className="small">Uplinking…</span>}
                  {c.state !== 'found' && c.state !== 'sending' && (
                    <button className="btn sm hot" onClick={() => p.onFound(c)}>
                      Found
                    </button>
                  )}
                  {c.state === 'found' && (
                    <button className="btn sm hot" onClick={() => p.onFound(c)}>
                      Dispatch
                    </button>
                  )}
                  {c.state !== 'found' && c.state !== 'sending' && (
                    <button className="btn sm ghost" onClick={() => m.setState(c.id, 'dismissed')}>
                      Dismiss
                    </button>
                  )}
                </div>
              </div>
              {['found', 'confirmed', 'rejected'].includes(c.state) && <span className={`stamp ${c.state}`}>{c.state === 'rejected' ? 'cloud: no' : c.state}</span>}
            </div>
          ))}
        </div>
        {done.length > 0 && (
          <details style={{ marginTop: 10 }}>
            <summary className="small muted">{done.length} dismissed</summary>
            {done.map((c) => (
              <div key={c.id} className="small" style={{ display: 'flex', gap: 8, alignItems: 'center', marginTop: 4 }}>
                <span className="mono">{c.id}</span>
                <span className="muted" style={{ flex: 1 }}>
                  {c.look.note}
                </span>
                <button className="btn sm ghost" onClick={() => m.setState(c.id, 'new')}>
                  Restore
                </button>
              </div>
            ))}
          </details>
        )}
      </div>
      {zoom && (
        <div className="modal-bg" onClick={() => setZoom(null)}>
          <img className="zoom" src={zoom} alt="" />
        </div>
      )}
    </section>
  );
}
