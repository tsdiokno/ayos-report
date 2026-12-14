import { describe, expect, it } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { signDeviceCookieToken, verifyDeviceCookieToken } from '../serverDeviceAuth';
import { upgradeDatabaseSnapshot } from '../db/migrations';
import { sanitizeSafeImageUrl } from '../security';
import { DB_SCHEMA_VERSION, type FixProofRecord, type ReportRecord } from '../types';
import {
  insertServerReport,
  recordServerFix,
  resolveOrRegisterServerDeviceIdentity,
  toggleServerVerification,
} from '../db/serverStore';
import {
  insertSupabaseReport,
  recordSupabaseFix,
  resolveOrRegisterSupabaseDeviceIdentity,
  toggleSupabaseVerification,
} from '../db/supabaseStore';
import { globalForSupabase, toDbProofRow, toDbReportRow } from '../db/supabaseMappers';
import {
  installEnvGuard,
  installReadOnlyServerStore,
  makeEmptyDbState,
  makeReportRecord,
} from './helpers/testFactories';

type StoreBackend = 'local' | 'supabase';
type TableRow = Record<string, unknown>;

function createInMemorySupabaseMock() {
  const tables: Record<string, TableRow[]> = {
    reports: [],
    fix_proofs: [],
    report_verifications: [],
    report_fix_votes: [],
    device_identities: [],
  };
  const pkMap: Record<string, string[]> = {
    reports: ['id'],
    fix_proofs: ['id'],
    report_verifications: ['report_id', 'client_id'],
    report_fix_votes: ['report_id', 'client_id'],
    device_identities: ['device_id'],
  };

  function makeQuery(tableName: string) {
    const filters: Array<(row: TableRow) => boolean> = [];
    let op: 'select' | 'insert' | 'upsert' | 'update' | 'delete' = 'select';
    let payloadRows: TableRow[] = [];
    let updatePatch: TableRow = {};
    let upsertIgnore = false;
    let headOnly = false;
    let countExact = false;

    const matchRows = () => (tables[tableName] || []).filter((r) => filters.every((fn) => fn(r)));
    const rowKey = (r: TableRow) => (pkMap[tableName] || ['id']).map((k) => String(r[k] ?? '')).join('|');

    const exec = async () => {
      const list = (tables[tableName] ||= []);
      if (op === 'select') {
        const matched = matchRows().map((r) => ({ ...r }));
        return { data: headOnly ? null : matched, error: null, count: countExact ? matched.length : null };
      }
      if (op === 'insert' || op === 'upsert') {
        for (const row of payloadRows) {
          const key = rowKey(row);
          const idx = list.findIndex((existing) => rowKey(existing) === key);
          if (idx >= 0) {
            if (op === 'insert') return { data: null, error: { code: '23505', message: 'duplicate key' } };
            if (!upsertIgnore) list[idx] = { ...list[idx], ...row };
          } else {
            list.push({ ...row });
          }
        }
        return { data: payloadRows.map((r) => ({ ...r })), error: null };
      }
      if (op === 'update') {
        const updated: TableRow[] = [];
        for (let i = 0; i < list.length; i++) {
          if (filters.every((fn) => fn(list[i]))) {
            list[i] = { ...list[i], ...updatePatch };
            updated.push({ ...list[i] });
          }
        }
        return { data: updated, error: null };
      }
      tables[tableName] = list.filter((r) => !filters.every((fn) => fn(r)));
      return { data: null, error: null };
    };

    const builder = {
      select(_cols?: string, opts?: { count?: string; head?: boolean }) {
        if (op === 'select') {
          headOnly = Boolean(opts?.head);
          countExact = opts?.count === 'exact';
        }
        return builder;
      },
      insert(rows: TableRow | TableRow[]) {
        op = 'insert';
        payloadRows = Array.isArray(rows) ? rows : [rows];
        return builder;
      },
      upsert(rows: TableRow | TableRow[], opts?: { ignoreDuplicates?: boolean }) {
        op = 'upsert';
        payloadRows = Array.isArray(rows) ? rows : [rows];
        upsertIgnore = Boolean(opts?.ignoreDuplicates);
        return builder;
      },
      update(patch: TableRow) {
        op = 'update';
        updatePatch = patch;
        return builder;
      },
      delete() {
        op = 'delete';
        return builder;
      },
      eq(col: string, val: unknown) {
        filters.push((r) => r[col] === val);
        return builder;
      },
      is(col: string, val: unknown) {
        filters.push((r) => (r[col] ?? null) === val);
        return builder;
      },
      in(col: string, vals: unknown[]) {
        filters.push((r) => vals.includes(r[col]));
        return builder;
      },
      like(col: string, pattern: string) {
        const prefix = pattern.replace(/%$/, '');
        filters.push((r) => typeof r[col] === 'string' && String(r[col]).startsWith(prefix));
        return builder;
      },
      order() {
        return builder;
      },
      limit() {
        return builder;
      },
      async maybeSingle() {
        const res = await exec();
        const rows = Array.isArray(res.data) ? res.data : [];
        return { data: rows[0] ?? null, error: res.error };
      },
      async single() {
        const res = await exec();
        const rows = Array.isArray(res.data) ? res.data : [];
        return rows[0]
          ? { data: rows[0], error: res.error }
          : { data: null, error: res.error || { code: 'PGRST116', message: 'not found' } };
      },
      then<T1 = unknown, T2 = never>(
        onfulfilled?: ((value: Awaited<ReturnType<typeof exec>>) => T1 | PromiseLike<T1>) | null,
        onrejected?: ((reason: unknown) => T2 | PromiseLike<T2>) | null
      ) {
        return exec().then(onfulfilled, onrejected);
      },
    };
    return builder;
  }

  return {
    tables,
    client: { from: (name: string) => makeQuery(name) } as unknown as SupabaseClient,
  };
}

