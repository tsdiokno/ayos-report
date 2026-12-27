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
  /**
   * Displayed (EXIF-oriented) pixel size when EXIF states it, else the container header's size.
   *
   * Stage 0.75 uses it to ask the browser for a *bounded* decode: `createImageBitmap` without a
   * resize target materialises the whole frame (12 MP ≈ 48 MB, 48 MP ≈ 192 MB of RGBA) before the
   * 1200 px working canvas is drawn from it, and that peak is what starves the wasm heap the
   * redaction step needs moments later. EXIF supplies it in the same parse as the GPS; a photo
   * whose EXIF was stripped is backfilled from one bounded header slice (see
   * `readContainerDimensions`), so the bound holds for a messaging-app download too.
   */
  pixelWidth: number | null;
  pixelHeight: number | null;
  /** True when at least one EXIF field was read. */
  exifReadable: boolean;
  reason: PhotoCaptureReason;
}

const MAGIC_SCAN_BYTES = 32;
const EXIFR_LOAD_TIMEOUT_MS = 4_000;
/** Extra wait granted when the lazy chunk is still downloading after the first race. */
const EXIFR_RETRY_TIMEOUT_MS = 6_000;
const EARLIEST_CAPTURE_YEAR = 1990;
const FUTURE_TOLERANCE_MS = 24 * 60 * 60_000;

type ExifrModule = typeof import('exifr');

let exifrModule: ExifrModule | null = null;
let exifrImport: Promise<ExifrModule | null> | null = null;

/** Starts (or joins) the lazy `exifr` import; the module is cached once it resolves. */
function importExifr(): Promise<ExifrModule | null> {
  if (!exifrImport) {
    exifrImport = import('exifr')
      .then((mod) => {
        exifrModule = mod;
        return mod;
      })
      .catch((err) => {
        console.warn('EXIF reader unavailable, using JPEG fallback:', err);
        exifrImport = null; // a later selection may retry the import
        return null;
      });
  }
  return exifrImport;
}

/**
 * Warms the lazy EXIF chunk before a file is picked so stage 0 never races a cold
 * fetch on a slow connection. This is the only EXIF reader for HEIC/HEIF/AVIF.
 */
export function preloadExifr(): void {
  if (typeof window === 'undefined') return;
  void importExifr();
}

/**
 * Joins (starting it if needed) the lazy import under a bounded wait. A timeout leaves
 * the import running, so `extractPhotoCaptureMeta` can retry instead of losing the GPS.
 */
function waitForExifr(timeoutMs: number): Promise<ExifrModule | null> {
  if (exifrModule) return Promise.resolve(exifrModule);
  if (typeof window === 'undefined') return Promise.resolve(null);
  return Promise.race([
    importExifr(),
    new Promise<null>((resolve) => setTimeout(() => resolve(null), timeoutMs)),
  ]);
}

function loadExifr(): Promise<ExifrModule | null> {
  return waitForExifr(EXIFR_LOAD_TIMEOUT_MS);
}

