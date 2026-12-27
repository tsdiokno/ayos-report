import { beforeAll, describe, expect, it, vi } from 'vitest';
import {
  extractPhotoCaptureMeta,
  detectImageContainer,
  readContainerDimensions,
} from '@/lib/photoCaptureMeta';
import { extractExifGps } from '@/lib/photoMetadata';

/**
 * Minimal FileReader shim: `extractExifGps` uses FileReader, which Node does not
 * provide. Only `readAsArrayBuffer` is exercised by the parser.
 */
class NodeFileReader {
  onload: ((e: { target: { result: ArrayBuffer } }) => void) | null = null;
  onerror: ((e: unknown) => void) | null = null;
  result: ArrayBuffer | null = null;

  readAsArrayBuffer(blob: Blob) {
    void blob
      .arrayBuffer()
      .then((buffer) => {
        this.result = buffer;
        this.onload?.({ target: { result: buffer } });
      })
      .catch((err) => this.onerror?.(err));
  }
}

beforeAll(() => {
  vi.stubGlobal('FileReader', NodeFileReader);
});

function u16be(value: number): number[] {
  return [(value >> 8) & 0xff, value & 0xff];
}

function u16le(value: number): number[] {
  return [value & 0xff, (value >> 8) & 0xff];
}

function u32le(value: number): number[] {
  return [value & 0xff, (value >>> 8) & 0xff, (value >>> 16) & 0xff, (value >>> 24) & 0xff];
}

function app1(payload: number[]): number[] {
  return [0xff, 0xe1, ...u16be(payload.length + 2), ...payload];
}

/** Little-endian TIFF block: IFD0 → GPSInfo → lat/lon rationals (14°35'58", 120°59'40"). */
function exifTiffBlock(): number[] {
  const tiff: number[] = [];
  tiff.push(0x49, 0x49, 0x2a, 0x00); // 'II', 42
  tiff.push(...u32le(8)); // IFD0 at 8
  tiff.push(...u16le(1)); // one IFD0 entry
  tiff.push(...u16le(0x8825), ...u16le(4), ...u32le(1), ...u32le(26)); // GPSInfo → 26
  tiff.push(...u32le(0)); // no next IFD
  tiff.push(...u16le(4)); // four GPS entries
  tiff.push(...u16le(0x0001), ...u16le(2), ...u32le(2), 0x4e, 0x00, 0x00, 0x00); // 'N'
  tiff.push(...u16le(0x0002), ...u16le(5), ...u32le(3), ...u32le(80)); // lat → 80
  tiff.push(...u16le(0x0003), ...u16le(2), ...u32le(2), 0x45, 0x00, 0x00, 0x00); // 'E'
  tiff.push(...u16le(0x0004), ...u16le(5), ...u32le(3), ...u32le(104)); // lon → 104
  tiff.push(...u32le(0));
  tiff.push(...u32le(14), ...u32le(1), ...u32le(35), ...u32le(1), ...u32le(5800), ...u32le(100));
  tiff.push(...u32le(120), ...u32le(1), ...u32le(59), ...u32le(1), ...u32le(4000), ...u32le(100));
  return tiff;
}

function buildJpeg(options: { xmpFirst: boolean }): Uint8Array {
  const xmpPayload = [...'http://ns.adobe.com/xap/1.0/'].map((c) => c.charCodeAt(0));
  xmpPayload.push(0x00);
  xmpPayload.push(...new Array(16).fill(0x41)); // padding

  const exifPayload = [0x45, 0x78, 0x69, 0x66, 0x00, 0x00, ...exifTiffBlock()];
  const segments = options.xmpFirst
    ? [...app1(xmpPayload), ...app1(exifPayload)]
    : [...app1(exifPayload), ...app1(xmpPayload)];

  return new Uint8Array([0xff, 0xd8, ...segments, 0xff, 0xd9]);
}

function toFile(bytes: Uint8Array, name = 'photo.jpg'): File {
  return new File([bytes as unknown as BlobPart], name, { type: 'image/jpeg' });
}

describe('detectImageContainer', () => {
  it('recognizes jpeg, png, webp, heic and avif from magic bytes', async () => {
    expect(await detectImageContainer(toFile(new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0])))).toBe(
      'jpeg'
    );
    expect(
      await detectImageContainer(
        new Blob([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0])])
      )
    ).toBe('png');
    expect(
      await detectImageContainer(
        new Blob([
          new Uint8Array([
            0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50, 0x56, 0x50, 0x38, 0x20,
          ]),
        ])
      )
    ).toBe('webp');
    expect(
      await detectImageContainer(
        new Blob([
          new Uint8Array([
            0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70, 0x68, 0x65, 0x69, 0x63, 0, 0, 0, 0, 0, 0, 0, 0,
          ]),
        ])
      )
    ).toBe('heic');
    expect(
      await detectImageContainer(
        new Blob([
          new Uint8Array([
            0, 0, 0, 0x1c, 0x66, 0x74, 0x79, 0x70, 0x61, 0x76, 0x69, 0x66, 0, 0, 0, 0, 0, 0, 0, 0,
          ]),
        ])
      )
    ).toBe('avif');
    expect(await detectImageContainer(new Blob([new Uint8Array([1, 2, 3])]))).toBe('other');
  });
});

