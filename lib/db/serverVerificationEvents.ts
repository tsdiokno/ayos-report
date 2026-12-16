import type { VerificationEventEntry } from '../types';
import {
  assertHostedPersistenceReady,
  getSupabaseClient,
  isSupabaseConfigured,
  isUndefinedColumnError,
} from './supabaseMappers';
import { loadStateFromDisk } from './serverLocalIo';

/**
 * Server-only read of a report's confirmation rows for follow-up scoring
 * (`lib/reportDispatch/followupScore.ts`). Carries each row's timestamp and its salted network
 * prefix hash — never a raw IP and never an author handle, so no caller can publish it.
 */
export interface ServerVerificationEvent {
  clientId: string;
  createdAt: string;
  ipPrefixHash: string | null;
}

export async function listServerVerificationEvents(
  reportId: string
): Promise<ServerVerificationEvent[]> {
  const id = (reportId || '').trim();
  if (!id) return [];

  if (isSupabaseConfigured()) {
    const supabase = getSupabaseClient();
    const selectEvents = (includePrefix: boolean) =>
      supabase
        .from('report_verifications')
        .select(includePrefix ? 'client_id, created_at, ip_prefix_hash' : 'client_id, created_at')
        .eq('report_id', id);

    let { data, error } = await selectEvents(true);
    if (error && isUndefinedColumnError(error)) {
      // Migration 0015 not applied yet: legacy rows still score through one capped bucket.
      ({ data, error } = await selectEvents(false));
    }
    if (error) throw new Error(error.message || 'verification_events_read_failed');

    return (data ?? [])
      .map((row) => {
        const record = row as {
          client_id?: unknown;
          created_at?: unknown;
          ip_prefix_hash?: unknown;
        };
        return {
          clientId: typeof record.client_id === 'string' ? record.client_id : '',
          createdAt: typeof record.created_at === 'string' ? record.created_at : '',
          ipPrefixHash:
            typeof record.ip_prefix_hash === 'string' && record.ip_prefix_hash.trim()
              ? record.ip_prefix_hash.trim().toLowerCase()
              : null,
        };
      })
      .filter((event) => event.clientId && Number.isFinite(new Date(event.createdAt).getTime()));
  }

  assertHostedPersistenceReady();
  const state = await loadStateFromDisk();
  return (state.verificationEventsByReport?.[id] || [])
    .map((entry: VerificationEventEntry) => ({
      clientId: entry.clientId,
      createdAt: entry.createdAt,
      ipPrefixHash: entry.ipPrefixHash || null,
    }))
    .filter((event) => Number.isFinite(new Date(event.createdAt).getTime()));
}
