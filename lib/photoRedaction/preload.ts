import {
  REDACTION_ASSET_STALL_MS,
  REDACTION_ASSET_TIMEOUT_MS,
  REDACTION_FACE_MODEL_URL,
  REDACTION_PLATE_ENABLED,
  REDACTION_PLATE_MODEL_URL,
} from '@/lib/constants';
import {
  AssetUnavailableError,
  downloadAsset,
  getPersistedAsset,
  probeAssetBytes,
  pruneAssetCaches,
  putCachedAssetBytes,
} from './assets';
import {
  getFaceSession,
  getOrtRuntime,
  getOrtRuntimeFiles,
  getPlateSession,
  getRedactionSessionFacts,
  hasFaceSession,
  ortRuntimeFiles,
  resetRedactionSessions,
} from './models';
import type { RedactionStatus } from './types';

/**
 * The forced setup step for the on-device blur.
 *
 * The upload surface cannot redact until ONNX Runtime's wasm/loader and the detector weights
 * are on the device, so it downloads all of them the moment it mounts and reports a real byte
 * percentage while they arrive (`assets.ts` streams the bodies). When the last byte lands,
 * sessions are built from those very bytes and `phase` flips to `ready`, which is the signal
 * the upload pipeline waits on before it runs `redactPhoto` — the blur is never offered as a
 * manual chore, and the progress bar never stalls at 100% waiting for a tap.
 *
 * This is deliberately unconditional (no Save-Data or 2G short-circuit): the blur is the
 * privacy guarantee for every uploaded photo, so a slow client sees the same progress bar for
 * longer instead of silently posting an unblurred face.
 *
 * Never throws: a failure is reported through `failure` so the caller can fall back to the
 * best-effort gate (`REDACTION_POLICY`) and tell the citizen what was skipped.
 */
export type RedactionSetupPhase = 'idle' | 'downloading' | 'ready' | 'failed';

/**
 * `weights_missing` = this deployment ships no detector (`disabled`, silent, not the citizen's
 * problem); the other two are real, retryable setup failures.
 */
export type RedactionSetupFailure = 'weights_missing' | 'runtime_unavailable' | 'network';

export interface RedactionSetupSnapshot {
  phase: RedactionSetupPhase;
  /** 0-100. Holds at 99 until the detectors are warm, so 100 always means "the blur can run". */
  percent: number;
  loadedBytes: number;
  totalBytes: number;
  failure?: RedactionSetupFailure;
}

interface PreloadAsset {
  url: string;
  /** Weights stay in memory for `InferenceSession.create`; runtime assets only warm the cache. */
  keepBytes: boolean;
  weights: boolean;
}

const initialSnapshot: RedactionSetupSnapshot = {
  phase: 'idle',
  percent: 0,
  loadedBytes: 0,
  totalBytes: 0,
};

let snapshot: RedactionSetupSnapshot = initialSnapshot;
let runPromise: Promise<boolean> | null = null;
let ready = false;
const listeners = new Set<(next: RedactionSetupSnapshot) => void>();

function publish(next: Partial<RedactionSetupSnapshot>): void {
  const merged: RedactionSetupSnapshot = { ...snapshot, ...next };
  // Percent must never walk backwards: a late `content-length` or a growing denominator would
  // otherwise make the bar jump around. It also never reaches 100 before `ready`.
  merged.percent =
    merged.phase === 'ready' ? 100 : Math.min(99, Math.max(snapshot.percent, merged.percent));
  snapshot = merged;
  for (const listener of listeners) listener(snapshot);
}

export function getRedactionSetupSnapshot(): RedactionSetupSnapshot {
  return snapshot;
}

export function subscribeRedactionSetup(
  listener: (next: RedactionSetupSnapshot) => void
): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** True once the setup step finished and the detectors are usable on this page. */
export function isRedactionWarm(): boolean {
  return ready;
}

/** Awaits the forced download + session init. Idempotent; resolves `false` on any failure. */
export function ensureRedactionReady(): Promise<boolean> {
  return startRedactionPreload();
}


