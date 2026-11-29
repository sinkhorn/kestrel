import type { Subject } from '../lib/search';

const PRESETS: Array<{ color: string; hex: string }> = [
  { color: 'red', hex: '#c8202a' },
  { color: 'orange', hex: '#f0781e' },
  { color: 'yellow', hex: '#f2d230' },
  { color: 'blue', hex: '#2850b4' },
  { color: 'white', hex: '#f2f2f2' },
  { color: 'black', hex: '#1e1e1e' },
];

export function SubjectCard({ s, onChange, locked }: { s: Subject; onChange: (s: Subject) => void; locked: boolean }) {
  const set = (k: keyof Subject, v: string) => onChange({ ...s, [k]: v });
  return (
    <section className="sheet reg">
      <div className="sheet-h">
        <h2>Subject</h2>
        <span className="form">Missing person report</span>
      </div>
      <div className="sheet-b">
        <div className="field">
          <label>Name</label>
          <input value={s.name} onChange={(e) => set('name', e.target.value)} disabled={locked} />
        </div>
        <div className="field">
          <label>Profile</label>
          <input value={s.profile} onChange={(e) => set('profile', e.target.value)} disabled={locked} />
        </div>
        <div className="field">
          <label>Age</label>
          <input value={s.age} onChange={(e) => set('age', e.target.value)} disabled={locked} />
        </div>
        <div className="field" style={{ alignItems: 'start' }}>
          <label style={{ paddingTop: 5 }}>Wearing</label>
          <div className="garments">
            {s.garments.map((g, i) => (
              <span className="garment" key={i}>
                <input
                  type="color"
                  value={g.hex}
                  disabled={locked}
                  onChange={(e) => onChange({ ...s, garments: s.garments.map((x, j) => (j === i ? { ...x, hex: e.target.value } : x)) })}
                  title="Colour the pixel screen looks for"
                />
                {g.color} {g.item}
                {!locked && (
                  <button onClick={() => onChange({ ...s, garments: s.garments.filter((_, j) => j !== i) })} aria-label="remove">
                    ×
                  </button>
                )}
              </span>
            ))}
            {!locked && (
              <select
                value=""
                onChange={(e) => {
                  const p = PRESETS.find((x) => x.color === e.target.value);
                  if (p) onChange({ ...s, garments: [...s.garments, { item: 'jacket', color: p.color, hex: p.hex }] });
                }}
                style={{ fontSize: 12 }}
              >
                <option value="">+ colour</option>
                {PRESETS.map((p) => (
                  <option key={p.color}>{p.color}</option>
                ))}
              </select>
            )}
          </div>
        </div>
        <div className="field">
          <label>Gear</label>
          <input value={s.gear} onChange={(e) => set('gear', e.target.value)} disabled={locked} />
        </div>
        <div className="field">
          <label>Last seen</label>
          <input value={s.lastSeen} onChange={(e) => set('lastSeen', e.target.value)} disabled={locked} />
        </div>
        <div className="field" style={{ alignItems: 'start' }}>
          <label style={{ paddingTop: 5 }}>Notes</label>
          <textarea rows={2} value={s.notes} onChange={(e) => set('notes', e.target.value)} disabled={locked} />
        </div>
        <p className="tiny muted" style={{ margin: '6px 0 0' }}>
          Clothing colours steer the pixel screen; the description steers Gemini Nano and the cloud.
        </p>
      </div>
    </section>
  );
}
