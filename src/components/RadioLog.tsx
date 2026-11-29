import { useEffect, useRef } from 'react';
import type { LogLine } from '../lib/mission';
import { hhmmss } from './bits';

export function RadioLog({ log }: { log: LogLine[] }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    ref.current?.scrollTo({ top: ref.current.scrollHeight });
  }, [log.length]);
  return (
    <section className="sheet reg">
      <div className="sheet-h">
        <h2>Radio log</h2>
        <span className="form">ICS-309 style</span>
      </div>
      <div className="radio" ref={ref}>
        {log.length === 0 && <div className="t">Standing by.</div>}
        {log.map((l, i) => (
          <div className="ln" key={i}>
            <span className="t">{hhmmss(l.at)}</span>
            <span className={`s ${l.src}`}>{l.src}</span>
            <span className={l.tone}>{l.text}</span>
          </div>
        ))}
      </div>
    </section>
  );
}
