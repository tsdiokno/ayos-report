import { GatekeeperResult, ModerationField } from '../types';
import { APP_NAME } from '@/lib/brand';
import {
  CIVIC_FRUSTRATION_WHITELIST,
  IMPERSONATION_TOKENS,
  PH_INFRASTRUCTURE_WHITELIST,
  PH_PLACE_WHITELIST,
  SEVERE_PHRASE_PATTERNS,
  SEVERE_PROFANITY_TOKENS,
  SLUR_AND_THREAT_TOKENS,
} from './wordlists';

export interface ModerateTextInput {
  field: Exclude<ModerationField, 'photo'>;
  value: string | undefined | null;
}

const KEYBOARD_WALK_SEQUENCES = [
  'qwertyuiop',
  'asdfghjkl',
  'zxcvbnm',
  'qazwsxedc',
  '1234567890',
];

// Matches Philippine mobile numbers (+639xx / 09xx) even with spaces, dashes, or dots
const PH_PHONE_DOXX_REGEX = /(?:\+?63|0)\s*9\d{2}[\s.-]?\d{3}[\s.-]?\d{4}\b/;
const COMPACT_PH_PHONE_REGEX = /(?:\+?63|0)9\d{9}\b/;

function normalizeLeet(token: string): string {
  return token
    .replace(/@/g, 'a')
    .replace(/0/g, 'o')
    .replace(/1/g, 'i')
    .replace(/3/g, 'e')
    .replace(/4/g, 'a')
    .replace(/5/g, 's')
    .replace(/7/g, 't')
    .replace(/\$/g, 's');
}

function collapseRuns(token: string): string {
  return token.replace(/(.)\1{2,}/g, '$1$1').replace(/(.)\1+/g, (m, ch) => {
    // Keep common double letters only when reducing triple+ repetitions
    return m.length >= 3 ? ch : m;
  });
}

function collapseAllRepeats(token: string): string {
  return token.replace(/(.)\1+/g, '$1');
}

function tokenizeWords(input: string): string[] {
  return input
    .toLowerCase()
    .split(/[^a-z0-9@$]+/i)
    .map((t) => t.trim())
    .filter(Boolean);
}

function isWhitelistedToken(rawToken: string): boolean {
  const lower = rawToken.toLowerCase().replace(/[^a-z0-9]/g, '');
  if (!lower) return false;
  return (
    CIVIC_FRUSTRATION_WHITELIST.has(lower) ||
    PH_INFRASTRUCTURE_WHITELIST.has(lower) ||
    PH_PLACE_WHITELIST.has(lower)
  );
}

function classifyOffensiveToken(
  rawToken: string
): 'PROFANITY' | 'SLUR_OR_THREAT' | null {
  if (isWhitelistedToken(rawToken)) {
    return null;
  }

  const lowerAlpha = rawToken.toLowerCase().replace(/[^a-z0-9@$]/g, '');
  if (!lowerAlpha) return null;

  const candidates = Array.from(
    new Set([
      lowerAlpha,
      normalizeLeet(lowerAlpha),
      collapseRuns(lowerAlpha),
      collapseRuns(normalizeLeet(lowerAlpha)),
      collapseAllRepeats(normalizeLeet(lowerAlpha)),
    ])
  );

  for (const candidate of candidates) {
    if (isWhitelistedToken(candidate)) return null;
    if (SLUR_AND_THREAT_TOKENS.has(candidate)) {
      return 'SLUR_OR_THREAT';
    }
    if (SEVERE_PROFANITY_TOKENS.has(candidate)) {
      return 'PROFANITY';
    }
  }

  return null;
}

function checkProfanityAndDoxxing(
  field: Exclude<ModerationField, 'photo'>,
  text: string
): GatekeeperResult {
  const compactDigits = text.replace(/[\s().-]/g, '');
  if (PH_PHONE_DOXX_REGEX.test(text) || COMPACT_PH_PHONE_REGEX.test(compactDigits)) {
    return {
      ok: false,
      field,
      code: 'DOXXING_PHONE',
      message:
        'Please remove personal phone numbers (09xx / +639xx) to protect privacy.',
    };
  }

  // Normalize phrase separators lightly for multi-word phrase detection
  const phraseNormalized = text.replace(/\s+/g, ' ').trim();
  for (const entry of SEVERE_PHRASE_PATTERNS) {
    if (entry.pattern.test(phraseNormalized)) {
      return {
        ok: false,
        field,
        code: entry.code,
        message:
          entry.code === 'SLUR_OR_THREAT'
            ? 'Please remove slurs, threats, or harmful language before submitting.'
            : 'Please keep language respectful and free of severe profanity.',
      };
    }
  }

  const tokens = tokenizeWords(text);
  for (const token of tokens) {
    const offensive = classifyOffensiveToken(token);
    if (offensive) {
      return {
        ok: false,
        field,
        code: offensive,
        message:
          offensive === 'SLUR_OR_THREAT'
            ? 'Please remove slurs, threats, or harmful language before submitting.'
            : 'Please keep language respectful and avoid profanity.',
      };
    }
  }

  return { ok: true };
}

function isObviousKeysmash(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed) return false;

  // 6+ repeated identical characters (e.g., "aaaaaaa", "zzzzzz", "!!!!!!")
  if (/(.)\1{5,}/i.test(trimmed)) {
    return true;
  }

  const normalizedAlpha = trimmed.toLowerCase().replace(/[^a-z0-9]/g, '');
  for (const seq of KEYBOARD_WALK_SEQUENCES) {
    for (let i = 0; i <= seq.length - 6; i++) {
      const slice = seq.slice(i, i + 6);
      const revSlice = slice.split('').reverse().join('');
      if (normalizedAlpha.includes(slice) || normalizedAlpha.includes(revSlice)) {
        return true;
      }
    }
  }

  // Long uninterrupted consonant mash without vowels (e.g. "sdfghjkllkjh", "bcdfghjklmnp")
  const words = trimmed.split(/\s+/);
  for (const word of words) {
    const lettersOnly = word.toLowerCase().replace(/[^a-z]/g, '');
    if (lettersOnly.length >= 8 && !/[aeiouy]/.test(lettersOnly)) {
      return true;
    }
  }

  return false;
}

