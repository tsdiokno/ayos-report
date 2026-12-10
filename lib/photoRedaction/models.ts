import {
  REDACTION_DETECT_MAX_PX,
  REDACTION_FACE_MODEL_URL,
  REDACTION_MODEL_TIMEOUT_MS,
  REDACTION_ORT_ASSET_BASE,
  REDACTION_ORT_VERSION,
  REDACTION_PLATE_ENABLED,
  REDACTION_PLATE_MODEL_URL,
  REDACTION_WARMUP_TIMEOUT_MS,
} from '@/lib/constants';
import { withTimeoutOutcome, type TimeoutOutcome } from '@/lib/asyncTimeout';
import { downloadAsset, getCachedAssetBytes } from './assets';
import { classifyRunFailure, type RedactionRunFailure } from './runFailure';

/**
 * ONNX Runtime + detector sessions for the client-only redaction step.
 *
 * The runtime is the `onnxruntime-web` copy pinned in `package.json` (one ORT in the graph: the
 * client gate borrows this very module instead of loading a second one). It is imported through
 * the explicit **wasm-only** entry, `onnxruntime-web/wasm`, because the package root's browser
 * default is the JSEP bundle: its glue is compiled against the `.jsep` wasm pair, while the files
 * this deployment serves (and force-downloads) are the plain non-JSEP pair. That mismatch builds a
 * session and then refuses the first `run()`. Nothing here is imported by the server bundle —
 * `next.config.ts` aliases both the root and the `/wasm` subpath to `false` for the server.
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

type OrtModule = typeof import('onnxruntime-web/wasm');
type OrtSession = import('onnxruntime-web/wasm').InferenceSession;
type OrtTensor = import('onnxruntime-web/wasm').Tensor;
type OrtSessionOptions = import('onnxruntime-web/wasm').InferenceSession.SessionOptions;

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
/** `ort.env.versions.web`, captured at load for the copied report. */
let loadedOrtVersion: string | null = null;
/** Sessions currently inside `run()`, including runs a bound has already given up on. */
let activeRuns = 0;

