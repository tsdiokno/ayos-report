/**
 * Legacy-handle migration key: a one-way client hash of the old handle string.
 *
 * The handle a citizen saved before the account-key migration is a bearer code (and low
 * entropy), so the hash sent to the server is never the stored value: the server peppers it
 * with `DEVICE_AUTH_SECRET` before matching `device_identities.legacy_alias_hash` (see
 * `lib/legacyMigration.ts`). The client cannot hold that secret, so it sends the unkeyed
 * SHA-256 — the server never sees the readable handle.
 */
import { LEGACY_MIGRATION_SUNSET_AT } from './constants';
import { normalizeUsernameKey } from './security';
import { bytesToBase64Url } from './utils';

/** Canonical legacy handle form (mirror of the old `username_normalized` derivation). */
export function normalizeLegacyAlias(value: unknown): string {
  if (typeof value !== 'string') return '';
  return normalizeUsernameKey(value);
}

function utf8(value: string): Uint8Array {
  return new TextEncoder().encode(value);
}

/** Client-side SHA-256 of the canonical legacy handle (base64url), or `''` if invalid. */
export async function computeLegacyAliasHash(alias: unknown): Promise<string> {
  const normalized = normalizeLegacyAlias(alias);
  if (!normalized) return '';
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) return '';
  const digest = await subtle.digest('SHA-256', utf8(normalized) as BufferSource);
  return bytesToBase64Url(new Uint8Array(digest));
}

/** Whether the legacy migration window is still open (client guard for the legacy UI). */
export function isLegacyMigrationOpenClient(now = Date.now()): boolean {
  const sunset = Date.parse(LEGACY_MIGRATION_SUNSET_AT);
  return Number.isFinite(sunset) && now < sunset;
}

/** Stable UTC date label for the sunset notice (no locale/hydration drift). */
export function legacyMigrationSunsetDateLabel(): string {
  return LEGACY_MIGRATION_SUNSET_AT.slice(0, 10);
}
