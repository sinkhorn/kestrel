import { initializeApp, type FirebaseApp } from 'firebase/app';
import { initializeAppCheck, ReCaptchaEnterpriseProvider, ReCaptchaV3Provider } from 'firebase/app-check';
import { getAuth, onAuthStateChanged, signInAnonymously, type User } from 'firebase/auth';
import { initializeFirestore, persistentLocalCache, type Firestore } from 'firebase/firestore';
import { fetchAndActivate, getRemoteConfig, getValue, type RemoteConfig } from 'firebase/remote-config';
import { getAI, GoogleAIBackend, type AI } from 'firebase/ai';

const env = import.meta.env;

export const firebaseConfig = {
  apiKey: env.VITE_FIREBASE_API_KEY,
  authDomain: env.VITE_FIREBASE_AUTH_DOMAIN,
  projectId: env.VITE_FIREBASE_PROJECT_ID,
  storageBucket: env.VITE_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: env.VITE_FIREBASE_MESSAGING_SENDER_ID,
  appId: env.VITE_FIREBASE_APP_ID,
};

export const isConfigured = Boolean(firebaseConfig.apiKey && firebaseConfig.projectId && firebaseConfig.appId);

/**
 * Remote Config holds Kestrel's search policy so incident command can retune it
 * between flights without a redeploy. Keys are prefixed because the Firebase
 * project's Remote Config template is shared with another app.
 */
const REMOTE_DEFAULTS: Record<string, string | number | boolean> = {
  kestrel_cloud_model: 'gemini-3.8-flash',
  kestrel_cloud_fallbacks: 'gemini-3.5-flash-lite',
  kestrel_cloud_timeout_ms: 12000,
  kestrel_cloud_fast_model: 'gemini-3.5-flash-lite',
  kestrel_screen_keep: 12,
  kestrel_grid: '8x6',
  kestrel_nano_min_conf: 0.6,
  kestrel_crop_px: 224,
  kestrel_crop_quality: 0.62,
  kestrel_default_link: 'iridium',
  kestrel_default_budget_kb: 64,
  kestrel_second_look: true,
};

let app: FirebaseApp | null = null;
let ai: AI | null = null;
let db: Firestore | null = null;
let rc: RemoteConfig | null = null;

if (isConfigured && typeof window !== 'undefined') {
  app = initializeApp(firebaseConfig);

  // App Check is required by Firebase AI Logic. Local dev uses the debug provider
  // (token registered in the console, never committed).
  if (env.DEV || env.VITE_APPCHECK_DEBUG === 'true') {
    (self as unknown as { FIREBASE_APPCHECK_DEBUG_TOKEN: string | boolean }).FIREBASE_APPCHECK_DEBUG_TOKEN =
      env.VITE_APPCHECK_DEBUG_TOKEN || true;
  }
  const enterpriseKey = env.VITE_RECAPTCHA_ENTERPRISE_KEY as string | undefined;
  const v3Key = env.VITE_RECAPTCHA_V3_KEY as string | undefined;
  if (enterpriseKey || v3Key || env.DEV) {
    initializeAppCheck(app, {
      provider: enterpriseKey ? new ReCaptchaEnterpriseProvider(enterpriseKey) : new ReCaptchaV3Provider(v3Key || 'debug-only'),
      isTokenAutoRefreshEnabled: true,
    });
  }

  ai = getAI(app, { backend: new GoogleAIBackend() });
  // Offline-first: findings are written locally and synced when a link exists.
  db = initializeFirestore(app, { localCache: persistentLocalCache() });

  rc = getRemoteConfig(app);
  rc.settings.minimumFetchIntervalMillis = env.DEV ? 60_000 : 3_600_000;
  rc.defaultConfig = REMOTE_DEFAULTS;
}


export interface KestrelConfig {
  cloudModel: string;
  cloudFallbacks: string[];
  cloudTimeoutMs: number;
  /** fast model for per-tile inspection when this browser has no Nano */
  cloudFastModel: string;
  /** tiles per photo that the pixel screen passes to Gemini Nano */
  screenKeep: number;
  cols: number;
  rows: number;
  nanoMinConf: number;
  cropPx: number;
  cropQuality: number;
  defaultLink: string;
  defaultBudgetKb: number;
  /** run Nano's skeptical second look on every candidate */
  secondLook: boolean;
  source: 'remote' | 'default';
}

export async function loadConfig(): Promise<KestrelConfig> {
  let source: 'remote' | 'default' = 'default';
  if (rc) {
    try {
      await fetchAndActivate(rc);
      source = getValue(rc, 'kestrel_screen_keep').getSource() === 'remote' ? 'remote' : 'default';
    } catch {
      /* offline: defaults */
    }
  }
  const s = (k: string) => (rc ? getValue(rc, k).asString() : String(REMOTE_DEFAULTS[k]));
  const n = (k: string) => (rc ? getValue(rc, k).asNumber() : Number(REMOTE_DEFAULTS[k]));
  const [cols, rows] = s('kestrel_grid').split('x').map((v) => Math.max(2, Math.min(16, Number(v) || 0)));
  return {
    cloudModel: s('kestrel_cloud_model'),
    cloudFallbacks: s('kestrel_cloud_fallbacks').split(',').map((x) => x.trim()).filter(Boolean),
    cloudTimeoutMs: n('kestrel_cloud_timeout_ms') || 12000,
    cloudFastModel: s('kestrel_cloud_fast_model') || 'gemini-3.5-flash-lite',
    screenKeep: Math.max(1, Math.round(n('kestrel_screen_keep') || 12)),
    cols: cols || 8,
    rows: rows || 6,
    nanoMinConf: n('kestrel_nano_min_conf') || 0.6,
    cropPx: n('kestrel_crop_px') || 224,
    cropQuality: n('kestrel_crop_quality') || 0.62,
    defaultLink: s('kestrel_default_link') || 'iridium',
    defaultBudgetKb: n('kestrel_default_budget_kb') || 64,
    secondLook: rc ? getValue(rc, 'kestrel_second_look').asBoolean() : true,
    source,
  };
}

export function getAIInstance(): AI {
  if (!ai) throw new Error('Firebase is not configured. Copy .env.example to .env.local and fill it in.');
  return ai;
}

export function getDb(): Firestore | null {
  return db;
}

export function watchUser(cb: (u: User | null) => void): () => void {
  if (!app) {
    cb(null);
    return () => {};
  }
  const auth = getAuth(app);
  return onAuthStateChanged(auth, (u) => {
    if (u) cb(u);
    else signInAnonymously(auth).catch(() => cb(null));
  });
}
