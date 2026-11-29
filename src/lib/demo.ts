import type { Subject } from './search';

export interface DemoFrame {
  file: string;
  /** person boxes in this (resized) image, from the HERIDAL annotations */
  boxes: number[][];
}

export interface DemoManifest {
  name: string;
  area: string;
  credit: string;
  frames: DemoFrame[];
  subject: Subject;
}

export async function loadDemoManifest(): Promise<DemoManifest> {
  const r = await fetch('/demo/manifest.json');
  if (!r.ok) throw new Error('Demo mission not found');
  return r.json();
}

export async function loadDemoFrames(m: DemoManifest, onEach?: (i: number) => void): Promise<Array<{ name: string; blob: Blob; truth: number[][] }>> {
  const out: Array<{ name: string; blob: Blob; truth: number[][] }> = [];
  for (let i = 0; i < m.frames.length; i++) {
    const f = m.frames[i];
    const blob = await (await fetch(`/demo/${f.file}`)).blob();
    out.push({ name: f.file, blob, truth: f.boxes });
    onEach?.(i + 1);
  }
  return out;
}

export const BLANK_SUBJECT: Subject = {
  name: '',
  age: '',
  profile: 'Hiker',
  garments: [],
  gear: '',
  lastSeen: '',
  notes: '',
};
