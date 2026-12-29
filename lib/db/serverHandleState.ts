import { HandleStateRecord } from '../types';
import { assertHostedPersistenceReady } from './supabaseMappers';
import { isSupabaseConfigured } from './supabaseStore';
import {
  readSupabaseHandleState,
  writeSupabaseHandleState,
} from './supabaseHandleState';
import { loadStateFromDisk, persistStateToDisk, withDbLock } from './serverLocalIo';

/**
 * Server-side home of one account's session snapshot.
 *
 * Reads and writes are bounded JSONB only, so a restore costs one indexed lookup plus one
 * row read — well inside the Workers Free subrequest budget. Keyed by the opaque account
 * id; no readable handle is ever stored.
 */
export async function readServerHandleState(
  accountId: string
): Promise<HandleStateRecord | null> {
  if (isSupabaseConfigured()) {
    return readSupabaseHandleState(accountId);
  }
  assertHostedPersistenceReady();
  const state = await loadStateFromDisk();
  return state.handleStates?.[accountId] || null;
}

export async function writeServerHandleState(
  record: HandleStateRecord
): Promise<HandleStateRecord> {
  if (isSupabaseConfigured()) {
    return writeSupabaseHandleState(record);
  }
  assertHostedPersistenceReady();
  return withDbLock(async () => {
    const state = await loadStateFromDisk();
    state.handleStates = { ...(state.handleStates || {}), [record.accountId]: record };
    state.updatedAt = record.updatedAt;
    await persistStateToDisk(state);
    return record;
  });
}
