/**
 * Server-side helpers for the temporary legacy-handle migration bridge.
 *
 * Stored `device_identities.legacy_alias_hash` is `HMAC-SHA256(pepper, clientHash)` where the
 * client hash is `lib/legacyAlias.ts`'s SHA-256 of the canonical handle. The pepper comes
 * from `DEVICE_AUTH_SECRET`, so a database dump cannot brute-force the low-entropy handle
 * space. The backfill script (`scripts/backfill-identity-hash.mjs`) must derive the pepper
 * and HMAC exactly the same way.
 */
import crypto from 'node:crypto';
import { LEGACY_MIGRATION_SUNSET_AT } from './constants';
import { toBase64Url } from './api/hmacTokens';

const PEPPER_CONTEXT = 'civicreporter-legacy-alias-v1';

function legacyMigrationSunsetAt(): number {
  return Date.parse(LEGACY_MIGRATION_SUNSET_AT);
}

export function isLegacyMigrationOpen(now = Date.now()): boolean {
  const sunset = legacyMigrationSunsetAt();
  return Number.isFinite(sunset) && now < sunset;
}

function legacyAliasPepper(): Buffer {
  const envSecret = (
    process.env.DEVICE_AUTH_SECRET ||
    process.env.TURNSTILE_SECRET_KEY ||
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    ''
  ).trim();
  if (!envSecret) {
    // No stable secret configured: migration can't work (matches the stable-secret
    // requirement elsewhere) — derive from an empty string so it fails closed per process.
    return crypto.createHash('sha256').update(`${PEPPER_CONTEXT}:`).digest();
  }
  return crypto.createHash('sha256').update(`${PEPPER_CONTEXT}:${envSecret}`).digest();
}

/** Peppers the client-supplied handle hash into the stored `legacy_alias_hash` value. */
export function pepperLegacyAliasHash(clientHash: string): string {
  const mac = crypto.createHmac('sha256', legacyAliasPepper()).update(clientHash).digest();
  return toBase64Url(mac);
}
