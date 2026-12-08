/**
 * Shared types for the client-only face/plate redaction step.
 *
 * These are plain data shapes: they carry no DOM reference so the geometry and decoding
 * helpers that consume them stay unit-testable in Node.
 */
export type RedactionKind = 'face' | 'plate' | 'manual';

/** `auto` = blur where `ctx.filter` works (Chromium/Firefox), mosaic where it does not (iOS Safari). */
export type RedactionStyle = 'auto' | 'blur' | 'mosaic';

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
 * A citizen-drawn redaction in fractions of the photo (0..1), so one box survives every
 * resize between the editor preview, the redaction canvas, and the uploaded artifact.
 */
export interface NormalizedBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

/**
 * Why the step did not blur anything.
 *
 * All but `no_detections` are "could not run" outcomes: the pipeline keeps the photo and
 * shows the reason, because a redaction miss must never block a report on a slow phone.
 * `disabled` is different again — the deployment ships no model at all, which is not the
 * citizen's problem and is never announced.
 */
export type RedactionSkipReason =
  /** Save-Data / 2G / offline: no model download is attempted. */
  | 'skipped_connection'
  /** Model asset or ONNX Runtime init failed, including after one warm retry. */
  | 'models_unavailable'
  /** Either budget elapsed before the frame could be produced. */
  | 'budget_exceeded'
  /** No canvas/ORT in this environment at all. */
  | 'unsupported'
  /** The detectors ran and found nothing — the normal case, no notice shown. */
  | 'no_detections'
  /** No redaction model is deployed here (`isRedactionConfigured()` was false). */
  | 'disabled';

export type RedactionOutcome =
  | { applied: true; detections: RedactionBox[]; canvas: HTMLCanvasElement }
  | { applied: false; reason: RedactionSkipReason };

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
}

