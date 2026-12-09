/**
 * Byte-level download helpers for the redaction setup step.
 *
 * The upload surface force-downloads every client-side dependency of the blur (ONNX Runtime's
 * wasm + loader, then the detector weights) before the first photo can be redacted, and shows
 * the citizen a real byte percentage while it happens. That means the download must be
 * *streamed*: `fetch(...).arrayBuffer()` reports nothing until it is finished, so this module
 * reads the body chunk by chunk and reports the running total.
 *
 * Weights are kept in memory (`keepBytes`) because `InferenceSession.create` wants the bytes
 * anyway; the runtime assets are streamed and dropped, because their only job is to land in the
 * browser HTTP cache that ONNX Runtime reads from a moment later.
 *
 * Two bounds, and they are different questions. `timeoutMs` caps the whole transfer (generous:
 * ~14 MB on a 400 kbps connection is legitimately ~80 s). `stallMs` caps *silence* — a dead
 * connection is what actually strands a citizen, and it should fail in seconds, not minutes.
 *
 * `persist` additionally copies the response into a versioned Cache Storage entry, because the
 * HTTP cache is volatile (Safari evicts it, private windows discard it) and a returning visitor
 * should never pay for the same 14 MB twice.
 */
import {
  REDACTION_ASSET_CACHE,
  REDACTION_ASSET_CACHE_MIN_FREE_BYTES,
  REDACTION_ASSET_CACHE_VERSION,
} from '@/lib/constants';

export interface AssetDownloadOptions {
  /** Keep the downloaded bytes (weights). Runtime assets are streamed and discarded. */
  keepBytes?: boolean;
  /** Running byte counts: `loadedBytes` of `totalBytes` (0 when the server sends no length). */
  onProgress?: (loadedBytes: number, totalBytes: number) => void;
  /** Ceiling for the whole transfer, enforced with its own abort controller. */
  timeoutMs?: number;
  /** Abort after this long with no bytes at all (a stalled connection, not a slow one). */
  stallMs?: number;
  /** Also keep a copy in the versioned Cache Storage entry so a later visit skips the network. */
  persist?: boolean;
}

export interface AssetDownloadResult {
  /** Only populated when `keepBytes` is set. */
  bytes: Uint8Array | null;
  /** Bytes received (equals the asset size on success). */
  loadedBytes: number;
  /** `content-length`, or 0 when the server did not send one. */
  totalBytes: number;
  /** True when the bytes came from Cache Storage, so the setup can report `transport=cache`. */
  fromCache: boolean;
}

/** A dependency could not be fetched: `status` is 404 for a missing deployment asset. */
export class AssetUnavailableError extends Error {
  constructor(
    readonly url: string,
    readonly status: number
  ) {
    super(`Asset unavailable (HTTP ${status}): ${url}`);
    this.name = 'AssetUnavailableError';
  }
}

const cachedAssets = new Map<string, Uint8Array>();

/** Weights already downloaded by the setup step, so session creation never re-fetches. */
export function getCachedAssetBytes(url: string): Uint8Array | null {
  return cachedAssets.get(url) ?? null;
}

export function putCachedAssetBytes(url: string, bytes: Uint8Array): void {
  cachedAssets.set(url, bytes);
}

/** One versioned bucket: a changed asset set is a new name, and the old one is deleted. */
function assetCacheName(): string {
  return `${REDACTION_ASSET_CACHE}:v${REDACTION_ASSET_CACHE_VERSION}`;
}

function assetCacheSupported(): boolean {
  return typeof caches !== 'undefined';
}

/** True while this origin can afford another ~14 MB. Never blocks the download, only persistence. */
async function hasRoomToPersist(): Promise<boolean> {
  const storage = typeof navigator !== 'undefined' ? navigator.storage : undefined;
  if (!storage?.estimate) return true;
  try {
    const { usage = 0, quota = 0 } = await storage.estimate();
    if (!quota) return true;
    return quota - usage > REDACTION_ASSET_CACHE_MIN_FREE_BYTES;
  } catch {
    return true;
  }
}

/** Reads a previously persisted asset, or `null` when this visit must use the network. */
export async function getPersistedAsset(url: string): Promise<Uint8Array | null> {
  if (!assetCacheSupported()) return null;
  try {
    const cache = await caches.open(assetCacheName());
    const hit = await cache.match(url);
    if (!hit) return null;
    return new Uint8Array(await hit.arrayBuffer());
  } catch {
    return null;
  }
}

