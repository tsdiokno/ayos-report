import { NextResponse } from 'next/server';
import { ZodError } from 'zod';
import { GatekeeperResult, ModerationField } from './types';
import { recordAbuseRejectionSignal } from '../spikeProtection';

export function buildModeration422Response(result: Extract<GatekeeperResult, { ok: false }>) {
  if (result.code !== 'TOO_SHORT' && result.code !== 'VALIDATION_ERROR') {
    recordAbuseRejectionSignal();
  }
  return NextResponse.json(
    {
      ok: false,
      error: result.message,
      field: result.field,
      code: result.code,
      message: result.message,
      ...(result.terminal ? { terminal: true } : {}),
    },
    { status: 422 }
  );
}

export function zodErrorTo422Response(
  error: ZodError,
  defaultField: ModerationField = 'description'
) {
  const firstIssue = error.issues[0];
  const pathTop = String(firstIssue?.path?.[0] || '');
  let field: ModerationField = defaultField;
  if (
    pathTop === 'registeredUsername' ||
    pathTop === 'username' ||
    pathTop === 'contributorAlias' ||
    pathTop === 'anonymousAlias'
  ) {
    field = 'username';
  } else if (pathTop === 'notes') {
    field = 'comment';
  } else if (
    pathTop === 'imageUrl' ||
    pathTop === 'photoDataUrl' ||
    pathTop === 'moderationImageDataUrl'
  ) {
    field = 'photo';
  }

  return buildModeration422Response({
    ok: false,
    field,
    code: 'VALIDATION_ERROR',
    message: firstIssue?.message || 'Please check your input and try again.',
  });
}
