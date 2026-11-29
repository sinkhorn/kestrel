import { useEffect, useState } from 'react';
import { offsetLatLon } from '../lib/exif';
import type { KestrelConfig } from '../lib/firebase';
import { fmtBytes, fmtDuration, recordSpend, transferSeconds, utf8Bytes, type LinkProfile } from '../lib/link';
import type { Candidate, Mission } from '../lib/mission';
import { draftDispatch } from '../lib/search';

export function locationOf(m: Mission, c: Candidate): string {
  const p = m.photo(c.photoId)!;
  if (p.meta.lat !== undefined && p.meta.lon !== undefined) {
    // ~2 cm per pixel at 50 m; scale with altitude when the drone recorded it.
    const mpp = 0.02 * ((p.meta.alt ?? 50) / 50);
    const east = (c.tile.x + c.tile.w / 2 - p.w / 2) * mpp;
    const north = -(c.tile.y + c.tile.h / 2 - p.h / 2) * mpp;
    const [la, lo] = offsetLatLon(p.meta.lat, p.meta.lon, east, north);
    return `${la.toFixed(5)},${lo.toFixed(5)}`;
  }
  return `frame ${p.id} tile ${c.tile.label}`;
}

export function DispatchModal({ m, c, cfg, link, onClose }: { m: Mission; c: Candidate; cfg: KestrelConfig; link: LinkProfile; onClose: () => void }) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(true);
  const [where, setWhere] = useState<string>('');
  const [sent, setSent] = useState(false);
  useEffect(() => {
    let live = true;
    const p = m.photo(c.photoId)!;
    const time = p.meta.takenAt?.slice(11, 16) || new Date().toTimeString().slice(0, 5);
    draftDispatch(cfg, m.subject, {
      id: c.id,
      where: locationOf(m, c),
      posture: c.cloud?.posture,
      desc: (c.cloud?.description || c.look.note).slice(0, 70),
      time,
    }).then((r) => {
      if (!live) return;
      setText(r.text);
      setWhere(r.run ? (r.run.where === 'on_device' ? 'drafted by Gemini Nano on this laptop' : 'drafted by Gemini in the cloud') : 'drafted from template (no model)');
      setBusy(false);
    });
    return () => {
      live = false;
    };
  }, [m, c, cfg]);
  const bytes = utf8Bytes(text);
  return (
    <div className="modal-bg" onClick={onClose}>
      <section className="sheet reg modal" onClick={(e) => e.stopPropagation()}>
        <div className="sheet-h">
          <h2>Dispatch to ground team</h2>
          <span className="form">160 characters</span>
        </div>
        <div className="sheet-b">
          <div className="sms">{busy ? 'Drafting…' : text}</div>
          {!busy && (
            <textarea value={text} maxLength={160} onChange={(e) => setText(e.target.value)} rows={3} style={{ width: '100%', marginTop: 8, fontFamily: 'var(--mono)' }} />
          )}
          <p className="small" style={{ margin: '8px 0' }}>
            {text.length}/160 chars · {fmtBytes(bytes)} · {link.bps ? `${fmtDuration(transferSeconds(bytes, link))} on ${link.label}` : 'queued until a link is up'}
            <br />
            <span className="muted">{where}</span>
          </p>
          <div style={{ display: 'flex', gap: 8 }}>
            <button
              className="btn hot"
              disabled={busy || sent || !text}
              onClick={() => {
                recordSpend({ kind: 'dispatch', bytes, label: `Dispatch ${c.id}`, ok: true });
                m.say('LINK', `Dispatch ${c.id} queued for satellite messenger (${bytes} B): "${text}"`, 'ok');
                setSent(true);
              }}
            >
              {sent ? 'Queued ✓' : 'Queue for messenger'}
            </button>
            <button className="btn" onClick={() => navigator.clipboard?.writeText(text)} disabled={busy}>
              Copy
            </button>
            <span style={{ flex: 1 }} />
            <button className="btn ghost" onClick={onClose}>
              Close
            </button>
          </div>
        </div>
      </section>
    </div>
  );
}