async function loadRuntime(): Promise<OrtModule | null> {
  if (!runtimePromise) {
    runtimePromise = (async () => {
      try {
        // **The explicit wasm-only entry, not the package root.** The root export's browser
        // default is `ort.bundle.min.mjs`, which is the JSEP build: its glue is compiled against
        // `ort-wasm-simd-threaded.jsep.{mjs,wasm}`, while `wasmPaths` below pins the *non-JSEP*
        // pair that `scripts/sync-redaction-assets.mjs` serves. That mismatch instantiates and
        // creates a session, then refuses the first `run()` in ~100 ms — indistinguishable from a
        // budget or tensor fault in a copied report. `onnxruntime-web/wasm` resolves to
        // `ort.wasm.bundle.min.mjs`, which loads exactly the pair this deployment pins, and it
        // drops the JSEP/asyncify loader chunks from the client bundle.
        const ort = await import('onnxruntime-web/wasm');
        loadedOrtVersion = ort.env.versions.web ?? null;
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

/**
 * Session options, tried in order. `all` is the fast path; the second step is the conservative one
 * for a device where optimisation fuses a node the wasm EP cannot execute (an int8/QDQ export is
 * the usual trigger), and it drops the arena and the memory pattern, which lowers the peak wasm
 * heap on iOS. A step is only accepted after its warm-up inference succeeds, so a session that
 * cannot run never reaches a photo.
 */
const SESSION_LADDER: readonly { label: string; options: OrtSessionOptions }[] = [
  { label: 'all', options: { executionProviders: ['wasm'], graphOptimizationLevel: 'all' } },
  {
    label: 'basic',
    options: {
      executionProviders: ['wasm'],
      graphOptimizationLevel: 'basic',
      enableCpuMemArena: false,
      enableMemPattern: false,
    },
  },
];

/** Why no usable session exists: which stage failed and how. Closed vocabulary. */
export type RedactionSessionFailure = `create:${RedactionRunFailure}` | `warmup:${RedactionRunFailure}`;

export interface RedactionSessionFacts {
  /** 1-based ladder step that produced the live session (`2` = the conservative step). */
  step?: number;
  /** `ok` once a synthetic inference succeeded; otherwise the cause that stopped the ladder. */
  warmup?: 'ok' | RedactionSessionFailure;
}

let sessionFacts: RedactionSessionFacts = {};

/** Facts about the last session build, for the copied report. */
export function getRedactionSessionFacts(): RedactionSessionFacts {
  return { ...sessionFacts };
}

function recordSessionFailure(failure: RedactionSessionFailure): void {
  // The first cause is the informative one: it names the state this device was in before any
  // fallback changed it. A later step failing the same way adds nothing.
  if (!sessionFacts.warmup) sessionFacts = { ...sessionFacts, warmup: failure };
}

async function releaseQuietly(session: OrtSession): Promise<void> {
  try {
    await session.release();
  } catch (err) {
    console.warn('[redaction] session release failed:', err);
  }
}

/**
 * Runs one inference under a budget, and keeps counting the *underlying* run while it does.
 *
 * The count is what makes `releaseRedactionSessions()` safe: a bound that gives up does not end the
 * wasm call, so releasing that session would abort a live run and produce the very failure class
 * this pipeline reports.
 */
export function runSessionBounded<T>(run: Promise<T>, budgetMs: number): Promise<TimeoutOutcome<T>> {
  activeRuns += 1;
  const settle = () => {
    activeRuns = Math.max(0, activeRuns - 1);
  };
  void run.then(settle, settle);
  return withTimeoutOutcome(run, budgetMs);
}

/**
 * One synthetic inference at the session's *own* declared input shape.
 *
 * This is the only proof that a built session can execute here. It also bisects the two causes a
 * copied report cannot separate: a warm-up that fails means the runtime, model or options cannot
 * run on this device (independent of any photo), while a warm-up that passes and a photo run that
 * fails points at the frame the step built.
 */
function buildWarmupTensor(ort: OrtModule, session: OrtSession): OrtTensor | null {
  const meta = session.inputMetadata?.[0];
  if (!meta || !meta.isTensor || meta.type !== 'float32' || meta.shape.length === 0) return null;
  const dims = meta.shape.map((dim, index) =>
    typeof dim === 'number' && dim > 0 ? dim : index === 0 ? 1 : REDACTION_DETECT_MAX_PX
  );
  const size = dims.reduce((total, dim) => total * dim, 1);
  // Bound the probe to what a detect frame can legitimately be: a symbolic export that resolves to
  // something enormous must not become an allocation on a phone.
  if (!Number.isFinite(size) || size <= 0 || size > REDACTION_DETECT_MAX_PX ** 2 * 4) return null;
  // Zero-filled: the probe carries no pixels at all.
  return new ort.Tensor('float32', new Float32Array(size), dims);
}

async function probeSession(
  ort: OrtModule,
  session: OrtSession
): Promise<RedactionSessionFailure | null> {
  const tensor = buildWarmupTensor(ort, session);
  const inputName = session.inputNames[0];
  // Nothing synthetic to feed (an unusual export): the first real photo is the probe, and its
  // cause still reaches the report through `DetectRunFailedError`.
  if (!tensor || !inputName) return null;
  const outcome = await runSessionBounded(
    session.run({ [inputName]: tensor }),
    REDACTION_WARMUP_TIMEOUT_MS
  );
  if (outcome.kind === 'settled') return null;
  if (outcome.kind === 'timeout') return 'warmup:timeout';
  return `warmup:${classifyRunFailure(outcome.error)}`;
}

async function createSessionWithLadder(
  ort: OrtModule,
  bytes: Uint8Array
): Promise<OrtSession | null> {
  for (const [index, step] of SESSION_LADDER.entries()) {
    let session: OrtSession;
    try {
      session = await ort.InferenceSession.create(bytes, step.options);
    } catch (err) {
      recordSessionFailure(`create:${classifyRunFailure(err)}`);
      console.warn(`[redaction] session step=${step.label} create failed:`, err);
      continue;
    }
    const failure = await probeSession(ort, session);
    if (!failure) {
      sessionFacts = { step: index + 1, warmup: 'ok' };
      return session;
    }
    recordSessionFailure(failure);
    console.warn(`[redaction] session step=${step.label} warm-up failed cause=${failure}`);
    // Release before the next attempt: two live wasm heaps is the one thing a phone on a
    // Philippine mobile network cannot afford, and the retry needs the headroom.
    await releaseQuietly(session);
  }
  return null;
}

async function resolveWeights(url: string): Promise<Uint8Array | null> {
  // The setup step already streamed the weights; only a bypassing caller pays the fetch.
  const cached = getCachedAssetBytes(url);
  if (cached) return cached;
  const downloaded = await downloadAsset(url, {
    keepBytes: true,
    timeoutMs: REDACTION_MODEL_TIMEOUT_MS,
    persist: true,
  });
  if (!downloaded.bytes) console.warn(`[redaction] model unavailable: ${url}`);
  return downloaded.bytes;
}

async function createSession(url: string): Promise<OrtSession | null> {
  const ort = await loadRuntime();
  if (!ort) return null;
  // A new build is a new fact: without this, a session that once worked would keep reporting
  // `warmup=ok` forever and hide the cause of the rebuild that just failed.
  sessionFacts = {};
  try {
    const bytes = await resolveWeights(url);
    if (!bytes) return null;
    return await createSessionWithLadder(ort, bytes);
  } catch (err) {
    recordSessionFailure(`create:${classifyRunFailure(err)}`);
    console.warn('[redaction] model init failed:', err);
    return null;
  }
}

/**
 * Bounds a session build and frees a compile that lands after its bound.
 *
 * Answering `null` while the compile kept running used to leave the late session alive and
 * unowned: the next `getFaceSession()` built a second one, so a timed-out compile quietly cost a
 * second wasm heap on the device with the least room for it.
 */
function withModelBudget(pending: Promise<OrtSession | null>): Promise<OrtSession | null> {
  return withTimeoutOutcome(pending, REDACTION_MODEL_TIMEOUT_MS).then((outcome) => {
    if (outcome.kind === 'settled') return outcome.value;
    recordSessionFailure(
      `create:${outcome.kind === 'timeout' ? 'timeout' : classifyRunFailure(outcome.error)}`
    );
    void pending
      .then((late) => (late ? releaseQuietly(late) : undefined))
      .catch(() => undefined);
    return null;
  });
}

/** Cached face-detector session, or `null` when the model or runtime cannot be loaded. */
export function getFaceSession(): Promise<OrtSession | null> {
  if (!faceSessionPromise) {
    faceSessionPromise = withModelBudget(createSession(REDACTION_FACE_MODEL_URL));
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
    plateSessionPromise = withModelBudget(createSession(REDACTION_PLATE_MODEL_URL));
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
  // A bound that lost its race does not end the wasm call, so ending the session here would abort
  // a live run — the exact failure class `DetectRunFailedError` reports. Forget the handles (a
  // rebuild must be a real rebuild) and leave the instance to the run that still owns it.
  if (activeRuns > 0) {
    console.warn(`[redaction] session release deferred: runs=${activeRuns}`);
    return;
  }
  for (const session of sessions) {
    try {
      await session.release();
    } catch (err) {
      // An ended instance has nothing left to free; the rebuild below is what matters.
      console.warn('[redaction] session release failed:', err);
    }
  }
}

/**
 * A minimal `v128` module: proves the engine can decode SIMD before a report blames the model.
 * A device without SIMD cannot run the pinned `ort-wasm-simd-threaded` build at all.
 */
const SIMD_PROBE = new Uint8Array([
  0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8, 0, 65, 0, 253, 15,
  253, 98, 11,
]);

/**
 * Engine facts for the copied failure report — flags only, never a user agent or an identifier.
 *
 * A `detect_failed` report without these costs a round trip: "the blur failed on an iPhone" cannot
 * distinguish a dead wasm instance from a model the device's engine cannot execute.
 */
export interface RedactionRuntimeFacts {
  /** `ort.env.versions.web`, or the pinned version when the runtime never loaded. */
  ort: string;
  /** The wasm binary the runtime was pointed at (basename only). */
  wasm: string;
  /** 1-based session ladder step that produced the live session. */
  session?: number;
  /** `ok`, or the closed cause that stopped the ladder (`create:*` / `warmup:*`). */
  warmup?: 'ok' | RedactionSessionFailure;
  simd: boolean;
  crossOriginIsolated: boolean;
  /** `navigator.deviceMemory` in GB (Chromium only; absent elsewhere). */
  deviceMemory?: number;
}

export function getRedactionRuntimeFacts(): RedactionRuntimeFacts {
  const wasmUrl = runtimeFiles?.wasmUrl ?? ortRuntimeFiles().wasmUrl;
  const navigatorWithMemory =
    typeof navigator !== 'undefined'
      ? (navigator as Navigator & { deviceMemory?: number })
      : null;
  return {
    ort: loadedOrtVersion ?? REDACTION_ORT_VERSION,
    wasm: wasmUrl.split('/').pop() || 'unknown',
    session: sessionFacts.step,
    warmup: sessionFacts.warmup,
    simd:
      typeof WebAssembly !== 'undefined' && typeof WebAssembly.validate === 'function'
        ? WebAssembly.validate(SIMD_PROBE)
        : false,
    crossOriginIsolated: typeof crossOriginIsolated === 'boolean' ? crossOriginIsolated : false,
    deviceMemory:
      typeof navigatorWithMemory?.deviceMemory === 'number'
        ? navigatorWithMemory.deviceMemory
        : undefined,
  };
}

