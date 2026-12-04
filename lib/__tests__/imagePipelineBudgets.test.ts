import { describe, expect, it } from 'vitest';
import {
  API_BODY_LIMITS,
  IMAGE_ANALYSIS_HARD_MAX_BYTES,
  IMAGE_ANALYSIS_MAX_DATA_URL_CHARS,
  IMAGE_ANALYSIS_MAX_PX,
  IMAGE_ANALYSIS_SCALE_LADDER,
  IMAGE_ANALYSIS_TARGET_BYTES,
  IMAGE_UPLOAD_HARD_MAX_BYTES,
  IMAGE_UPLOAD_TARGET_BYTES,
  MAX_PRESIGN_IMAGE_BYTES,
} from '@/lib/constants';
import {
  assertArtifactWithinBudget,
  buildEncodePlan,
  estimateDataUrlBytes,
  fitsBudget,
  ImageBudgetError,
} from '@/lib/imageBudget';
import { MAX_IMAGE_DATA_URL_LENGTH } from '@/lib/security';

describe('imageBudget', () => {
  it('enforces byte and char ceilings independently', () => {
    expect(fitsBudget({ bytes: 100, chars: 100 }, { maxBytes: 100 })).toBe(true);
    expect(fitsBudget({ bytes: 101, chars: 100 }, { maxBytes: 100 })).toBe(false);
    expect(fitsBudget({ bytes: 100, chars: 101 }, { maxBytes: 100, maxChars: 100 })).toBe(false);
    expect(fitsBudget({ bytes: 999, chars: 999 }, {})).toBe(true);
  });

  it('plans encodes scale-major so quality is exhausted before downscaling', () => {
    expect(buildEncodePlan([1200, 960], [0.75, 0.55])).toEqual([
      { scale: 1200, quality: 0.75 },
      { scale: 1200, quality: 0.55 },
      { scale: 960, quality: 0.75 },
      { scale: 960, quality: 0.55 },
    ]);
  });

  it('measures base64 payload size without decoding', () => {
    expect(estimateDataUrlBytes('data:image/webp;base64,AAAA')).toBe(3);
    expect(estimateDataUrlBytes('data:image/webp;base64,AAA=')).toBe(2);
    expect(estimateDataUrlBytes('data:image/webp;base64,AA==')).toBe(1);
    expect(estimateDataUrlBytes('not-a-data-url')).toBe(0);
  });

  it('throws a typed error when an artifact leaves its budget', () => {
    expect(() => assertArtifactWithinBudget('frame', { chars: 10 }, { maxChars: 10 })).not.toThrow();
    expect(() => assertArtifactWithinBudget('frame', { chars: 11 }, { maxChars: 10 })).toThrow(
      ImageBudgetError
    );
    try {
      assertArtifactWithinBudget('frame', { chars: 11 }, { maxChars: 10 });
    } catch (err) {
      expect(err).toBeInstanceOf(ImageBudgetError);
      expect((err as ImageBudgetError).code).toBe('IMAGE_BUDGET_EXCEEDED');
      expect((err as ImageBudgetError).kind).toBe('frame');
    }
  });
});

describe('image budget invariants (413 regression guards)', () => {
  it('keeps the uploaded photo under the presign cap', () => {
    expect(IMAGE_UPLOAD_TARGET_BYTES).toBeLessThan(IMAGE_UPLOAD_HARD_MAX_BYTES);
    expect(IMAGE_UPLOAD_HARD_MAX_BYTES).toBeLessThan(MAX_PRESIGN_IMAGE_BYTES);
  });

  it('keeps the analysis frame encodable inside its char cap', () => {
    expect(IMAGE_ANALYSIS_TARGET_BYTES).toBeLessThanOrEqual(IMAGE_ANALYSIS_HARD_MAX_BYTES);
    // base64 inflates by 4/3 plus the "data:<mime>;base64," prefix.
    expect(Math.ceil((IMAGE_ANALYSIS_HARD_MAX_BYTES * 4) / 3) + 32).toBeLessThanOrEqual(
      IMAGE_ANALYSIS_MAX_DATA_URL_CHARS
    );
  });

  it('keeps the analyze-photo body cap above the frame char cap', () => {
    expect(API_BODY_LIMITS.ANALYZE_PHOTO_BYTES).toBeGreaterThan(IMAGE_ANALYSIS_MAX_DATA_URL_CHARS);
  });

  it('keeps one photo plus one frame inside the report body cap on the inline path', () => {
    const primaryDataUrlChars = Math.ceil((IMAGE_UPLOAD_HARD_MAX_BYTES * 4) / 3) + 32;
    const worstCaseInline = primaryDataUrlChars + IMAGE_ANALYSIS_MAX_DATA_URL_CHARS;
    expect(worstCaseInline).toBeLessThan(API_BODY_LIMITS.REPORT_BYTES);
    // Each field must also pass the per-image data URL validator individually.
    expect(primaryDataUrlChars).toBeLessThan(MAX_IMAGE_DATA_URL_LENGTH);
    expect(IMAGE_ANALYSIS_MAX_DATA_URL_CHARS).toBeLessThan(MAX_IMAGE_DATA_URL_LENGTH);
  });

  it('keeps the analysis frame inside the Gemini flat-token band', () => {
    // Gemini bills 258 tokens when BOTH dimensions are <= 384 px and tiles anything larger
    // (258 tokens per tile, roughly 4x the cost at 448 px). The frame must stay under the
    // cliff, and no ladder step may exceed it.
    expect(IMAGE_ANALYSIS_MAX_PX).toBeLessThanOrEqual(384);
    expect(Math.max(...IMAGE_ANALYSIS_SCALE_LADDER)).toBeLessThanOrEqual(IMAGE_ANALYSIS_MAX_PX);
  });

  it('keeps the AI frame far smaller than the photo R2 stores and the app displays', () => {
    // The frame is analysis input only. The stored/displayed artifact keeps its own
    // IMAGE_UPLOAD_* budget, so the frame must stay materially smaller in bytes and in
    // serialized chars — a downscaled frame must never become the stored image.
    expect(IMAGE_ANALYSIS_HARD_MAX_BYTES * 3).toBeLessThanOrEqual(IMAGE_UPLOAD_HARD_MAX_BYTES);
    const frameChars = Math.ceil((IMAGE_ANALYSIS_HARD_MAX_BYTES * 4) / 3) + 32;
    const storedChars = Math.ceil((IMAGE_UPLOAD_HARD_MAX_BYTES * 4) / 3);
    expect(frameChars * 3).toBeLessThanOrEqual(storedChars);
  });
});
