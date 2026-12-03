/**
 * Single entry gate for every submission surface (new report, fix proof, been-here
 * confirm). Human verification is now a durable, device-bound credential: the first
 * submission on a device exchanges a Turnstile token once, and the credential carries
 * that trust forward. There is no alias step — every device is registered with a derived
 * `word-nnnnnn` handle, so nothing that spends a posting resource renders until `ready`.
 */
export type SubmissionGateState = 'verifying' | 'ready' | 'blocked';

export interface SubmissionGateResolution {
  state: SubmissionGateState;
  /** The handle this write is attributed to. Derived, never asked for. */
  handle: string;
  message?: string;
}

export const SUBMISSION_VERIFY_UNAVAILABLE_MESSAGE =
  'Human verification is not configured on this deployment. Submissions are temporarily disabled.';

export function evaluateSubmissionGate(params: {
  handle?: string | null;
  isVerified: boolean;
  isClientTurnstileEnabled: boolean;
  isTurnstileMissingInProd: boolean;
}): SubmissionGateResolution {
  const handle = (params.handle || '').trim();

  if (params.isTurnstileMissingInProd) {
    return { state: 'blocked', handle, message: SUBMISSION_VERIFY_UNAVAILABLE_MESSAGE };
  }

  if (params.isClientTurnstileEnabled && !params.isVerified) {
    return { state: 'verifying', handle };
  }

  return { state: 'ready', handle };
}
