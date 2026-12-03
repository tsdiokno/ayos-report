import { HandleStateRecord } from '../types';
import { assertHostedPersistenceReady } from './supabaseMappers';
import { isSupabaseConfigured } from './supabaseStore';
import {
  findSupabaseHandleOwnerDeviceIds,
  readSupabaseHandleState,
  writeSupabaseHandleState,
} from './supabaseHandleState';
import { loadStateFromDisk, persistStateToDisk, withDbLock } from './serverLocalIo';

/**
 * Server-side home of one handle's session snapshot.
 *
 * Reads and writes are bounded JSONB only, so a restore costs one indexed lookup plus one
 * row read — well inside the Workers Free subrequest budget.
 */
export async function readServerHandleState(
  handleNormalized: string
): Promise<HandleStateRecord | null> {
  if (isSupabaseConfigured()) {
    return readSupabaseHandleState(handleNormalized);
  }
  assertHostedPersistenceReady();
  const state = await loadStateFromDisk();
  return state.handleStates?.[handleNormalized] || null;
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
    state.handleStates = { ...(state.handleStates || {}), [record.handleNormalized]: record };
    state.updatedAt = record.updatedAt;
    await persistStateToDisk(state);
    return record;
  });
}

/** Device ids bound to a handle. Empty means the handle is unclaimed. */
export async function findHandleOwnerDeviceIds(handleNormalized: string): Promise<string[]> {
  if (isSupabaseConfigured()) {
    return findSupabaseHandleOwnerDeviceIds(handleNormalized);
  }
  assertHostedPersistenceReady();
  const state = await loadStateFromDisk();
  return Object.values(state.deviceIdentities || {})
    .filter((identity) => identity.usernameNormalized === handleNormalized)
    .map((identity) => identity.deviceId);
}
