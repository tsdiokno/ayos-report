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
        // One string for two paths: the halting step error (nothing was uploaded) and the
        // best-effort advisory (the photo continued unblurred). Claiming "nothing has been
        // uploaded yet" was false on the second, which is the path a recovered failure takes.
        message:
          "Blurring didn't finish on this photo, so a face or plate may still be readable.",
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
    // A flat cover is still redaction, but it is not a blur; the copy must not claim otherwise.
    const verb = record.treatment === 'fill' ? 'covered' : 'blurred';
    if (parts.length === 0) return `Private details were ${verb} on your device before upload.`;
    return `${parts.join(' and ')} ${verb} on your device before upload.`;
  }

  if (record.status === 'no_detections') {
    return 'No faces or plates were detected on this photo.';
  }

  if (record.status === 'disabled') return null;

  return 'We could not blur every private detail automatically on this photo.';
}

/**
 * CTA label for the best-effort advisory, or `null` when a tap cannot fix anything.
 *
 * `decideRedactionGate` already treats a failure that survived its own rebuild-and-retry as
 * non-retryable; this keeps the strip from contradicting the gate with a "Try again" that re-runs
 * a call the device has already refused twice. `undefined` keeps the step's default CTA.
 */
export function redactionAdvisoryActionLabel(
  record: RedactionRecord | null
): string | null | undefined {
  if (!record) return undefined;
  if (record.recovered) return null;
  return describeRedactionStatus(record.status)?.retryable ? 'Try again' : undefined;
}

/**
 * Allow-listed facts for a copied failure report: the technical sibling of the notice above, read
 * from the same record.
 *
 * One function because three callers need the same sentence — the `[redaction]` trace entry, the
 * step error that halts the waterfall, and the advisory shown when the photo continues anyway. A
 * second copy would drift on the field order and on which facts are safe to publish.
 *
 * `setup` names the dependency the setup step could not get (`runtime_unavailable`, `network`)
 * and is only relevant while the status already says the models were unavailable. Never a
 * message, a byte count or a coordinate: a copied report must not widen what was shared.
 */
export function describeRedactionFacts(
  record: RedactionRecord,
  setup?: string | null
): string {
  return [
    `status=${record.status}`,
    record.treatment ? `treatment=${record.treatment}` : null,
    `faces=${record.faces}`,
    `plates=${record.plates}`,
    record.status === 'models_unavailable' && setup ? `setup=${setup}` : null,
    record.detail ? `err=${record.detail}` : null,
  ]
    .filter(Boolean)
    .join(' ');
}