/** True while the chunk is still being fetched (a timeout, not a hard failure). */
function isExifrImportPending(): boolean {
  return !exifrModule && exifrImport !== null;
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


/** Container-stated pixel size, read from the header — independent of EXIF. */
export interface ContainerDimensions {
  width: number;
  height: number;
}

/**
 * Bounded header slice for the dimension scan. A JPEG's SOF marker normally sits in the first
 * kilobyte; 128 KB covers an ICC-profile or thumbnail-bearing header without ever reading the
 * pixel payload (this is a slice, not a second read of the file).
 */
const CONTAINER_HEADER_SCAN_BYTES = 128 * 1024;

function readJpegDimensions(view: DataView): ContainerDimensions | null {
  if (view.byteLength < 4 || view.getUint16(0, false) !== 0xffd8) return null;
  let offset = 2;
  while (offset + 4 <= view.byteLength) {
    if (view.getUint8(offset) !== 0xff) return null;
    let marker = view.getUint8(offset + 1);
    // Fill bytes: a marker may be preceded by any number of 0xFF.
    while (marker === 0xff && offset + 3 <= view.byteLength) {
      offset += 1;
      marker = view.getUint8(offset + 1);
    }
    offset += 2;
    // Standalone markers carry no length field.
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;
    // Entropy-coded data starts before any SOF: the header is malformed or header-less.
    if (marker === 0xd9 || marker === 0xda) return null;
    if (offset + 2 > view.byteLength) return null;
    const segmentLength = view.getUint16(offset, false);
    if (segmentLength < 2) return null;
    // SOF0..SOF3, SOF5..SOF7, SOF9..SOF11, SOF13..SOF15 (C4 = DHT, C8 = JPG, CC = DAC).
    const isSof =
      marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
    if (isSof) {
      if (offset + 7 > view.byteLength) return null;
      // [length:2][precision:1][height:2][width:2]
      const height = view.getUint16(offset + 3, false);
      const width = view.getUint16(offset + 5, false);
      return width > 0 && height > 0 ? { width, height } : null;
    }
    offset += segmentLength;
  }
  return null;
}

function readPngDimensions(view: DataView): ContainerDimensions | null {
  if (view.byteLength < 24) return null;
  if (view.getUint32(0, false) !== 0x89504e47) return null;
  // Signature(8) + IHDR length(4) + "IHDR"(4) → width at 16, height at 20.
  const width = view.getUint32(16, false);
  const height = view.getUint32(20, false);
  return width > 0 && height > 0 ? { width, height } : null;
}

function readWebpDimensions(view: DataView): ContainerDimensions | null {
  if (view.byteLength < 30) return null;
  if (view.getUint32(0, false) !== 0x52494646 || view.getUint32(8, false) !== 0x57454250) {
    return null;
  }
  const fourcc = view.getUint32(12, false);
  if (fourcc === 0x56503858) {
    // "VP8X": flags(4) then canvas width-1 / height-1 as little-endian 24-bit values.
    const width = 1 + (view.getUint8(24) | (view.getUint8(25) << 8) | (view.getUint8(26) << 16));
    const height = 1 + (view.getUint8(27) | (view.getUint8(28) << 8) | (view.getUint8(29) << 16));
    return width > 0 && height > 0 ? { width, height } : null;
  }
  if (fourcc === 0x56503820) {
    // "VP8 " (lossy): frame tag(3) + start code(3), then 14-bit width and height.
    const width = view.getUint16(26, true) & 0x3fff;
    const height = view.getUint16(28, true) & 0x3fff;
    return width > 0 && height > 0 ? { width, height } : null;
  }
  if (fourcc === 0x5650384c) {
    // "VP8L" (lossless): signature byte 0x2f, then 14-bit (width-1) and (height-1).
    const bits = view.getUint32(21, true);
    const width = 1 + (bits & 0x3fff);
    const height = 1 + ((bits >> 14) & 0x3fff);
    return width > 0 && height > 0 ? { width, height } : null;
  }
  return null;
}

/**
 * Pixel size from the container header, for the containers whose header states it.
 *
 * Stage 0 reads EXIF first; a photo whose EXIF was stripped (every messaging-app download and
 * most edited exports) has no tags left and used to arrive here with no size at all, which made
 * stage 0.75 decode the *whole* frame before drawing the 1200 px working canvas — the ~48 MB /
 * ~192 MB peak the bounded decode exists to prevent. Reading the header backfills exactly the
 * fact that was missing, from one bounded slice of the same original file.
 *
 * Never throws: an unreadable or unusual header yields `null` and the decode simply stays
 * unbounded, as before.
 */
export async function readContainerDimensions(
  file: File | Blob,
  container: PhotoContainerFormat
): Promise<ContainerDimensions | null> {
  if (container !== 'jpeg' && container !== 'png' && container !== 'webp') return null;
  try {
    const header = new Uint8Array(
      await file.slice(0, CONTAINER_HEADER_SCAN_BYTES).arrayBuffer()
    );
    const view = new DataView(header.buffer, header.byteOffset, header.byteLength);
    if (container === 'jpeg') return readJpegDimensions(view);
    if (container === 'png') return readPngDimensions(view);
    return readWebpDimensions(view);
  } catch {
    return null;
  }
}

interface ExifTags {
  gps: { lat: number; lng: number } | null;
  orientation: number | null;
  capturedAt: string | null;
  pixelWidth: number | null;
  pixelHeight: number | null;
}

const EMPTY_EXIF_TAGS: ExifTags = {
  gps: null,
  orientation: null,
  capturedAt: null,
  pixelWidth: null,
  pixelHeight: null,
};

function hasExifTags(tags: ExifTags): boolean {
  return Boolean(tags.gps) || tags.orientation !== null || tags.capturedAt !== null;
}

/**
 * One reader for the whole of stage 0.
 *
 * `exifr`'s `pick` filter disables every block and segment that is not named in the pick scope,
 * and a per-block value such as `gps: true` cannot re-enable one afterwards — so the GPS tags
 * have to be in this list, exactly as `exifr.gps()`'s own four-tag scope does it. That is what
 * lets a single parse return the computed `latitude`/`longitude` alongside the display tags,
 * instead of the two full file reads (one `gps()` + one `parse()`) this used to cost.
 *
 * The object is module-level on purpose: `exifr` caches its parsed `Options` per object identity,
 * so an inline literal would add a cached entry to every selection.
 */
const STAGE0_EXIF_OPTIONS = {
  pick: [
    'Orientation',
    'DateTimeOriginal',
    'Make',
    'Model',
    'GPSLatitudeRef',
    'GPSLatitude',
    'GPSLongitudeRef',
    'GPSLongitude',
    // Displayed pixel size, so the decode can be bounded instead of allocating the whole frame.
    // Free here: `pick` filters the one parse that already runs.
    'ExifImageWidth',
    'ExifImageHeight',
    'ImageWidth',
    'ImageHeight',
    'PixelXDimension',
    'PixelYDimension',
  ],
  translateValues: false,
  reviveValues: false,
};

/** First positive, finite number among the tags a container may use for one dimension. */
function readDimension(
  parsed: Record<string, unknown> | undefined,
  tags: readonly string[]
): number | null {
  for (const tag of tags) {
    const value = parsed?.[tag];
    if (typeof value === 'number' && Number.isFinite(value) && value > 0) return Math.round(value);
  }
  return null;
}

/** One parser pass over the original file; used for the first read and the retry. */
async function readExifTags(exifr: ExifrModule, file: File): Promise<ExifTags> {
  try {
    const parsed = (await exifr.parse(file, STAGE0_EXIF_OPTIONS)) as
      | Record<string, unknown>
      | undefined;

    let gps: { lat: number; lng: number } | null = null;
    const latitude = parsed?.['latitude'];
    const longitude = parsed?.['longitude'];
    if (
      typeof latitude === 'number' &&
      typeof longitude === 'number' &&
      Number.isFinite(latitude) &&
      Number.isFinite(longitude)
    ) {
      gps = { lat: latitude, lng: longitude };
    }

    const rawOrientation = parsed?.['Orientation'];
    const orientation =
      typeof rawOrientation === 'number' && rawOrientation >= 1 && rawOrientation <= 8
        ? rawOrientation
        : null;

    return {
      gps,
      orientation,
      capturedAt: normalizeCapturedAt(parsed?.['DateTimeOriginal']),
      pixelWidth: readDimension(parsed, [
        'ExifImageWidth',
        'PixelXDimension',
        'ImageWidth',
      ]),
      pixelHeight: readDimension(parsed, [
        'ExifImageHeight',
        'PixelYDimension',
        'ImageHeight',
      ]),
    };
  } catch (err) {
    console.warn('EXIF read failed, using JPEG fallback:', err);
    return EMPTY_EXIF_TAGS;
  }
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
  // The 32-byte container sniff and the lazy `exifr` import are independent I/O; start both
  // before awaiting either so a cold chunk never waits behind the header read.
  const containerPromise = detectImageContainer(file);
  const exifrPromise = loadExifr();
  const container = await containerPromise;

  let exifr = await exifrPromise;
  let tags = exifr ? await readExifTags(exifr, file) : EMPTY_EXIF_TAGS;
  let exifReadable = hasExifTags(tags);

  // Slow connection: the chunk was still downloading when the first race expired. One
  // bounded retry keeps HEIC/HEIF GPS instead of forcing a manual pin for nothing.
  if (!exifReadable && isExifrImportPending()) {
    exifr = await waitForExifr(EXIFR_RETRY_TIMEOUT_MS);
    if (exifr) {
      tags = await readExifTags(exifr, file);
      exifReadable = hasExifTags(tags);
    }
  }

  let gps = tags.gps;

  // Zero-dependency path: still works for JPEG even when `exifr` never loaded. Gated to the
  // containers this parser can actually read — on HEIC/HEIF/PNG/WebP the JPEG SOI check can
  // only fail, so running it there cost a 128 KB read of every iPhone photo for nothing.
  const canRunJpegFallback = container === 'jpeg' || container === 'other' || !exifr;
  if (!gps && canRunJpegFallback) {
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

  // EXIF states the camera's own axes; orientations 5-8 are the rotated ones, so the size the
  // citizen sees (and every stage after this one measures) is the swapped pair.
  const rotated = tags.orientation !== null && tags.orientation >= 5 && tags.orientation <= 8;
  let pixelWidth = rotated ? tags.pixelHeight : tags.pixelWidth;
  let pixelHeight = rotated ? tags.pixelWidth : tags.pixelHeight;

  // A photo with no EXIF (every messaging-app download) states its size only in the container
  // header. Without it stage 0.75 has no resize target and decodes the whole frame first, so the
  // header is the fallback that keeps the bounded decode — same orientation rule, since the
  // header records the stored axes, not the displayed ones.
  if (pixelWidth === null || pixelHeight === null) {
    const dimensions = await readContainerDimensions(file, container);
    if (dimensions) {
      pixelWidth = rotated ? dimensions.height : dimensions.width;
      pixelHeight = rotated ? dimensions.width : dimensions.height;
    }
  }

  return {
    container,
    gps,
    orientation: tags.orientation,
    capturedAt: tags.capturedAt,
    pixelWidth,
    pixelHeight,
    exifReadable,
    reason: container === 'other' && !exifReadable ? 'unsupported_format' : reason,
  };
}
