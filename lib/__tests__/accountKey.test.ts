import { describe, expect, it } from 'vitest';
import { webcrypto } from 'node:crypto';
import {
  RECOVERY_PHRASE_WORD_COUNT,
  deriveAccountKeyFromPhrase,
  generateRecoveryPhrase,
  isValidRecoveryPhrase,
  normalizeRecoveryPhrase,
  signAccountAuth,
} from '../accountKey';
import { BIP39_ENGLISH_WORDS } from '../accountKeyWordlist';
import { buildAccountAuthPayload } from '../accountKeyCanonical';

const LEGACY_PHRASE = 'bayani-123456 kalsada-000001 tulay-654321 ilaw-111111 bantay-222222';

describe('account recovery key', () => {
  it('ships the complete canonical BIP-39 English word list', () => {
    expect(BIP39_ENGLISH_WORDS).toHaveLength(2048);
    expect(new Set(BIP39_ENGLISH_WORDS).size).toBe(2048);
    expect(BIP39_ENGLISH_WORDS.every((word) => /^[a-z]+$/.test(word))).toBe(true);
    expect(BIP39_ENGLISH_WORDS[0]).toBe('abandon');
    expect(BIP39_ENGLISH_WORDS[BIP39_ENGLISH_WORDS.length - 1]).toBe('zoo');
  });

  it('generates a valid 12-word high-entropy recovery phrase', () => {
    const phrase = generateRecoveryPhrase();
    const words = phrase.split(' ');
    expect(RECOVERY_PHRASE_WORD_COUNT).toBe(12);
    expect(words).toHaveLength(12);
    expect(words.every((word) => BIP39_ENGLISH_WORDS.includes(word))).toBe(true);
    expect(isValidRecoveryPhrase(phrase)).toBe(true);
    expect(normalizeRecoveryPhrase(phrase)).toHaveLength(12);
  });

  it('normalizes a messy-but-valid 12-word phrase (case, extra spaces, line breaks)', () => {
    const phrase = generateRecoveryPhrase();
    const messy = `  ${phrase.toUpperCase().replace(/ /g, '  \n\t  ')}  `;
    expect(normalizeRecoveryPhrase(messy)).toEqual(normalizeRecoveryPhrase(phrase));
    expect(isValidRecoveryPhrase(messy)).toBe(true);
  });

  it('rejects malformed phrases before any derivation', () => {
    const phrase = generateRecoveryPhrase();
    const elevenWords = phrase.split(' ').slice(0, 11).join(' ');
    const unknownWord = `${phrase.split(' ').slice(0, 11).join(' ')} notaword`;
    expect(normalizeRecoveryPhrase(elevenWords)).toEqual([]);
    expect(normalizeRecoveryPhrase(unknownWord)).toEqual([]);
    expect(normalizeRecoveryPhrase('')).toEqual([]);
    expect(normalizeRecoveryPhrase(null)).toEqual([]);
    expect(isValidRecoveryPhrase(elevenWords)).toBe(false);
    expect(isValidRecoveryPhrase(unknownWord)).toBe(false);
  });

  it('still accepts the legacy five-token phrase format', () => {
    expect(isValidRecoveryPhrase(LEGACY_PHRASE)).toBe(true);
    expect(normalizeRecoveryPhrase(LEGACY_PHRASE)).toEqual(LEGACY_PHRASE.split(' '));
    expect(
      normalizeRecoveryPhrase(LEGACY_PHRASE.toUpperCase().replace(/ /g, '-'))
    ).toEqual(LEGACY_PHRASE.split(' '));
    expect(normalizeRecoveryPhrase('bayani-123456 kalsada-000001')).toEqual([]);
  });

  it('derives the same keypair deterministically from a phrase', async () => {
    const phrase = generateRecoveryPhrase();
    const a = await deriveAccountKeyFromPhrase(phrase);
    const b = await deriveAccountKeyFromPhrase(
      `  ${phrase.toUpperCase().replace(/ /g, '\n')}  `
    );
    expect(a.publicKeyJwk.x).toBe(b.publicKeyJwk.x);
    expect(a.publicKeyJwk.y).toBe(b.publicKeyJwk.y);

    const other = await deriveAccountKeyFromPhrase(generateRecoveryPhrase());
    expect(other.publicKeyJwk.x).not.toBe(a.publicKeyJwk.x);
  });

  it('derives the legacy phrase deterministically across formatting variants', async () => {
    const a = await deriveAccountKeyFromPhrase(LEGACY_PHRASE);
    const b = await deriveAccountKeyFromPhrase(
      LEGACY_PHRASE.toUpperCase().replace(/ /g, '-')
    );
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
