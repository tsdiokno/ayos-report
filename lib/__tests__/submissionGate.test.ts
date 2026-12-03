import { beforeEach, describe, expect, it } from 'vitest';
import {
  createVerifySessionToken,
  readVerifySessionToken,
  VERIFY_SESSION_HEADER,
  verifyVerifySessionToken,
} from '@/lib/api/verifySession';
import {
  enforceVerifySession,
  enforceVerifiedSubmission,
} from '@/lib/api/verifySessionGate';
import { evaluateSubmissionGate } from '@/lib/submissionGate';
import { makeJsonPostRequest } from './helpers/testFactories';

const DEVICE_ID = 'device-abc123';
const OTHER_DEVICE_ID = 'device-zzz999';

function setTurnstileConfigured(configured: boolean) {
  if (configured) {
    process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY = 'site-key';
    process.env.TURNSTILE_SECRET_KEY = 'secret-key';
  } else {
    delete process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY;
    delete process.env.TURNSTILE_SECRET_KEY;
  }
}

describe('submission gate resolution', () => {
  it('asks for human verification on a device that has not verified yet', () => {
    const result = evaluateSubmissionGate({
      handle: 'bayani-482913',
      isVerified: false,
      isClientTurnstileEnabled: true,
      isTurnstileMissingInProd: false,
    });
    expect(result.state).toBe('verifying');
    expect(result.handle).toBe('bayani-482913');
  });

  it('never asks for an alias: a verified device goes straight to ready', () => {
    const result = evaluateSubmissionGate({
      handle: 'bayani-482913',
      isVerified: true,
      isClientTurnstileEnabled: true,
      isTurnstileMissingInProd: false,
    });
    expect(result.state).toBe('ready');
    expect(result.handle).toBe('bayani-482913');
  });

  it('opens immediately when human verification is not configured (local dev)', () => {
    expect(
      evaluateSubmissionGate({
        handle: 'bayani-482913',
        isVerified: false,
        isClientTurnstileEnabled: false,
        isTurnstileMissingInProd: false,
      }).state
    ).toBe('ready');
  });

  it('blocks when Turnstile is not configured for a hosted build', () => {
    const result = evaluateSubmissionGate({
      handle: 'bayani-482913',
      isVerified: true,
      isClientTurnstileEnabled: false,
      isTurnstileMissingInProd: true,
    });
    expect(result.state).toBe('blocked');
    expect(result.message).toContain('temporarily disabled');
  });
});

describe('verify session tokens', () => {
  it('round-trips a session bound to the issuing device', () => {
    const { token, expiresAt } = createVerifySessionToken({ deviceId: DEVICE_ID });
    expect(expiresAt).toBeGreaterThan(Date.now());
    expect(verifyVerifySessionToken(token, { deviceId: DEVICE_ID })?.deviceId).toBe(DEVICE_ID);
  });

  it('rejects a session replayed from another device', () => {
    const { token } = createVerifySessionToken({ deviceId: DEVICE_ID });
    expect(verifyVerifySessionToken(token, { deviceId: OTHER_DEVICE_ID })).toBeNull();
  });

  it('rejects tampered and malformed tokens', () => {
    const { token } = createVerifySessionToken({ deviceId: DEVICE_ID });
    const [payload, signature] = token.split('.');
    expect(
      verifyVerifySessionToken(`${payload}.${signature}tampered`, { deviceId: DEVICE_ID })
    ).toBeNull();
    expect(verifyVerifySessionToken('not-a-token', { deviceId: DEVICE_ID })).toBeNull();
    expect(verifyVerifySessionToken('', { deviceId: DEVICE_ID })).toBeNull();
  });

  it('reads the session from the header or the JSON body', () => {
    const { token } = createVerifySessionToken({ deviceId: DEVICE_ID });
    const headerReq = makeJsonPostRequest('https://ayos.test/api/reports', {}, { [VERIFY_SESSION_HEADER]: token });
    expect(readVerifySessionToken(headerReq)).toBe(token);
    expect(readVerifySessionToken(headerReq, { verifySessionToken: token })).toBe(token);
  });
});

describe('posting endpoint gates', () => {
  beforeEach(() => {
    setTurnstileConfigured(false);
  });

  it('stays out of the way when Turnstile is not configured (local dev)', () => {
    const req = makeJsonPostRequest('https://ayos.test/api/uploads/presign', {});
    expect(enforceVerifySession({ req })).toBeNull();
    expect(enforceVerifiedSubmission({ req })).toBeNull();
  });

  it('rejects unverified callers once Turnstile is configured', async () => {
    setTurnstileConfigured(true);
    const req = makeJsonPostRequest(
      'https://ayos.test/api/uploads/presign',
      {},
      { 'x-civicreporter-device-id': DEVICE_ID }
    );

    const uploadBlock = enforceVerifySession({ req });
    expect(uploadBlock?.status).toBe(403);
    await expect(uploadBlock?.json()).resolves.toMatchObject({ turnstileRequired: true });

    expect(enforceVerifiedSubmission({ req })?.status).toBe(403);
  });

  it('accepts a valid verify session or a freshly verified Turnstile token', () => {
    setTurnstileConfigured(true);
    const { token } = createVerifySessionToken({ deviceId: DEVICE_ID });
    const req = makeJsonPostRequest(
      'https://ayos.test/api/reports',
      {},
      {
        'x-civicreporter-device-id': DEVICE_ID,
        [VERIFY_SESSION_HEADER]: token,
      }
    );
    expect(enforceVerifiedSubmission({ req })).toBeNull();

    const tokenOnlyReq = makeJsonPostRequest(
      'https://ayos.test/api/reports',
      {},
      { 'x-civicreporter-device-id': DEVICE_ID }
    );
    expect(enforceVerifiedSubmission({ req: tokenOnlyReq, turnstileVerified: true })).toBeNull();
  });

  it('binds the session to the device id sent with the request', () => {
    setTurnstileConfigured(true);
    const { token } = createVerifySessionToken({ deviceId: DEVICE_ID });
    const req = makeJsonPostRequest(
      'https://ayos.test/api/uploads/presign',
      {},
      {
        'x-civicreporter-device-id': OTHER_DEVICE_ID,
        [VERIFY_SESSION_HEADER]: token,
      }
    );
    expect(enforceVerifySession({ req })?.status).toBe(403);
  });
});
