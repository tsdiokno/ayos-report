/**
 * Derived pseudonym handles: `word-nnnnnn`.
 *
 * A handle is the account-less account. It is the public submitter name AND the
 * recovery key, so it is generated deterministically from the device key, never
 * chosen by a human, and never randomised: the only step that changes the number
 * is the deterministic carry used to resolve a collision.
 *
 * Pure module (no I/O, no crypto) so the client, the local store, and hosted
 * Postgres all run the exact same normalisation and validation.
 */
import {
  PSEUDONYM_HANDLE_MAX_PROBES,
  PSEUDONYM_HANDLE_NUMBER_MODULO,
  PSEUDONYM_HANDLE_WORDS,
} from './constants';

const HANDLE_PARTS_REGEX = /^([a-z]{4,8})(\d{6})$/;

export type HandleRestoreReason =
  | 'invalid_handle'
  | 'restore_disabled'
  | 'handle_not_found'
  | 'ambiguous_handle';

export type HandleRestoreDecision =
  | { ok: true; handle: string }
  | { ok: false; reason: HandleRestoreReason };

/** Canonical form of a handle, or `''` when the input is not a valid handle. */
export function normalizeHandle(value: unknown): string {
  if (typeof value !== 'string') return '';
  const compact = value.toLowerCase().replace(/[^a-z0-9]/g, '');
  const match = HANDLE_PARTS_REGEX.exec(compact);
  if (!match) return '';
  return `${match[1]}-${match[2]}`;
}

export function isValidHandle(value: unknown): value is string {
  return typeof value === 'string' && normalizeHandle(value) === value;
}

export function isKnownHandleWord(word: string): boolean {
  return (PSEUDONYM_HANDLE_WORDS as readonly string[]).includes(word);
}

/** Builds the canonical handle for a word index and a numeric block. */
export function formatHandle(wordIndex: number, numeric: number): string {
  const words = PSEUDONYM_HANDLE_WORDS;
  const word = words[((wordIndex % words.length) + words.length) % words.length];
  const digits = ((numeric % PSEUDONYM_HANDLE_NUMBER_MODULO) + PSEUDONYM_HANDLE_NUMBER_MODULO) %
    PSEUDONYM_HANDLE_NUMBER_MODULO;
  return `${word}-${String(digits).padStart(6, '0')}`;
}

/**
 * First candidate from a 32-byte seed. One shot, fully deterministic:
 * two words bytes pick the word, four bytes pick the numeric block.
 */
export function deriveHandleCandidate(seed: Uint8Array): string {
  if (seed.length < 6) return formatHandle(0, 0);
  const wordIndex = ((seed[0] << 8) | seed[1]) % PSEUDONYM_HANDLE_WORDS.length;
  const numeric =
    (((seed[2] << 24) | (seed[3] << 16) | (seed[4] << 8) | seed[5]) >>> 0) %
    PSEUDONYM_HANDLE_NUMBER_MODULO;
  return formatHandle(wordIndex, numeric);
}

/** Format-preserving increment. Never appends random characters. */
export function bumpHandle(handle: string, step: number): string {
  const normalized = normalizeHandle(handle);
  if (!normalized || step <= 0) return normalized;
  const [word, digits] = normalized.split('-');
  return formatHandle(
    PSEUDONYM_HANDLE_WORDS.indexOf(word as (typeof PSEUDONYM_HANDLE_WORDS)[number]),
    Number(digits) + step
  );
}

/** Candidate followed by its deterministic carry sequence, capped. */
export function buildHandleProbeSequence(candidate: string): string[] {
  const normalized = normalizeHandle(candidate);
  if (!normalized) return [];
  const probes = [normalized];
  for (let step = 1; step < PSEUDONYM_HANDLE_MAX_PROBES; step += 1) {
    probes.push(bumpHandle(normalized, step));
  }
  return probes;
}

/**
 * Whether a typed handle may be restored onto this device.
 *
 * A handle is printed on public reports, so it is a bearer code, not a secret.
 * Restore therefore only carries the identity + low-sensitivity session state,
 * and the caller must still require a fresh human verification before any write.
 */
export function evaluateHandleRestore(params: {
  rawHandle: unknown;
  isRestoreEnabled: boolean;
  /** Device ids currently bound to this handle; empty means unclaimed. */
  ownerDeviceIds: readonly string[];
}): HandleRestoreDecision {
  const handle = normalizeHandle(params.rawHandle);
  if (!handle || !isKnownHandleWord(handle.split('-')[0])) {
    return { ok: false, reason: 'invalid_handle' };
  }
  if (!params.isRestoreEnabled) {
    return { ok: false, reason: 'restore_disabled' };
  }
  if (params.ownerDeviceIds.length === 0) {
    return { ok: false, reason: 'handle_not_found' };
  }
  // Legacy hand-typed aliases never enforced uniqueness, so a shared legacy
  // alias cannot be restored safely: it would hand one identity to many people.
  if (params.ownerDeviceIds.length > 1) {
    return { ok: false, reason: 'ambiguous_handle' };
  }
  return { ok: true, handle };
}