/** Starts (or joins) the forced download of every client-side redaction dependency. */
export function startRedactionPreload(): Promise<boolean> {
  // A warm flag has to describe a live detector session. A build that timed out *after* `ready`
  // was published leaves the flag standing for a capability this client no longer has — and
  // because the retained `runPromise` would answer `true` for it, both the pipeline's own retry
  // and the citizen's "Retry Step" would be no-ops: the same blur failure on every photo. Repair
  // by rebuilding from the bytes already in memory instead of reporting a success nobody has.
  if (ready && !hasFaceSession()) {
    ready = false;
    runPromise = null;
    resetRedactionSessions();
    publish({ phase: 'idle', percent: 0, loadedBytes: 0, totalBytes: 0, failure: undefined });
  }
  if (ready) return Promise.resolve(true);
  if (runPromise) return runPromise;
  if (typeof window === 'undefined' || typeof fetch !== 'function') return Promise.resolve(false);

  runPromise = runPreload().then(
    (ok) => {
      // A failure is retried by the next selection instead of being cached for the session.
      if (!ok) runPromise = null;
      return ok;
    },
    (err) => {
      console.warn('[redaction] setup failed:', err);
      fail('network');
      runPromise = null;
      return false;
    }
  );
  return runPromise;
}

function fail(failure: RedactionSetupFailure): void {
  publish({ phase: 'failed', percent: snapshot.percent, failure });
  // A failed session carries the closed cause (`create:wasm_trap`, `warmup:shape`, …): without it
  // "the blur could not start" is the only thing anyone can say about this device.
  const session = getRedactionSessionFacts().warmup;
  console.warn(
    `[redaction] setup=failed reason=${failure}${session ? ` session=${session}` : ''}`
  );
}

/**
 * Yields out of the current task. Building a session compiles wasm on the main thread, so it must
 * never land inside the same task as a file pick or its dismissal; the idle queue is where a
 * phone is actually free, with a short timeout so a busy page still makes progress.
 */
function afterCurrentTask(): Promise<void> {
  if (typeof window !== 'undefined' && typeof window.requestIdleCallback === 'function') {
    return new Promise<void>((resolve) => {
      window.requestIdleCallback(() => resolve(), { timeout: 500 });
    });
  }
  return new Promise<void>((resolve) => {
    setTimeout(resolve, 0);
  });
}

/** A 404/403 on a declared asset means that file is simply not part of this deployment. */
function failureFrom(err: unknown, asset: PreloadAsset): RedactionSetupFailure {
  if (err instanceof AssetUnavailableError) {
    return asset.weights ? 'weights_missing' : 'runtime_unavailable';
  }
  return 'network';
}

async function buildManifest(): Promise<PreloadAsset[] | null> {
  const ort = await getOrtRuntime();
  if (!ort) return null;

  const files = getOrtRuntimeFiles() ?? ortRuntimeFiles();
  const assets: PreloadAsset[] = [
    // The runtime is what actually runs the model, so it downloads first and its failure is
    // reported separately from a missing detector.
    { url: files.wasmUrl, keepBytes: false, weights: false },
    { url: files.loaderUrl, keepBytes: false, weights: false },
    { url: REDACTION_FACE_MODEL_URL, keepBytes: true, weights: true },
  ];
  if (REDACTION_PLATE_ENABLED) {
    assets.push({ url: REDACTION_PLATE_MODEL_URL, keepBytes: true, weights: true });
  }
  return assets;
}

