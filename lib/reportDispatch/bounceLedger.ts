import { DISPATCH_BOUNCE_LOCAL_MAX_ENTRIES } from '../constants';
import { loadStateFromDisk, persistStateToDisk, withDbLock } from '../db/serverLocalIo';
import { getSupabaseClient, isSupabaseConfigured } from '../db/supabaseStore';
import type { DispatchBounceEntry } from '../types';

/**
 * The one owner of the bounce/complaint ledger (`dispatch_bounces`).
 *
 * One row per recipient address Resend reported as permanently undeliverable (or marked as spam).
 * `messageId` is the Svix message id, which Resend keeps across retries, so the unique
 * `(message_id, agency_email)` pair makes a re-delivered event idempotent instead of a duplicate
 * row. The weekly agency-contact refresh (`scripts/refresh-agency-contacts.mjs`) reads the hosted
 * table over PostgREST to flag the matching registry entry as due for a check; nothing here
 * carries a report body, card bytes or citizen identifiers.
 *
 * Failure mode: reported, never thrown. The caller (`app/api/internal/dispatch-bounce`) decides
 * the HTTP answer: a storage failure returns 500 so Resend's own retry re-delivers the event.
 */
const BOUNCE_TABLE = 'dispatch_bounces';
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export type BounceEventType = 'email.bounced' | 'email.complained';

export type RecordBounceOutcome =
  | { ok: true; deduped: boolean }
  | { ok: false; reason: 'invalid' }
  | { ok: false; reason: 'storage'; detail: string };

function failureName(err: unknown): string {
  const name = (err as { name?: unknown } | null)?.name;
  return typeof name === 'string' && name ? name : 'unknown';
}

export async function recordBounce(params: {
  messageId: string;
  agencyEmail: string;
  eventType: BounceEventType;
  bounceType?: string | null;
  bounceSubtype?: string | null;
}): Promise<RecordBounceOutcome> {
  const messageId = (params.messageId || '').trim().slice(0, 200);
  const agencyEmail = (params.agencyEmail || '').trim().toLowerCase().slice(0, 320);
  if (!messageId || !EMAIL_PATTERN.test(agencyEmail)) return { ok: false, reason: 'invalid' };

  const bounceType = (params.bounceType || '').trim().slice(0, 64) || undefined;
  const bounceSubtype = (params.bounceSubtype || '').trim().slice(0, 64) || undefined;

  try {
    if (isSupabaseConfigured()) {
      const { error } = await getSupabaseClient()
        .from(BOUNCE_TABLE)
        .upsert(
          {
            message_id: messageId,
            agency_email: agencyEmail,
            event_type: params.eventType,
            bounce_type: bounceType ?? null,
            bounce_subtype: bounceSubtype ?? null,
          },
          { onConflict: 'message_id,agency_email', ignoreDuplicates: true }
        );
      if (error) {
        return { ok: false, reason: 'storage', detail: error.code || 'insert_failed' };
      }
      return { ok: true, deduped: false };
    }

    return await withDbLock<RecordBounceOutcome>(async () => {
      const state = await loadStateFromDisk();
      const entries = state.dispatchBounces || [];
      const dedupeKey = `${messageId}:${agencyEmail}`;
      if (entries.some((entry) => `${entry.messageId}:${entry.agencyEmail}` === dedupeKey)) {
        return { ok: true, deduped: true } satisfies RecordBounceOutcome;
      }
      const next: DispatchBounceEntry = {
        messageId,
        agencyEmail,
        eventType: params.eventType,
        ...(bounceType ? { bounceType } : {}),
        ...(bounceSubtype ? { bounceSubtype } : {}),
        createdAt: new Date().toISOString(),
      };
      state.dispatchBounces = [...entries, next].slice(-DISPATCH_BOUNCE_LOCAL_MAX_ENTRIES);
      await persistStateToDisk(state);
      return { ok: true, deduped: false } satisfies RecordBounceOutcome;
    });
  } catch (err) {
    return { ok: false, reason: 'storage', detail: failureName(err) };
  }
}