/**
 * Copies a response into the cache without buffering it in JS: the caller keeps streaming its
 * own copy, so peak memory stays one transfer rather than one file plus one copy.
 */
function persistResponse(url: string, response: Response): void {
  if (!assetCacheSupported()) return;
  void (async () => {
    try {
      if (!(await hasRoomToPersist())) return;
      const cache = await caches.open(assetCacheName());
      await cache.put(url, response);
    } catch {
      // Persistence is an optimisation; the HTTP cache still holds this response.
    }
  })();
}

/** Drops every previous cache version once a setup run finished, so storage stays bounded. */
export async function pruneAssetCaches(): Promise<void> {
  if (!assetCacheSupported()) return;
  const keep = assetCacheName();
  try {
    for (const key of await caches.keys()) {
      if (key.startsWith(`${REDACTION_ASSET_CACHE}:`) && key !== keep) {
        await caches.delete(key);
      }
    }
  } catch {
    // Eviction is best effort; a stale bucket is not worth failing the setup over.
  }
}

/** Availability probe used to size the progress bar before the streamed download starts. */
export async function probeAssetBytes(url: string, timeoutMs: number): Promise<number> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, {
      method: 'HEAD',
      cache: 'force-cache',
      signal: controller.signal,
    });
    if (!response.ok) throw new AssetUnavailableError(url, response.status);
    return Number(response.headers.get('content-length')) || 0;
  } finally {
    clearTimeout(timer);
  }
}

/** Streams one asset, reporting bytes as they arrive. Throws `AssetUnavailableError` on a 4xx/5xx. */
export async function downloadAsset(
  url: string,
  options: AssetDownloadOptions = {}
): Promise<AssetDownloadResult> {
  // Cache Storage first: a returning visitor must not re-download 14 MB because the HTTP cache
  // happened to evict it.
  if (options.persist) {
    const persisted = await getPersistedAsset(url);
    if (persisted) {
      options.onProgress?.(persisted.byteLength, persisted.byteLength);
      if (options.keepBytes) putCachedAssetBytes(url, persisted);
      return {
        bytes: options.keepBytes ? persisted : null,
        loadedBytes: persisted.byteLength,
        totalBytes: persisted.byteLength,
        fromCache: true,
      };
    }
  }

  const controller = new AbortController();
  const totalTimer = options.timeoutMs
    ? setTimeout(() => controller.abort(), options.timeoutMs)
    : null;
  let stallTimer: ReturnType<typeof setTimeout> | null = null;
  const armStall = () => {
    if (!options.stallMs) return;
    if (stallTimer) clearTimeout(stallTimer);
    stallTimer = setTimeout(() => controller.abort(), options.stallMs);
  };
  // Armed before the fetch so a connection that never answers is bounded too.
  armStall();
  try {
    const response = await fetch(url, { cache: 'force-cache', signal: controller.signal });
    if (!response.ok) throw new AssetUnavailableError(url, response.status);
    // Tee into the cache while this stream is read: no second buffer and no second request.
    if (options.persist) persistResponse(url, response.clone());

    const totalBytes = Number(response.headers.get('content-length')) || 0;
    const body = response.body;

    if (!body) {
      // No streaming body (older engines): one blocking read, reported as a single step.
      const buffer = new Uint8Array(await response.arrayBuffer());
      options.onProgress?.(buffer.byteLength, buffer.byteLength || totalBytes);
      if (options.keepBytes) putCachedAssetBytes(url, buffer);
      return {
        bytes: options.keepBytes ? buffer : null,
        loadedBytes: buffer.byteLength,
        totalBytes: totalBytes || buffer.byteLength,
        fromCache: false,
      };
    }

    const reader = body.getReader();
    const chunks: Uint8Array[] = [];
    let loadedBytes = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      // Bytes are moving, so the stall bound starts over.
      armStall();
      loadedBytes += value.byteLength;
      if (options.keepBytes) chunks.push(value);
      options.onProgress?.(loadedBytes, totalBytes);
    }

    let bytes: Uint8Array | null = null;
    if (options.keepBytes) {
      bytes = new Uint8Array(loadedBytes);
      let offset = 0;
      for (const chunk of chunks) {
        bytes.set(chunk, offset);
        offset += chunk.byteLength;
      }
      putCachedAssetBytes(url, bytes);
    }

    return { bytes, loadedBytes, totalBytes: totalBytes || loadedBytes, fromCache: false };
  } finally {
    if (totalTimer) clearTimeout(totalTimer);
    if (stallTimer) clearTimeout(stallTimer);
  }
}
