import { describe, expect, it } from 'vitest';
import {
  CANONICAL_ID_REGEX,
  generateCandidateCanonicalId,
  generateUniqueCanonicalId,
  isCanonicalReportId,
  normalizeReportIdInput,
} from '@/lib/reportId';
import {
  getServerReportById,
  insertServerReport,
  toggleServerVerification,
} from '@/lib/db/serverStore';
import {
  installReadOnlyServerStore,
  makeEmptyDbState,
  makeReportRecord,
} from './helpers/testFactories';

describe('canonical entry ID invariants & collision guard', () => {
  const storeHarness = installReadOnlyServerStore();

  it('generates valid Crockford Base32 IDs, normalizes inputs, and rejects legacy formats', () => {
    for (let i = 0; i < 40; i++) {
      const id = generateCandidateCanonicalId();
      expect(id).toHaveLength(6);
      expect(CANONICAL_ID_REGEX.test(id)).toBe(true);
      expect(/[ILOU]/.test(id)).toBe(false);
    }

    expect(normalizeReportIdInput('#7k4-m9p')).toBe('7K4M9P');
    expect(normalizeReportIdInput('7K4MoP')).toBe('7K4M0P');
    expect(normalizeReportIdInput('PH-2026-9812')).toBeNull();
    expect(normalizeReportIdInput('rep-001')).toBeNull();
    expect(normalizeReportIdInput('AY-7K4M9P')).toBeNull();
    expect(normalizeReportIdInput('123456')).toBeNull();

    const taken = new Set(['7K4M9P']);
    let checks = 0;
    const allocated = generateUniqueCanonicalId((c) => (++checks <= 2 ? true : taken.has(c)));
    expect(checks).toBe(3);
    expect(isCanonicalReportId(allocated)).toBe(true);
  });

  it('prevents ID collisions on insertServerReport and rejects legacy lookup aliases', async () => {
    storeHarness.setDbState(makeEmptyDbState());
    const payload = {
      id: '8M3K2P',
      description: 'Broken culvert cover near intersection',
      category: 'roads_potholes',
      primaryAgency: 'DPWH',
      location: {
        street: 'Commonwealth Ave',
        barangay: 'Batasan Hills',
        city: 'Quezon City',
        province: 'Metro Manila',
        coordinates: { lat: 14.682, lng: 121.09 },
      },
      imageUrl: 'data:image/jpeg;base64,AAA111',
      anonymousAlias: 'TesterOne',
    };

    const first = await insertServerReport(payload, { deviceId: 'dev-1', accountId: 'acct-tester-one' });
    const second = await insertServerReport(payload, { deviceId: 'dev-2', accountId: 'acct-tester-two' });
    expect(first.ok && first.report.id).toBe('8M3K2P');
    expect(second.ok && isCanonicalReportId(second.report.id)).toBe(true);
    if (second.ok) expect(second.report.id).not.toBe('8M3K2P');

    expect((await getServerReportById('#8m3k2p'))?.report.id).toBe('8M3K2P');
    expect(await getServerReportById('rep-001')).toBeNull();
  });

  it('locks verification toggling once resolution quorum is reached', async () => {
    storeHarness.setDbState(
      makeEmptyDbState({
        reports: {
          '2J5Q9Y': makeReportRecord({
            id: '2J5Q9Y',
            verificationsCount: 670,
            fixPhotosCount: 2,
            status: 'resolved',
          }),
        },
      })
    );

    const result = await toggleServerVerification({
      reportId: '2J5Q9Y',
      clientId: 'dev-citizen-99',
      verified: true,
    });
    expect(result?.verificationsCount).toBe(670);
    expect(storeHarness.getDbState()?.verificationsByReport['2J5Q9Y']).toBeUndefined();
  });
});
