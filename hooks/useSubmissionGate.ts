'use client';

import { useCallback, useMemo, useState } from 'react';
import { getSignedDeviceHeaders } from '@/lib/deviceAuth';
import { useDeviceIdentity } from '@/lib/useDeviceIdentity';
import { evaluateSubmissionGate, type SubmissionGateState } from '@/lib/submissionGate';
import {
  clearVerifySessionToken,
  getVerifySessionToken,
  setVerifySessionToken,
} from '@/lib/verifySession';
import { isClientTurnstileEnabled, isTurnstileMissingInProd } from '@/components/TurnstileWidget';

export type SubmissionGateAction =
  | 'create_report'
  | 'submit_fix'
  | 'confirm_report'
  | 'legacy_handle_migrate';

interface UseSubmissionGateOptions {
  action: SubmissionGateAction;
}

/**
 * Human-verification entry gate shared by every submission surface.
 *
 * A verified Turnstile token is exchanged once for a durable, device-bound credential
 * (HttpOnly cookie + localStorage + IndexedDB mirror). A returning device is already
 * `ready`, so the widget appears only on a device's first submission or after ~30 days.
 * There is no alias step: the device's derived handle names the write.
 */
export function useSubmissionGate({ action }: UseSubmissionGateOptions) {
  const { username: handle } = useDeviceIdentity();
  const [resetCounter, setResetCounter] = useState(0);
  const [isMinting, setIsMinting] = useState(false);
  const [verifyError, setVerifyError] = useState('');
  const [sessionToken, setSessionToken] = useState<string | null>(() => getVerifySessionToken());

  const resolution = useMemo(
    () =>
      evaluateSubmissionGate({
        handle,
        isVerified: Boolean(sessionToken),
        isClientTurnstileEnabled,
        isTurnstileMissingInProd,
      }),
    [handle, sessionToken]
  );

  const reverify = useCallback(() => {
    clearVerifySessionToken();
    setSessionToken(null);
    setVerifyError('');
    setResetCounter((count) => count + 1);
  }, []);

  const mintVerifySession = useCallback(async (turnstileToken: string) => {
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
        body: JSON.stringify({ turnstileToken }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        error?: string;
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
    } catch {
      setVerifyError('Could not complete human verification. Please check your connection.');
    } finally {
      setIsMinting(false);
    }
  }, []);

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
    handle: resolution.handle,
    resetCounter,
    isMinting,
    verifyError,
    onTurnstileToken: handleTurnstileToken,
    reverify,
  };
}

export type SubmissionGateApi = ReturnType<typeof useSubmissionGate>;