function isShoutingCaps(text: string): boolean {
  const trimmed = text.trim();
  if (trimmed.length <= 20) return false;
  const letters = trimmed.match(/[a-zA-Z]/g) || [];
  if (letters.length < 10) return false;
  const uppercase = letters.filter((ch) => ch === ch.toUpperCase() && ch !== ch.toLowerCase());
  return uppercase.length / letters.length > 0.8;
}

function hasUsernameImpersonation(username: string): boolean {
  const rawTokens = username
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);

  const dynamicBrandToken = APP_NAME.toLowerCase().replace(/[^a-z0-9]/g, '');
  const impersonationPrefixes = [
    'admin',
    'moderator',
    'official',
    'dpwh',
    'mmda',
    'dilg',
    'barangay',
    'ayosreport',
    'civicreporter',
    'ayusin',
    ...(dynamicBrandToken.length >= 3 ? [dynamicBrandToken] : []),
  ];

  for (const tok of rawTokens) {
    const cleaned = normalizeLeet(tok);
    if (
      IMPERSONATION_TOKENS.has(tok) ||
      IMPERSONATION_TOKENS.has(cleaned) ||
      (dynamicBrandToken.length >= 3 &&
        (tok === dynamicBrandToken || cleaned === dynamicBrandToken))
    ) {
      return true;
    }
    // Catch concatenated impersonation handles like "dpwhofficial", "adminjuan", "barangay12"
    for (const imp of impersonationPrefixes) {
      if (cleaned.startsWith(imp) || cleaned.endsWith(imp)) {
        return true;
      }
    }
  }
  return false;
}

/**
 * Synchronous, zero-dependency 6-language moderation gatekeeper for CivicReporter text inputs.
 */
export function moderateText({ field, value }: ModerateTextInput): GatekeeperResult {
  const text = typeof value === 'string' ? value.trim() : '';

  if (field === 'comment' && !text) {
    return { ok: true };
  }

  if (field === 'username') {
    if (text.length < 2) {
      return {
        ok: false,
        field: 'username',
        code: 'TOO_SHORT',
        message: 'Please enter a username or alias of at least 2 characters.',
      };
    }

    const baseCheck = checkProfanityAndDoxxing('username', text);
    if (!baseCheck.ok) return baseCheck;

    if (hasUsernameImpersonation(text)) {
      return {
        ok: false,
        field: 'username',
        code: 'IMPERSONATION',
        message:
          'Usernames cannot impersonate government agencies, officials, or moderators (e.g., DPWH, MMDA, Barangay, Admin).',
      };
    }

    if (isObviousKeysmash(text)) {
      return {
        ok: false,
        field: 'username',
        code: 'KEYSMASH_OR_SPAM',
        message: 'Please choose a readable username or alias.',
      };
    }

    return { ok: true };
  }

  if (field === 'description') {
    const words = text.split(/\s+/).filter(Boolean);
    if (words.length < 3) {
      return {
        ok: false,
        field: 'description',
        code: 'TOO_SHORT',
        message:
          'Please describe the issue in at least 3 words (e.g., "Deep pothole near Taft Ave").',
      };
    }

    const baseDescCheck = checkProfanityAndDoxxing('description', text);
    if (!baseDescCheck.ok) {
      return baseDescCheck;
    }

    if (isObviousKeysmash(text)) {
      return {
        ok: false,
        field: 'description',
        code: 'KEYSMASH_OR_SPAM',
        message:
          'Your description looks like repeated characters or random keys. Please write a clear summary of the issue.',
      };
    }

    if (isShoutingCaps(text)) {
      return {
        ok: false,
        field: 'description',
        code: 'SHOUTING_CAPS',
        message:
          'Please avoid writing mostly in ALL CAPS so reports stay easy to read.',
      };
    }

    return { ok: true };
  }

  // field === 'comment' (MarkFixedModal optional notes)
  const baseCommentCheck = checkProfanityAndDoxxing('comment', text);
  if (!baseCommentCheck.ok) {
    return baseCommentCheck;
  }

  if (isObviousKeysmash(text)) {
    return {
      ok: false,
      field: 'comment',
      code: 'KEYSMASH_OR_SPAM',
      message: 'Please enter a real note or leave the optional field blank.',
    };
  }

  const words = text.split(/\s+/).filter(Boolean);
  if (words.length === 1) {
    const onlyToken = words[0].toLowerCase().replace(/[^a-z0-9]/g, '');
    // Block dismissive single-word toxic/junk replies while allowing legitimate single-word fix notes ("Repaved", "Fixed", "Cleared")
    const SINGLE_WORD_DISMISSIVE_TOXIC = new Set([
      'fake',
      'scam',
      'trash',
      'garbage',
      'loser',
      'idiot',
      'stupid',
      'moron',
      'pathetic',
      'liar',
      'sinungaling',
      'epal',
      'plastic',
      'basura',
    ]);
    if (SINGLE_WORD_DISMISSIVE_TOXIC.has(onlyToken)) {
      return {
        ok: false,
        field: 'comment',
        code: 'PROFANITY',
        message: 'Please provide a constructive fix note instead of a single-word attack.',
      };
    }
  }

  return { ok: true };
}
