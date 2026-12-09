/**
 * HEIC/HEIF pixel decoding for browsers that cannot open the file themselves.
 *
 * EXIF is deliberately NOT the reason for this module: stage 0
 * (`lib/photoCaptureMeta.ts`) reads HEIC/HEIF EXIF — GPS, orientation, capture time —
 * straight from the original file with `exifr` and never touches pixel data. This
 * module exists only so the citizen does not have to convert the file by hand before
 * the browser can draw it.
 *
 * Cost discipline:
 * - Native decode is probed first. Every iOS browser is WebKit and decodes HEIC
 *   natively, so the ~2 MiB wasm bundle is fetched only when that probe fails.
 * - The probe keeps the frame it decoded (`nativeBitmap`), so stage 0.75 draws from it and a
 *   native HEIC costs ONE full-resolution decode instead of two.
 * - The decoder is a dynamic import, so it never enters the initial bundle.
 * - Source size and wall-clock are capped, and one selection is transcoded once even
 *   though two pipeline stages (blank check, compressor) need its pixels.
 */
import {
  HEIC_DECODE_TIMEOUT_MS,
  HEIC_DECODED_JPEG_QUALITY,
  HEIC_NATIVE_PROBE_TIMEOUT_MS,
  HEIC_SOURCE_MAX_BYTES,
  IMAGE_UPLOAD_MAX_PX,
} from './constants';
import { detectImageContainer, type PhotoContainerFormat } from './photoCaptureMeta';
import type { LibheifModule } from 'libheif-js/wasm-bundle';

export type PhotoDecodeFailure =
  | 'not_browser'
  | 'too_large'
  | 'decoder_unavailable'
  | 'decode_timeout'
  | 'decode_failed';

export interface PreparedPhotoSuccess {
  ok: true;
  container: PhotoContainerFormat;
  /** A file whose pixels this browser can decode. The original when no transcode ran. */
  file: File;
  /** Size of the ORIGINAL selection, so the "saved %" stat stays honest. */
  originalSizeBytes: number;
  /** True only when the pixels came from the wasm decoder. */
  transcoded: boolean;
  /**
   * A full-resolution decode the native probe already paid for. Stage 0.75 draws from it and
   * closes it, so a natively decodable HEIC costs one full decode instead of two.
   */
  nativeBitmap?: ImageBitmap;
}

interface PreparedPhotoFailure {
  ok: false;
  container: PhotoContainerFormat;
  reason: PhotoDecodeFailure;
}

export type PreparedPhoto = PreparedPhotoSuccess | PreparedPhotoFailure;

type TranscodeOutcome =
  | { ok: true; blob: Blob }
  | { ok: false; reason: PhotoDecodeFailure };

const TIMEOUT = Symbol('photo-decode-timeout');
/** At most one pending decode plus the previous one kept for a retry. */
const TRANSCODE_CACHE_LIMIT = 2;

let libheifPromise: Promise<LibheifModule | null> | null = null;
const transcodeCache = new Map<string, Promise<TranscodeOutcome>>();

function isBrowser(): boolean {
  return typeof window !== 'undefined' && typeof document !== 'undefined';
}

/** Races `work` against a deadline; the wasm decode itself cannot be aborted. */
async function withDeadline<T>(work: Promise<T>, timeoutMs: number): Promise<T | typeof TIMEOUT> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<typeof TIMEOUT>((resolve) => {
    timer = setTimeout(() => resolve(TIMEOUT), timeoutMs);
  });
  try {
    return await Promise.race([work, deadline]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * Probes whether this browser can draw the file natively, and keeps the decode when it can.
 *
 * `createImageBitmap` is the probe now: it hands back the frame itself, so stage 0.75 reuses this
 * decode instead of paying for a second full-resolution one, it applies EXIF orientation by
 * default, and it is the same image decoder an `<img>` uses. The `<img>` probe stays as the
 * fallback for a browser without `createImageBitmap`; there the answer is only a boolean and the
 * working canvas decodes again (correct, just one decode more).
 */
function probeWithImageElement(file: Blob): Promise<boolean> {
  return new Promise((resolve) => {
    let objectUrl: string | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let settled = false;

    const finish = (ok: boolean) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      if (objectUrl) URL.revokeObjectURL(objectUrl);
      resolve(ok);
    };

    try {
      objectUrl = URL.createObjectURL(file);
      const img = new Image();
      timer = setTimeout(() => finish(false), HEIC_NATIVE_PROBE_TIMEOUT_MS);
      img.onload = () => finish(img.naturalWidth > 0 && img.naturalHeight > 0);
      img.onerror = () => finish(false);
      img.src = objectUrl;
    } catch {
      finish(false);
    }
  });
}

interface NativeProbeResult {
  ok: boolean;
  /** The decoded frame, when the probe could keep one. Ownership moves to the caller. */
  bitmap: ImageBitmap | null;
}

async function probeNativeDecode(
  file: Blob,
  sourceSize?: { width: number; height: number } | null
): Promise<NativeProbeResult> {
  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await withDeadline(
        createImageBitmap(file, nativeProbeOptions(sourceSize)),
        HEIC_NATIVE_PROBE_TIMEOUT_MS
      );
      if (bitmap !== TIMEOUT) {
        if (bitmap.width > 0 && bitmap.height > 0) return { ok: true, bitmap };
        bitmap.close();
        return { ok: false, bitmap: null };
      }
      return { ok: false, bitmap: null };
    } catch {
      // Fall through to the <img> probe.
    }
  }
  return { ok: await probeWithImageElement(file), bitmap: null };
}

