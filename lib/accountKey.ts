/**
 * Client-side account (recovery) key: phrase generation, deterministic derivation and
 * request signing. The private half is never sent anywhere; only the public JWK is.
 *
 * A recovery phrase is `RECOVERY_PHRASE_WORD_COUNT` words drawn from the BIP-39 English
 * 2048-word list (`lib/accountKeyWordlist.ts`): 12 × 11 = 132 bits, so a stored public key
 * cannot be brute-forced back to the phrase (PBKDF2 stretches each guess but adds no
 * entropy, so the phrase itself must be strong). The phrase is the user's backup; the short
 * cosmetic handle is not. Legacy five-token `word-nnnnnn` phrases (~130 bits) stay valid
 * and derive exactly the key they always did.
 */
import { p256 } from '@noble/curves/nist.js';
import {
  buildAccountAuthPayload,
  type AccountPublicJwk,
} from './accountKeyCanonical';
import { BIP39_ENGLISH_WORDS } from './accountKeyWordlist';
import {
  PSEUDONYM_HANDLE_NUMBER_MODULO,
  PSEUDONYM_HANDLE_WORDS,
} from './constants';
import { bytesToBase64Url } from './utils';

/** Words in a recovery phrase; 12 × log2(2048) = 132 bits (≥ 128). */
export const RECOVERY_PHRASE_WORD_COUNT = 12;
/** Tokens in the legacy recovery phrase format; 5 × ~26 bits ≈ 130 bits. */
const LEGACY_RECOVERY_PHRASE_TOKEN_COUNT = 5;
const RECOVERY_PHRASE_KDF_SALT = 'civicreporter.account.kdf.v1';
const RECOVERY_PHRASE_KDF_ITERATIONS = 600_000;
const LEGACY_TOKEN_REGEX = /([a-z]{4,8})-?(\d{6})/g;
const RECOVERY_WORD_SET = new Set(BIP39_ENGLISH_WORDS);

function utf8(value: string): Uint8Array {
  return new TextEncoder().encode(value);
}

/**
 * Canonical tokens from a human-typed phrase, or `[]` when the phrase is invalid.
 *
 * Whitespace is collapsed after trimming and lowercasing, so extra spaces, tabs, pasted line
 * breaks and capitals never break recovery. A 12-word BIP-39 phrase must use words from the
 * committed list; the legacy five-token `word-nnnnnn` format is still accepted so a saved
 * backup keeps restoring the account it created.
 */
export function normalizeRecoveryPhrase(value: unknown): string[] {
  if (typeof value !== 'string') return [];
  const compact = value.trim().toLowerCase();
  if (!compact) return [];
  const words = compact.split(/\s+/);
  if (words.length === RECOVERY_PHRASE_WORD_COUNT) {
    return words.every((word) => RECOVERY_WORD_SET.has(word)) ? words : [];
  }
  const tokens: string[] = [];
  for (const match of compact.matchAll(LEGACY_TOKEN_REGEX)) {
    const word = match[1];
    if (!(PSEUDONYM_HANDLE_WORDS as readonly string[]).includes(word)) return [];
    tokens.push(`${word}-${match[2]}`);
  }
  return tokens.length === LEGACY_RECOVERY_PHRASE_TOKEN_COUNT ? tokens : [];
}

export function isValidRecoveryPhrase(value: unknown): value is string {
  return normalizeRecoveryPhrase(value).length > 0;
}

function formatRecoveryPhrase(tokens: readonly string[]): string {
  return tokens.join(' ');
}

function randomToken(): string {
  const bytes = new Uint32Array(2);
  crypto.getRandomValues(bytes);
  const wordIndex = bytes[0] % PSEUDONYM_HANDLE_WORDS.length;
  const numeric = bytes[1] % PSEUDONYM_HANDLE_NUMBER_MODULO;
  return `${PSEUDONYM_HANDLE_WORDS[wordIndex]}-${String(numeric).padStart(6, '0')}`;
}

/**
 * A fresh, high-entropy recovery phrase (never sent; the user saves it).
 *
 * `crypto.getRandomValues` fills one 16-bit value per word; 2048 divides 2^16 exactly, so
 * the modulo picks each of the 2048 words uniformly with no bias.
 */
