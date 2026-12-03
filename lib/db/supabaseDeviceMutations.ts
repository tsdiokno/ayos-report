import { normalizeUsernameKey } from '../security';
import {
  DbDeviceIdentityRow,
  fromDbDeviceRow,
  getSupabaseClient,
  isMissingDeviceTableError,
  isUndefinedColumnError,
} from './supabaseMappers';
import {
  deriveDeviceHandleCandidate,
  prepareDeviceIdentityContext,
  prepareNewDeviceIdentity,
  ResolveDeviceIdentityParams,
  ResolveDeviceIdentityResult,
  resolveExistingDeviceIdentity,
  resolveUniqueDeviceHandle,
} from './storeLogic';

export async function resolveOrRegisterSupabaseDeviceIdentity(
  params: ResolveDeviceIdentityParams
): Promise<ResolveDeviceIdentityResult> {
  const prepared = prepareDeviceIdentityContext(params);
  if (!prepared.ok) return prepared;
  const { ctx } = prepared;

  const supabase = getSupabaseClient();

  /** Deterministic handle claim, probed against the indexed `username_normalized` column. */
  const resolveFallbackHandle = () =>
    resolveUniqueDeviceHandle({
      deviceId: ctx.deviceId,
      isHandleTaken: async (handle) => {
        const { data, error } = await supabase
          .from('device_identities')
          .select('device_id')
          .eq('username_normalized', handle)
          .limit(1);
        // A failed probe must never block registration; treat it as "not taken".
        if (error) return false;
        return Boolean(data && data.length > 0);
      },
    });

  const { data: existingRow, error: fetchErr } = await supabase
    .from('device_identities')
    .select('*')
    .eq('device_id', ctx.deviceId)
    .maybeSingle();

  if (fetchErr) {
    if (isMissingDeviceTableError(fetchErr)) {
      const effectiveUser =
        ctx.cookieUser || ctx.candidate || deriveDeviceHandleCandidate(ctx.deviceId);
      const effectiveLockedAt = effectiveUser
        ? (ctx.cookieUser && params.cookieIdentity?.lockedAt) || ctx.now
        : null;
      return {
        ok: true,
        isNewDevice: !ctx.cookieUser,
        justLockedUsername: Boolean(!ctx.cookieUser && ctx.candidate),
        identity: {
          deviceId: ctx.deviceId,
          publicKeyJwk: params.publicKeyJwk || null,
          username: effectiveUser,
          usernameNormalized: effectiveUser ? normalizeUsernameKey(effectiveUser) : null,
          lockedAt: effectiveLockedAt,
          isDemo: !ctx.isProd,
          createdAt: ctx.now,
          updatedAt: ctx.now,
        },
      };
    }
    throw new Error(`Supabase device identity lookup failed: ${fetchErr.message}`);
  }

  let activeExistingRow = existingRow as DbDeviceIdentityRow | null;
  if (activeExistingRow && ctx.isProd && activeExistingRow.is_demo) {
    await supabase.from('device_identities').delete().eq('device_id', ctx.deviceId);
    activeExistingRow = null;
    ctx.invalidatedDevSession = true;
  }

  if (activeExistingRow) {
    const resolved = resolveExistingDeviceIdentity(
      fromDbDeviceRow(activeExistingRow),
      params,
      ctx,
      activeExistingRow.username ? '' : await resolveFallbackHandle()
    );
    if (!resolved.ok) return resolved;

    if (resolved.needsUpdate) {
      const { identity } = resolved.result;
      const { error: updErr } = await supabase
        .from('device_identities')
        .update({
          public_key_jwk: identity.publicKeyJwk,
          username: identity.username,
          username_normalized: identity.usernameNormalized,
          locked_at: identity.lockedAt,
          updated_at: ctx.now,
        })
        .eq('device_id', ctx.deviceId);

      if (updErr && !isMissingDeviceTableError(updErr)) {
        throw new Error(`Supabase device identity update failed: ${updErr.message}`);
      }
    }

    return resolved.result;
  }

  const created = prepareNewDeviceIdentity(
    params,
    ctx,
    !(ctx.invalidatedDevSession ? ctx.candidate : ctx.cookieUser || ctx.candidate)
      ? await resolveFallbackHandle()
      : ''
  );
  if (!created.ok) return created;

  const { identity } = created.result;
  const newRow: DbDeviceIdentityRow = {
    device_id: identity.deviceId,
    public_key_jwk: identity.publicKeyJwk ?? null,
    username: identity.username,
    username_normalized: identity.usernameNormalized ?? null,
    locked_at: identity.lockedAt ?? null,
    is_demo: identity.isDemo,
    created_at: identity.createdAt,
    updated_at: identity.updatedAt,
  };

  let { error: insErr } = await supabase
    .from('device_identities')
    .upsert(newRow, { onConflict: 'device_id', ignoreDuplicates: true });

  if (insErr && isUndefinedColumnError(insErr)) {
    const { is_demo: _omit, ...legacyRow } = newRow;
    void _omit;
    ({ error: insErr } = await supabase
      .from('device_identities')
      .upsert(legacyRow, { onConflict: 'device_id', ignoreDuplicates: true }));
  }

  if (insErr && !isMissingDeviceTableError(insErr)) {
    throw new Error(`Supabase device identity insert failed: ${insErr.message}`);
  }

  return created.result;
}
