import { describe, expect, it } from 'vitest';
import { makeReportRecord } from './helpers/testFactories';
import {
  DISPATCH_DEFAULT_RECIPIENTS,
  resolveDispatchRecipient,
} from '@/lib/reportDispatch/recipients';
import { buildAgencyDispatchEmail } from '@/lib/reportDispatch/template';
import {
  computeEffectiveConfirmationScore,
  selectEligibleFollowUpMilestone,
} from '@/lib/reportDispatch/followupScore';

describe('agency dispatch routing', () => {
  it('uses the national default for an LGU report with no jurisdiction row', () => {
    const target = resolveDispatchRecipient(makeReportRecord({ primaryAgency: 'LGU_BARANGAY' }));

    expect(target.tier).toBe('default');
    expect(target.to).toEqual([...DISPATCH_DEFAULT_RECIPIENTS.to]);
    expect(target.cc).toEqual([...DISPATCH_DEFAULT_RECIPIENTS.cc]);
  });

  it('uses the national agency address for a national-scope report', () => {
    const target = resolveDispatchRecipient(makeReportRecord({ primaryAgency: 'DPWH' }));

    expect(target.tier).toBe('agency');
    expect(target.to).toEqual(['citizens_feedback@dpwh.gov.ph']);
  });

  it('resolves the utility regional office for a utility report', () => {
    const target = resolveDispatchRecipient(makeReportRecord({ primaryAgency: 'MERALCO_COOP' }));

    expect(target.tier).toBe('agency');
    expect(target.to[0]).toMatch(/@/);
  });

  it('builds a body with no author handle and the report links', () => {
    const report = makeReportRecord({ anonymousAlias: 'PrivateHandle123' });
    const target = resolveDispatchRecipient(report);
    const email = buildAgencyDispatchEmail({ report, target, origin: 'https://ayosreport.test' });

    expect(email.subject).toContain('#8M3K2P');
    expect(email.text).not.toContain('PrivateHandle123');
    expect(email.text).toContain('https://ayosreport.test/r/8M3K2P');
    expect(email.text).toContain('google.com/maps');
  });

  it('names the 8888 offices on the default route', () => {
    const report = makeReportRecord({ primaryAgency: 'LGU_BARANGAY' });
    const target = resolveDispatchRecipient(report);
    const email = buildAgencyDispatchEmail({ report, target, origin: 'https://ayosreport.test' });

    expect(email.text).toContain("8888 Citizens' Complaint Hotline");
    expect(email.text).toContain('Contact Center ng Bayan');
  });

  it('builds a follow-up body with no author handle and no attachment claim', () => {
    const report = makeReportRecord({ anonymousAlias: 'PrivateHandle123' });
    const target = resolveDispatchRecipient(report);
    const email = buildAgencyDispatchEmail({
      report,
      target,
      origin: 'https://ayosreport.test',
      followUp: { milestone: 15 },
    });

    expect(email.subject).toContain('Update: 15 neighbors confirmed');
    expect(email.text).not.toContain('PrivateHandle123');
    expect(email.text).toContain('https://ayosreport.test/r/8M3K2P');
    expect(email.text).not.toContain('Attached:');
  });
});

const T0 = '2026-01-01T00:00:00.000Z';
const HOUR = 60 * 60 * 1000;
const at = (offsetMs: number) => new Date(Date.parse(T0) + offsetMs).toISOString();

describe('follow-up effective confirmation score', () => {
  it('damps a same-minute burst to one effective confirmation', () => {
    const votes = Array.from({ length: 50 }, (_, index) => ({
      createdAt: at(24 * HOUR),
      ipPrefixHash: `prefix-${index}`,
    }));

    expect(computeEffectiveConfirmationScore({ votes, reportCreatedAt: T0 })).toBeCloseTo(1, 5);
  });

  it('counts spaced confirmations from distinct networks', () => {
    const votes = Array.from({ length: 5 }, (_, index) => ({
      createdAt: at(24 * HOUR + index * 180_000),
      ipPrefixHash: `prefix-${index}`,
    }));

    expect(computeEffectiveConfirmationScore({ votes, reportCreatedAt: T0 })).toBeCloseTo(5, 5);
  });

  it('caps one network prefix contribution', () => {
    const votes = Array.from({ length: 10 }, (_, index) => ({
      createdAt: at(24 * HOUR + index * 180_000),
      ipPrefixHash: 'same-prefix',
    }));

    expect(computeEffectiveConfirmationScore({ votes, reportCreatedAt: T0 })).toBeCloseTo(2, 5);
  });

  it('returns zero when nobody has confirmed', () => {
    expect(computeEffectiveConfirmationScore({ votes: [], reportCreatedAt: T0 })).toBe(0);
  });
});

describe('follow-up milestone selection', () => {
  it('enforces time floors and never returns a claimed milestone', () => {
    expect(
      selectEligibleFollowUpMilestone({
        score: 5,
        reportCreatedAt: T0,
        nowMs: Date.parse(T0) + 23 * HOUR,
        claimedMilestones: [],
      })
    ).toBeNull();

    expect(
      selectEligibleFollowUpMilestone({
        score: 5,
        reportCreatedAt: T0,
        nowMs: Date.parse(T0) + 24 * HOUR,
        claimedMilestones: [],
      })?.threshold
    ).toBe(5);

    expect(
      selectEligibleFollowUpMilestone({
        score: 20,
        reportCreatedAt: T0,
        nowMs: Date.parse(T0) + 72 * HOUR,
        claimedMilestones: [5],
      })?.threshold
    ).toBe(15);

    expect(
      selectEligibleFollowUpMilestone({
        score: 45,
        reportCreatedAt: T0,
        nowMs: Date.parse(T0) + 7 * 24 * HOUR,
        claimedMilestones: [5, 15],
      })?.threshold
    ).toBe(45);
  });
});