export function generateRecoveryPhrase(): string {
  const indices = new Uint16Array(RECOVERY_PHRASE_WORD_COUNT);
  crypto.getRandomValues(indices);
  const words: string[] = [];
  for (let i = 0; i < indices.length; i += 1) {
    words.push(BIP39_ENGLISH_WORDS[indices[i] % BIP39_ENGLISH_WORDS.length]);
  }
  return formatRecoveryPhrase(words);
}

/** Local-only cosmetic handle (not a secret, never an identity). */
export function generateCosmeticHandle(): string {
  return randomToken();
}

export interface DerivedAccountKey {
  publicKeyJwk: AccountPublicJwk;
  privateKeyJwk: JsonWebKey;
}

function bytesToBigInt(bytes: Uint8Array): bigint {
  let hex = '';
  for (const b of bytes) hex += b.toString(16).padStart(2, '0');
  return BigInt(`0x${hex}`);
}

function bigIntToBytes32(value: bigint): Uint8Array {
  const hex = value.toString(16).padStart(64, '0');
  const out = new Uint8Array(32);
  for (let i = 0; i < 32; i += 1) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}

/**
 * Deterministic P-256 keypair from a recovery phrase: PBKDF2-SHA256 stretches the phrase to
 * a 32-byte seed, the seed reduces to a scalar in [1, n-1], and @noble/curves computes the
 * public point (WebCrypto cannot derive a public point from a scalar on its own).
 */
export async function deriveAccountKeyFromPhrase(phrase: string): Promise<DerivedAccountKey> {
  const tokens = normalizeRecoveryPhrase(phrase);
  if (tokens.length === 0) {
    throw new Error('Invalid recovery phrase.');
  }
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) throw new Error('WebCrypto unavailable.');
  const baseKey = await subtle.importKey(
    'raw',
    utf8(tokens.join(' ')) as BufferSource,
    'PBKDF2',
    false,
    ['deriveBits']
  );
  const bits = await subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt: utf8(RECOVERY_PHRASE_KDF_SALT) as BufferSource,
      iterations: RECOVERY_PHRASE_KDF_ITERATIONS,
      hash: 'SHA-256',
    },
    baseKey,
    256
  );
  const seed = bytesToBigInt(new Uint8Array(bits));
  const order = p256.Point.Fn.ORDER;
  const scalar = (seed % (order - BigInt(1))) + BigInt(1);
  const privateBytes = bigIntToBytes32(scalar);
  const publicBytes = p256.getPublicKey(privateBytes, false);
  const x = bytesToBase64Url(publicBytes.slice(1, 33));
  const y = bytesToBase64Url(publicBytes.slice(33, 65));
  const d = bytesToBase64Url(privateBytes);
  return {
    publicKeyJwk: { kty: 'EC', crv: 'P-256', x, y },
    privateKeyJwk: { kty: 'EC', crv: 'P-256', x, y, d, ext: true },
  };
}

/** Signs the canonical account payload with the derived private key (P1363 r||s). */
export async function signAccountAuth(params: {
  method: string;
  path: string;
  derived: DerivedAccountKey;
  timestamp: string;
  nonce: string;
}): Promise<{
  signature: string;
  timestamp: string;
  nonce: string;
  publicKeyJwk: AccountPublicJwk;
}> {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) throw new Error('WebCrypto unavailable.');
  const key = await subtle.importKey(
    'jwk',
    params.derived.privateKeyJwk,
    { name: 'ECDSA', namedCurve: 'P-256' },
    false,
    ['sign']
  );
  const payload = buildAccountAuthPayload({
    method: params.method,
    path: params.path,
    publicKeyJwk: params.derived.publicKeyJwk,
    timestamp: params.timestamp,
    nonce: params.nonce,
  });
  const sig = await subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' },
    key,
    utf8(payload) as BufferSource
  );
  return {
    signature: bytesToBase64Url(new Uint8Array(sig)),
    timestamp: params.timestamp,
    nonce: params.nonce,
    publicKeyJwk: params.derived.publicKeyJwk,
  };
}
