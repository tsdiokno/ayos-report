'use client';

import { useCallback, useMemo, useState } from 'react';
import { bindDeviceUsernameOnSubmit, getSignedDeviceHeaders } from '@/lib/deviceAuth';
import { useDeviceIdentity } from '@/lib/useDeviceIdentity';
import {
  evaluateSubmissionGate,
  type SubmissionGateState,
} from '@/lib/aliasGate';
import { ALIAS_NON_ANON_INVALID_MESSAGE } from '@/lib/constants';
import { sanitizeUsername } from '@/lib/security';
import {
  clearVerifySessionToken,
  getVerifySessionToken,
  setVerifySessionToken,
} from '@/lib/verifySession';
import { isClientTurnstileEnabled, isTurnstileMissingInProd } from '@/components/TurnstileWidget';

export type SubmissionGateAction = 'create_report' | 'submit_fix' | 'confirm_report';

interface UseSubmissionGateOptions {
  action: SubmissionGateAction;
  /** Called with the confirmed alias so the owning form can keep its own copy in sync. */
  onAliasConfirmed?: (alias: string) => void;
}

/**
 * Alias + Turnstile entry gate shared by every submission surface.
 * A verified Turnstile token is exchanged once for a device-bound verify session, which is
 * what unlocks the rest of the modal and authenticates the upload/write calls.
 */
export function useSubmissionGate({ action, onAliasConfirmed }: UseSubmissionGateOptions) {
  const { username: lockedUsername, isLocked: isUsernameLocked } = useDeviceIdentity();
  const [alias, setAliasState] = useState('');
  const [aliasConfirmed, setAliasConfirmed] = useState(false);
  const [aliasError, setAliasError] = useState('');
  const [resetCounter, setResetCounter] = useState(0);
  const [isMinting, setIsMinting] = useState(false);
  const [verifyError, setVerifyError] = useState('');
  const [sessionToken, setSessionToken] = useState<string | null>(() => getVerifySessionToken());

  const resolution = useMemo(
    () =>
      evaluateSubmissionGate({
        isUsernameLocked,
        lockedUsername,
        alias,
        isAliasConfirmed: aliasConfirmed,
        isTurnstileSatisfied: Boolean(sessionToken),
        isClientTurnstileEnabled,
        isTurnstileMissingInProd,
      }),
    [isUsernameLocked, lockedUsername, alias, aliasConfirmed, sessionToken]
  );

  const setAlias = useCallback((value: string) => {
    setAliasState(value);
    setAliasError('');
    setVerifyError('');
  }, []);

  const confirmAlias = useCallback(() => {
    const check = evaluateSubmissionGate({
      isUsernameLocked: false,
      alias,
      isAliasConfirmed: true,
      isTurnstileSatisfied: true,
      isClientTurnstileEnabled: false,
      isTurnstileMissingInProd: false,
    });
    if (check.state !== 'ready') {
      setAliasError(check.message || ALIAS_NON_ANON_INVALID_MESSAGE);
      return;
    }
    setAliasState(check.alias);
    setAliasConfirmed(true);
    setAliasError('');
    onAliasConfirmed?.(check.alias);
  }, [alias, onAliasConfirmed]);

  const reverify = useCallback(() => {
    clearVerifySessionToken();
    setSessionToken(null);
    setVerifyError('');
    setResetCounter((count) => count + 1);
  }, []);

  const mintVerifySession = useCallback(
    async (turnstileToken: string) => {
      setIsMinting(true);
      setVerifyError('');
      try {
        const signedHeaders = await getSignedDeviceHeaders('POST', '/api/device/session');
        const res = await fetch('/api/device/session', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...signedHeaders,
          },
          credentials: 'same-origin',
          cache: 'no-store',
          body: JSON.stringify({
            username: isUsernameLocked ? undefined : sanitizeUsername(alias) || undefined,
            turnstileToken,
          }),
        });
        const data = (await res.json().catch(() => ({}))) as {
          error?: string;
          username?: string | null;
          verifySessionToken?: string;
          verifySessionExpiresAt?: number;
        };

        if (!res.ok) {
          setVerifyError(
            data.error || 'Human verification failed. Please complete the check again.'
          );
          return;
        }

        if (!data.verifySessionToken) {
          setVerifyError('Human verification could not be confirmed. Please try again.');
          return;
        }

        setVerifySessionToken({
          token: data.verifySessionToken,
          expiresAt: data.verifySessionExpiresAt,
        });
        setSessionToken(data.verifySessionToken);
        if (data.username) {
          await bindDeviceUsernameOnSubmit(data.username);
        }
      } catch {
        setVerifyError('Could not complete human verification. Please check your connection.');
      } finally {
        setIsMinting(false);
      }
    },
    [alias, isUsernameLocked]
  );

  const handleTurnstileToken = useCallback(
    (token: string | null) => {
      if (!token) return;
      // Demo/local (no site key): no server challenge to exchange, the gate is already open.
      if (!isClientTurnstileEnabled) return;
      void mintVerifySession(token);
    },
    [mintVerifySession]
  );

  return {
    action,
    state: resolution.state as SubmissionGateState,
    isReady: resolution.state === 'ready',
    isBlocked: resolution.state === 'blocked',
    blockedMessage: resolution.message,
    effectiveAlias: resolution.alias,
    isUsernameLocked,
    lockedUsername,
    alias,
    setAlias,
    aliasConfirmed,
    aliasError,
    confirmAlias,
    resetCounter,
    isMinting,
    verifyError,
    onTurnstileToken: handleTurnstileToken,
    reverify,
  };
}

export type SubmissionGateApi = ReturnType<typeof useSubmissionGate>;
