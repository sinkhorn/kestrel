import { useSyncExternalStore } from 'react';
import type { Mission } from '../lib/mission';

export function useMission(m: Mission | null) {
  useSyncExternalStore(m ? m.subscribe : () => () => {}, m ? m.getVersion : () => 0);
}

/** A hovering kestrel, wings spread, over a target ring. */
export function Mark({ size = 30, color = '#ff5a14' }: { size?: number; color?: string }) {
  return (
    <svg className="mark" width={size} height={size} viewBox="0 0 64 64" aria-hidden>
      <circle cx="32" cy="40" r="17" fill="none" stroke="#efe9d8" strokeOpacity="0.35" strokeWidth="2" strokeDasharray="3 4" />
      <path
        d="M32 14 L36 22 L60 18 L40 30 L37 44 L32 40 L27 44 L24 30 L4 18 L28 22 Z"
        fill={color}
        stroke="#1b2225"
        strokeWidth="1.5"
        strokeLinejoin="round"
      />
      <circle cx="32" cy="40" r="2.5" fill="#efe9d8" />
    </svg>
  );
}

export const hhmmss = (t: number) => new Date(t).toTimeString().slice(0, 8);

export function Stage({ s }: { s: 'pix' | 'nano' | 'cloud' | 'found' }) {
  const label = { pix: 'Pixel screen', nano: 'Gemini Nano', cloud: 'Gemini cloud', found: 'Operator' }[s];
  const color = { pix: 'var(--pix)', nano: 'var(--nano)', cloud: 'var(--cloud)', found: 'var(--found)' }[s];
  return (
    <span className="cond tiny" style={{ color, fontWeight: 700 }}>
      {label}
    </span>
  );
}
