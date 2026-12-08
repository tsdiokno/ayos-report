/**
 * Single source of truth for the photo verification overlay state.
 *
 * - `idle`              no photo staged
 * - `verifying`         spinner runs continuously from file pick until verification ends
 * - `ready`             clearance token received, the form unlocks
 * - `upload_failed`     Stage 2 (R2 presign/PUT) failed; photo kept, "Retry upload"
 * - `unavailable`       AI check failed transiently; photo kept, "Check photo again"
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

export interface PhotoRetryCopy {
  title: string;
  body: string;
  action: string;
}

/** Copy for a retryable phase, or null when the phase offers no retry. */
export function getPhotoRetryCopy(phase: PhotoCheckPhase): PhotoRetryCopy | null {
  if (phase === 'upload_failed') {
    return {
      title: "Couldn't upload your photo",
      body: 'Your photo is still here. Check your connection and try again.',
      action: 'Retry upload',
    };
  }
  if (phase === 'unavailable') {
    return {
      title: "Couldn't check your photo",
      body: 'Your photo is still here. Try again in a moment.',
      action: 'Check photo again',
    };
  }
  if (phase === 'redaction_blocked') {
    return {
      title: "Couldn't blur your photo",
      body: 'Your photo is still here. Try again, or use a phone with more free memory.',
      action: 'Try again',
    };
  }
  return null;
}
