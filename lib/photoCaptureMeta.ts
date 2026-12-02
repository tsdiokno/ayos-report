/**
 * Stage 0 of the photo pipeline: read capture metadata from the ORIGINAL file,
 * before the canvas compressor re-encodes it (which strips every EXIF tag).
 *
 * Browser-only. `exifr` is lazy-loaded on first use so it never enters the initial
 * bundle, and the zero-dependency JPEG parser in `lib/photoMetadata.ts` remains the
 * fallback when the dynamic import fails or times out.
 */
import { extractExifGps } from './photoMetadata';

export type PhotoContainerFormat = 'jpeg' | 'heic' | 'avif' | 'png' | 'webp' | 'other';

export type PhotoCaptureReason =
  | 'read_ok'
  | 'no_exif_segment'
  | 'reader_unavailable'
  | 'unsupported_format';

export interface PhotoCaptureMeta {
  container: PhotoContainerFormat;
  /** EXIF GPS when readable, otherwise null. */
  gps: { lat: number; lng: number } | null;
  /** EXIF Orientation (1-8) when present. Display-only: the browser applies it. */
  orientation: number | null;
  /** Plausible DateTimeOriginal as an ISO string when present. */
  capturedAt: string | null;
  /** True when at least one EXIF field was read. */
  exifReadable: boolean;
  reason: PhotoCaptureReason;
}

const MAGIC_SCAN_BYTES = 32;
const EXIFR_LOAD_TIMEOUT_MS = 4_000;
const EARLIEST_CAPTURE_YEAR = 1990;
const FUTURE_TOLERANCE_MS = 24 * 60 * 60_000;

type ExifrModule = typeof import('exifr');

let exifrPromise: Promise<ExifrModule | null> | null = null;

/** Lazily loads `exifr` once; resolves null on timeout/failure so callers can fall back. */
function loadExifr(): Promise<ExifrModule | null> {
  if (typeof window === 'undefined') return Promise.resolve(null);
  if (!exifrPromise) {
    exifrPromise = Promise.race([
      import('exifr').catch((err) => {
        console.warn('EXIF reader unavailable, using JPEG fallback:', err);
        return null;
      }),
      new Promise<null>((resolve) => setTimeout(() => resolve(null), EXIFR_LOAD_TIMEOUT_MS)),
    ]);
  }
  return exifrPromise;
}

/** Detects the container format from magic bytes (zero dependencies, no decode). */
export async function detectImageContainer(file: File | Blob): Promise<PhotoContainerFormat> {
  try {
    const header = new Uint8Array(await file.slice(0, MAGIC_SCAN_BYTES).arrayBuffer());
    if (header.length < 12) return 'other';

    if (header[0] === 0xff && header[1] === 0xd8 && header[2] === 0xff) return 'jpeg';
    if (header[0] === 0x89 && header[1] === 0x50 && header[2] === 0x4e && header[3] === 0x47) {
      return 'png';
    }
    if (
      header[0] === 0x52 && // R
      header[1] === 0x49 && // I
      header[2] === 0x46 && // F
      header[3] === 0x46 && // F
      header[8] === 0x57 && // W
      header[9] === 0x45 && // E
      header[10] === 0x42 && // B
      header[11] === 0x50 // P
    ) {
      return 'webp';
    }

    // ISO-BMFF: [size:4]['ftyp'][majorBrand:4]. Covers HEIC/HEIF and AVIF.
    const ftyp = String.fromCharCode(header[4], header[5], header[6], header[7]) === 'ftyp';
    if (ftyp) {
      const brand = String.fromCharCode(header[8], header[9], header[10], header[11]).toLowerCase();
      if (brand.startsWith('avif') || brand.startsWith('avis')) return 'avif';
      if (['heic', 'heix', 'hevc', 'hevx', 'heim', 'heis', 'mif1', 'msf1'].includes(brand)) {
        return 'heic';
      }
    }
  } catch {
    // Fall through to 'other' — metadata extraction is best-effort.
  }
  return 'other';
}


function normalizeCapturedAt(raw: unknown): string | null {
  if (!raw) return null;
  let parsed: Date | null = null;

  if (raw instanceof Date) {
    parsed = raw;
  } else if (typeof raw === 'string') {
    // EXIF style "2026:12:02 14:31:05" → "2026-12-02T14:31:05".
    const exifMatch = /^(\d{4}):(\d{2}):(\d{2})[ T](\d{2}):(\d{2}):(\d{2})/.exec(raw.trim());
    if (exifMatch) {
      const [, y, mo, d, h, mi, s] = exifMatch;
      parsed = new Date(`${y}-${mo}-${d}T${h}:${mi}:${s}`);
    } else {
      const direct = new Date(raw);
      if (!Number.isNaN(direct.getTime())) parsed = direct;
    }
  }

  if (!parsed || Number.isNaN(parsed.getTime())) return null;
  const time = parsed.getTime();
  if (parsed.getUTCFullYear() < EARLIEST_CAPTURE_YEAR) return null;
  if (time > Date.now() + FUTURE_TOLERANCE_MS) return null;
  return parsed.toISOString();
}

/**
 * Reads container + EXIF GPS/orientation/capture-time from the original file.
 * Never throws: an unreadable file yields `{ gps: null, reason: 'no_exif_segment' }`.
 */
export async function extractPhotoCaptureMeta(file: File): Promise<PhotoCaptureMeta> {
  const container = await detectImageContainer(file);
  const exifr = await loadExifr();

  let gps: { lat: number; lng: number } | null = null;
  let orientation: number | null = null;
  let capturedAt: string | null = null;
  let exifReadable = false;

  if (exifr) {
    try {
      const [gpsResult, tags] = await Promise.all([
        exifr.gps(file).catch(() => undefined),
        exifr
          .parse(file, {
            pick: ['Orientation', 'DateTimeOriginal', 'Make', 'Model'],
            translateValues: false,
            reviveValues: false,
          })
          .catch(() => undefined),
      ]);

      const latitude = gpsResult?.latitude;
      const longitude = gpsResult?.longitude;
      if (
        typeof latitude === 'number' &&
        typeof longitude === 'number' &&
        Number.isFinite(latitude) &&
        Number.isFinite(longitude)
      ) {
        gps = { lat: latitude, lng: longitude };
      }

      const rawOrientation = tags?.['Orientation'];
      if (typeof rawOrientation === 'number' && rawOrientation >= 1 && rawOrientation <= 8) {
        orientation = rawOrientation;
      }
      capturedAt = normalizeCapturedAt(tags?.['DateTimeOriginal']);
      exifReadable = Boolean(gps) || orientation !== null || capturedAt !== null;
    } catch (err) {
      console.warn('EXIF read failed, using JPEG fallback:', err);
    }
  }

  if (!gps) {
    // Zero-dependency path: still works for JPEG even when `exifr` never loaded.
    const fallback = await extractExifGps(file).catch(() => null);
    if (fallback) {
      gps = fallback;
      exifReadable = true;
    }
  }

  const reason: PhotoCaptureReason = exifReadable
    ? 'read_ok'
    : exifr
      ? 'no_exif_segment'
      : 'reader_unavailable';

  return {
    container,
    gps,
    orientation,
    capturedAt,
    exifReadable,
    reason: container === 'other' && !exifReadable ? 'unsupported_format' : reason,
  };
}
