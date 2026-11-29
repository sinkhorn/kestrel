import { getGenerativeModel, InferenceMode, type GenerativeModel, type HybridParams, type Part } from 'firebase/ai';
import { getAIInstance, type KestrelConfig } from './firebase';
import { recordSpend, utf8Bytes, type Spend } from './link';

/**
 * Kestrel routes by *bandwidth*, not privacy or availability:
 *
 *  task       | mode              | why
 *  -----------|-------------------|------------------------------------------------
 *  inspect    | ONLY_ON_DEVICE    | full-res pixels can never cross a 2.4 kbps link
 *  confirm    | ONLY_IN_CLOUD     | one small crop, chosen by the budget, for a stronger eye
 *  fuse       | PREFER_IN_CLOUD   | Nano's words (bytes, not pixels) reasoned over by a big
 *             |                   | model; Nano does it itself when the link is down
 *  dispatch   | PREFER_ON_DEVICE  | 160-char field message; free and instant on device
 *  inspect_cl | ONLY_IN_CLOUD     | no Nano on this machine: the cloud inspects only the
 *             |                   | few tiles the budget can pay for (explicit, metered)
 */
export type Task = 'inspect' | 'inspect_cloud' | 'confirm' | 'fuse' | 'fuse_local' | 'dispatch';

export const TASK_MODE: Record<Task, InferenceMode> = {
  inspect: InferenceMode.ONLY_ON_DEVICE,
  inspect_cloud: InferenceMode.ONLY_IN_CLOUD,
  confirm: InferenceMode.ONLY_IN_CLOUD,
  fuse: InferenceMode.PREFER_IN_CLOUD,
  fuse_local: InferenceMode.ONLY_ON_DEVICE,
  dispatch: InferenceMode.PREFER_ON_DEVICE,
};

export type DeviceAvailability = 'checking' | 'unsupported' | 'unavailable' | 'downloadable' | 'downloading' | 'available';

interface LanguageModelStatic {
  availability(opts?: unknown): Promise<'unavailable' | 'downloadable' | 'downloading' | 'available'>;
}

export async function deviceAvailability(): Promise<DeviceAvailability> {
  const LM = (self as unknown as { LanguageModel?: LanguageModelStatic }).LanguageModel;
  if (!LM) return 'unsupported';
  try {
    return await LM.availability({
      expectedInputs: [{ type: 'text', languages: ['en'] }, { type: 'image' }],
      expectedOutputs: [{ type: 'text', languages: ['en'] }],
    });
  } catch {
    return 'unavailable';
  }
}

const cache = new Map<string, GenerativeModel>();

export function modelFor(task: Task, cfg: KestrelConfig, schema?: object, cloudModel?: string, mode?: InferenceMode): GenerativeModel {
  const m = mode ?? TASK_MODE[task];
  // The schema is part of the key: two prompts on the same task with different response
  // formats must not share a model (its responseConstraint is fixed at creation).
  const key = JSON.stringify([task, m, cloudModel ?? cfg.cloudModel, schema ?? null]);
  const hit = cache.get(key);
  if (hit) return hit;
  const withImage = task === 'inspect' || task === 'inspect_cloud' || task === 'confirm';
  const params: HybridParams = {
    mode: m,
    onDeviceParams: {
      createOptions: {
        expectedInputs: withImage ? [{ type: 'text', languages: ['en'] }, { type: 'image' }] : [{ type: 'text', languages: ['en'] }],
        expectedOutputs: [{ type: 'text', languages: ['en'] }],
      },
      promptOptions: schema ? { responseConstraint: schema } : undefined,
    },
    inCloudParams: {
      model: cloudModel ?? cfg.cloudModel,
      generationConfig: {
        temperature: 0.1,
        ...(schema ? { responseMimeType: 'application/json', responseJsonSchema: schema as never } : {}),
      },
    },
  };
  const gm = getGenerativeModel(getAIInstance(), params);
  cache.set(key, gm);
  return gm;
}

