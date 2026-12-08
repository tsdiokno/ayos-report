import {
  REDACTION_FACE_MODEL_URL,
  REDACTION_MODEL_TIMEOUT_MS,
  REDACTION_PLATE_ENABLED,
  REDACTION_PLATE_MODEL_URL,
} from '@/lib/constants';
import { isSlowOrOfflineConnection } from './connection';

/**
 * Lazily-loaded ONNX Runtime + detector sessions, plus the warm-up seam.
 *
 * The runtime is the `onnxruntime-web` copy already in the dependency graph (pinned to the
 * version `@huggingface/transformers` resolves, so there is exactly one ORT and one WASM
 * download). Nothing here runs until `warmRedaction()` is called, and nothing is imported by
 * the server bundle — `next.config.ts` aliases `onnxruntime-web$` to `false` for the server.
 *
 * Threads are unavailable on Workers without COOP/COEP, so the runtime is pinned to a single
 * thread and no proxy worker. The WASM binary is fetched from the same pinned CDN path
 * transformers already uses; the browser cache makes the second consumer free.
 *
 * `warmRedaction()` is the seam a first-visit preload calls: idempotent, cached, and it never
 * throws, so a splash page and the upload surface can both await it without coordinating.
 */

type OrtModule = typeof import('onnxruntime-web');
type OrtSession = import('onnxruntime-web').InferenceSession;

let runtimePromise: Promise<OrtModule | null> | null = null;
let faceSessionPromise: Promise<OrtSession | null> | null = null;
let plateSessionPromise: Promise<OrtSession | null> | null = null;
let warmPromise: Promise<boolean> | null = null;
let warmReady = false;
const modelProbes = new Map<string, Promise<boolean>>();

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T | null> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(null), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      () => {
        clearTimeout(timer);
        resolve(null);
      }
    );
  });
}

async function loadRuntime(): Promise<OrtModule | null> {
  if (!runtimePromise) {
    runtimePromise = (async () => {
      try {
        const ort = await import('onnxruntime-web');
        // No COOP/COEP on Workers: threading silently degrades, so be explicit.
        ort.env.wasm.numThreads = 1;
        ort.env.wasm.proxy = false;
        // Same pinned path transformers uses, so the WASM binary is shared and cached.
        ort.env.wasm.wasmPaths = `https://cdn.jsdelivr.net/npm/onnxruntime-web@${ort.env.versions.web}/dist/`;
        return ort;
      } catch (err) {
        console.warn('[redaction] ONNX Runtime unavailable:', err);
        return null;
      }
    })();
  }
  return runtimePromise;
}

/**
 * Cheap, cached availability probe for one model asset. A deployment without the weights
 * behaves exactly like the pre-redaction pipeline (no detect pass, no notice), so shipping the
 * seam ahead of the weights cannot regress a single upload.
 */
function probeRedactionModel(url: string): Promise<boolean> {
  if (typeof window === 'undefined' || typeof fetch !== 'function') {
    return Promise.resolve(false);
  }
  const cached = modelProbes.get(url);
  if (cached) return cached;

  const probe = withTimeout(
    fetch(url, { method: 'HEAD', cache: 'force-cache' }).then((response) => response.ok),
    REDACTION_MODEL_TIMEOUT_MS
  )
    .then((ok) => Boolean(ok))
    // A transient network failure must not disable redaction for the whole page.
    .catch(() => {
      modelProbes.delete(url);
      return false;
    });

  modelProbes.set(url, probe);
  return probe;
}

/** Face redaction is available (the plate pass is additive and never gates this). */
export function isRedactionConfigured(): Promise<boolean> {
  return probeRedactionModel(REDACTION_FACE_MODEL_URL);
}

/**
 * Loads every enabled detector ahead of the first selection and reports whether this page is
 * now warm. Never throws: a failure simply leaves the page cold, so the next selection retries
 * under the longer cold budget.
 *
 * Skipped entirely for Save-Data / 2G / offline clients — downloading weights they did not ask
 * for is worse than the manual blur tool offered instead.
 */
export function warmRedaction(): Promise<boolean> {
  if (warmReady) return Promise.resolve(true);
  if (warmPromise) return warmPromise;
  if (typeof window === 'undefined') return Promise.resolve(false);
  if (isSlowOrOfflineConnection()) return Promise.resolve(false);

  warmPromise = (async () => {
    const [face, plate] = await Promise.all([getFaceSession(), getPlateSession()]);
    const ready = Boolean(face) && (!REDACTION_PLATE_ENABLED || Boolean(plate));
    if (ready) {
      warmReady = true;
    } else {
      // Retry on the next selection instead of caching a failure for the session.
      warmPromise = null;
    }
    return ready;
  })();

  return warmPromise;
}

/** True once `warmRedaction()` loaded the models for this page (the warm budget applies). */
export function isRedactionWarm(): boolean {
  return warmReady;
}

/** ONNX Runtime module (lazy, cached). Exported so the seam can build input tensors. */
export async function getOrtRuntime(): Promise<OrtModule | null> {
  return loadRuntime();
}

async function createSession(url: string): Promise<OrtSession | null> {
  const ort = await loadRuntime();
  if (!ort) return null;
  try {
    const response = await fetch(url, { cache: 'force-cache' });
    if (!response.ok) {
      console.warn(`[redaction] model unavailable (HTTP ${response.status})`);
      return null;
    }
    const bytes = new Uint8Array(await response.arrayBuffer());
    return await ort.InferenceSession.create(bytes, {
      executionProviders: ['wasm'],
      graphOptimizationLevel: 'all',
    });
  } catch (err) {
    console.warn('[redaction] model init failed:', err);
    return null;
  }
}

/** Cached face-detector session, or `null` when the model or runtime cannot be loaded. */
export function getFaceSession(): Promise<OrtSession | null> {
  if (!faceSessionPromise) {
    faceSessionPromise = withTimeout(
      createSession(REDACTION_FACE_MODEL_URL),
      REDACTION_MODEL_TIMEOUT_MS
    );
  }
  return faceSessionPromise.then((session) => {
    // Retry on the next selection instead of caching a failure for the session.
    if (!session) faceSessionPromise = null;
    return session;
  });
}

/** Cached plate-detector session, or `null` until a license-clean model is deployed. */
export function getPlateSession(): Promise<OrtSession | null> {
  if (!REDACTION_PLATE_ENABLED) return Promise.resolve(null);
  if (!plateSessionPromise) {
    plateSessionPromise = withTimeout(
      createSession(REDACTION_PLATE_MODEL_URL),
      REDACTION_MODEL_TIMEOUT_MS
    );
  }
  return plateSessionPromise.then((session) => {
    if (!session) plateSessionPromise = null;
    return session;
  });
}
