import { DeviceIdentityRecord } from '../types';
import { assertHostedPersistenceReady } from './supabaseMappers';
import {
  isSupabaseConfigured,
  resolveOrRegisterSupabaseDeviceIdentity,
} from './supabaseStore';
import { loadStateFromDisk, persistStateToDisk, withDbLock } from './serverLocalIo';
import {
  prepareDeviceIdentityContext,
  prepareNewDeviceIdentity,
  ResolveDeviceIdentityParams,
  ResolveDeviceIdentityResult,
  resolveExistingDeviceIdentity,
  resolveUniqueDeviceHandle,
} from './storeLogic';

export async function resolveOrRegisterServerDeviceIdentity(
  params: ResolveDeviceIdentityParams
): Promise<ResolveDeviceIdentityResult> {
  if (isSupabaseConfigured()) {
    return resolveOrRegisterSupabaseDeviceIdentity(params);
  }
  assertHostedPersistenceReady();

  return withDbLock(async () => {
    const prepared = prepareDeviceIdentityContext(params);
    if (!prepared.ok) return prepared;
    const { ctx } = prepared;

    const state = await loadStateFromDisk(ctx.deviceId);
    if (!state.deviceIdentities) {
      state.deviceIdentities = {};
    }

    /** Deterministic handle claim, probed against every identity already registered. */
    const resolveFallbackHandle = () =>
      resolveUniqueDeviceHandle({
        deviceId: ctx.deviceId,
        isHandleTaken: (handle) =>
          Object.values(state.deviceIdentities || {}).some(
            (identity) => identity.usernameNormalized === handle
          ),
      });

    let existing: DeviceIdentityRecord | undefined = state.deviceIdentities[ctx.deviceId];
    if (existing && ctx.isProd && existing.isDemo) {
      delete state.deviceIdentities[ctx.deviceId];
      existing = undefined;
      ctx.invalidatedDevSession = true;
    }

    if (existing) {
      const resolved = resolveExistingDeviceIdentity(
        existing,
        params,
        ctx,
        existing.username ? '' : await resolveFallbackHandle()
      );
      if (!resolved.ok) return resolved;

      if (resolved.needsUpdate) {
        state.deviceIdentities[ctx.deviceId] = resolved.result.identity;
        state.updatedAt = ctx.now;
        await persistStateToDisk(state);
      }
      return resolved.result;
    }

    const needsHandle = !(
      ctx.invalidatedDevSession ? ctx.candidate : ctx.cookieUser || ctx.candidate
    );
    const created = prepareNewDeviceIdentity(
      params,
      ctx,
      needsHandle ? await resolveFallbackHandle() : ''
    );
    if (!created.ok) return created;

    state.deviceIdentities[ctx.deviceId] = created.result.identity;
    state.updatedAt = ctx.now;
    await persistStateToDisk(state);
    return created.result;
  });
}
