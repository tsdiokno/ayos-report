import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  GEOLOCATION_PERMISSION_QUERY_TIMEOUT_MS,
  LAST_KNOWN_LOCATION_MAX_AGE_MS,
} from '@/lib/constants';
import { decideNearMeStartup, type GeoPermissionState } from '@/lib/nearMeStartup';

/**
 * The consent-persistence matrix: the browser permission (which the app cannot control) × the
 * stored consent record (which it owns). Every cell is pinned because the two are separate
 * signals — the bug this guards against is treating a missing record or an unqueryable browser as
 * a refusal, which reopens the explanation sheet on every cold start.
 */
describe('decideNearMeStartup: permission × stored consent', () => {
  const cases: Array<{
    permission: GeoPermissionState;
    hasConsent: boolean;
    expected: ReturnType<typeof decideNearMeStartup>;
  }> = [
    // granted: locate silently; an unrecorded consent heals from the browser's own grant.
    { permission: 'granted', hasConsent: true, expected: { kind: 'locate', healConsent: false } },
    { permission: 'granted', hasConsent: false, expected: { kind: 'locate', healConsent: true } },
    // prompt: consent recorded skips the sheet (`idle` = one-tap button); otherwise the sheet.
    { permission: 'prompt', hasConsent: true, expected: { kind: 'idle' } },
    { permission: 'prompt', hasConsent: false, expected: { kind: 'sheet' } },
    // A missing/errored/timed-out Permissions API is 'unknown', never blocked.
    { permission: 'unknown', hasConsent: true, expected: { kind: 'idle' } },
    { permission: 'unknown', hasConsent: false, expected: { kind: 'sheet' } },
    // denied / unsupported: nothing can prompt, so blocked regardless of consent.
    { permission: 'denied', hasConsent: true, expected: { kind: 'blocked' } },
    { permission: 'denied', hasConsent: false, expected: { kind: 'blocked' } },
    { permission: 'unsupported', hasConsent: true, expected: { kind: 'blocked' } },
    { permission: 'unsupported', hasConsent: false, expected: { kind: 'blocked' } },
  ];

  it.each(cases)(
    'permission=$permission consent=$hasConsent → $expected.kind',
    ({ permission, hasConsent, expected }) => {
      expect(decideNearMeStartup({ permission, hasConsent })).toEqual(expected);
    }
  );
});

/** Minimal Web Storage stand-in: the modules read/write `window.localStorage` only. */
function createFakeStorage(initial: Record<string, string> = {}) {
  const store = new Map<string, string>(Object.entries(initial));
  return {
    store,
    storage: {
      getItem: (key: string) => (store.has(key) ? store.get(key)! : null),
      setItem: (key: string, value: string) => {
        store.set(key, String(value));
      },
      removeItem: (key: string) => {
        store.delete(key);
      },
    },
  };
}

const CONSENT_KEY = 'civicreporter_location_consent_v1';
const LAST_KNOWN_KEY = 'civicreporter_last_known_location_v1';

async function freshConsentModule(storage: ReturnType<typeof createFakeStorage>) {
  vi.resetModules();
  vi.stubGlobal('window', { localStorage: storage.storage });
  return import('@/lib/locationConsent');
}

async function freshLastKnownModule(storage: ReturnType<typeof createFakeStorage>) {
  vi.resetModules();
  vi.stubGlobal('window', { localStorage: storage.storage });
  return import('@/lib/lastKnownLocation');
}

describe('locationConsent versioning', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('accepts a pre-versioning local record (`"1"`) as v1 consent', async () => {
    const fake = createFakeStorage({ [CONSENT_KEY]: '1' });
    const consent = await freshConsentModule(fake);
    expect(consent.hasLocationConsent()).toBe(true);
  });

  it('accepts a JSON record carrying the current version', async () => {
    const fake = createFakeStorage({
      [CONSENT_KEY]: JSON.stringify({
        consented: true,
        version: 1,
        timestamp: 1_700_000_000_000,
      }),
    });
    const consent = await freshConsentModule(fake);
    expect(consent.hasLocationConsent()).toBe(true);
  });

  it('does NOT count a record from an older terms version as consent (re-asks once)', async () => {
    const fake = createFakeStorage({
      [CONSENT_KEY]: JSON.stringify({
        consented: true,
        version: 0,
        timestamp: 1_700_000_000_000,
      }),
    });
    const consent = await freshConsentModule(fake);
    expect(consent.hasLocationConsent()).toBe(false);
    expect(
      decideNearMeStartup({ permission: 'prompt', hasConsent: consent.hasLocationConsent() })
    ).toEqual({ kind: 'sheet' });
  });

  it('ignores an unreadable record instead of failing closed', async () => {
    const fake = createFakeStorage({ [CONSENT_KEY]: '{not json' });
    const consent = await freshConsentModule(fake);
    expect(consent.hasLocationConsent()).toBe(false);
  });

  it('writes { consented, version, timestamp } so a later terms bump can re-ask', async () => {
    const fake = createFakeStorage();
    const consent = await freshConsentModule(fake);
    consent.recordLocationConsent();
    const written = JSON.parse(fake.storage.getItem(CONSENT_KEY) || 'null');
    expect(written).toMatchObject({
      consented: true,
      version: consent.LOCATION_CONSENT_VERSION,
    });
    expect(typeof written.timestamp).toBe('number');
    expect(consent.hasLocationConsent()).toBe(true);
  });

  it('does not count consent when localStorage is unavailable, without throwing', async () => {
    vi.resetModules();
    vi.stubGlobal('window', {
      localStorage: {
        getItem: () => {
          throw new Error('storage disabled');
        },
        setItem: () => {
          throw new Error('storage disabled');
        },
        removeItem: () => {},
      },
    });
    const consent = await import('@/lib/locationConsent');
    expect(consent.hasLocationConsent()).toBe(false);
    expect(() => consent.recordLocationConsent()).not.toThrow();
  });
});

