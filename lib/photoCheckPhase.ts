/**
 * Single source of truth for the photo preview overlay: which pipeline step is running, what
 * the citizen reads while it runs, what the overlay offers when that step fails, and which
 * best-effort notices must not hide the photo.
 *
 * Why the copy lives here and not in the modals: `UploadModal` and `MarkFixedModal` drive the
 * same waterfall (`hooks/usePhotoUploadPipeline.ts`), so a per-surface label ternary was two
 * homes for one fact. The overlay is also the *only* place a photo-step failure is stated —
 * there are no alert banners under the preview — so a step without copy is a step the citizen
 * cannot act on.
 *
 * Row 5 of the pipeline table (the safety/CSAM scan) is deliberately absent from the copy
 * table: it is silent while it runs, and a terminal block replaces the modal body with
 * `components/ModalPrimitives.tsx › TerminalBlockCard` (Close only). A blocked photo never
 * becomes re-submittable from this module.
 *
 * `getPhotoRetryCopy` used to answer this from the phase alone. A phase cannot tell an encode
 * failure from a blank-frame rejection, so copy is keyed by step and each failure stage is
 * mapped onto a step (`PHOTO_STEP_BY_FAILURE_STAGE`).
 */
import { PHOTO_UPLOAD_FAILED_MESSAGE, REDACTION_SETUP_MESSAGE } from './constants';
import type { ValidationGateStage } from './uploadFormHelpers';

/**
 * Lifecycle of the staged photo; the overlay is derived from this plus the active step.
 *
 * - `idle`              no photo staged
 * - `verifying`         spinner runs continuously from file pick until verification ends
 * - `ready`             clearance token received, the form unlocks
 * - `upload_failed`     Stage 2 (R2 presign/PUT) failed; photo kept, "Retry upload"
 * - `unavailable`       AI check failed transiently; photo kept, "Retry Step"
 * - `redaction_blocked` the blur could not run and the deployment requires it (`require`
 *                       policy only); photo kept, retrying re-runs the whole waterfall
 * - `rejected`          terminal/validation rejection; the photo is dropped
 */
export type PhotoCheckPhase =
  | 'idle'
  | 'verifying'
  | 'ready'
  | 'upload_failed'
  | 'unavailable'
  | 'redaction_blocked'
  | 'rejected';

/**
 * The steps a citizen can see. These are the pipeline's real stages, not a presentation
 * fiction: `validation` covers the picker hand-off, EXIF read, HEIC probe, the single decode
 * and the blank check; `relevance` is the server's content verdict; `analysis` is the one
 * combined vision call; `upload` is R2 storage plus the `451` probe (our addition — the table
 * has no row for a separate storage step, but the citizen still waits through it).
 */
export type PhotoPipelineStep =
  | 'location'
  | 'validation'
  | 'compress'
  | 'redaction'
  | 'relevance'
  | 'analysis'
  | 'upload';

/** How the citizen gets out of a failed step. `retry` re-runs it on the retained photo. */
export type PhotoOverlayRemedy = 'choose_another' | 'retry';


export interface PhotoStepCopy {
  /** Shown while the step runs, when this module owns that label. */
  loading?: string;
  /** Headline shown when the step fails; the cause-specific line is supplied as the body. */
  error: string;
  remedy: PhotoOverlayRemedy;
  /** Label of the overlay's single CTA button. */
  action: string;
}

export const PHOTO_STEP_COPY: Record<PhotoPipelineStep, PhotoStepCopy> = {
  location: {
    loading: 'Checking location data…',
    error: 'No location found in this photo. Please choose another or enter it manually.',
    remedy: 'choose_another',
    action: 'Choose Another Photo',
  },
  validation: {
    loading: 'Verifying image…',
    error: 'This photo appears blank or unreadable. Please upload a different one.',
    remedy: 'choose_another',
    action: 'Choose Another Photo',
  },
  compress: {
    // Remedy B ("pick up right where we left off") assumed a retry. An encode failure is
    // terminal for that file, so the second clause names the remedy that actually works.
    loading: 'Optimizing image…',
    error: "Couldn't finish optimizing your photo. Please choose a different one.",
    remedy: 'choose_another',
    action: 'Choose Another Photo',
  },
  redaction: {
    loading: 'Blurring personal details…',
    error: 'Privacy blur ran into a temporary issue. Tap retry to continue.',
    remedy: 'retry',
    action: 'Retry Step',
  },
  relevance: {
    loading: 'Checking image quality…',
    error: "This photo doesn't match what's needed. Please upload a different one.",
    remedy: 'choose_another',
    action: 'Choose Another Photo',
  },
  analysis: {
    // The server vision call can now legitimately run up to the ladder budget, so the overlay
    // says plainly what is happening while the citizen waits instead of a vague step label.
    loading: 'Checking photo…',
    error: "Couldn't finish analyzing your photo. Tap retry to try this step again.",
    remedy: 'retry',
    action: 'Retry Step',
  },
  upload: {
    loading: 'Uploading photo…',
    // R2 is the end storage for photos, so this blocks until a retry succeeds.
    error: PHOTO_UPLOAD_FAILED_MESSAGE,
    remedy: 'retry',
    action: 'Retry upload',
  },
};

