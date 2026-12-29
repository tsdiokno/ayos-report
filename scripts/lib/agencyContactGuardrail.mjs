/**
 * Pure helpers for the weekly agency-contact refresh (`scripts/refresh-agency-contacts.mjs`).
 *
 * The model is allowed to choose WHICH address is the official role-based contact, never to
 * invent one: every candidate it returns must appear verbatim in the page's own extracted
 * addresses and its quote must be a substring of the page's visible text. Keeping the parsing
 * and the guardrail in one pure module is what lets a test pin the behaviour without a network
 * call or an API key.
 */

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const EMAIL_GLOBAL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+/g;
// Asset filenames like `sprite@2x.png` match the address regex; a file extension is never a TLD.
const FILE_EXTENSION_TLDS = new Set([
  'png',
  'jpg',
  'jpeg',
  'gif',
  'svg',
  'webp',
  'css',
  'js',
  'woff',
  'woff2',
  'ico',
  'pdf',
  'mp4',
]);
const QUOTE_MIN_CHARS = 12;
const QUOTE_MAX_CHARS = 300;
const SNIPPET_RADIUS = 220;

const NAMED_ENTITIES = {
  nbsp: ' ',
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
};

const ENTITY_PATTERN = /&(nbsp|amp|lt|gt|quot|apos|#39|#x[0-9a-f]+|#\d+);/gi;

/**
 * Single-pass entity decode: each entity is replaced exactly once, so `&amp;lt;` stays the
 * literal text `&lt;` instead of being decoded twice into `<`.
 */
function decodeEntities(text) {
  return text.replace(ENTITY_PATTERN, (match, entity) => {
    const lower = entity.toLowerCase();
    if (Object.prototype.hasOwnProperty.call(NAMED_ENTITIES, lower)) {
      return NAMED_ENTITIES[lower];
    }
    if (lower === '#39') return "'";
    const code = lower.startsWith('#x')
      ? Number.parseInt(lower.slice(2), 16)
      : Number.parseInt(lower.slice(1), 10);
    return Number.isInteger(code) && code >= 0 && code <= 0x10ffff
      ? String.fromCodePoint(code)
      : match;
  });
}

/** Visible-ish text: scripts, styles, comments and tags removed, entities decoded. */
export function htmlToText(html) {
  return decodeEntities(
    String(html || '')
      .replace(/<!--[\s\S]*?-->/g, ' ')
      .replace(/<(script|style|noscript|template|svg)\b[\s\S]*?<\/\1>/gi, ' ')
      .replace(/<[^>]+>/g, ' ')
  )
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizeSpace(text) {
  return String(text || '')
    .replace(/\s+/g, ' ')
    .trim();
}

function isUsableAddress(raw) {
  const email = String(raw || '').trim().toLowerCase();
  if (!EMAIL_PATTERN.test(email)) return null;
  const tld = email.slice(email.lastIndexOf('.') + 1);
  if (FILE_EXTENSION_TLDS.has(tld)) return null;
  return email;
}

/** Unique, normalized addresses found in a plain string. */
function extractEmails(text) {
  const found = new Set();
  for (const match of String(text || '').matchAll(EMAIL_GLOBAL)) {
    const email = isUsableAddress(match[0].replace(/[.,;:]+$/, ''));
    if (email) found.add(email);
  }
  return [...found];
}

/** Every address a page offers: its visible text plus `mailto:` hrefs (percent-decoded). */
export function extractEmailsFromHtml(html) {
  const source = String(html || '');
  const found = new Set(extractEmails(htmlToText(source)));
  for (const match of source.matchAll(/href\s*=\s*["']mailto:([^"']+)["']/gi)) {
    let target = match[1];
    try {
      target = decodeURIComponent(target);
    } catch {
      // keep the raw value when the entity/percent encoding is broken
    }
    const address = target.split('?')[0].trim();
    const email = isUsableAddress(address);
    if (email) found.add(email);
  }
  return [...found];
}

/**
 * Short windows around each address so the model sees surrounding context without paying for
 * a whole page. Snippets are only a prompt aid; the guardrail still checks against the full text.
 */
export function extractEmailSnippets(html, emails) {
  const text = htmlToText(html);
  const lower = text.toLowerCase();
  const snippets = [];
  for (const email of emails) {
    const at = lower.indexOf(email.toLowerCase());
    if (at < 0) continue;
    const start = Math.max(0, at - SNIPPET_RADIUS);
    const end = Math.min(text.length, at + email.length + SNIPPET_RADIUS);
    snippets.push({ email, snippet: text.slice(start, end) });
  }
  return snippets;
}

/**
 * The hard guardrail: the chosen address must be one of the page's extracted addresses, and the
 * quote must be a contiguous substring of the page's visible text (whitespace-insensitive).
 */
export function evaluateContactCandidate({ email, quote, pageText, pageHtml }) {
  const chosen = isUsableAddress(email);
  if (!chosen) return { ok: false, reason: 'bad_email' };
  const known = new Set(extractEmailsFromHtml(pageHtml));
  if (!known.has(chosen)) return { ok: false, reason: 'email_not_on_page' };

  const cleanedQuote = normalizeSpace(quote);
  if (cleanedQuote.length < QUOTE_MIN_CHARS) return { ok: false, reason: 'quote_too_short' };
  if (cleanedQuote.length > QUOTE_MAX_CHARS) return { ok: false, reason: 'quote_too_long' };

  const haystack = normalizeSpace(pageText).toLowerCase();
  if (!haystack.includes(cleanedQuote.toLowerCase())) {
    return { ok: false, reason: 'quote_not_on_page' };
  }
  return { ok: true, email: chosen, quote: cleanedQuote };
}
