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
}

export interface EncodePlanStep {
  scale: number;
  quality: number;
}

export class ImageBudgetError extends Error {
  readonly code = 'IMAGE_BUDGET_EXCEEDED';

  constructor(
    readonly kind: string,
    readonly actual: { bytes: number; chars: number },
    readonly budget: ArtifactBudget
  ) {
    super(
      `${kind} exceeds budget (${actual.bytes} B / ${actual.chars} chars; ` +
        `max ${budget.maxBytes ?? '∞'} B / ${budget.maxChars ?? '∞'} chars)`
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
  artifact: { bytes?: number; chars?: number },
  budget: ArtifactBudget
): void {
  const measured = { bytes: artifact.bytes ?? 0, chars: artifact.chars ?? 0 };
  if (!fitsBudget(measured, budget)) {
    throw new ImageBudgetError(kind, measured, budget);
  }
}
