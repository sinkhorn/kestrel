import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { deviceAvailability, warmUpDevice, type DeviceAvailability } from './lib/ai';
import { syncBoard } from './lib/command';
import { loadDemoFrames, loadDemoManifest, BLANK_SUBJECT, type DemoManifest } from './lib/demo';
import { isConfigured, loadConfig, watchUser, type KestrelConfig } from './lib/firebase';
import { fmtBytes, getSpends, linkById, LINKS, onSpends, resetSpends, spentBytes, utf8Bytes, type Spend } from './lib/link';
import { Mission, type Candidate } from './lib/mission';
import { fuseReports, reportLine, type Subject } from './lib/search';
import { Mark, useMission } from './components/bits';
import { DispatchModal } from './components/Dispatch';
import { Funnel } from './components/Funnel';
import { RadioLog } from './components/RadioLog';
import { ReviewQueue } from './components/ReviewQueue';
import { PhotoView, SectorBoard } from './components/SectorBoard';
import { SubjectCard } from './components/SubjectCard';

const missionId = (() => {
  const k = 'kestrel.mission';
  const v = sessionStorage.getItem(k) ?? `M-${Math.random().toString(36).slice(2, 8).toUpperCase()}`;
  sessionStorage.setItem(k, v);
  return v;
})();