describe('production data isolation & persistence parity', () => {
  const localHarness = installReadOnlyServerStore();
  let sbMock = createInMemorySupabaseMock();

  installEnvGuard(
    ['OFFLOAD_DUMMY_DATA', 'SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY'],
    () => {
      globalForSupabase.__civicReporterSupabaseClient = undefined;
      globalForSupabase.__civicReporterSupabaseSeeded = undefined;
      globalForSupabase.__civicReporterSupabaseProdPurged = undefined;
    }
  );

  function setupBackend(
    backend: StoreBackend,
    seed?: { reports?: ReportRecord[]; proofs?: FixProofRecord[]; verifiers?: Array<[string, string]> }
  ) {
    sbMock = createInMemorySupabaseMock();
    globalForSupabase.__civicReporterSupabaseSeeded = true;
    globalForSupabase.__civicReporterSupabaseProdPurged = false;

    if (backend === 'supabase') {
      process.env.SUPABASE_URL = 'https://mock.supabase.co';
      process.env.SUPABASE_SERVICE_ROLE_KEY = 'mock-service-role';
      globalForSupabase.__civicReporterSupabaseClient = sbMock.client;
      for (const r of seed?.reports || []) sbMock.tables.reports.push(toDbReportRow(r, true) as unknown as TableRow);
      for (const p of seed?.proofs || []) sbMock.tables.fix_proofs.push(toDbProofRow(p, true) as unknown as TableRow);
      for (const [reportId, clientId] of seed?.verifiers || []) {
        sbMock.tables.report_verifications.push({ report_id: reportId, client_id: clientId, is_demo: false });
      }
      return;
    }

    delete process.env.SUPABASE_URL;
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    globalForSupabase.__civicReporterSupabaseClient = undefined;
    const state = makeEmptyDbState();
    for (const r of seed?.reports || []) state.reports[r.id] = { ...r };
    for (const p of seed?.proofs || []) state.fixProofs[p.id] = { ...p };
    for (const [reportId, clientId] of seed?.verifiers || []) {
      state.verificationsByReport[reportId] = [...(state.verificationsByReport[reportId] || []), clientId];
    }
    localHarness.setDbState(state);
  }

  it('strips dev cookies, demo records, and sample image paths when production offload is active', () => {
    const devToken = signDeviceCookieToken({
      deviceId: 'dev-sample-1234',
      username: 'DevTesterAlias',
      lockedAt: '2026-04-01T00:00:00.000Z',
      env: 'demo',
      iat: Date.now(),
    });
    const prodToken = signDeviceCookieToken({
      deviceId: 'dev-sample-5678',
      username: 'RealCitizen',
      lockedAt: '2026-04-01T00:00:00.000Z',
      env: 'production',
      iat: Date.now(),
    });

    process.env.OFFLOAD_DUMMY_DATA = 'true';
    expect(verifyDeviceCookieToken(devToken)).toBeNull();
    expect(verifyDeviceCookieToken(prodToken)?.username).toBe('RealCitizen');
    expect(sanitizeSafeImageUrl('/images/ph_road_pothole_1793237331296.jpg')).toBe('');

    const snapshot = upgradeDatabaseSnapshot({
      schemaVersion: DB_SCHEMA_VERSION,
      reports: {
        '7K4M9P': makeReportRecord({ id: '7K4M9P', isDemo: true }),
        '8M3K2P': makeReportRecord({ id: '8M3K2P', isDemo: false }),
      },
      fixProofs: {
        'proof-dev-1': {
          id: 'proof-dev-1',
          schemaVersion: DB_SCHEMA_VERSION,
          reportId: '7K4M9P',
          imageUrl: 'data:image/jpeg;base64,DEVPROOF',
          submittedAt: '2026-04-01T11:00:00.000Z',
          contributorAlias: 'DevTester',
          isDemo: true,
        },
        'proof-real-1': {
          id: 'proof-real-1',
          schemaVersion: DB_SCHEMA_VERSION,
          reportId: '8M3K2P',
          imageUrl: 'data:image/jpeg;base64,REALPROOF',
          submittedAt: '2026-04-01T11:00:00.000Z',
          contributorAlias: 'RealCitizen',
          isDemo: false,
        },
      },
      verificationsByReport: { '7K4M9P': ['dev-a'], '8M3K2P': ['dev-real'] },
      fixVotesByReport: { '7K4M9P': ['dev-a'] },
    });

    expect(Object.keys(snapshot.reports)).toEqual(['8M3K2P']);
    expect(Object.keys(snapshot.fixProofs)).toEqual(['proof-real-1']);
    expect(snapshot.verificationsByReport['7K4M9P']).toBeUndefined();
  });

  it.each(['local', 'supabase'] as StoreBackend[])(
    '[%s] enforces mass-assignment stripping, prod demo rejection, fix quorum, and JWK device lock',
    async (backend) => {
      setupBackend(backend, {
        reports: [makeReportRecord({ id: '9C5D8E', verificationsCount: 1, fixVotesCount: 0, fixPhotosCount: 0 })],
      });
      const insertFn = backend === 'local' ? insertServerReport : insertSupabaseReport;
      const fixFn = backend === 'local' ? recordServerFix : recordSupabaseFix;
      const toggleFn = backend === 'local' ? toggleServerVerification : toggleSupabaseVerification;
      const resolveDevice =
        backend === 'local' ? resolveOrRegisterServerDeviceIdentity : resolveOrRegisterSupabaseDeviceIdentity;

      const valid = await insertFn(
        {
          id: '9A4B7C',
          description: 'Deep pothole near Katipunan overpass',
          category: 'roads_potholes',
          primaryAgency: 'DPWH',
          location: { street: 'Katipunan Ave', barangay: 'Loyola Heights', city: 'Quezon City', province: 'Metro Manila' },
          imageUrl: 'data:image/jpeg;base64,VALID',
          verificationsCount: 999,
          status: 'resolved',
          anonymousAlias: 'SpoofedAlias',
        },
        { deviceId: 'dev-author-1', lockedUsername: 'LockedCitizen' }
      );
      expect(valid.ok).toBe(true);
      if (valid.ok) {
        expect(valid.report.anonymousAlias).toBe('LockedCitizen');
        expect(valid.report.verificationsCount).toBe(1);
        expect(valid.report.status).toBe('reported');
      }

      await fixFn({
        reportId: '9C5D8E',
        clientId: 'dev-voter-1',
        hasPhoto: true,
        photoDataUrl: 'data:image/webp;base64,PROOFZERO',
        proofId: 'proof-zero-1',
        fixLocation: { coordinates: { lat: 14.6091, lng: 120.9903 }, source: 'exif' },
        photoMeta: {
          exifGps: { lat: 14.6091, lng: 120.9903 },
          capturedAt: new Date().toISOString(),
        },
      });
      const photoFix = await fixFn({
        reportId: '9C5D8E',
        clientId: 'dev-fixer-2',
        hasPhoto: true,
        photoDataUrl: 'data:image/webp;base64,PROOFONE',
        lockedUsername: 'VerifiedFixer',
        proofId: 'proof-first-1',
        fixLocation: { coordinates: { lat: 14.6091, lng: 120.9903 }, source: 'exif' },
        photoMeta: {
          exifGps: { lat: 14.6091, lng: 120.9903 },
          capturedAt: new Date().toISOString(),
        },
      });
      expect(photoFix?.report.status).toBe('resolved');

      // Quorum lock stops verification changes on resolved report
      const lockedVerify = await toggleFn({ reportId: '9C5D8E', clientId: 'dev-voter-2', verified: true });
      expect(lockedVerify?.verificationsCount).toBe(1);

      // JWK device lock & mismatch guard
      const jwkA: JsonWebKey = { kty: 'EC', crv: 'P-256', x: 'keyA_x', y: 'keyA_y' };
      const jwkB: JsonWebKey = { kty: 'EC', crv: 'P-256', x: 'keyB_x', y: 'keyB_y' };
      const reg = await resolveDevice({
        deviceId: 'dev-crypto-1',
        publicKeyJwk: jwkA,
        cryptographicallyVerified: true,
        candidateUsername: 'FirstHandle',
      });
      expect(reg.ok && reg.identity.username).toBe('FirstHandle');
      expect(
        await resolveDevice({ deviceId: 'dev-crypto-1', publicKeyJwk: jwkB, cryptographicallyVerified: true })
      ).toEqual({ ok: false, status: 403, error: 'Device public key mismatch.' });

      // Production demo payload rejection
      process.env.OFFLOAD_DUMMY_DATA = 'true';
      const demoRejected = await insertFn({
        id: '7K4M9P',
        description: 'Demo seed payload',
        category: 'roads_potholes',
        primaryAgency: 'DPWH',
        location: { street: 'Commonwealth Ave', barangay: 'Commonwealth', city: 'Quezon City', province: 'Metro Manila' },
        imageUrl: '/images/ph_road_pothole_1793237331296.jpg',
      });
      expect(demoRejected).toEqual({
        ok: false,
        status: 400,
        error: 'Demo report payloads are not accepted in production.',
      });
    }
  );
});
