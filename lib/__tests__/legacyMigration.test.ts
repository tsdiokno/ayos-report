import { describe, expect, it } from 'vitest';
import crypto from 'node:crypto';
import { LEGACY_MIGRATION_SUNSET_AT } from '../constants';
import {
  computeLegacyAliasHash,
  legacyMigrationSunsetDateLabel,
  isLegacyMigrationOpenClient,
  normalizeLegacyAlias,
} from '../legacyAlias';
import { isLegacyMigrationOpen, pepperLegacyAliasHash } from '../legacyMigration';

function nodeBase64Url(buf: Buffer): string {
  return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

describe('legacy handle alias hash', () => {
  it('normalizes like the stored username key', () => {
    expect(normalizeLegacyAlias('  BAYANI-482913 ')).toBe('bayani-482913');
    expect(normalizeLegacyAlias('Citizen One')).toBe('citizen one');
    expect(normalizeLegacyAlias('anonymous')).toBe('');
    expect(normalizeLegacyAlias('')).toBe('');
    expect(normalizeLegacyAlias(42)).toBe('');
  });

  it('produces the same SHA-256 as the node computation', async () => {
    const canonical = normalizeLegacyAlias('Bayani-482913');
    const expected = nodeBase64Url(
      crypto.createHash('sha256').update(canonical, 'utf-8').digest()
    );
    expect(await computeLegacyAliasHash('Bayani-482913')).toBe(expected);
    expect(await computeLegacyAliasHash('tala-100200')).not.toBe(expected);
    expect(await computeLegacyAliasHash('anonymous')).toBe('');
  });

  it('peppers with DEVICE_AUTH_SECRET so the stored hash is not the client hash', async () => {
    const previous = process.env.DEVICE_AUTH_SECRET;
    try {
      process.env.DEVICE_AUTH_SECRET = 'unit-test-secret';
      process.env.TURNSTILE_SECRET_KEY = '';
      process.env.SUPABASE_SERVICE_ROLE_KEY = '';
      const clientHash = await computeLegacyAliasHash('bayani-482913');
      const pepper = crypto
        .createHash('sha256')
        .update('civicreporter-legacy-alias-v1:unit-test-secret')
        .digest();
      const expected = nodeBase64Url(crypto.createHmac('sha256', pepper).update(clientHash).digest());
      expect(pepperLegacyAliasHash(clientHash)).toBe(expected);
      expect(pepperLegacyAliasHash(clientHash)).not.toBe(clientHash);

      process.env.DEVICE_AUTH_SECRET = 'another-secret';
      expect(pepperLegacyAliasHash(clientHash)).not.toBe(expected);
    } finally {
      if (previous === undefined) delete process.env.DEVICE_AUTH_SECRET;
      else process.env.DEVICE_AUTH_SECRET = previous;
    }
  });

  it('closes the bridge at the sunset instant', () => {
    const sunset = Date.parse(LEGACY_MIGRATION_SUNSET_AT);
    expect(isLegacyMigrationOpen(sunset - 1)).toBe(true);
    expect(isLegacyMigrationOpen(sunset)).toBe(false);
    expect(isLegacyMigrationOpenClient(sunset)).toBe(false);
    expect(legacyMigrationSunsetDateLabel()).toBe(LEGACY_MIGRATION_SUNSET_AT.slice(0, 10));
  });
});