async function runPreload(): Promise<boolean> {
  const startedAt = Date.now();
  publish({ phase: 'downloading', percent: 0, loadedBytes: 0, totalBytes: 0, failure: undefined });

  const assets = await buildManifest();
  if (!assets) {
    fail('runtime_unavailable');
    return false;
  }

  // Returning-visitor fast path. The HTTP cache alone is not enough: Safari and private windows
  // evict it, and paying for ~14 MB again on every visit is exactly what this cache prevents.
  const persisted = await Promise.all(assets.map((asset) => getPersistedAsset(asset.url)));
  const everythingCached = persisted.every((bytes) => bytes !== null);

  let totalBytes = 0;
  let loadedBytes = 0;
  let usedNetwork = false;

  if (everythingCached) {
    for (const [index, asset] of assets.entries()) {
      const bytes = persisted[index];
      if (!bytes) continue;
      totalBytes += bytes.byteLength;
      if (asset.keepBytes) putCachedAssetBytes(asset.url, bytes);
    }
    loadedBytes = totalBytes;
    // 99, never 100: the sessions still have to be built below.
    publish({ loadedBytes, totalBytes, percent: 99 });
  } else {
    // Probe first so the bar has a denominator before the first chunk lands. A probe without a
    // `content-length` leaves that asset out of the total; the streamed response then fills it
    // in. The probe takes the short bound: a HEAD request either answers or the host is gone.
    const probedSizes: number[] = [];
    for (const asset of assets) {
      try {
        const size = await probeAssetBytes(asset.url, REDACTION_ASSET_STALL_MS);
        probedSizes.push(size);
        totalBytes += size;
      } catch (err) {
        fail(failureFrom(err, asset));
        return false;
      }
    }
    publish({ totalBytes, loadedBytes: 0, percent: 0 });

    loadedBytes = 0;
    for (const [index, asset] of assets.entries()) {
      const offset = loadedBytes;
      let sized = probedSizes[index] > 0;
      let downloaded: Awaited<ReturnType<typeof downloadAsset>>;
      try {
        downloaded = await downloadAsset(asset.url, {
          keepBytes: asset.keepBytes,
          timeoutMs: REDACTION_ASSET_TIMEOUT_MS,
          stallMs: REDACTION_ASSET_STALL_MS,
          // Persist so the next visit is a cache read rather than another 14 MB.
          persist: true,
          onProgress: (assetLoaded, assetTotal) => {
            // HEAD gave no size: take it from the response headers instead of leaving the bar dead.
            if (!sized && assetTotal > 0) {
              sized = true;
              totalBytes += assetTotal;
            }
            const loaded = offset + assetLoaded;
            publish({
              loadedBytes: loaded,
              totalBytes: Math.max(totalBytes, loaded),
              percent: totalBytes > 0 ? Math.floor((loaded / totalBytes) * 100) : 0,
            });
          },
        });
      } catch (err) {
        fail(failureFrom(err, asset));
        return false;
      }
      if (!downloaded.fromCache) usedNetwork = true;
      loadedBytes = offset + downloaded.loadedBytes;
      if (!sized) totalBytes += downloaded.loadedBytes;
      totalBytes = Math.max(totalBytes, loadedBytes);
    }
  }

  // Storage stays bounded: one bucket per version, never a pile of stale 14 MB runtimes.
  void pruneAssetCaches();
  const transport = usedNetwork ? 'network' : 'cache';

  // Bytes are in: build the sessions from them. The bar holds at 99 for this last step, so a
  // citizen never sees 100% before the blur is actually able to run.
  publish({ loadedBytes: totalBytes, totalBytes, percent: 99 });
  // Leaving the current task first matters: this compiles WebAssembly on the main thread, and the
  // download that just finished usually lands right as a citizen opens the gallery, so building
  // it here would block the picker's dismissal. The bar already says 99%.
  await afterCurrentTask();
  const face = await getFaceSession();
  const plate = REDACTION_PLATE_ENABLED ? await getPlateSession() : null;
  if (!face || (REDACTION_PLATE_ENABLED && !plate)) {
    fail('runtime_unavailable');
    return false;
  }

  ready = true;
  publish({ phase: 'ready', percent: 100, loadedBytes: totalBytes, totalBytes });
  // `runtime=` names the wasm build ORT actually loaded: the one platform claim in this pipeline
  // that cannot be proven from the source (`ort.bundle` can fall back to the JSEP variant).
  const wasmName = (getOrtRuntimeFiles()?.wasmUrl ?? '').split('/').pop() || 'unknown';
  // `session=` is which ladder step produced the live session: 2 means the fast options could not
  // execute this model here and the conservative ones did, which is the fact a repeat report needs.
  const session = getRedactionSessionFacts().step ?? 1;
  console.info(
    `[redaction] setup=ready runtime=${wasmName} session=${session} bytes=${totalBytes} transport=${transport} elapsedMs=${Math.round(Date.now() - startedAt)}`
  );
  return true;
}

/**
 * Status to record when the setup step did not finish. A deployment without weights ships no
 * redaction at all (`disabled`, never announced); anything else is a retryable miss.
 */
export function redactionSetupFailureStatus(): RedactionStatus {
  return snapshot.failure === 'weights_missing' ? 'disabled' : 'models_unavailable';
}

/**
 * Why the last setup run failed, for the failure manifest. `null` when it never failed.
 *
 * Allow-listed by construction (three fixed reasons), so the pipeline can put it in a copied
 * report without widening what the citizen already shared.
 */
export function getRedactionSetupFailure(): RedactionSetupFailure | null {
  return snapshot.failure ?? null;
}