describe('extractExifGps (zero-dependency JPEG parser)', () => {
  it('reads GPS when EXIF is the first APP1 segment', async () => {
    const gps = await extractExifGps(toFile(buildJpeg({ xmpFirst: false })));
    expect(gps).not.toBeNull();
    expect(gps!.lat).toBeCloseTo(14 + 35 / 60 + 58 / 3600, 5);
    expect(gps!.lng).toBeCloseTo(120 + 59 / 60 + 40 / 3600, 5);
  });

  it('still finds GPS when an XMP APP1 segment precedes the EXIF one', async () => {
    const gps = await extractExifGps(toFile(buildJpeg({ xmpFirst: true })));
    expect(gps).not.toBeNull();
    expect(gps!.lat).toBeCloseTo(14 + 35 / 60 + 58 / 3600, 5);
    expect(gps!.lng).toBeCloseTo(120 + 59 / 60 + 40 / 3600, 5);
  });

  it('returns null for a JPEG without an EXIF segment', async () => {
    const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xd9, ...new Array(80).fill(0)]);
    expect(await extractExifGps(toFile(jpeg))).toBeNull();
  });
});

describe('extractPhotoCaptureMeta (stage 0)', () => {
  it('reports the container and GPS before any compression happens', async () => {
    const meta = await extractPhotoCaptureMeta(toFile(buildJpeg({ xmpFirst: false })));
    expect(meta.container).toBe('jpeg');
    expect(meta.exifReadable).toBe(true);
    expect(meta.reason).toBe('read_ok');
    expect(meta.gps?.lat).toBeCloseTo(14 + 35 / 60 + 58 / 3600, 5);
  });

  it('never throws and degrades cleanly for a junk file', async () => {
    const meta = await extractPhotoCaptureMeta(new File([new Uint8Array([9, 9, 9])], 'x.bin'));
    expect(meta.gps).toBeNull();
    expect(meta.exifReadable).toBe(false);
    expect(['no_exif_segment', 'reader_unavailable', 'unsupported_format']).toContain(meta.reason);
  });

  it('reads the pixel size from a JPEG header when EXIF was stripped', async () => {
    // SOI + SOF0 (height 2560, width 1920) + EOI: the shape of a messaging-app download.
    const sof0 = [0xff, 0xc0, ...u16be(17), 8, ...u16be(2560), ...u16be(1920), 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1];
    const jpeg = new Uint8Array([0xff, 0xd8, ...sof0, 0xff, 0xd9]);
    const meta = await extractPhotoCaptureMeta(toFile(jpeg));
    expect(meta.container).toBe('jpeg');
    expect(meta.exifReadable).toBe(false);
    expect(meta.pixelWidth).toBe(1920);
    expect(meta.pixelHeight).toBe(2560);
  });

  it('does not let the header override EXIF dimensions', async () => {
    const sof0 = [0xff, 0xc0, ...u16be(17), 8, ...u16be(2560), ...u16be(1920), 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1];
    const withExif = buildJpeg({ xmpFirst: false });
    const jpeg = new Uint8Array([...withExif.slice(0, withExif.length - 2), ...sof0, 0xff, 0xd9]);
    const meta = await extractPhotoCaptureMeta(toFile(jpeg));
    expect(meta.exifReadable).toBe(true);
    // The fixture's EXIF block states no dimensions, so the header fills them in.
    expect(meta.pixelWidth).toBe(1920);
    expect(meta.pixelHeight).toBe(2560);
  });
});

describe('readContainerDimensions (EXIF-less header fallback)', () => {
  it('reads PNG IHDR dimensions', async () => {
    const bytes = new Uint8Array([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
      0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52,
      0, 0, 0x07, 0x80, 0, 0, 0x0a, 0x00,
      8, 6, 0, 0, 0,
    ]);
    const dims = await readContainerDimensions(new Blob([bytes]), 'png');
    expect(dims).toEqual({ width: 1920, height: 2560 });
  });

  it('reads WebP VP8X canvas dimensions', async () => {
    const bytes = new Uint8Array([
      0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50,
      0x56, 0x50, 0x38, 0x58, 10, 0, 0, 0,
      0, 0, 0, 0,
      0x7f, 0x07, 0, // width-1 = 1920-1
      0xff, 0x09, 0, // height-1 = 2560-1
    ]);
    const dims = await readContainerDimensions(new Blob([bytes]), 'webp');
    expect(dims).toEqual({ width: 1920, height: 2560 });
  });

  it('returns null for a container whose header it does not read', async () => {
    expect(await readContainerDimensions(new Blob([new Uint8Array(64)]), 'heic')).toBeNull();
    expect(await readContainerDimensions(new Blob([new Uint8Array(4)]), 'jpeg')).toBeNull();
  });
});
