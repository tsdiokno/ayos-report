import { REDACTION_FACE_MODEL_URL, REDACTION_MODEL_TIMEOUT_MS } from '@/lib/constants';

/**
 * Lazily-loaded ONNX Runtime + face-detector session.
 *
 * The runtime is the `onnxruntime-web` copy already in the dependency graph (pinned to the
 * version `@huggingface/transformers` resolves, so there is exactly one ORT and one WASM
 * download). Nothing here runs until a photo is selected, and nothing is imported by the
 * server bundle — `next.config.ts` aliases `onnxruntime-web$` to `false` for the server.
 *
 * Threads are unavailable on Workers without COOP/COEP, so the runtime is pinned to a single
 * thread and no proxy worker. The WASM binary is fetched from the same pinned CDN path
 * transformers already uses; the browser cache makes the second consumer free.
 */

type OrtModule = typeof import('onnxruntime-web');
type OrtSession = import('onnxruntime-web').InferenceSession;

let runtimePromise: Promise<OrtModule | null> | null = null;
let faceSessionPromise: Promise<OrtSession | null> | null = null;
let configuredProbe: Promise<boolean> | null = null;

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
 * Cheap, cached availability probe. A deployment without the model asset behaves exactly
 * like the pre-redaction pipeline (no detect pass, no notice), so shipping the seam ahead of
 * the weights cannot regress a single upload.
 */
export function isRedactionConfigured(): Promise<boolean> {
  if (typeof window === 'undefined' || typeof fetch !== 'function') {
    return Promise.resolve(false);
  }
  if (!configuredProbe) {
    configuredProbe = withTimeout(
      fetch(REDACTION_FACE_MODEL_URL, { method: 'HEAD', cache: 'force-cache' }).then(
        (response) => response.ok
      ),
      REDACTION_MODEL_TIMEOUT_MS
    )
      .then((ok) => Boolean(ok))
      // A transient network failure must not disable redaction for the whole page.
      .catch(() => {
        configuredProbe = null;
        return false;
      });
  }
  return configuredProbe;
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
    faceSessionPromise = withTimeout(createSession(REDACTION_FACE_MODEL_URL), REDACTION_MODEL_TIMEOUT_MS);
  }
  return faceSessionPromise.then((session) => {
    // Retry on the next selection instead of caching a failure for the session.
    if (!session) faceSessionPromise = null;
    return session;
  });
}
