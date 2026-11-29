import { useEffect, useState } from 'react';
import { deviceAvailability, warmUpDevice } from '../lib/ai';
import { loadDemoFrames, loadDemoManifest } from '../lib/demo';
import { loadConfig } from '../lib/firebase';
import { fmtBytes, fmtDuration, LINKS, transferSeconds, utf8Bytes } from '../lib/link';
import { Mission } from '../lib/mission';
import { isCandidate, reportLine } from '../lib/search';
import { Mark } from '../components/bits';

interface Result {
  frames: number;
  people: number;
  tiles: number;
  kept: number;
  screenHit: number;
  nanoHit: number;
  candidates: number;
  falseCands: number;
  pass1: number;
  pass1False: number;
  pass1Hit: number;
  nanoSec: number;
  screenMs: number;
  rawBytes: number;
  allTilesBytes: number;
  wordsBytes: number;
  firstHitSec: number | null;
  device: string;
  at: string;
}

const KEY = 'kestrel.bench.v1';

/**
 * Measured on the demo flight's labelled HERIDAL frames: how many people survive
 * each stage, how long it takes on this laptop, and what each strategy would
 * cost on the uplink.
 */
export function Bench() {
  const [res, setRes] = useState<Result | null>(() => JSON.parse(localStorage.getItem(KEY) ?? 'null'));
  const [busy, setBusy] = useState('');
  const [device, setDevice] = useState('checking');
  useEffect(() => {
    deviceAvailability().then(setDevice);
  }, []);

  const runBench = async () => {
    setBusy('loading frames');
    const cfg = await loadConfig();
    let dev = device;
    if (dev !== 'available') {
      setBusy('waking Gemini Nano (first load can take a minute)');
      await warmUpDevice(cfg, () => {}).catch(() => {});
      dev = await deviceAvailability();
      setDevice(dev);
      if (dev !== 'available') {
        setBusy('');
        return;
      }
    }
    const dm = await loadDemoManifest();
    const frames = await loadDemoFrames(dm);
    const m = new Mission(cfg, dm.subject);
    await m.addPhotos(frames);
    const t0 = performance.now();
    await m.screenAll();
    const screenMs = Math.round(performance.now() - t0);
    let firstHit: number | null = null;
    const unsub = m.subscribe(() => {
      setBusy(`Gemini Nano ${m.stats.nanoDone}/${m.stats.tilesKept}`);
    });
    const tSweep = performance.now();
    const isHit = (photoId: string, label: string) => {
      const p = m.photo(photoId)!;
      const t = p.tiles!.find((x) => x.label === label)!;
      return (p.truth ?? []).some((b) => {
        const cx = (b[0] + b[2]) / 2, cy = (b[1] + b[3]) / 2;
        return cx >= t.x && cx < t.x + t.w && cy >= t.y && cy < t.y + t.h;
      });
    };
    const unsub2 = m.subscribe(() => {
      if (firstHit === null && m.candidates.some((c) => isHit(c.photoId, c.tile.label))) firstHit = (performance.now() - tSweep) / 1000;
    });
    await m.sweep(true);
    unsub();
    unsub2();
    const nanoSec = (performance.now() - tSweep) / 1000;

    let people = 0, screenHit = 0, nanoHit = 0;
    for (const p of m.photos) {
      for (const b of p.truth ?? []) {
        people++;
        const cx = (b[0] + b[2]) / 2, cy = (b[1] + b[3]) / 2;
        const t = p.tiles!.find((x) => cx >= x.x && cx < x.x + x.w && cy >= x.y && cy < x.y + x.h);
        if (!t) continue;
        if (t.rank <= cfg.screenKeep) screenHit++;
        if (m.candidates.some((c) => c.photoId === p.id && c.tile.label === t.label)) nanoHit++;
      }
    }
    const falseCands = m.candidates.filter((c) => !isHit(c.photoId, c.tile.label)).length;
    const flagged = [...m.inspections.values()].filter((x) => isCandidate(x.look, x.tile, cfg.nanoMinConf));
    const pass1False = flagged.filter((x) => !isHit(x.photoId, x.tile.label)).length;
    let pass1Hit = 0;
    for (const p of m.photos) for (const b of p.truth ?? []) {
      const cx = (b[0] + b[2]) / 2, cy = (b[1] + b[3]) / 2;
      const t = p.tiles!.find((x) => cx >= x.x && cx < x.x + x.w && cy >= x.y && cy < x.y + x.h);
      if (t && flagged.some((x) => x.photoId === p.id && x.tile.label === t.label)) pass1Hit++;
    }
    const words = utf8Bytes(m.candidates.slice(0, 14).map((c) => reportLine(c.id, c.look, c.tile)).join('\n')) + 420;
    const r: Result = {
      frames: m.photos.length,
      people,
      tiles: m.stats.tilesTotal,
      kept: m.stats.tilesKept,
      screenHit,
      nanoHit,
      candidates: m.candidates.length,
      falseCands,
      pass1: flagged.length,
      pass1False,
      pass1Hit,
      nanoSec,
      screenMs,
      rawBytes: m.rawBytes(),
      allTilesBytes: m.stats.tilesTotal * Math.round(cfg.cropPx ** 2 * 0.17 + 260),
      wordsBytes: words,
      firstHitSec: firstHit,
      device: dev,
      at: new Date().toISOString(),
    };
    localStorage.setItem(KEY, JSON.stringify(r));
    setRes(r);
    setBusy('');
  };

  const iridium = LINKS.find((l) => l.id === 'iridium')!;
  const pct = (a: number, b: number) => (b ? `${Math.round((a / b) * 100)}%` : '—');
  return (
    <div>
      <header className="topbar">
        <div className="brand">
          <Mark />
          <div>
            <div className="word">KESTREL</div>
            <div className="sub">Benchmark</div>
          </div>
        </div>
        <div className="tb-cell">
          <span className="k">On device</span>
          <span className="v">{device === 'available' ? 'Gemini Nano ready' : device}</span>
        </div>
        <div className="tb-spacer" />
        <div className="tb-cell">
          <a className="tb-btn" href="#" style={{ textDecoration: 'none' }}>
            ← Console
          </a>
        </div>
      </header>
      <div style={{ padding: 14, maxWidth: 1000 }}>
        <section className="sheet reg">
          <div className="sheet-h">
            <h2>Demo flight, labelled</h2>
            <span className="form">HERIDAL test frames, CC BY 3.0</span>
          </div>
          <div className="sheet-b">
            <p className="small" style={{ marginTop: 0 }}>
              Runs the real pipeline on the demo frames and checks every stage against the hand-labelled people. Needs Gemini Nano for stage 2 (a few minutes).
            </p>
            <button className="btn hot" onClick={runBench} disabled={Boolean(busy) || !['available', 'downloadable', 'downloading'].includes(device)}>
              {busy || 'Run benchmark'}
            </button>
          </div>
        </section>
        {res && (
          <>
            <section className="sheet reg">
              <div className="sheet-h">
                <h2>People found</h2>
                <span className="form">{new Date(res.at).toLocaleString()}</span>
              </div>
              <div className="sheet-b kpis">
                <div className="kpi">
                  <div className="n">
                    {res.nanoHit}/{res.people}
                  </div>
                  <div className="l">people flagged for review ({pct(res.nanoHit, res.people)})</div>
                </div>
                <div className="kpi">
                  <div className="n">{pct(res.kept, res.tiles)}</div>
                  <div className="l">of tiles Nano had to look at</div>
                </div>
                <div className="kpi">
                  <div className="n">{res.firstHitSec !== null ? fmtDuration(res.firstHitSec) : '—'}</div>
                  <div className="l">to first real person</div>
                </div>
                <div className="kpi">
                  <div className="n">{fmtDuration(res.nanoSec)}</div>
                  <div className="l">whole sweep on this laptop</div>
                </div>
              </div>
              <div className="sheet-b">
                <table className="bench">
                  <thead>
                    <tr>
                      <th>Stage</th>
                      <th>Tiles</th>
                      <th>People still in</th>
                      <th>Cost</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr>
                      <td>Frames</td>
                      <td>{res.tiles}</td>
                      <td>
                        {res.people}/{res.people}
                      </td>
                      <td>{res.frames} frames</td>
                    </tr>
                    <tr>
                      <td>1 · Pixel screen keeps top tiles</td>
                      <td>{res.kept}</td>
                      <td>
                        {res.screenHit}/{res.people} ({pct(res.screenHit, res.people)})
                      </td>
                      <td>{res.screenMs} ms, on device</td>
                    </tr>
                    <tr>
                      <td>2a · Gemini Nano first look</td>
                      <td>{res.pass1 ?? '—'}</td>
                      <td>
                        {res.pass1Hit ?? '—'}/{res.people}
                      </td>
                      <td>on device · {res.pass1False ?? '—'} false alarms</td>
                    </tr>
                    <tr>
                      <td>2b · after Nano's second look</td>
                      <td>{res.candidates}</td>
                      <td>
                        {res.nanoHit}/{res.people} ({pct(res.nanoHit, res.people)})
                      </td>
                      <td>
                        {fmtDuration(res.nanoSec)}, on device · {res.falseCands} false alarms
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </section>
            <section className="sheet reg">
              <div className="sheet-h">
                <h2>What would go over the link</h2>
                <span className="form">{iridium.label}</span>
              </div>
              <div className="sheet-b">
                <table className="bench">
                  <thead>
                    <tr>
                      <th>Strategy</th>
                      <th>Bytes up</th>
                      <th>Time on Iridium</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr>
                      <td>Upload the raw photos to a cloud model</td>
                      <td>{fmtBytes(res.rawBytes)}</td>
                      <td>{fmtDuration(transferSeconds(res.rawBytes, iridium))}</td>
                    </tr>
                    <tr>
                      <td>Send every tile as a small crop</td>
                      <td>{fmtBytes(res.allTilesBytes)}</td>
                      <td>{fmtDuration(transferSeconds(res.allTilesBytes, iridium))}</td>
                    </tr>
                    <tr style={{ background: '#fff0e6' }}>
                      <td>
                        <b>Kestrel: Nano on device, words up</b>
                      </td>
                      <td>
                        <b>{fmtBytes(res.wordsBytes)}</b>
                      </td>
                      <td>
                        <b>{fmtDuration(transferSeconds(res.wordsBytes, iridium))}</b>
                      </td>
                    </tr>
                    <tr>
                      <td>Kestrel + 3 confirmation crops</td>
                      <td>{fmtBytes(res.wordsBytes + 3 * 9000)}</td>
                      <td>{fmtDuration(transferSeconds(res.wordsBytes + 3 * 9000, iridium))}</td>
                    </tr>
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