/** Ask Chrome to download / warm Gemini Nano. Must be called from a click. */
export async function warmUpDevice(cfg: KestrelConfig, onProgress: (p: number) => void): Promise<void> {
  await modelFor('inspect', cfg).initializeDeviceModel(onProgress);
}

export interface RunResult {
  text: string;
  where: 'in_cloud' | 'on_device';
  ms: number;
  bytesUp: number;
  model: string;
}

/** Exact bytes this request would put on the uplink: prompt text + image bytes. */
export function requestBytes(req: Array<string | Part>): number {
  let n = 0;
  for (const p of req) {
    if (typeof p === 'string') n += utf8Bytes(p);
    else if ('text' in p && p.text) n += utf8Bytes(p.text);
    else if ('inlineData' in p && p.inlineData) n += Math.floor((p.inlineData.data.length * 3) / 4);
  }
  return n;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Run one request through the hybrid SDK. The SDK's own `inferenceSource`
 * decides whether it was metered against the uplink. Cloud requests try the
 * primary model, then Remote-Config fallbacks (overloaded / quota errors), and
 * failed cloud attempts are still metered: their bytes left the laptop.
 */
export async function run(
  task: Task,
  cfg: KestrelConfig,
  req: Array<string | Part>,
  meta: { kind: Spend['kind']; label: string },
  schema?: object,
): Promise<RunResult> {
  const bytes = requestBytes(req);
  const chain =
    TASK_MODE[task] === InferenceMode.ONLY_ON_DEVICE
      ? [cfg.cloudModel]
      : [...new Set(task === 'inspect_cloud' ? [cfg.cloudFastModel, cfg.cloudModel] : [cfg.cloudModel, ...cfg.cloudFallbacks])];
  let lastErr: unknown;
  for (let i = 0; i < chain.length; i++) {
    const last = i === chain.length - 1;
    // Earlier models are cloud-only so an overloaded primary hands off to a backup *cloud* model;
    // only the last one keeps the task's own mode (which may drop to Nano when offline).
    const mode = !last && TASK_MODE[task] === InferenceMode.PREFER_IN_CLOUD && navigator.onLine ? InferenceMode.ONLY_IN_CLOUD : undefined;
    const t0 = performance.now();
    try {
      const res = await modelFor(task, cfg, schema, chain[i], mode).generateContent(req, last ? undefined : { timeout: cfg.cloudTimeoutMs });
      const text = res.response.text();
      const where = res.response.inferenceSource === 'in_cloud' ? 'in_cloud' : 'on_device';
      const ms = Math.round(performance.now() - t0);
      if (where === 'in_cloud') recordSpend({ kind: meta.kind, bytes, label: i ? `${meta.label} (backup model)` : meta.label, inference: 'in_cloud', ok: true });
      return { text, where, ms, bytesUp: where === 'in_cloud' ? bytes : 0, model: where === 'in_cloud' ? chain[i] : 'gemini-nano' };
    } catch (e) {
      lastErr = e;
      const msg = e instanceof Error ? e.message : String(e);
      const cloudTried = TASK_MODE[task] !== InferenceMode.ONLY_ON_DEVICE && navigator.onLine && !/on-?device|LanguageModel/i.test(msg);
      if (cloudTried) recordSpend({ kind: meta.kind, bytes, label: `${meta.label}: ${chain[i]} failed`, inference: 'in_cloud', ok: false });
      if (last || !cloudTried) break;
      await sleep(400 * (i + 1));
    }
  }
  throw lastErr;
}

export function parseJson<T>(text: string): T {
  const cleaned = text.trim().replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '');
  try {
    return JSON.parse(cleaned) as T;
  } catch {
    const a = cleaned.indexOf('{'), b = cleaned.lastIndexOf('}');
    if (a >= 0 && b > a) return JSON.parse(cleaned.slice(a, b + 1)) as T;
    throw new Error('Model returned malformed JSON');
  }
}
