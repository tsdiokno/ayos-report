/**
 * Header-only pixel dimensions for the analysis frame.
 *
 * The client compressor bounds every frame to `IMAGE_ANALYSIS_MAX_PX` on its longest side,
 * because Gemini bills 258 tokens only while BOTH axes stay <= 384 px and tiles anything
 * larger at 258 tokens per tile (4-40x the cost for one photo). This guard re-checks that
 * invariant at the route boundary by reading the container header: a few dozen bytes, no
 * pixel decode, and no extra subrequest.
 *
 * Fail-open by design: a header we cannot measure returns `false` (or `null`) so the frame
 * is analysed instead of being rejected.
 */

const JPEG_SOI = 0xffd8;
const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47];
const RIFF_SIGNATURE = [0x52, 0x49, 0x46, 0x46];
const WEBP_SIGNATURE = [0x57, 0x45, 0x42, 0x50];

export interface ImageHeaderSize {
  width: number;
  height: number;
}

function matchesSignature(bytes: Uint8Array, offset: number, signature: readonly number[]): boolean {
  if (offset + signature.length > bytes.length) return false;
  return signature.every((value, index) => bytes[offset + index] === value);
}

function readUint16BE(bytes: Uint8Array, offset: number): number {
  return (bytes[offset] << 8) | bytes[offset + 1];
}

function readUint24LE(bytes: Uint8Array, offset: number): number {
  return bytes[offset] | (bytes[offset + 1] << 8) | (bytes[offset + 2] << 16);
}

function readUint32BE(bytes: Uint8Array, offset: number): number {
  return (
    ((bytes[offset] << 24) |
      (bytes[offset + 1] << 16) |
      (bytes[offset + 2] << 8) |
      bytes[offset + 3]) >>>
    0
  );
}

function readUint32LE(bytes: Uint8Array, offset: number): number {
  return (
    (bytes[offset] |
      (bytes[offset + 1] << 8) |
      (bytes[offset + 2] << 16) |
      (bytes[offset + 3] << 24)) >>>
    0
  );
}

/** Walks JFIF segments to the SOF marker, which carries the true frame size. */
function readJpegSize(bytes: Uint8Array): ImageHeaderSize | null {
  if (bytes.length < 4 || readUint16BE(bytes, 0) !== JPEG_SOI) return null;

  let offset = 2;
  while (offset + 9 < bytes.length) {
    if (bytes[offset] !== 0xff) return null;
    let markerOffset = offset;
    while (bytes[markerOffset] === 0xff) markerOffset += 1;
    const marker = bytes[markerOffset];
    if (marker === undefined) return null;

    // Standalone markers carry no length field.
    if (
      marker === 0xd8 ||
      marker === 0xd9 ||
      marker === 0x01 ||
      (marker >= 0xd0 && marker <= 0xd7)
    ) {
      offset = markerOffset + 1;
      continue;
    }

    if (markerOffset + 3 >= bytes.length) return null;
    const segmentLength = readUint16BE(bytes, markerOffset + 1);
    const isStartOfFrame =
      marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;

    if (isStartOfFrame) {
      if (markerOffset + 8 >= bytes.length) return null;
      const height = readUint16BE(bytes, markerOffset + 4);
      const width = readUint16BE(bytes, markerOffset + 6);
      if (!width || !height) return null;
      return { width, height };
    }

    if (segmentLength < 2) return null;
    offset = markerOffset + 1 + segmentLength;
  }

  return null;
}

function readPngSize(bytes: Uint8Array): ImageHeaderSize | null {
  if (bytes.length < 24 || !matchesSignature(bytes, 0, PNG_SIGNATURE)) return null;
  // IHDR must be the first chunk.
  if (!matchesSignature(bytes, 12, [0x49, 0x48, 0x44, 0x52])) return null;
  const width = readUint32BE(bytes, 16);
  const height = readUint32BE(bytes, 20);
  return width && height ? { width, height } : null;
}

function readWebpSize(bytes: Uint8Array): ImageHeaderSize | null {
  if (
    bytes.length < 30 ||
    !matchesSignature(bytes, 0, RIFF_SIGNATURE) ||
    !matchesSignature(bytes, 8, WEBP_SIGNATURE)
  ) {
    return null;
  }

  const chunk = String.fromCharCode(bytes[12], bytes[13], bytes[14], bytes[15]);

  // Extended format: canvas size is stored explicitly, minus one.
  if (chunk === 'VP8X') {
    const width = readUint24LE(bytes, 24) + 1;
    const height = readUint24LE(bytes, 27) + 1;
    return width && height ? { width, height } : null;
  }

  // Lossless: 14-bit width-1 then 14-bit height-1 after the 0x2F signature.
  if (chunk === 'VP8L') {
    const bits = readUint32LE(bytes, 21);
    const width = (bits & 0x3fff) + 1;
    const height = ((bits >>> 14) & 0x3fff) + 1;
    return { width, height };
  }

  // Lossy: 3-byte frame tag, the 0x9d 0x01 0x2a start code, then 14-bit dimensions.
  if (chunk === 'VP8 ') {
    if (!(bytes[23] === 0x9d && bytes[24] === 0x01 && bytes[25] === 0x2a)) return null;
    const width = (bytes[26] | (bytes[27] << 8)) & 0x3fff;
    const height = (bytes[28] | (bytes[29] << 8)) & 0x3fff;
    return width && height ? { width, height } : null;
  }

  return null;
}

/** Reads the declared frame size from a JPEG, PNG, or WebP header. */
export function readImageHeaderSize(
  bytes: Uint8Array,
  mimeType: string
): ImageHeaderSize | null {
  const mime = (mimeType || '').toLowerCase();
  if (mime === 'image/jpeg' || mime === 'image/jpg') return readJpegSize(bytes);
  if (mime === 'image/png') return readPngSize(bytes);
  if (mime === 'image/webp') return readWebpSize(bytes);
  return null;
}

/**
 * True only when the header is readable AND an axis exceeds `maxPx`. An unreadable header
 * fails open so an unfamiliar encoding is never rejected on the strength of a bad guess.
 */
export function frameExceedsPixelCap(
  bytes: Uint8Array,
  mimeType: string,
  maxPx: number
): boolean {
  const size = readImageHeaderSize(bytes, mimeType);
  if (!size) return false;
  return size.width > maxPx || size.height > maxPx;
}
