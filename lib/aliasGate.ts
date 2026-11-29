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
