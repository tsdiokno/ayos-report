/**
 * Shared types for the client-only face/plate redaction step.
 *
 * These are plain data shapes: they carry no DOM reference so the geometry and decoding
 * helpers that consume them stay unit-testable in Node.
 */
export type RedactionKind = 'face' | 'plate';

/** `auto` = blur where `ctx.filter` works (Chromium/Firefox), mosaic where it does not (iOS Safari). */
export type RedactionStyle = 'auto' | 'blur' | 'mosaic';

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
 * Why the step did not blur anything. Every reason is fail-open: the pipeline keeps the
 * photo and continues, because a redaction miss must never block a report.
 */
export type RedactionSkipReason =
  /** Save-Data / 2G / offline: no model download is attempted. */
  | 'skipped_connection'
  /** Model asset or ONNX Runtime init failed. */
  | 'models_unavailable'
  /** `REDACTION_TOTAL_BUDGET_MS` elapsed before the frame could be produced. */
  | 'budget_exceeded'
  /** No canvas/ORT in this environment at all. */
  | 'unsupported'
  /** The detector ran and found nothing — the normal case, no notice shown. */
  | 'no_detections';

export type RedactionOutcome =
  | { applied: true; detections: RedactionBox[]; canvas: HTMLCanvasElement }
  | { applied: false; reason: RedactionSkipReason };

/** What the upload hook stores and the UI reads (`'applied'` or one of the skip reasons). */
export type RedactionStatus = 'applied' | RedactionSkipReason;
