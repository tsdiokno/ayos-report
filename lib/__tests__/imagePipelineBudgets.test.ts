import { describe, expect, it } from 'vitest';
import {
  API_BODY_LIMITS,
  IMAGE_ANALYSIS_CROP_ABOVE_ASPECT,
  IMAGE_ANALYSIS_HARD_MAX_BYTES,
  IMAGE_ANALYSIS_MAX_ASPECT_RATIO,
  IMAGE_ANALYSIS_MAX_DATA_URL_CHARS,
  IMAGE_ANALYSIS_MAX_PX,
  IMAGE_ANALYSIS_SCALE_LADDER,
  IMAGE_ANALYSIS_TARGET_BYTES,
  IMAGE_UPLOAD_HARD_MAX_BYTES,
  IMAGE_UPLOAD_MAX_PX,
  IMAGE_UPLOAD_QUALITY_LADDER,
  IMAGE_UPLOAD_SCALE_LADDER,
  IMAGE_UPLOAD_TARGET_BYTES,
  MAX_PRESIGN_IMAGE_BYTES,
} from '@/lib/constants';
import {
  assertArtifactWithinBudget,
  buildEncodePlan,
  computeAnalysisFrame,
  decideBudgetedAttempt,
  estimateDataUrlBytes,
  fitsBudget,
  fitsMaxDimension,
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

describe('analysis frame geometry', () => {
  const frame = (width: number, height: number) =>
    computeAnalysisFrame(
      { width, height },
      IMAGE_ANALYSIS_MAX_PX,
      {
        maxAspectRatio: IMAGE_ANALYSIS_MAX_ASPECT_RATIO,
        cropAboveAspectRatio: IMAGE_ANALYSIS_CROP_ABOVE_ASPECT,
      }
    );

  it('scales the longest side and never upscales', () => {
    expect(frame(4032, 3024)).toMatchObject({ width: 384, height: 288, cropped: false });
    expect(frame(3024, 4032)).toMatchObject({ width: 288, height: 384, cropped: false });
    expect(frame(1920, 1080)).toMatchObject({ width: 384, height: 216, cropped: false });
    expect(frame(1200, 1200)).toMatchObject({ width: 384, height: 384, cropped: false });
    // Smaller than the cap: keep the original pixels.
    expect(frame(100, 50)).toMatchObject({ width: 100, height: 50, cropped: false });
  });

  it('never produces a frame above the flat-token cap on either axis', () => {
    // Anything above 384 px on one axis makes Gemini tile the image (258 tokens per tile)
    // instead of billing the flat 258, so a 384x5000-style frame must be impossible.
    const shapes: Array<[number, number]> = [
      [4032, 3024],
      [1920, 1080],
      [3000, 3000],
      [385, 384],
      [4000, 1000],
      [12000, 1000],
      [1000, 12000],
      [384, 5000],
      [5000, 384],
      [12000, 2],
      [1170, 20000],
    ];
    for (const [width, height] of shapes) {
      const out = frame(width, height);
      expect(out.width).toBeLessThanOrEqual(IMAGE_ANALYSIS_MAX_PX);
      expect(out.height).toBeLessThanOrEqual(IMAGE_ANALYSIS_MAX_PX);
      expect(out.width).toBeGreaterThan(0);
      expect(out.height).toBeGreaterThan(0);
    }
  });

  it('leaves shapes at or below the crop trigger untouched', () => {
    // A tightly cropped desktop photo of a long kerb or gutter is a legitimate report.
    expect(frame(4000, 1000)).toMatchObject({ width: 384, height: 96, cropped: false });
    expect(frame(3840, 1000)).toMatchObject({ width: 384, height: 100, cropped: false });
    expect(frame(1200, 400)).toMatchObject({ width: 384, height: 128, cropped: false });
  });

  it('center-crops only above the trigger so a panorama keeps a legible short side', () => {
    const pano = frame(12000, 1000); // 12:1 => 3:1, 32 px tall becomes 128 px tall
    expect(pano).toMatchObject({ width: 384, height: 128, cropped: true });
    expect(pano.sourceWidth).toBe(3000);
    expect(pano.sourceHeight).toBe(1000);
    expect(pano.sourceX).toBe(4500);
    expect(pano.sourceY).toBe(0);

    const tall = frame(1000, 12000);
    expect(tall).toMatchObject({ width: 128, height: 384, cropped: true });
    expect(tall.sourceHeight).toBe(3000);
    expect(tall.sourceY).toBe(4500);

    // The clamp itself: no output ratio ever exceeds the configured maximum.
    const extreme = frame(12000, 500);
    expect(Math.max(extreme.width, extreme.height) / Math.min(extreme.width, extreme.height)).toBe(
      IMAGE_ANALYSIS_MAX_ASPECT_RATIO
    );
  });

  it('never crops a frame it is not downscaling', () => {
    const tinyPano = frame(320, 40);
    expect(tinyPano).toMatchObject({ width: 320, height: 40, cropped: false });
    expect(tinyPano.sourceWidth).toBe(320);
  });
});

describe('analysis frame pixel ceiling', () => {
  it('treats unmeasured dimensions as fitting', () => {
    expect(fitsMaxDimension({}, IMAGE_ANALYSIS_MAX_PX)).toBe(true);
    expect(fitsMaxDimension({ width: 384 }, IMAGE_ANALYSIS_MAX_PX)).toBe(true);
    expect(fitsMaxDimension({ width: 385 }, IMAGE_ANALYSIS_MAX_PX)).toBe(false);
  });

  it('throws when a measured frame exceeds the cap', () => {
    expect(() =>
      assertArtifactWithinBudget(
        'analysis frame',
        { width: 384, height: 384 },
        { maxDimension: IMAGE_ANALYSIS_MAX_PX }
      )
    ).not.toThrow();
    expect(() =>
      assertArtifactWithinBudget(
        'analysis frame',
        { width: 384, height: 5000 },
        { maxDimension: IMAGE_ANALYSIS_MAX_PX }
      )
    ).toThrow(ImageBudgetError);
    // No pixel ceiling in the budget: dimensions are never checked.
    expect(() =>
      assertArtifactWithinBudget('analysis frame', { width: 5000 }, { maxChars: 10 })
    ).not.toThrow();
  });
});

describe('upload encode ladder', () => {
  it('descends below its first step so the hard ceiling is always reachable', () => {
    // Regression guard for "Could not read or compress this image": a sharpened daylight
    // street photo measures ~180-200 KB at 960 px/q0.45 and a 1:1 crop ~143 KB, so a ladder
    // whose smallest step was 960 px had no fallback left and encodeWithinBudget threw.
    // 640 px/q0.45 measures ~85-96 KB on those same frames.
    const scales = [...IMAGE_UPLOAD_SCALE_LADDER];
    expect(scales[0]).toBeLessThanOrEqual(IMAGE_UPLOAD_MAX_PX);
    expect(scales.length).toBeGreaterThanOrEqual(3);
    expect(Math.min(...scales)).toBeLessThanOrEqual(640);
    // Strictly descending and unique: every later step renders a smaller frame.
    expect([...scales].sort((a, b) => b - a)).toEqual(scales);
    expect(new Set(scales).size).toBe(scales.length);
    const qualities = [...IMAGE_UPLOAD_QUALITY_LADDER];
    expect([...qualities].sort((a, b) => b - a)).toEqual(qualities);
  });

  it('never accepts an attempt outside the hard ceiling', () => {
    const hardBudget = { maxBytes: IMAGE_UPLOAD_HARD_MAX_BYTES };
    // Inside the ceiling and at or under the target: the ladder stops here.
    expect(decideBudgetedAttempt({ bytes: 90 * 1024, chars: 1 }, hardBudget, IMAGE_UPLOAD_TARGET_BYTES)).toBe('accept');
    expect(decideBudgetedAttempt({ bytes: IMAGE_UPLOAD_TARGET_BYTES, chars: 1 }, hardBudget, IMAGE_UPLOAD_TARGET_BYTES)).toBe('accept');
    // Inside the ceiling but over the target: a shippable fallback, not the winner.
    expect(decideBudgetedAttempt({ bytes: IMAGE_UPLOAD_TARGET_BYTES + 1, chars: 1 }, hardBudget, IMAGE_UPLOAD_TARGET_BYTES)).toBe('keep');
    // Over the ceiling: never shipped, however good the quality was.
    expect(decideBudgetedAttempt({ bytes: IMAGE_UPLOAD_HARD_MAX_BYTES + 1, chars: 1 }, hardBudget, IMAGE_UPLOAD_TARGET_BYTES)).toBe('skip');
  });

  it('keeps the serialized-char ceiling binding for the analysis frame', () => {
    const frameBudget = { maxBytes: IMAGE_ANALYSIS_HARD_MAX_BYTES, maxChars: 1024 };
    expect(decideBudgetedAttempt({ bytes: 40, chars: 1024 }, frameBudget, 50)).toBe('accept');
    expect(decideBudgetedAttempt({ bytes: 40, chars: 1025 }, frameBudget, 50)).toBe('skip');
  });
});

