import type { RedactionRecord, RedactionStatus } from './types';

/**
 * Citizen-facing copy for a redaction that did not run, shared by every upload surface.
 *
 * The pipeline is best-effort (`REDACTION_POLICY`), so these notices are the citizen's only
 * warning that pixels may still be readable — which is why the copy names the cause instead
 * of apologising vaguely.
 *
 * `applied`, `no_detections` and `disabled` are silent: the blur happened, nothing was found,
 * or this deployment ships no weights at all (not the citizen's problem).
 */
export interface RedactionNotice {
  message: string;
  /** The retained photo can be re-run through the setup + blur step ("Try again"). */
  retryable: boolean;
}

export function describeRedactionStatus(status: RedactionStatus | null): RedactionNotice | null {
  switch (status) {
    case 'models_unavailable':
      return {
        message:
          "We couldn't finish setting up the face and plate blur. Your photo is still here — try again in a moment.",
        retryable: true,
      };
    case 'budget_exceeded':
      return {
        message:
          'Blurring this photo took too long, so some faces or plates may still be readable. Try again before posting.',
        retryable: true,
      };
    case 'detect_failed':
      return {
        message: "Blurring didn't finish on this photo, so nothing has been uploaded yet.",
        retryable: true,
      };
    case 'unsupported':
      return {
        message:
          "This browser can't blur photos automatically. Please check that no face or plate is readable before posting.",
        retryable: false,
      };
    default:
      return null;
  }
}

/**
 * Past-tense, one-line summary for the success view: the citizen should know what was blurred
 * before their photo left the device, instead of having to trust that something happened.
 */
export function describeRedactionOutcome(record: RedactionRecord | null): string | null {
  if (!record) return null;

  if (record.status === 'applied') {
    const parts: string[] = [];
    if (record.faces > 0) parts.push(`${record.faces} face${record.faces === 1 ? '' : 's'}`);
    if (record.plates > 0) parts.push(`${record.plates} plate${record.plates === 1 ? '' : 's'}`);
    if (parts.length === 0) return 'Private details were blurred on your device before upload.';
    return `${parts.join(' and ')} blurred on your device before upload.`;
  }

  if (record.status === 'no_detections') {
    return 'No faces or plates were detected on this photo.';
  }

  if (record.status === 'disabled') return null;

  return 'We could not blur every private detail automatically on this photo.';
}

