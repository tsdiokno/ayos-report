import { describe, expect, it } from 'vitest';
import {
  frameExceedsPixelCap,
  readImageHeaderSize,
} from '../image/frameDimensions';

function jpegHeader(width: number, height: number): Uint8Array {
  // SOI, then an SOF0 segment: length, precision, height, width, and 3 components.
  return new Uint8Array([
    0xff, 0xd8,
    0xff, 0xc0, 0x00, 0x11,
    0x08,
    (height >> 8) & 0xff, height & 0xff,
    (width >> 8) & 0xff, width & 0xff,
    0x03, 0x01, 0x11, 0x00, 0x02, 0x11, 0x01, 0x03, 0x11, 0x01,
  ]);
}

function pngHeader(width: number, height: number): Uint8Array {
  const bytes = new Uint8Array(24);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
  bytes.set([0x49, 0x48, 0x44, 0x52], 12); // IHDR must be the first chunk
  const view = new DataView(bytes.buffer);
  view.setUint32(16, width, false);
  view.setUint32(20, height, false);
  return bytes;
}

function webpVp8xHeader(width: number, height: number): Uint8Array {
  const bytes = new Uint8Array(30);
  bytes.set([0x52, 0x49, 0x46, 0x46], 0); // RIFF
  bytes.set([0x57, 0x45, 0x42, 0x50], 8); // WEBP
  bytes.set([0x56, 0x50, 0x38, 0x58], 12); // VP8X
  const w = width - 1;
  const h = height - 1;
  bytes[24] = w & 0xff;
  bytes[25] = (w >> 8) & 0xff;
  bytes[26] = (w >> 16) & 0xff;
  bytes[27] = h & 0xff;
  bytes[28] = (h >> 8) & 0xff;
  bytes[29] = (h >> 16) & 0xff;
  return bytes;
}

describe('analysis frame header guard', () => {
  it('reads declared dimensions from JPEG, PNG, and WebP headers', () => {
    expect(readImageHeaderSize(jpegHeader(384, 128), 'image/jpeg')).toEqual({
      width: 384,
      height: 128,
    });
    expect(readImageHeaderSize(pngHeader(384, 384), 'image/png')).toEqual({
      width: 384,
      height: 384,
    });
    expect(readImageHeaderSize(webpVp8xHeader(384, 128), 'image/webp')).toEqual({
      width: 384,
      height: 128,
    });
  });

  it('flags a frame one pixel over the cap on either axis', () => {
    expect(frameExceedsPixelCap(webpVp8xHeader(384, 128), 'image/webp', 384)).toBe(false);
    expect(frameExceedsPixelCap(webpVp8xHeader(385, 128), 'image/webp', 384)).toBe(true);
    expect(frameExceedsPixelCap(webpVp8xHeader(384, 385), 'image/webp', 384)).toBe(true);
    // The stored/full-size photo must never pass as an analysis frame.
    expect(frameExceedsPixelCap(jpegHeader(1200, 900), 'image/jpeg', 384)).toBe(true);
    expect(frameExceedsPixelCap(pngHeader(5000, 384), 'image/png', 384)).toBe(true);
  });

  it('fails open on anything it cannot measure', () => {
    expect(readImageHeaderSize(new Uint8Array(0), 'image/webp')).toBeNull();
    expect(readImageHeaderSize(new Uint8Array([1, 2, 3, 4]), 'image/jpeg')).toBeNull();
    expect(frameExceedsPixelCap(new Uint8Array([0, 1, 2, 3]), 'image/webp', 384)).toBe(false);
    expect(frameExceedsPixelCap(webpVp8xHeader(1200, 900), 'image/heic', 384)).toBe(false);
    expect(frameExceedsPixelCap(webpVp8xHeader(1200, 900), '', 384)).toBe(false);
  });
});
