import { describe, expect, it } from 'vitest';
import { webcrypto } from 'node:crypto';
import {
  deriveAccountKeyFromPhrase,
  generateRecoveryPhrase,
  isValidRecoveryPhrase,
  normalizeRecoveryPhrase,
  signAccountAuth,
} from '../accountKey';
import { buildAccountAuthPayload } from '../accountKeyCanonical';

describe('account recovery key', () => {
  it('generates a valid high-entropy recovery phrase', () => {
    const phrase = generateRecoveryPhrase();
    expect(isValidRecoveryPhrase(phrase)).toBe(true);
    expect(normalizeRecoveryPhrase(phrase)).toHaveLength(5);
  });

  it('normalizes a messy-but-valid phrase to the same tokens', () => {
    const phrase = generateRecoveryPhrase();
    const messy = `  ${phrase.toUpperCase().replace(/ /g, '   ')}  `;
    expect(normalizeRecoveryPhrase(messy)).toEqual(normalizeRecoveryPhrase(phrase));
  });

  it('derives the same keypair deterministically from a phrase', async () => {
    const phrase = generateRecoveryPhrase();
    const a = await deriveAccountKeyFromPhrase(phrase);
    const b = await deriveAccountKeyFromPhrase(phrase.toUpperCase().replace(/ /g, '-'));
    expect(a.publicKeyJwk.x).toBe(b.publicKeyJwk.x);
    expect(a.publicKeyJwk.y).toBe(b.publicKeyJwk.y);
  });

  it('signs a payload that verifies against the stored public key', async () => {
    const phrase = generateRecoveryPhrase();
    const derived = await deriveAccountKeyFromPhrase(phrase);
    const timestamp = String(Date.now());
    const nonce = 'nonce-12345678';
    const path = '/api/device/account/restore';
    const signed = await signAccountAuth({
      method: 'POST',
      path,
      derived,
      timestamp,
      nonce,
    });
    expect(signed.timestamp).toBe(timestamp);

    const key = await webcrypto.subtle.importKey(
      'jwk',
      {
        kty: 'EC',
        crv: 'P-256',
        x: derived.publicKeyJwk.x,
        y: derived.publicKeyJwk.y,
        ext: true,
      },
      { name: 'ECDSA', namedCurve: 'P-256' },
      false,
      ['verify']
    );
    const payload = buildAccountAuthPayload({
      method: 'POST',
      path,
      publicKeyJwk: derived.publicKeyJwk,
      timestamp,
      nonce,
    });
    const sig = Buffer.from(
      signed.signature.replace(/-/g, '+').replace(/_/g, '/'),
      'base64'
    );
    const ok = await webcrypto.subtle.verify(
      { name: 'ECDSA', hash: 'SHA-256' },
      key,
      new Uint8Array(sig),
      Buffer.from(payload, 'utf-8')
    );
    expect(ok).toBe(true);
  });

  it('rejects an invalid phrase', async () => {
    await expect(deriveAccountKeyFromPhrase('not a real phrase')).rejects.toThrow();
  });
});
