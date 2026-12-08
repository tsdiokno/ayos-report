import {
  REDACTION_FACE_MODEL_URL,
  REDACTION_MODEL_TIMEOUT_MS,
  REDACTION_PLATE_ENABLED,
  REDACTION_PLATE_MODEL_URL,
} from '@/lib/constants';
import { downloadAsset, getCachedAssetBytes } from './assets';

/**
 * ONNX Runtime + detector sessions for the client-only redaction step.
 *
 * The runtime is the `onnxruntime-web` copy already in the dependency graph (pinned to the
 * version `@huggingface/transformers` resolves, so there is exactly one ORT). Nothing here is
 * imported by the server bundle — `next.config.ts` aliases `onnxruntime-web$` to `false` for
 * the server.
 *
 * Threads are unavailable on Workers without COOP/COEP, so the runtime is pinned to a single
 * thread and no proxy worker.
 *
 * **Deterministic runtime files.** `wasmPaths` is set to the explicit `.wasm`/`.mjs` pair of
 * the default (non-JSEP) build rather than to a directory prefix. A prefix makes ORT pick a
 * variant at run time (JSEP/asyncify/JSPI by browser feature), which means the setup step
 * cannot know what to force-download or how large it is. Naming both files pins one 14 MB pair
 * that only serves the `wasm` execution provider this deployment uses, and lets
 * `preloadRedaction()` stream exactly those URLs into the browser cache ORT then reads from.
 *
 * `startRedactionPreload()` in `./preload` is the only entry point: it downloads these assets
 * with progress and then calls `getFaceSession()`/`getPlateSession()`, which build their
 * sessions from the already-downloaded bytes.
 */

type OrtModule = typeof import('onnxruntime-web');
type OrtSession = import('onnxruntime-web').InferenceSession;

export interface OrtRuntimeFiles {
  wasmUrl: string;
  loaderUrl: string;
}

let runtimePromise: Promise<OrtModule | null> | null = null;
let faceSessionPromise: Promise<OrtSession | null> | null = null;
let plateSessionPromise: Promise<OrtSession | null> | null = null;
let runtimeFiles: OrtRuntimeFiles | null = null;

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
        const files = ortRuntimeFiles(ort);
        // Pin both files: one known download for the setup step, one known cache entry for ORT.
        ort.env.wasm.wasmPaths = { wasm: files.wasmUrl, mjs: files.loaderUrl };
        runtimeFiles = files;
        return ort;
      } catch (err) {
        console.warn('[redaction] ONNX Runtime unavailable:', err);
        return null;
      }
    })();
  }
  return runtimePromise;
}

/** The exact CDN pair this runtime loads, so the setup step can stream those two URLs. */
export function ortRuntimeFiles(ort: OrtModule): OrtRuntimeFiles {
  const base = `https://cdn.jsdelivr.net/npm/onnxruntime-web@${ort.env.versions.web}/dist/`;
  return {
    wasmUrl: `${base}ort-wasm-simd-threaded.wasm`,
    loaderUrl: `${base}ort-wasm-simd-threaded.mjs`,
  };
}

/** Runtime files for the loaded runtime, or `null` before `getOrtRuntime()` resolves. */
export function getOrtRuntimeFiles(): OrtRuntimeFiles | null {
  return runtimeFiles;
}

/** ONNX Runtime module (lazy, cached). Exported so the seam can build input tensors. */
export async function getOrtRuntime(): Promise<OrtModule | null> {
  return loadRuntime();
}

async function createSession(url: string): Promise<OrtSession | null> {
  const ort = await loadRuntime();
  if (!ort) return null;
  try {
    // The setup step already streamed the weights; only a bypassing caller pays the fetch.
    let bytes = getCachedAssetBytes(url);
    if (!bytes) {
      const downloaded = await downloadAsset(url, {
        keepBytes: true,
        timeoutMs: REDACTION_MODEL_TIMEOUT_MS,
      });
      bytes = downloaded.bytes;
    }
    if (!bytes) {
      console.warn(`[redaction] model unavailable: ${url}`);
      return null;
    }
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
