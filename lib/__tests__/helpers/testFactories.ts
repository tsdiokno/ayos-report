import { NextRequest } from 'next/server';
import { afterEach, beforeEach } from 'vitest';
import { resetServerStoreMemoryCache } from '@/lib/db/serverStore';
import {
  DB_SCHEMA_VERSION,
  type NormalizedDatabaseState,
  type ReportRecord,
} from '@/lib/types';

export function makeReportRecord(overrides: Partial<ReportRecord> = {}): ReportRecord {
  return {
    id: '8M3K2P',
    schemaVersion: DB_SCHEMA_VERSION,
    description: 'Broken drainage grate along Espana Blvd',
    category: 'flooding_drainage',
    primaryAgency: 'DPWH',
    agencyRationale: 'National road drainage maintenance.',
    location: {
      street: 'Espana Blvd',
      barangay: 'Sampaloc',
      city: 'City of Manila',
      province: 'Metro Manila',
      regionId: 'NCR',
      region: 'NCR',
      coordinates: { lat: 14.6091, lng: 120.9903 },
    },
    imageUrl: 'data:image/jpeg;base64,REALPHOTO123',
    imageThumbnailUrl: 'data:image/jpeg;base64,REALPHOTO123',
    imageSizeKb: 42,
    verificationsCount: 1,
    fixVotesCount: 0,
    fixPhotosCount: 0,
    status: 'reported',
    severity: 'moderate',
    anonymousAlias: 'ManilaRider',
    createdAt: '2026-04-01T10:00:00.000Z',
    updatedAt: '2026-04-01T10:00:00.000Z',
    ...overrides,
  };
}

export function makeEmptyDbState(
  overrides: Partial<NormalizedDatabaseState> = {}
): NormalizedDatabaseState {
  return {
    schemaVersion: DB_SCHEMA_VERSION,
    updatedAt: '2026-11-18T00:00:00.000Z',
    appliedMigrations: ['005_canonical_entry_ids'],
    reports: {},
    fixProofs: {},
    verificationsByReport: {},
    fixVotesByReport: {},
    deviceIdentities: {},
    ...overrides,
  };
}

export function makeJsonPostRequest(
  url: string,
  body: unknown,
  headers: Record<string, string> = {}
): NextRequest {
  return new NextRequest(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });
}

export function installEnvGuard(keys: string[], onCleanup?: () => void): void {
  const originals = new Map<string, string | undefined>();
  for (const key of keys) {
    originals.set(key, process.env[key]);
  }

  beforeEach(() => {
    for (const key of keys) {
      delete process.env[key];
    }
  });

  afterEach(() => {
    for (const key of keys) {
      const original = originals.get(key);
      if (original !== undefined) {
        process.env[key] = original;
      } else {
        delete process.env[key];
      }
    }
    onCleanup?.();
  });
}

export function installReadOnlyServerStore() {
  const g = globalThis as unknown as {
    __civicReporterDbState?: NormalizedDatabaseState;
    __civicReporterFsReadOnly?: boolean;
  };
  const originalFsReadOnly = g.__civicReporterFsReadOnly;

  beforeEach(() => {
    g.__civicReporterFsReadOnly = true;
    resetServerStoreMemoryCache();
  });

  afterEach(() => {
    g.__civicReporterFsReadOnly = originalFsReadOnly;
    resetServerStoreMemoryCache();
  });

  return {
    setDbState(state: NormalizedDatabaseState) {
      g.__civicReporterDbState = state;
    },
    getDbState() {
      return g.__civicReporterDbState;
    },
  };
}