export default function App() {
  const [cfg, setCfg] = useState<KestrelConfig | null>(null);
  const [device, setDevice] = useState<DeviceAvailability>('checking');
  const [dl, setDl] = useState<number | null>(null);
  const [uid, setUid] = useState<string | null>(null);
  const [linkId, setLinkId] = useState('iridium');
  const [budgetKb, setBudgetKb] = useState(64);
  const [subject, setSubject] = useState<Subject>(BLANK_SUBJECT);
  const [mission, setMission] = useState<Mission | null>(null);
  const [demo, setDemo] = useState<DemoManifest | null>(null);
  const [loading, setLoading] = useState<string>('Loading mission…');
  const [view, setView] = useState<{ kind: 'board' } | { kind: 'photo'; id: string }>({ kind: 'board' });
  const [dispatch, setDispatch] = useState<Candidate | null>(null);
  const [wordsBusy, setWordsBusy] = useState(false);
  const [spends, setSpends] = useState<Spend[]>([]);
  const [focus, setFocus] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  useMission(mission);

  const link = linkById(linkId);
  const budget = budgetKb * 1024;
  const spent = spentBytes(spends);
  const budgetLeft = Math.max(0, budget - spent);
  const cropSpends = spends.filter((s) => s.kind === 'crop' && s.inference === 'in_cloud');
  const estCropBytes = cropSpends.length ? Math.round(cropSpends.reduce((a, s) => a + s.bytes, 0) / cropSpends.length) : Math.round((cfg?.cropPx ?? 224) ** 2 * 0.17 + 260);

  useEffect(() => onSpends(setSpends), []);
  useEffect(() => watchUser((u) => setUid(u?.uid ?? null)), []);
  useEffect(() => {
    loadConfig().then((c) => {
      setCfg(c);
      setLinkId(c.defaultLink);
      setBudgetKb(c.defaultBudgetKb);
    });
    deviceAvailability().then(setDevice);
  }, []);

  const startMission = useCallback(
    async (c: KestrelConfig, subj: Subject, items: Array<{ name: string; blob: Blob; truth?: number[][] }>) => {
      resetSpends();
      const m = new Mission(c, subj);
      await m.addPhotos(items);
      m.say('OPS', `Mission ${missionId}: ${items.length} frames loaded (${fmtBytes(m.rawBytes())}). Policy from Remote Config (${c.source}): top ${c.screenKeep} of ${c.cols * c.rows} tiles per frame go to Gemini Nano.`);
      setMission(m);
      if (import.meta.env.DEV) (window as unknown as { __k: Mission }).__k = m;
      setView({ kind: 'board' });
      setLoading('');
    },
    [],
  );

  // Load the demo mission once config is ready.
  useEffect(() => {
    if (!cfg || mission || demo) return;
    loadDemoManifest()
      .then(async (dm) => {
        setDemo(dm);
        setSubject(dm.subject);
        const frames = await loadDemoFrames(dm, (i) => setLoading(`Loading demo flight: frame ${i}/${dm.frames.length}`));
        await startMission(cfg, dm.subject, frames);
      })
      .catch((e) => setLoading(`Could not load demo mission: ${e.message}`));
  }, [cfg, mission, demo, startMission]);

  // Keep incident command's board in sync (text only), whenever there is a link.
  useEffect(() => {
    if (!mission || !uid || link.bps === 0 || !isConfigured) return;
    const t = setTimeout(() => {
      const b = syncBoard(missionId, mission, uid, demo?.name ?? 'Field mission', spentBytes(spends));
      if (b) mission.say('CMD', `Synced to incident command: ${b} B of text.`);
    }, 2500);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mission?.version, uid, link.bps]);

  const onDevice = device === 'available';
  const sweeping = mission?.running ?? false;
  const locked = Boolean(mission && mission.stats.startedAt);

  const begin = async () => {
    if (!mission || !cfg) return;
    mission.subject = subject;
    let onDevice = device === 'available';
    if (device === 'downloadable' || device === 'downloading') {
      // Begin sweep is a click, so Chrome lets us load (or download) Gemini Nano now.
      mission.say('OPS', 'Waking Gemini Nano on this laptop…');
      const d = await enableNano();
      onDevice = d === 'available';
    }
    if (!mission.stats.startedAt) {
      // re-screen with the final subject colours
      for (const p of mission.photos) p.tiles = undefined;
      mission.stats.tilesKept = 0;
    }
    const cloudTiles = onDevice ? 0 : link.images && link.bps ? Math.floor(budgetLeft / Math.max(1, estCropBytes)) : 0;
    if (!onDevice && cloudTiles === 0) {
      mission.say('OPS', 'No Gemini Nano on this browser and no image budget on this link: running the pixel screen only.', 'warn');
      await mission.screenAll();
      return;
    }
    await mission.sweep(onDevice, cloudTiles, () => budget - spentBytes(getSpends()) >= estCropBytes);
  };

  const enableNano = async (): Promise<DeviceAvailability> => {
    if (!cfg) return device;
    setDl(0);
    try {
      await warmUpDevice(cfg, (p) => setDl(p));
    } catch {
      /* availability re-check below tells the truth */
    }
    setDl(null);
    const d = await deviceAvailability();
    setDevice(d);
    return d;
  };

  const reports = useMemo(() => (mission ? mission.candidates.filter((c) => c.state === 'new').slice(0, 14).map((c) => ({ id: c.id, line: reportLine(c.id, c.look, c.tile) })) : []), [mission, mission?.version]);
  const wordsBytes = useMemo(() => utf8Bytes(reports.map((r) => r.line).join('\n')) + 420, [reports]);

  const sendWords = async () => {
    if (!mission || !cfg || !reports.length) return;
    const offline = link.bps === 0;
    if (offline && !onDevice) return;
    setWordsBusy(true);
    mission.say('LINK', offline ? `No link: Gemini Nano ranks ${reports.length} reports locally.` : `Uplinking ${reports.length} one-line reports (${fmtBytes(wordsBytes)}) instead of ${reports.length} images.`);
    try {
      const { fusion, run } = await fuseReports(cfg, mission.subject, reports, link.label, offline);
      for (const r of fusion.ranking) {
        const c = mission.candidates.find((x) => x.id === r.id);
        if (c) c.fusion = { priority: r.priority, why: r.why };
      }
      mission.candidates = [...mission.candidates].sort((a, b) => (a.fusion?.priority ?? 9) - (b.fusion?.priority ?? 9) || b.prio - a.prio);
      mission.say(run.where === 'in_cloud' ? 'CLOUD' : 'NANO', `Ranked ${fusion.ranking.length} reports. ${fusion.summary}`, 'ok');
      const want = fusion.requestCrops.filter((id) => mission.candidates.find((c) => c.id === id)?.state === 'new');
      if (want.length && link.images && link.bps) {
        let left = budgetLeft - run.bytesUp;
        for (const id of want) {
          if (left < estCropBytes) {
            mission.say('LINK', `${id} requested by the cloud, but the uplink budget is spent.`, 'warn');
            break;
          }
          mission.say('LINK', `Cloud asked for ${id}: worth the bytes.`);
          left -= estCropBytes;
          await mission.confirm(id);
        }
      }
    } catch (e) {
      mission.say('CLOUD', `Ranking failed: ${(e instanceof Error ? e.message : String(e)).slice(0, 100)}`, 'warn');
    }
    setWordsBusy(false);
  };

  const loadOwn = async (files: FileList | null) => {
    if (!files || !cfg) return;
    const imgs = [...files].filter((f) => /\.jpe?g$/i.test(f.name)).sort((a, b) => a.name.localeCompare(b.name));
    if (!imgs.length) return;
    setLoading(`Reading ${imgs.length} photos on this device…`);
    setMission(null);
    setDemo((d) => d ?? ({ name: 'Your flight', area: '', credit: '', frames: [], subject } as DemoManifest));
    await startMission(cfg, subject, imgs.map((f) => ({ name: f.name, blob: f })));
  };

  const nanoPill =
    device === 'available' ? (
      <>
        <span className="dot nano" />
        Gemini Nano ready
      </>
    ) : device === 'checking' ? (
      'checking…'
    ) : device === 'downloadable' || device === 'downloading' ? (
      <button className="tb-btn" onClick={enableNano} disabled={dl !== null}>
        {dl !== null ? `Downloading ${Math.round(dl * 100)}%` : '⬇ Enable Gemini Nano'}
      </button>
    ) : (
      <>
        <span className="dot warn" />
        not on this browser
      </>
    );

  return (
    <div>
      <header className="topbar">
        <div className="brand">
          <Mark />
          <div>
            <div className="word">KESTREL</div>
            <div className="sub">Aerial search triage</div>
          </div>
        </div>
        <div className="tb-cell">
          <span className="k">Mission</span>
          <span className="v">
            {missionId} · {demo?.name ?? '—'}
          </span>
        </div>
        <div className="tb-cell">
          <span className="k">On device</span>
          <span className="v">{nanoPill}</span>
        </div>
        <div className="tb-cell">
          <span className="k">Uplink (simulated)</span>
          <select value={linkId} onChange={(e) => setLinkId(e.target.value)} title={link.note}>
            {LINKS.map((l) => (
              <option key={l.id} value={l.id}>
                {l.label}
              </option>
            ))}
          </select>
        </div>
        <div className="tb-cell">
          <span className="k" style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
            Budget {fmtBytes(spent)} /
            <select value={budgetKb} onChange={(e) => setBudgetKb(Number(e.target.value))} style={{ fontSize: 11, padding: 0 }} title="Uplink budget for this mission">
              {[16, 32, 64, 128, 256, 1024].map((k) => (
                <option key={k} value={k}>
                  {k >= 1024 ? `${k / 1024} MB` : `${k} KB`}
                </option>
              ))}
            </select>
          </span>
          <div className="budget" title="Bytes sent to the cloud this mission">
            <i style={{ width: `${Math.min(100, (spent / Math.max(1, budget)) * 100)}%` }} />
          </div>
        </div>
        <div className="tb-spacer" />
        <div className="tb-cell">
          <span className="k">Policy</span>
          <span className="v small">
            RC {cfg?.source ?? '…'} · keep {cfg?.screenKeep}/{cfg ? cfg.cols * cfg.rows : ''}
          </span>
        </div>
        <div className="tb-cell" style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}>
          <a className="tb-btn" href={`#cmd/${missionId}`} target="_blank" rel="noreferrer" style={{ textDecoration: 'none' }}>
            Command view
          </a>
          <a className="tb-btn" href="#bench" style={{ textDecoration: 'none' }}>
            Benchmark
          </a>
        </div>
      </header>

      {(device === 'unsupported' || device === 'unavailable') && (
        <div className="banner">
          <b className="cond">No Gemini Nano in this browser.</b>
          <span className="small">
            Kestrel still screens every tile for free, but can only afford to inspect the few most suspicious tiles in the cloud, metered against your uplink budget. For the full on-device sweep use Chrome on desktop with Gemini Nano (see README).
          </span>
        </div>
      )}

      <main className="console">
        <div className="col-left">
          <SubjectCard s={subject} onChange={setSubject} locked={locked} />
          {mission && <Funnel m={mission} spends={spends} link={link} />}
        </div>

        <div className="col-mid">
          <section className="sheet reg">
            <div className="sheet-h board-h">
              <h2>{view.kind === 'board' ? 'Search sector' : `Frame ${view.id}`}</h2>
              <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                {mission && !sweeping && (mission.queue().length > 0 || !mission.stats.startedAt) && (
                  <button className="btn hot lg" onClick={begin} disabled={!cfg || device === 'checking'}>
                    {mission.stats.startedAt ? 'Resume sweep' : 'Begin sweep'}
                  </button>
                )}
                {sweeping && (
                  <>
                    <button className="btn" onClick={() => (mission!.paused = !mission!.paused, mission!.emit())}>
                      {mission!.paused ? 'Resume' : 'Pause'}
                    </button>
                    <span className="small mono">
                      Nano {mission!.stats.nanoDone}/{mission!.stats.tilesKept} · {mission!.stats.nanoDone ? `${(mission!.stats.nanoMs / mission!.stats.nanoDone / 1000).toFixed(1)} s/tile` : ''}
                    </span>
                  </>
                )}
                <button className="btn sm ghost" onClick={() => fileRef.current?.click()} disabled={sweeping}>
                  Load drone photos
                </button>
                <input ref={fileRef} type="file" accept="image/jpeg" multiple hidden onChange={(e) => loadOwn(e.target.files)} />
              </div>
            </div>
            {view.kind === 'board' && (
              <div className="how">
                <div className="pix">
                  <h3>1 · Pixel screen</h3>
                  <p>Every tile of every frame, scored for colour anomaly and the subject's clothing colours. Milliseconds, free.</p>
                </div>
                <div className="nano">
                  <h3>2 · Gemini Nano</h3>
                  <p>Looks at the suspicious tiles at full resolution, on this laptop. Pixels never leave; works with no signal.</p>
                </div>
                <div className="cloud">
                  <h3>3 · Gemini cloud</h3>
                  <p>Gets only what the satellite link can afford: one-line reports first, then the one crop worth the bytes.</p>
                </div>
              </div>
            )}
            {loading && <div className="sheet-b small">{loading}</div>}
            {mission && view.kind === 'board' && <SectorBoard m={mission} onOpen={(id) => setView({ kind: 'photo', id })} />}
            {mission && view.kind === 'photo' && (
              <PhotoView
                m={mission}
                id={view.id}
                onBack={() => setView({ kind: 'board' })}
                onCand={(cid) => {
                  setFocus(cid);
                  document.getElementById(`cand-${cid}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
                }}
              />
            )}
          </section>
          <p className="foot">
            {demo?.credit} Uplink speeds are simulated; byte counts are the real sizes of what is sent. Kestrel assists trained searchers. It does not replace a search plan or a human
            review of every frame.
          </p>
        </div>

        <div className="col-right">
          {mission && cfg && (
            <ReviewQueue
              m={mission}
              link={link}
              budgetLeft={budgetLeft}
              estCropBytes={estCropBytes}
              onConfirm={(id) => mission.confirm(id)}
              onWords={sendWords}
              wordsBytes={wordsBytes}
              wordsBusy={wordsBusy}
              onFound={(c) => {
                if (c.state !== 'found') mission.setState(c.id, 'found');
                setDispatch(c);
              }}
              onOpenPhoto={(id) => setView({ kind: 'photo', id })}
              focus={focus}
            />
          )}
          {mission && <RadioLog log={mission.log} />}
        </div>
      </main>
      {dispatch && mission && cfg && <DispatchModal m={mission} c={dispatch} cfg={cfg} link={link} onClose={() => setDispatch(null)} />}
    </div>
  );
}