/**
 * Decode options for the probe, bounded to the upload ceiling when stage 0 knows the size.
 *
 * The probe's bitmap is *kept* and handed to stage 0.75, so an unbounded probe holds a 12 MP
 * (~48 MB) or 48 MP (~192 MB) frame across the blank check and the blur setup. Asking for the
 * ceiling up front means the kept frame is the one the pipeline would have drawn anyway, and the
 * transient peak that starves the wasm heap never exists.
 */
function nativeProbeOptions(
  sourceSize?: { width: number; height: number } | null
): ImageBitmapOptions | undefined {
  if (!sourceSize || !(sourceSize.width > 0) || !(sourceSize.height > 0)) return undefined;
  const scale = Math.min(1, IMAGE_UPLOAD_MAX_PX / Math.max(sourceSize.width, sourceSize.height));
  return {
    imageOrientation: 'from-image',
    resizeWidth: Math.max(1, Math.round(sourceSize.width * scale)),
    resizeHeight: Math.max(1, Math.round(sourceSize.height * scale)),
    resizeQuality: 'high',
  };
}


/** Normalizes the CommonJS/wasm factory shapes into the module we can use. */
async function resolveLibheifModule(mod: unknown): Promise<LibheifModule | null> {
  let candidate = (mod as { default?: unknown } | null)?.default ?? mod;
  if (typeof candidate === 'function') {
    candidate = (candidate as (options?: unknown) => unknown)({});
  }
  const resolved = await Promise.resolve(candidate);
  if (resolved && typeof (resolved as LibheifModule).HeifDecoder === 'function') {
    return resolved as LibheifModule;
  }
  return null;
}

/** Lazily loads the wasm decoder once; a failed load is retried on the next selection. */
function loadLibheif(): Promise<LibheifModule | null> {
  if (!isBrowser()) return Promise.resolve(null);
  if (!libheifPromise) {
    libheifPromise = import('libheif-js/wasm-bundle')
      .then((mod) => resolveLibheifModule(mod))
      .catch((err) => {
        console.warn('HEIC decoder unavailable:', err);
        libheifPromise = null;
        return null;
      });
  }
  return libheifPromise;
}

/**
 * Draws the decoded RGBA frame into a canvas capped at the upload dimension and
 * encodes one JPEG. The full-resolution bitmap is released before encoding so the
 * peak stays at the RGBA buffer libheif requires.
 */
function rasterize(imageData: ImageData): Promise<Blob | null> {
  const longestSide = Math.max(imageData.width, imageData.height);
  const scale = longestSide > IMAGE_UPLOAD_MAX_PX ? IMAGE_UPLOAD_MAX_PX / longestSide : 1;
  const width = Math.max(1, Math.round(imageData.width * scale));
  const height = Math.max(1, Math.round(imageData.height * scale));

  let source: HTMLCanvasElement | null = document.createElement('canvas');
  source.width = imageData.width;
  source.height = imageData.height;
  const sourceCtx = source.getContext('2d');
  if (!sourceCtx) return Promise.resolve(null);
  sourceCtx.putImageData(imageData, 0, 0);

  const target = document.createElement('canvas');
  target.width = width;
  target.height = height;
  const targetCtx = target.getContext('2d');
  if (!targetCtx) {
    source.width = 0;
    source.height = 0;
    return Promise.resolve(null);
  }

  targetCtx.drawImage(source, 0, 0, width, height);
  source.width = 0;
  source.height = 0;
  source = null;

  return new Promise((resolve) => {
    target.toBlob(
      (blob) => {
        target.width = 0;
        target.height = 0;
        resolve(blob && blob.size > 0 ? blob : null);
      },
      'image/jpeg',
      HEIC_DECODED_JPEG_QUALITY
    );
  });
}

