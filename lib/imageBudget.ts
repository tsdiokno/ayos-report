/**
 * Pure size-budget helpers for the client image pipeline.
 * DOM-free on purpose: importable from hooks, server guards, and unit tests.
 *
 * Invariant enforced by the pipeline: every artifact that crosses a network
 * boundary (analysis frame, R2 object, report payload) is produced by the
 * compressor and fits a declared budget here.
 */

export type ImageEncodeFormat = 'image/webp' | 'image/jpeg';

export interface ArtifactBudget {
  maxBytes?: number;
  maxChars?: number;
  /** Pixel ceiling applied to `width`/`height` when the artifact reports them. */
  maxDimension?: number;
}

export interface EncodePlanStep {
  scale: number;
  quality: number;
}

/** Crop window plus output size for one analysis-frame encode. */
export interface AnalysisFramePlan {
  /** Output canvas dimensions: never larger than `maxDimension` on either axis. */
  width: number;
  height: number;
  /** Source-pixel crop window; the full image when nothing was cropped. */
  sourceX: number;
  sourceY: number;
  sourceWidth: number;
  sourceHeight: number;
  /** True when the long axis was trimmed to satisfy `maxAspectRatio`. */
  cropped: boolean;
}

export interface AnalysisFrameOptions {
  /** Long:short ratio allowed after cropping (`3` => 3:1). 0 or omitted disables cropping. */
  maxAspectRatio?: number;
  /**
   * Only crop above this ratio, so a legitimately tight desktop crop keeps every pixel.
   * Defaults to `maxAspectRatio`.
   */
  cropAboveAspectRatio?: number;
}

export class ImageBudgetError extends Error {
  readonly code = 'IMAGE_BUDGET_EXCEEDED';

  constructor(
    readonly kind: string,
    readonly actual: { bytes: number; chars: number; width?: number; height?: number },
    readonly budget: ArtifactBudget
  ) {
    const measuredPx =
      typeof actual.width === 'number' && typeof actual.height === 'number'
        ? ` / ${actual.width}x${actual.height} px`
        : '';
    const maxPx =
      typeof budget.maxDimension === 'number' ? ` / ${budget.maxDimension} px max` : '';
    super(
      `${kind} exceeds budget (${actual.bytes} B / ${actual.chars} chars${measuredPx}; ` +
        `max ${budget.maxBytes ?? '∞'} B / ${budget.maxChars ?? '∞'} chars${maxPx})`
    );
    this.name = 'ImageBudgetError';
  }
}

/** True when the artifact fits every limit present in `budget`. */
export function fitsBudget(attempt: { bytes: number; chars: number }, budget: ArtifactBudget): boolean {
  if (typeof budget.maxBytes === 'number' && attempt.bytes > budget.maxBytes) return false;
  if (typeof budget.maxChars === 'number' && attempt.chars > budget.maxChars) return false;
  return true;
}

/**
 * True when the artifact fits the pixel ceiling. Dimensions that were not measured are
 * treated as fitting, so callers that only assert bytes/chars keep working.
 */
export function fitsMaxDimension(
  artifact: { width?: number; height?: number },
  maxDimension?: number
): boolean {
  if (typeof maxDimension !== 'number') return true;
  if (typeof artifact.width === 'number' && artifact.width > maxDimension) return false;
  if (typeof artifact.height === 'number' && artifact.height > maxDimension) return false;
  return true;
}

/**
 * Deterministic, preference-ordered encode plan: for each scale (largest first)
 * try every quality step before downscaling further.
 */
export function buildEncodePlan(
  scales: readonly number[],
  qualities: readonly number[]
): EncodePlanStep[] {
  const plan: EncodePlanStep[] = [];
  for (const scale of scales) {
    for (const quality of qualities) {
      plan.push({ scale, quality });
    }
  }
  return plan;
}

/** Measured size of one ladder step, for budget selection. */
export interface BudgetedAttempt {
  bytes: number;
  chars: number;
}

/** What a ladder should do with one measured attempt. */
export type BudgetedDecision =
  /** Ends the ladder: inside the hard ceiling and at or under the preferred target. */
  | 'accept'
  /** Inside the hard ceiling but above the target: the fallback when nothing else fits. */
  | 'keep'
  /** Outside the hard ceiling: never shipped to a network boundary. */
  | 'skip';

/**
 * Selection rule shared by every encode ladder (stored photo and analysis frame): the first
 * attempt inside the hard ceiling and at or under the target wins, otherwise the smallest
 * attempt inside the ceiling is kept, and an attempt over the ceiling is never accepted.
 *
 * Kept pure so the rule is testable without a canvas. A ladder that ends with no in-ceiling
 * attempt must fail loudly instead of shipping an over-budget artifact, because that ceiling
 * is what the presign cap and the inline report body rely on.
 */
