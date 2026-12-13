/**
 * Shared types for the client-only face/plate redaction step.
 *
 * These are plain data shapes: they carry no DOM reference so the geometry and decoding
 * helpers that consume them stay unit-testable in Node.
 */
export type RedactionKind = 'face' | 'plate';

/**
 * `auto` and `blur` paint the same downscale/upscale pyramid; `mosaic` renders the same pyramid with
 * the final upscale unsmoothed. No style uses `ctx.filter`: the treatment must not depend on an
 * engine capability an attribute probe cannot detect (see `paint.ts`).
 */
export type RedactionStyle = 'auto' | 'blur' | 'mosaic';

/**
 * The treatments a patch can apply. A runtime array on purpose: the analyze-photo attestation
 * validates against it, so a new treatment cannot ship client-side only.
 */
export const REDACTION_TREATMENTS = ['blur', 'mosaic', 'fill'] as const;

/**
 * The treatment a patch actually applied.
 *
 * `fill` is the fail-closed fallback: the pyramid could not be verified (readback blocked, or the
 * region's edge energy did not fall), so the region is covered with a flat opaque mean colour. It
 * is a different answer from `blur`, and state, the ledger line and the attestation all carry it —
 * `applied` must never be able to mean "possibly nothing".
 */
export type RedactionTreatment = (typeof REDACTION_TREATMENTS)[number];

/**
 * `best_effort` lets the photo through when this client cannot blur it (and says so);
 * `require` blocks the upload instead. Deployment-level, see `REDACTION_POLICY`.
 */
export type RedactionPolicy = 'best_effort' | 'require';

export interface RedactionBox {
  kind: RedactionKind;
  score: number;
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface BoxFrame {
  w: number;
  h: number;
}

/**
 * Why the step did not blur anything.
 *
 * These are two different kinds of answer, and the pipeline treats them differently:
 *
 * - `models_unavailable`, `budget_exceeded` and `detect_failed` are *this photo's* failure on a
 *   warm setup, so retrying can plausibly succeed: the upload pipeline stops before compression
 *   and offers the standard step retry instead of paying for R2 and the vision call.
 * - `models_unavailable` also covers a setup that never completed on this client, and
 *   `unsupported` means there is no canvas/ORT at all. Retrying cannot fix either, so the photo
 *   continues and the citizen reads the best-effort advisory.
 * - `no_detections` and `disabled` mean nothing was wrong: the detectors ran and found nothing,
 *   or this deployment ships no model at all (never announced, not the citizen's problem).
 *
 * The list below is the single home for these values, and it is a runtime array on purpose: the
 * analyze-photo attestation schema (`lib/moderation/schemas.ts`) validates `status` against it, so
 * a reason added here cannot ship client-side only. `detect_failed` once existed only in this
 * union, which made every photo whose blur threw fail the photo check with HTTP 400 — before the
 * vision call, so the citizen saw "Photo Check" fail and no upstream request was ever made.
 */
export const REDACTION_SKIP_REASONS = [
  /** Model asset or ONNX Runtime init failed, including after one setup retry. */
  'models_unavailable',
  /** Detect or draw overran its budget on a warm setup. */
  'budget_exceeded',
  /** The warm setup produced detectors, but this photo's inference/draw threw. */
  'detect_failed',
  /** No canvas/ORT in this environment at all. */
  'unsupported',
  /** The detectors ran and found nothing — the normal case, no notice shown. */
  'no_detections',
  /** No redaction model is deployed here (`startRedactionPreload()` found no weights). */
  'disabled',
] as const;

export type RedactionSkipReason = (typeof REDACTION_SKIP_REASONS)[number];

export type RedactionOutcome =
  | {
      applied: true;
      detections: RedactionBox[];
      canvas: HTMLCanvasElement;
      /** What the draw actually applied to the boxes (see `RedactionTreatment`). */
      treatment: RedactionTreatment;
    }
  | {
      applied: false;
      reason: RedactionSkipReason;
      /**
       * The thrown error's *class name* (`RuntimeError`, `DetectBudgetExceededError`, …), never
       * its message: the message can embed payload-ish detail, while the class is the one fact
       * that makes a copied failure report diagnosable. Allow-listed like every other manifest
       * field (`lib/failureManifest.ts`).
       */
      detail?: string;
      /**
       * True when the step already rebuilt the detector session and retried the failed pass.
       *
       * A tap cannot fix what a fresh session could not, so the pipeline stops offering the step
       * retry and lets `REDACTION_POLICY` decide (see `decideRedactionGate`): `best_effort` keeps
       * the photo with the advisory, `require` blocks as non-retryable. Without this flag a device
       * whose wasm kernel cannot run the detector at all would be stuck at Stage 1 forever.
       */
      recovered?: boolean;
    };

/** What the upload hook stores and the UI reads (`'applied'` or one of the skip reasons). */
export type RedactionStatus = 'applied' | RedactionSkipReason;

/**
 * Compact record of what actually happened to one photo. Travels to the form (for the
 * success line), into the analyze-photo request (attestation), and into the `[redaction]`
 * ledger line, so the degrade rate that justifies a first-visit preload is measurable.
 */
export interface RedactionRecord {
  status: RedactionStatus;
  faces: number;
  plates: number;
  /** Detector chain that produced this outcome, e.g. `yunet` or `none`. */
  detector: string;
  /** True when this run paid the one-time model fetch (cold session). */
  coldStart: boolean;
  /**
   * What the paint actually did (`blur`/`mosaic`) or that it fell back to a flat cover (`fill`).
   * Present only when `status === 'applied'`; a run that painted nothing has no treatment.
   */
  treatment?: RedactionTreatment;
  /**
   * Error class behind a failure (see `RedactionOutcome`). Carried on the record so the
   * best-effort advisory — the case where the photo continues — can still offer a copiable
   * report; it is stripped by `AnalyzePhotoRequestSchema` and never reaches storage.
   */
  detail?: string;
  /**
   * True when this run already rebuilt the detector and re-ran the pass, so a "Try again" tap
   * cannot fix it (`decideRedactionGate` treats that cause as non-retryable). The advisory strip
   * reads this to stay consistent with the gate instead of offering a loop that always fails.
   *
   * Safe on the attestation: `RedactionAttestationSchema` is a non-strict object, so an unknown
   * key is stripped rather than rejected — a diagnostic field must never be able to 400 the photo
   * check (that is exactly how `detect_failed` once broke every blurring device).
   */
  recovered?: boolean;
}

