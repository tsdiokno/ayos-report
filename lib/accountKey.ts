/**
 * Client-side account (recovery) key: phrase generation, deterministic derivation and
 * request signing. The private half is never sent anywhere; only the public JWK is.
 *
 * A recovery phrase is `RECOVERY_PHRASE_TOKEN_COUNT` `word-nnnnnn` tokens drawn from the
 * existing handle vocabulary. Each token carries log2(64 × 10^6) ≈ 26 bits, so five tokens
 * give ~130 bits — enough that a stored public key cannot be brute-forced back to the
 * phrase (PBKDF2 stretches each guess but adds no entropy, so the phrase itself must be
 * strong). The phrase is the user's backup; the short cosmetic handle is not.
 */
import { p256 } from '@noble/curves/nist.js';
import {
  buildAccountAuthPayload,
  type AccountPublicJwk,
} from './accountKeyCanonical';
import {
  PSEUDONYM_HANDLE_NUMBER_MODULO,
  PSEUDONYM_HANDLE_WORDS,
} from './constants';
import { bytesToBase64Url } from './utils';

/** Tokens in a recovery phrase; 5 × ~26 bits ≈ 130 bits. */
const RECOVERY_PHRASE_TOKEN_COUNT = 5;
const RECOVERY_PHRASE_KDF_SALT = 'civicreporter.account.kdf.v1';
const RECOVERY_PHRASE_KDF_ITERATIONS = 600_000;
const TOKEN_REGEX = /([a-z]{4,8})-?(\d{6})/g;

function utf8(value: string): Uint8Array {
  return new TextEncoder().encode(value);
}

/** Canonical tokens from a human-typed phrase, or `[]` when any token is unknown. */
export function normalizeRecoveryPhrase(value: unknown): string[] {
  if (typeof value !== 'string') return [];
  const tokens: string[] = [];
  for (const match of value.toLowerCase().matchAll(TOKEN_REGEX)) {
    const word = match[1];
    if (!(PSEUDONYM_HANDLE_WORDS as readonly string[]).includes(word)) return [];
    tokens.push(`${word}-${match[2]}`);
  }
  return tokens;
}

export function isValidRecoveryPhrase(value: unknown): value is string {
  return normalizeRecoveryPhrase(value).length === RECOVERY_PHRASE_TOKEN_COUNT;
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

/** A fresh, high-entropy recovery phrase (never sent; the user saves it). */
export function generateRecoveryPhrase(): string {
  const tokens: string[] = [];
  for (let i = 0; i < RECOVERY_PHRASE_TOKEN_COUNT; i += 1) tokens.push(randomToken());
  return formatRecoveryPhrase(tokens);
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
  if (tokens.length !== RECOVERY_PHRASE_TOKEN_COUNT) {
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
