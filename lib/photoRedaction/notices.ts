import type { RedactionRecord, RedactionStatus } from './types';

/**
 * Citizen-facing copy for a redaction that did not run, shared by every upload surface.
 *
 * The pipeline is best-effort (`REDACTION_POLICY`), so these notices are the citizen's only
 * warning that pixels may still be readable — which is why the copy names the cause instead
 * of apologising vaguely. `manual` offers the citizen-drawn blur, which needs no model and is
 * the guaranteed path for plates while no plate detector ships.
 *
 * `applied`, `no_detections` and `disabled` are silent: the blur happened, nothing was found,
 * or this deployment ships no weights at all (not the citizen's problem).
 */
export interface RedactionNotice {
  message: string;
  /** The retained photo can be re-run through the step ("Try again"). */
  retryable: boolean;
  /** Offer the tap-to-blur tool ("Blur it myself"). */
  manual: boolean;
}

export function describeRedactionStatus(status: RedactionStatus | null): RedactionNotice | null {
  switch (status) {
    case 'skipped_connection':
      return {
        message:
          'We skipped the face and plate blur to save data. Turn off data saver (or connect to Wi-Fi) and try again, or blur the readable parts yourself.',
        retryable: false,
        manual: true,
      };
    case 'models_unavailable':
      return {
        message:
          "We couldn't load the face and plate blur. Your photo is still here — try again, or blur the readable parts yourself.",
        retryable: true,
        manual: true,
      };
    case 'budget_exceeded':
      return {
        message:
          'Blurring this photo took too long, so some faces or plates may still be readable. Try again, or blur them yourself.',
        retryable: true,
        manual: true,
      };
    case 'unsupported':
      return {
        message:
          "This browser can't blur photos automatically. Please check that no face or plate is readable before posting.",
        retryable: false,
        manual: false,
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