describe('lastKnownLocation: consent-tied cache', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('never writes without a consent record', async () => {
    const fake = createFakeStorage();
    const lastKnown = await freshLastKnownModule(fake);
    lastKnown.saveLastKnownLocation({ lat: 14.6, lng: 120.98 });
    expect(fake.storage.getItem(LAST_KNOWN_KEY)).toBeNull();
    expect(lastKnown.readLastKnownLocation()).toBeNull();
  });

  it('round-trips a fresh fix while consent is live', async () => {
    const fake = createFakeStorage({
      [CONSENT_KEY]: JSON.stringify({ consented: true, version: 1, timestamp: 1 }),
    });
    const lastKnown = await freshLastKnownModule(fake);
    lastKnown.saveLastKnownLocation({ lat: 14.6, lng: 120.98 });
    const read = lastKnown.readLastKnownLocation();
    expect(read).toMatchObject({ lat: 14.6, lng: 120.98 });
    expect(typeof read?.savedAt).toBe('number');
  });

  it('hides the cache once it is older than the freshness bound', async () => {
    const fake = createFakeStorage({
      [CONSENT_KEY]: JSON.stringify({ consented: true, version: 1, timestamp: 1 }),
    });
    const lastKnown = await freshLastKnownModule(fake);
    lastKnown.saveLastKnownLocation({ lat: 14.6, lng: 120.98 });
    const read = lastKnown.readLastKnownLocation();
    expect(read).not.toBeNull();
    expect(
      lastKnown.readLastKnownLocation(read!.savedAt + LAST_KNOWN_LOCATION_MAX_AGE_MS + 1)
    ).toBeNull();
  });

  it('ignores cached coordinates whose consent record is stale (terms changed)', async () => {
    const fake = createFakeStorage({
      [CONSENT_KEY]: JSON.stringify({ consented: true, version: 0, timestamp: 1 }),
      [LAST_KNOWN_KEY]: JSON.stringify({
        lat: 14.6,
        lng: 120.98,
        savedAt: Date.now(),
        consentVersion: 1,
      }),
    });
    const lastKnown = await freshLastKnownModule(fake);
    expect(lastKnown.readLastKnownLocation()).toBeNull();
  });
});

describe('getGeolocationPermissionState: missing and failing signals are unknown, never blocked', () => {
  beforeEach(() => {
    vi.resetModules();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  async function freshPermissionModule() {
    return import('@/lib/photoMetadata');
  }

  it("answers 'unsupported' when the Geolocation API is absent", async () => {
    vi.stubGlobal('navigator', {});
    const { getGeolocationPermissionState } = await freshPermissionModule();
    await expect(getGeolocationPermissionState()).resolves.toBe('unsupported');
  });

  it("answers 'unknown' when the Permissions API is missing", async () => {
    vi.stubGlobal('navigator', { geolocation: {} });
    const { getGeolocationPermissionState } = await freshPermissionModule();
    await expect(getGeolocationPermissionState()).resolves.toBe('unknown');
  });

  it("answers 'unknown' when the permissions query throws", async () => {
    vi.stubGlobal('navigator', {
      geolocation: {},
      permissions: {
        query: () => {
          throw new TypeError('unsupported permission name');
        },
      },
    });
    const { getGeolocationPermissionState } = await freshPermissionModule();
    await expect(getGeolocationPermissionState()).resolves.toBe('unknown');
  });

  it("answers 'unknown' when the permissions query rejects", async () => {
    vi.stubGlobal('navigator', {
      geolocation: {},
      permissions: { query: () => Promise.reject(new Error('denied query')) },
    });
    const { getGeolocationPermissionState } = await freshPermissionModule();
    await expect(getGeolocationPermissionState()).resolves.toBe('unknown');
  });

  it("answers 'unknown' when the permissions query never settles (bounded wait)", async () => {
    vi.useFakeTimers();
    vi.stubGlobal('navigator', {
      geolocation: {},
      permissions: { query: () => new Promise(() => {}) },
    });
    const { getGeolocationPermissionState } = await freshPermissionModule();
    const pending = getGeolocationPermissionState();
    await vi.advanceTimersByTimeAsync(GEOLOCATION_PERMISSION_QUERY_TIMEOUT_MS);
    await expect(pending).resolves.toBe('unknown');
  });

  it.each(['granted', 'prompt', 'denied'] as const)(
    "passes through the browser's '%s'",
    async (state) => {
      vi.stubGlobal('navigator', {
        geolocation: {},
        permissions: { query: () => Promise.resolve({ state }) },
      });
      const { getGeolocationPermissionState } = await freshPermissionModule();
      await expect(getGeolocationPermissionState()).resolves.toBe(state);
    }
  );
});

