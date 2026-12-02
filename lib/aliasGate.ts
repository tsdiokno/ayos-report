import { sanitizeUsername } from './security';
import { moderateText } from './moderation/text';
import { ALIAS_INVALID_MESSAGE, ALIAS_NON_ANON_INVALID_MESSAGE } from './constants';

type AliasValidationResult =
  | { ok: true; alias: string; promptRequired?: false }
  | { ok: false; promptRequired: true; message?: undefined }
  | { ok: false; promptRequired: false; message: string };

export function resolveEffectiveAlias(params: {
  isUsernameLocked: boolean;
  lockedUsername?: string | null;
  aliasOverride?: string | null;
  inputAlias?: string | null;
}): string {
  const { isUsernameLocked, lockedUsername, aliasOverride, inputAlias } = params;
  return sanitizeUsername((isUsernameLocked && lockedUsername) || aliasOverride || inputAlias);
}

export function validateSubmitterAlias(params: {
  isUsernameLocked: boolean;
  rawAlias: string;
  requireNonEmptyPrompt?: boolean;
  enforceNonAnonymous?: boolean;
}): AliasValidationResult {
  const {
    isUsernameLocked,
    rawAlias,
    requireNonEmptyPrompt = true,
    enforceNonAnonymous = false,
  } = params;

  if (isUsernameLocked) {
    return { ok: true, alias: sanitizeUsername(rawAlias) };
  }

  const trimmed = rawAlias.trim();
  if (!trimmed && requireNonEmptyPrompt) {
    return { ok: false, promptRequired: true };
  }

  const cleaned = sanitizeUsername(trimmed);
  if (!cleaned) {
    return {
      ok: false,
      promptRequired: false,
      message: enforceNonAnonymous ? ALIAS_NON_ANON_INVALID_MESSAGE : ALIAS_INVALID_MESSAGE,
    };
  }

  const modCheck = moderateText({ field: 'username', value: cleaned });
  if (!modCheck.ok) {
    return {
      ok: false,
      promptRequired: false,
      message: modCheck.message,
    };
  }

  return { ok: true, alias: cleaned };
}

export type SubmissionGateState = 'alias' | 'turnstile' | 'ready' | 'blocked';

export interface SubmissionGateResolution {
  state: SubmissionGateState;
  /** Alias that will be used for the write: the device-locked alias wins over a typed one. */
  alias: string;
  message?: string;
}

export const SUBMISSION_VERIFY_UNAVAILABLE_MESSAGE =
  'Human verification is not configured on this deployment. Submissions are temporarily disabled.';

/**
 * Single entry gate for every submission surface (new report, fix proof, been-here confirm).
 * Alias first, then Turnstile: nothing that spends a posting resource renders until `ready`.
 */
export function evaluateSubmissionGate(params: {
  isUsernameLocked: boolean;
  lockedUsername?: string | null;
  alias: string;
  isAliasConfirmed: boolean;
  isTurnstileSatisfied: boolean;
  isClientTurnstileEnabled: boolean;
  isTurnstileMissingInProd: boolean;
}): SubmissionGateResolution {
  const {
    isUsernameLocked,
    lockedUsername,
    alias,
    isAliasConfirmed,
    isTurnstileSatisfied,
    isClientTurnstileEnabled,
    isTurnstileMissingInProd,
  } = params;

  if (isTurnstileMissingInProd) {
    return { state: 'blocked', alias: '', message: SUBMISSION_VERIFY_UNAVAILABLE_MESSAGE };
  }

  const lockedAlias = isUsernameLocked ? sanitizeUsername(lockedUsername) : '';
  if (isUsernameLocked && lockedAlias) {
    if (isClientTurnstileEnabled && !isTurnstileSatisfied) {
      return { state: 'turnstile', alias: lockedAlias };
    }
    return { state: 'ready', alias: lockedAlias };
  }

  if (!isAliasConfirmed) {
    return { state: 'alias', alias: '' };
  }

  const aliasCheck = validateSubmitterAlias({
    isUsernameLocked: false,
    rawAlias: alias,
    requireNonEmptyPrompt: false,
    enforceNonAnonymous: true,
  });
  if (!aliasCheck.ok) {
    return { state: 'alias', alias: '', message: aliasCheck.message };
  }

  if (isClientTurnstileEnabled && !isTurnstileSatisfied) {
    return { state: 'turnstile', alias: aliasCheck.alias };
  }

  return { state: 'ready', alias: aliasCheck.alias };
}
