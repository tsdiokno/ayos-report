const CROCKFORD_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const DIGIT_CHARS = '0123456789';
const LETTER_CHARS = 'ABCDEFGHJKMNPQRSTVWXYZ';

export const CANONICAL_ID_LENGTH = 6;
export const CANONICAL_ID_REGEX = /^(?=.*\d)(?=.*[A-HJKMNP-TV-Z])[0-9A-HJKMNP-TV-Z]{6}$/;

/**
 * Deterministic mapping for starter demo seed reports during cutover.
 */
export const LEGACY_TO_CANONICAL_SEED_IDS: Record<string, string> = {
  'rep-001': '7K4M9P',
  'rep-002': '3N8R2V',
  'rep-003': '5T6W4X',
  'rep-004': '9B2C7D',
  'rep-005': '4F8G6H',
  'rep-006': '2J5Q9Y',
};

export const CANONICAL_SEED_IDS = new Set<string>(Object.values(LEGACY_TO_CANONICAL_SEED_IDS));

/**
 * Checks whether a value is an exact canonical 6-character Crockford Base32 ID
 * containing both at least one digit and at least one allowed letter.
 */
export function isCanonicalReportId(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  return CANONICAL_ID_REGEX.test(value);
}

/**
 * Normalizes citizen-entered report references (permits optional `#`, hyphens, whitespace,
 * lowercase, and Crockford visual/dictation confusables O→0, I/L→1) and strictly returns
 * a canonical ID ONLY if valid. Legacy `PH-2026-*` and `rep-*` strings return null.
 */
export function normalizeReportIdInput(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim().replace(/^#+/, '');
  if (!trimmed) return null;
  if (/^(rep|ay|ph)[-_ ]/i.test(trimmed) || /^ph\d{4}/i.test(trimmed)) {
    return null;
  }

  const cleaned = trimmed
    .replace(/[\s-]+/g, '')
    .toUpperCase()
    .replace(/O/g, '0')
    .replace(/[IL]/g, '1');

  return isCanonicalReportId(cleaned) ? cleaned : null;
}

/**
 * Formats an explore search query for matching partial or full canonical report IDs
 * (tolerating `#`, spaces/hyphens, case, and O/I/L dictation confusables).
 * Returns empty string when the query is clearly a prose/location term or legacy number.
 */
export function formatReportIdForSearch(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim().replace(/^#+/, '');
  if (/^(rep|ay|ph)[-_ ]/i.test(trimmed) || /^ph\d{4}/i.test(trimmed)) {
    return '';
  }
  const stripped = trimmed.replace(/[\s-]+/g, '').toUpperCase();
  if (stripped.length < 2 || stripped.length > CANONICAL_ID_LENGTH) return '';
  if (!/^[0-9A-Z]+$/.test(stripped)) return '';
  if (stripped.includes('U')) return '';
  const normalized = stripped.replace(/O/g, '0').replace(/[IL]/g, '1');
  return /^[0-9A-HJKMNP-TV-Z]+$/.test(normalized) ? normalized : '';
}

function getCryptoRandomBytes(length: number): Uint8Array {
  const bytes = new Uint8Array(length);
  if (typeof globalThis.crypto !== 'undefined' && typeof globalThis.crypto.getRandomValues === 'function') {
    globalThis.crypto.getRandomValues(bytes);
    return bytes;
  }
  for (let i = 0; i < length; i++) {
    bytes[i] = Math.floor(Math.random() * 256);
  }
  return bytes;
}

/**
 * Generates a single 6-character uppercase Crockford Base32 candidate ID guaranteed to
 * contain both at least one digit and at least one Crockford letter (no AY- prefix).
 */
export function generateCandidateCanonicalId(): string {
  for (let attempt = 0; attempt < 32; attempt++) {
    const bytes = getCryptoRandomBytes(CANONICAL_ID_LENGTH);
    let out = '';
    for (let i = 0; i < CANONICAL_ID_LENGTH; i++) {
      out += CROCKFORD_ALPHABET[bytes[i] % CROCKFORD_ALPHABET.length];
    }
    if (isCanonicalReportId(out)) {
      return out;
    }
  }

  // Fallback with explicit mixed digit + letter positions
  const bytes = getCryptoRandomBytes(CANONICAL_ID_LENGTH);
  const chars = Array.from({ length: CANONICAL_ID_LENGTH }, (_, i) =>
    CROCKFORD_ALPHABET[bytes[i] % CROCKFORD_ALPHABET.length]
  );
  chars[0] = DIGIT_CHARS[bytes[0] % DIGIT_CHARS.length];
  chars[CANONICAL_ID_LENGTH - 1] = LETTER_CHARS[bytes[CANONICAL_ID_LENGTH - 1] % LETTER_CHARS.length];
  return chars.join('');
}

/**
 * Generates a guaranteed collision-free canonical entry ID against an existing ID set or lookup predicate.
 */
export function generateUniqueCanonicalId(
  existing: Set<string> | ((candidate: string) => boolean),
  maxAttempts = 64
): string {
  const exists = typeof existing === 'function' ? existing : (c: string) => existing.has(c);
  for (let i = 0; i < maxAttempts; i++) {
    const candidate = generateCandidateCanonicalId();
    if (!exists(candidate)) {
      return candidate;
    }
  }
  throw new Error('Unable to allocate a unique canonical report ID.');
}

/**
 * Deterministically maps a legacy snapshot ID (e.g., `rep-001` or `rep-legacy-1`) to a
 * unique 6-character Crockford Base32 canonical ID during snapshot cutover upgrades.
 */
export function deriveDeterministicCanonicalId(
  legacyId: string,
  takenIds?: Set<string>
): string {
  const trimmed = legacyId.trim();
  if (isCanonicalReportId(trimmed) && (!takenIds || !takenIds.has(trimmed))) {
    return trimmed;
  }

  const seeded = LEGACY_TO_CANONICAL_SEED_IDS[trimmed];
  if (seeded && (!takenIds || !takenIds.has(seeded))) {
    return seeded;
  }

  for (let salt = 0; salt < 256; salt++) {
    const input = salt === 0 ? trimmed : `${trimmed}#${salt}`;
    let h1 = 0x811c9dc5;
    let h2 = 0x9e3779b9;
    for (let i = 0; i < input.length; i++) {
      const code = input.charCodeAt(i);
      h1 ^= code;
      h1 = Math.imul(h1, 0x01000193) >>> 0;
      h2 ^= (code + i * 31) >>> 0;
      h2 = Math.imul(h2, 0x85ebca6b) >>> 0;
    }

    const combined = [
      h1 & 31,
      (h1 >>> 5) & 31,
      (h1 >>> 10) & 31,
      (h2 >>> 3) & 31,
      (h2 >>> 8) & 31,
      (h2 >>> 13) & 31,
    ];
    const chars = combined.map((idx) => CROCKFORD_ALPHABET[idx]);
    if (!/\d/.test(chars.join(''))) {
      chars[0] = DIGIT_CHARS[h1 % DIGIT_CHARS.length];
    }
    if (!/[A-HJKMNP-TV-Z]/.test(chars.join(''))) {
      chars[CANONICAL_ID_LENGTH - 1] = LETTER_CHARS[h2 % LETTER_CHARS.length];
    }
    const candidate = chars.join('');
    if (isCanonicalReportId(candidate) && (!takenIds || !takenIds.has(candidate))) {
      return candidate;
    }
  }

  return generateUniqueCanonicalId(takenIds || new Set());
}
