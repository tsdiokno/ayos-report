import {
  REDACTION_FACE_MODEL_URL,
  REDACTION_MODEL_TIMEOUT_MS,
  REDACTION_ORT_ASSET_BASE,
  REDACTION_ORT_VERSION,
  REDACTION_PLATE_ENABLED,
  REDACTION_PLATE_MODEL_URL,
} from '@/lib/constants';
import { withTimeout } from '@/lib/asyncTimeout';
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
 * **Deterministic, same-origin runtime files.** `wasmPaths` is set to the explicit `.wasm`/
 * `.mjs` pair served from this origin under a version-stamped path
 * (`REDACTION_ORT_ASSET_BASE`), rather than to a directory prefix or a public CDN. A prefix
 * makes ORT pick a variant at run time (JSEP/asyncify/JSPI by browser feature), which means the
 * setup step cannot know what to force-download or how large it is; a CDN puts a third party on
 * the critical path of a privacy guarantee and can 404 a dev-tagged runtime without warning.
 * `scripts/sync-redaction-assets.mjs` copies the pair out of `node_modules` on every build, and
 * the version in the path is what makes the immutable cache rule in `public/_headers` honest.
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
/** The sessions that actually resolved, so "is this client still able to blur?" is answerable. */
let faceSession: OrtSession | null = null;
let plateSession: OrtSession | null = null;
let runtimeFiles: OrtRuntimeFiles | null = null;

async function loadRuntime(): Promise<OrtModule | null> {
  if (!runtimePromise) {
    runtimePromise = (async () => {
      try {
        const ort = await import('onnxruntime-web');
        // The served wasm pair was copied out of this exact package build, so a difference here
        // means `scripts/sync-redaction-assets.mjs` never ran. Fail visibly (a retryable
        // `runtime_unavailable`) rather than instantiating a mismatched glue/wasm pair.
        if (ort.env.versions.web !== REDACTION_ORT_VERSION) {
          console.warn(
            `[redaction] ONNX Runtime ${ort.env.versions.web} does not match the served ${REDACTION_ORT_VERSION}`
          );
          return null;
        }
        // No COOP/COEP on Workers: threading silently degrades, so be explicit.
        ort.env.wasm.numThreads = 1;
        ort.env.wasm.proxy = false;
        const files = ortRuntimeFiles();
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

/** The exact same-origin pair this runtime loads, so the setup step can stream those URLs. */
export function ortRuntimeFiles(): OrtRuntimeFiles {
  return {
    wasmUrl: `${REDACTION_ORT_ASSET_BASE}/ort-wasm-simd-threaded.wasm`,
    loaderUrl: `${REDACTION_ORT_ASSET_BASE}/ort-wasm-simd-threaded.mjs`,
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
        persist: true,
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
    else faceSession = session;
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
    else plateSession = session;
    return session;
  });
}

/**
 * True when a detector session is already built. Never triggers a fetch or a compile, so the
 * setup can ask "is the blur still able to run?" without paying for the answer.
 *
 * This is the fact `isRedactionWarm()` cannot supply on its own: a session build that timed out
 * after the setup published `ready` leaves the warm flag describing a capability the client no
 * longer has, and the retry the citizen is offered would then be a no-op forever.
 */
export function hasFaceSession(): boolean {
  return faceSession !== null;
}

/**
 * Drops both session promises (and the resolved sessions), keeping the downloaded bytes: the
 * weights are still in memory, so a rebuild re-compiles instead of re-downloading. Callers must
 * also clear their own `ready` flag — that flag belongs to `./preload`.
 */
export function resetRedactionSessions(): void {
  faceSessionPromise = null;
  plateSessionPromise = null;
  faceSession = null;
  plateSession = null;
}

/**
 * Ends the built sessions and frees their wasm instances, keeping the downloaded bytes.
 *
 * `resetRedactionSessions()` alone only forgets the handles: the ORT session — and with it the
 * wasm heap it grew for this photo — stays alive, so a rebuild has to grow a *second* heap while
 * the first one still holds its memory. On iOS that is exactly what turns one aborted inference
 * into a permanent failure, so a caller that means "throw this session away and try again" has to
 * release first. The weights are untouched, so the rebuild remains a local recompile.
 */
export async function releaseRedactionSessions(): Promise<void> {
  const sessions = [faceSession, plateSession].filter(
    (session): session is OrtSession => session !== null
  );
  resetRedactionSessions();
  for (const session of sessions) {
    try {
      await session.release();
    } catch (err) {
      // An ended instance has nothing left to free; the rebuild below is what matters.
      console.warn('[redaction] session release failed:', err);
    }
  }
}