/** Decodes HEIC/HEIF bytes with libheif and re-encodes them as one bounded JPEG. */
async function transcodeHeic(file: File): Promise<TranscodeOutcome> {
  const libheif = await loadLibheif();
  if (!libheif) return { ok: false, reason: 'decoder_unavailable' };

  const decoder = new libheif.HeifDecoder();
  let decodedImages: Array<{ free?: () => void }> = [];
  try {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const images = decoder.decode(bytes);
    decodedImages = images;
    const image = images[0];
    if (!image) return { ok: false, reason: 'decode_failed' };

    const width = image.get_width();
    const height = image.get_height();
    if (!width || !height) return { ok: false, reason: 'decode_failed' };

    const imageData = new ImageData(width, height);
    const rendered = await new Promise<ImageData | null>((resolve) => {
      image.display(imageData, (result) => resolve(result));
    });
    if (!rendered) return { ok: false, reason: 'decode_failed' };

    const blob = await rasterize(rendered);
    if (!blob) return { ok: false, reason: 'decode_failed' };
    return { ok: true, blob };
  } catch (err) {
    console.warn('HEIC transcode failed:', err);
    return { ok: false, reason: 'decode_failed' };
  } finally {
    for (const decoded of decodedImages) decoded.free?.();
  }
}

function fileSignature(file: File): string {
  return `${file.name}:${file.size}:${file.lastModified}`;
}

/** Single-flight per selection so the blank check and the compressor share one decode. */
async function transcodeOnce(file: File): Promise<TranscodeOutcome> {
  const key = fileSignature(file);
  let pending = transcodeCache.get(key);
  if (!pending) {
    pending = transcodeHeic(file);
    transcodeCache.set(key, pending);
    if (transcodeCache.size > TRANSCODE_CACHE_LIMIT) {
      const oldest = transcodeCache.keys().next().value;
      if (oldest) transcodeCache.delete(oldest);
    }
  }

  const settled = await withDeadline(pending, HEIC_DECODE_TIMEOUT_MS);
  if (settled === TIMEOUT) return { ok: false, reason: 'decode_timeout' };
  return settled;
}

function toJpegFileName(name: string): string {
  const base = name.replace(/\.[^./\\]+$/, '') || 'photo';
  return `${base}.jpg`;
}

/**
 * Guarantees the returned file carries pixels this browser can draw.
 *
 * Only HEIC/HEIF is ever transcoded: JPEG, PNG, WebP and AVIF decode natively on every
 * browser this app supports, so they pass straight through untouched. Never throws —
 * an undecodable selection is reported so the caller can reject it.
 *
 * `container` may be supplied by the caller (stage 0 already sniffed the very same file), which
 * keeps one selection to a single container read instead of two.
 */
export async function prepareDecodablePhoto(
  file: File,
  options: {
    container?: PhotoContainerFormat;
    /** Displayed size from stage 0, so the native probe decodes at the upload ceiling. */
    sourceSize?: { width: number; height: number } | null;
  } = {}
): Promise<PreparedPhoto> {
  const container = options.container ?? (await detectImageContainer(file));

  if (container !== 'heic') {
    return {
      ok: true,
      container,
      file,
      originalSizeBytes: file.size,
      transcoded: false,
    };
  }
  if (!isBrowser()) return { ok: false, container, reason: 'not_browser' };

  // Safari (and every iOS browser) decodes HEIC natively: never download the decoder. The probe
  // keeps the frame it drew, so stage 0.75 does not decode the same photo a second time.
  const probe = await probeNativeDecode(file, options.sourceSize);
  if (probe.ok) {
    return {
      ok: true,
      container,
      file,
      originalSizeBytes: file.size,
      transcoded: false,
      nativeBitmap: probe.bitmap ?? undefined,
    };
  }
  if (file.size > HEIC_SOURCE_MAX_BYTES) return { ok: false, container, reason: 'too_large' };

  const outcome = await transcodeOnce(file);
  if (!outcome.ok) return { ok: false, container, reason: outcome.reason };

  return {
    ok: true,
    container,
    file: new File([outcome.blob], toJpegFileName(file.name), {
      type: 'image/jpeg',
      lastModified: file.lastModified,
    }),
    originalSizeBytes: file.size,
    transcoded: true,
  };
}