/**
 * Failure stage (`lib/uploadFormHelpers.ts`) → visible step. Pre-submit and server stages are
 * form-level, not photo-step-level, and are deliberately absent: they keep their own copy.
 */
export const PHOTO_STEP_BY_FAILURE_STAGE: Partial<
  Record<ValidationGateStage, PhotoPipelineStep>
> = {
  stage1_quality: 'validation',
  stage1_compress: 'compress',
  stage1_redaction: 'redaction',
  // The client cost gate (`lib/moderation/image/clientGate/`) reaches the same verdict the
  // server's vision call would, but on the device and before R2/vision were paid.
  stage1_relevance: 'relevance',
  stage2_security: 'upload',
  stage3_ai: 'analysis',
  // The same combined call also returns the relevance verdict (spam / selfie / meme / blank),
  // which the citizen can only answer with a different photo — row 6 of the pipeline table.
  stage3_relevance: 'relevance',
};

const PHOTO_FAILURE_PHASES: readonly PhotoCheckPhase[] = [
  'upload_failed',
  'unavailable',
  'redaction_blocked',
  'rejected',
];

/** True while the preview is reporting a failed step rather than a running one. */
export function isPhotoFailurePhase(phase: PhotoCheckPhase): boolean {
  return PHOTO_FAILURE_PHASES.includes(phase);
}

interface PhotoOverlayAction {
  kind: PhotoOverlayRemedy;
  label: string;
}

export type PhotoOverlayState =
  | {
      kind: 'busy';
      step: PhotoPipelineStep | null;
      label: string;
      /** Forced redaction-setup byte progress; `null` for an ordinary pipeline step. */
      setupPercent: number | null;
    }
  | {
      kind: 'error';
      step: PhotoPipelineStep;
      title: string;
      /** Cause-specific line (moderation, redaction or storage copy), when it adds anything. */
      body?: string;
      action: PhotoOverlayAction;
    }
  | {
      kind: 'advisory';
      step: PhotoPipelineStep;
      message: string;
      /**
       * Omitted when the step already knows a retry cannot help (a failure that survived its own
       * rebuild): the strip still tells the citizen what happened, without a button that lies.
       */
      action?: PhotoOverlayAction;
    };

/** Between two steps the overlay still runs; this is what it says when no step owns the wait. */
const PHOTO_BUSY_FALLBACK_LABEL = 'Verifying photo…';

export interface PhotoOverlayFailure {
  step: PhotoPipelineStep;
  /** The cause-specific message the pipeline already produced (citizen-facing). */
  body?: string;
}

export interface PhotoOverlayAdvisory {
  step: PhotoPipelineStep;
  message: string;
  /**
   * Overrides the step's CTA label (e.g. "Try again" for a best-effort blur notice). `null`
   * suppresses the CTA entirely, which is what a failure a retry cannot fix requires.
   */
  actionLabel?: string | null;
}

export interface PhotoOverlayInput {
  phase: PhotoCheckPhase;
  /** Forced setup download percentage; `null` once it finished, failed or never started. */
  setupPercent?: number | null;
  /** Step currently running, when one is. */
  activeStep?: PhotoPipelineStep | null;
  failure?: PhotoOverlayFailure | null;
  advisory?: PhotoOverlayAdvisory | null;
}

/**
 * One overlay at a time, in strict precedence: a running step outranks a failure, and a failure
 * outranks an advisory (a notice must never hide an error the citizen has to act on). Returns
 * `null` when the preview should simply show the photo.
 */
export function resolvePhotoOverlay(input: PhotoOverlayInput): PhotoOverlayState | null {
  const { phase, setupPercent = null, activeStep = null, failure, advisory } = input;

  if (setupPercent !== null) {
    // The forced blur setup runs before the first pick, so it outranks every step label.
    return { kind: 'busy', step: 'redaction', label: REDACTION_SETUP_MESSAGE, setupPercent };
  }

  if (phase === 'verifying') {
    const label = (activeStep && PHOTO_STEP_COPY[activeStep].loading) || PHOTO_BUSY_FALLBACK_LABEL;
    return { kind: 'busy', step: activeStep, label, setupPercent: null };
  }

  if (failure) {
    const copy = PHOTO_STEP_COPY[failure.step];
    const body = failure.body && failure.body.trim() !== copy.error ? failure.body : undefined;
    return {
      kind: 'error',
      step: failure.step,
      title: copy.error,
      body,
      action: { kind: copy.remedy, label: copy.action },
    };
  }

  if (advisory) {
    const copy = PHOTO_STEP_COPY[advisory.step];
    return {
      kind: 'advisory',
      step: advisory.step,
      message: advisory.message,
      ...(advisory.actionLabel === null
        ? {}
        : { action: { kind: copy.remedy, label: advisory.actionLabel || copy.action } }),
    };
  }

  return null;
}

