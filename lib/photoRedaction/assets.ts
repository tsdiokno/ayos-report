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
 */

export interface AssetDownloadOptions {
  /** Keep the downloaded bytes (weights). Runtime assets are streamed and discarded. */
  keepBytes?: boolean;
  /** Running byte counts: `loadedBytes` of `totalBytes` (0 when the server sends no length). */
  onProgress?: (loadedBytes: number, totalBytes: number) => void;
  /** Per-asset ceiling, enforced with its own abort controller. */
  timeoutMs?: number;
}

export interface AssetDownloadResult {
  /** Only populated when `keepBytes` is set. */
  bytes: Uint8Array | null;
  /** Bytes received (equals the asset size on success). */
  loadedBytes: number;
  /** `content-length`, or 0 when the server did not send one. */
  totalBytes: number;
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
  const controller = new AbortController();
  const timer = options.timeoutMs ? setTimeout(() => controller.abort(), options.timeoutMs) : null;
  try {
    const response = await fetch(url, { cache: 'force-cache', signal: controller.signal });
    if (!response.ok) throw new AssetUnavailableError(url, response.status);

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
      };
    }

    const reader = body.getReader();
    const chunks: Uint8Array[] = [];
    let loadedBytes = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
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

    return { bytes, loadedBytes, totalBytes: totalBytes || loadedBytes };
  } finally {
    if (timer) clearTimeout(timer);
  }
}
