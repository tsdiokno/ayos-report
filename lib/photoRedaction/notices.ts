import type { RedactionStatus } from './types';

/**
 * Citizen-facing copy for a redaction that did not run, shared by every upload surface.
 *
 * `no_detections` and `applied` are silent: nothing was found, or the blur already happened.
 * The retryable cases keep the photo and let the citizen re-run the pipeline.
 */
export interface RedactionNotice {
  message: string;
  retryable: boolean;
}

export function describeRedactionStatus(status: RedactionStatus | null): RedactionNotice | null {
  switch (status) {
    case 'skipped_connection':
      return {
        message:
          'We skipped the face and plate blur check to save data. Please make sure no face or plate is readable in this photo.',
        retryable: false,
      };
    case 'models_unavailable':
      return {
        message:
          "We couldn't check this photo for faces or plates. Please make sure no face or plate is readable before posting.",
        retryable: true,
      };
    case 'budget_exceeded':
      return {
        message:
          'Blurring this photo took too long and was skipped. Please check that no face or plate is readable.',
        retryable: true,
      };
    case 'unsupported':
      return {
        message:
          "This browser can't blur faces or plates automatically. Please check the photo before posting.",
        retryable: false,
      };
    default:
      return null;
  }
}