export function decideBudgetedAttempt(
  attempt: BudgetedAttempt,
  hardBudget: ArtifactBudget,
  targetBytes: number
): BudgetedDecision {
  if (!fitsBudget(attempt, hardBudget)) return 'skip';
  return attempt.bytes <= targetBytes ? 'accept' : 'keep';
}

function clampPositiveInt(value: number, fallback = 1): number {
  if (!Number.isFinite(value)) return fallback;
  return Math.max(1, Math.floor(value));
}

/**
 * Geometry for one analysis frame: longest side scaled to `maxDimension` (never upscaled),
 * then — only above `cropAboveAspectRatio` — the long axis trimmed symmetrically so the
 * frame comes out at `maxAspectRatio`.
 *
 * Why this shape: Gemini bills 258 tokens only while BOTH axes stay <= 384 px; a single
 * larger axis switches it to 768 px tiles at 258 tokens each. Capping the longest side is
 * therefore the only way to hold that flat band, which for extreme shapes leaves a sliver
 * (12:1 => 384x32). Trimming the long axis raises the short side without pushing either
 * axis past the cap, so legibility improves inside the same token budget. Anything at or
 * below the trigger is left untouched: a tightly cropped desktop photo of a long kerb,
 * gutter, or wall is a legitimate submission and keeps every pixel.
 */
export function computeAnalysisFrame(
  source: { width: number; height: number },
  maxDimension: number,
  options: AnalysisFrameOptions = {}
): AnalysisFramePlan {
  const sourceWidth = clampPositiveInt(source.width);
  const sourceHeight = clampPositiveInt(source.height);
  const maxPx = clampPositiveInt(maxDimension);

  const long = Math.max(sourceWidth, sourceHeight);
  const short = Math.min(sourceWidth, sourceHeight);
  const rawTarget = options.maxAspectRatio ?? 0;
  const targetRatio = rawTarget > 0 ? Math.max(1, rawTarget) : 0;
  const triggerRatio = Math.max(targetRatio, options.cropAboveAspectRatio ?? targetRatio);

  let cropX = 0;
  let cropY = 0;
  let cropWidth = sourceWidth;
  let cropHeight = sourceHeight;

  if (targetRatio > 0 && long > maxPx && long / short > triggerRatio) {
    if (sourceWidth >= sourceHeight) {
      cropWidth = Math.min(sourceWidth, Math.max(1, Math.round(sourceHeight * targetRatio)));
      cropX = Math.round((sourceWidth - cropWidth) / 2);
    } else {
      cropHeight = Math.min(sourceHeight, Math.max(1, Math.round(sourceWidth * targetRatio)));
      cropY = Math.round((sourceHeight - cropHeight) / 2);
    }
  }

  // Scale factor <= 1: a small source keeps its own pixels instead of being upscaled.
  const cropLong = Math.max(cropWidth, cropHeight);
  const scale = cropLong > maxPx ? maxPx / cropLong : 1;

  return {
    width: Math.max(1, Math.round(cropWidth * scale)),
    height: Math.max(1, Math.round(cropHeight * scale)),
    sourceX: cropX,
    sourceY: cropY,
    sourceWidth: cropWidth,
    sourceHeight: cropHeight,
    cropped: cropWidth !== sourceWidth || cropHeight !== sourceHeight,
  };
}

/** Exact base64 length of a `data:` URL payload (synchronous, no decoding). */
export function estimateDataUrlChars(dataUrl: string): number {
  return dataUrl.length;
}

/** Decoded byte size of a base64 `data:` URL without allocating the buffer payload. */
export function estimateDataUrlBytes(dataUrl: string): number {
  const commaIndex = dataUrl.indexOf(',');
  if (commaIndex < 0) return 0;
  const base64 = dataUrl.slice(commaIndex + 1);
  const padding = base64.endsWith('==') ? 2 : base64.endsWith('=') ? 1 : 0;
  return Math.max(0, Math.floor((base64.length * 3) / 4) - padding);
}

/**
 * Throws `ImageBudgetError` when an artifact is about to leave the client
 * outside its declared budget. Call this at every network boundary instead of
 * relying on the server to answer with HTTP 413.
 */
export function assertArtifactWithinBudget(
  kind: string,
  artifact: { bytes?: number; chars?: number; width?: number; height?: number },
  budget: ArtifactBudget
): void {
  const measured = {
    bytes: artifact.bytes ?? 0,
    chars: artifact.chars ?? 0,
    width: artifact.width,
    height: artifact.height,
  };
  if (!fitsBudget(measured, budget) || !fitsMaxDimension(artifact, budget.maxDimension)) {
    throw new ImageBudgetError(kind, measured, budget);
  }
}
