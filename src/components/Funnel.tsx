import { fmtBytes, fmtDuration, transferSeconds, type LinkProfile, type Spend } from '../lib/link';
import type { Mission } from '../lib/mission';

export function Funnel({ m, spends, link }: { m: Mission; spends: Spend[]; link: LinkProfile }) {
  const s = m.stats;
  const total = Math.max(1, s.tilesTotal);
  const cloudCrops = spends.filter((x) => x.kind === 'crop' && x.inference === 'in_cloud');
  const words = spends.filter((x) => x.kind === 'words' && x.inference === 'in_cloud');
  const up = spends.filter((x) => x.inference !== 'on_device').reduce((a, x) => a + x.bytes, 0);
  const found = m.candidates.filter((c) => c.state === 'found').length;
  const confirmed = m.candidates.filter((c) => c.state === 'confirmed' || c.state === 'found').length;
  const raw = m.rawBytes();
  const w = (n: number) => `${Math.max(n ? 1.5 : 0, Math.min(100, (Math.log10(1 + n) / Math.log10(1 + total)) * 100))}%`;
  const rows = [
    { c: 'pix', nm: 'Pixel screen', ct: s.tilesTotal, why: `${m.photos.length} frames → every tile scored for colour anomaly + subject colours. Free.` },
    { c: 'nano', nm: [...m.inspections.values()].some((x) => x.where === 'in_cloud') ? 'Inspected (cloud)' : 'Gemini Nano', ct: s.nanoDone, why: [...m.inspections.values()].some((x) => x.where === 'in_cloud') ? `No Gemini Nano here: ${s.nanoDone} of the most suspicious tiles inspected in the cloud, each one metered.` : `${s.nanoDone}/${s.tilesKept} suspicious tiles looked at on this laptop. 0 bytes sent.` },
    { c: 'nano', nm: 'Candidates', ct: s.candidates, why: m.cfg.secondLook ? `Nano flagged, then survived Nano's skeptical second look (${s.secondRejected} dropped as rock, log, shadow…).` : 'Tiles Nano thinks show a person or a sign of one.' },
    { c: 'cloud', nm: 'Gemini cloud', ct: cloudCrops.length + words.length, why: `${cloudCrops.length} crops + ${words.length} text uplinks, ${fmtBytes(up)} total.` },
    { c: 'found', nm: 'Confirmed / found', ct: confirmed + found, why: found ? `${found} marked FOUND by the operator.` : 'Human makes the call.' },
  ];
  return (
    <section className="sheet reg">
      <div className="sheet-h">
        <h2>Funnel</h2>
        <span className="form">tiles → bytes</span>
      </div>
      <div className="sheet-b">
        <div className="funnel">
          {rows.map((r) => (
            <div key={r.nm} className={`fstage ${r.c}`}>
              <span className="nm">{r.nm}</span>
              <span className="ct">{r.ct.toLocaleString()}</span>
              <div className="bar">
                <i style={{ width: w(r.ct) }} />
              </div>
              <span className="why">{r.why}</span>
            </div>
          ))}
        </div>
        {raw > 0 && (
          <div className="versus">
            <div className="tiny cond muted">On {link.label}</div>
            <div className="big">
              Raw photos <b>{fmtBytes(raw)}</b>: {fmtDuration(transferSeconds(raw, link))}
            </div>
            <div className="big">
              Kestrel <b>{fmtBytes(up)}</b>: {up ? fmtDuration(transferSeconds(up, link)) : 'nothing yet'}
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
