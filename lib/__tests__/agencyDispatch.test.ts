import { describe, expect, it } from 'vitest';
import { makeReportRecord } from './helpers/testFactories';
import {
  resolveDispatchRecipient,
  resolveDispatchTargetFromSaved,
} from '@/lib/reportDispatch/recipients';
import { NATIONAL_FALLBACK_NOTE } from '@/lib/reportDispatch/defaultRecipients';
import { buildMailtoUrl } from '@/lib/reportDispatch/mailto';
import { buildAgencyDispatchEmail } from '@/lib/reportDispatch/template';
import {
  computeEffectiveConfirmationScore,
  selectEligibleFollowUpMilestone,
} from '@/lib/reportDispatch/followupScore';

const UNMAPPED_LOCATION = {
  street: 'Rizal Street',
  barangay: 'Poblacion',
  city: 'Bangued',
  province: 'Abra',
  regionId: 'CAR',
  region: 'CAR',
  coordinates: { lat: 17.5965, lng: 120.6171 },
};

const QUEZON_CITY_LOCATION = {
  street: 'Quezon Avenue',
  barangay: 'Diliman',
  city: 'Quezon City',
  province: 'Metro Manila',
  regionId: 'NCR',
  region: 'NCR',
  coordinates: { lat: 14.676, lng: 121.0437 },
};

describe('agency dispatch routing', () => {
  it('routes an unmapped road/drainage report to DPWH with Contact Center ng Bayan copied', () => {
    const report = makeReportRecord({
      primaryAgency: 'LGU_BARANGAY',
      category: 'roads_potholes',
      location: UNMAPPED_LOCATION,
    });
    const target = resolveDispatchRecipient(report);

    expect(target.tier).toBe('default');
    expect(target.basis).toBe('national_fallback');
    expect(target.isNationalFallback).toBe(true);
    expect(target.to).toEqual(['citizens_feedback@dpwh.gov.ph']);
    expect(target.cc).toEqual(['email@contactcenterngbayan.gov.ph']);
  });

  it('does not let primaryAgency override the LGU when roadClass is only inferred', () => {
    const target = resolveDispatchRecipient(
      makeReportRecord({
        primaryAgency: 'DPWH',
        category: 'roads_potholes',
        location: { ...QUEZON_CITY_LOCATION, roadClass: 'national_highway' },
      })
    );

    expect(target.basis).toBe('city_category');
    expect(target.to).toEqual(['engineering@quezoncity.gov.ph']);
  });

  it('routes a confirmed national road to DPWH and Ccs the LGU', () => {
    const target = resolveDispatchRecipient(
      makeReportRecord({
        primaryAgency: 'DPWH',
        category: 'roads_potholes',
        location: QUEZON_CITY_LOCATION,
      }),
      { roadClass: 'national_highway', roadClassVerified: true }
    );

    expect(target.tier).toBe('agency');
    expect(target.basis).toBe('national_road_dpwh');
    expect(target.to).toEqual(['citizens_feedback@dpwh.gov.ph']);
    expect(target.cc).toEqual(['engineering@quezoncity.gov.ph']);
  });

  it('does not let a utility agency override the LGU before verification', () => {
    const target = resolveDispatchRecipient(
      makeReportRecord({
        primaryAgency: 'MWSS_WATER',
        category: 'water_leaks',
        location: QUEZON_CITY_LOCATION,
      })
    );

    expect(target.basis).toBe('city_category');
    expect(target.to).toEqual(['helpdesk@quezoncity.gov.ph']);
  });

  it('routes a mapped city + category to that LGU contact first', () => {
    const report = makeReportRecord({
      primaryAgency: 'MMDA',
      category: 'garbage_sanitation',
      location: QUEZON_CITY_LOCATION,
    });
    const target = resolveDispatchRecipient(report);

    expect(target.tier).toBe('city');
    expect(target.basis).toBe('city_category');
    expect(target.to).toEqual(['gsd@quezoncity.gov.ph']);
  });

  it('falls through when a city cell is blank for that category', () => {
    const report = makeReportRecord({
      primaryAgency: 'LGU_BARANGAY',
      category: 'garbage_sanitation',
      location: {
        street: 'Dr. A. Santos Avenue',
        barangay: 'San Antonio',
        city: 'Parañaque',
        province: 'Metro Manila',
        regionId: 'NCR',
        region: 'NCR',
      },
    });
    const target = resolveDispatchRecipient(report);

    expect(target.tier).toBe('default');
    expect(target.basis).toBe('national_fallback');
    expect(target.isNationalFallback).toBe(true);
    expect(target.to).toEqual(['email@contactcenterngbayan.gov.ph']);
    expect(target.cc).toEqual(['pcc@malacanang.gov.ph', 'paccrecords@gmail.com']);
  });

  it('reuses the saved recipient, Cc and rule for follow-ups', () => {
    const report = makeReportRecord({
      category: 'roads_potholes',
      location: QUEZON_CITY_LOCATION,
    });
    const target = resolveDispatchTargetFromSaved(report, {
      recipient: 'citizens_feedback@dpwh.gov.ph',
      cc: ['engineering@quezoncity.gov.ph'],
      rule: 'national_road_dpwh',
    });

    expect(target.to).toEqual(['citizens_feedback@dpwh.gov.ph']);
    expect(target.cc).toEqual(['engineering@quezoncity.gov.ph']);
    expect(target.basis).toBe('national_road_dpwh');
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

  it('uses plain resident-submitted copy without automated-system wording', () => {
    const report = makeReportRecord({ anonymousAlias: 'PrivateHandle123' });
    const target = resolveDispatchRecipient(report);
    const email = buildAgencyDispatchEmail({ report, target, origin: 'https://ayosreport.test' });

    expect(email.text).toContain('public civic-reporting platform');
    expect(email.text).toContain('do not need an account or login');
    expect(email.text).not.toContain('automated');
    expect(email.text).not.toContain('mapped');
    expect(email.text).not.toContain('matrix');
  });

  it('explains a category route in plain language', () => {
    const report = makeReportRecord({
      primaryAgency: 'LGU_BARANGAY',
      category: 'garbage_sanitation',
      location: QUEZON_CITY_LOCATION,
    });
    const target = resolveDispatchRecipient(report);
    const email = buildAgencyDispatchEmail({ report, target, origin: 'https://ayosreport.test' });

    expect(email.text).toContain(
      'Why you are receiving this: This Uncollected Trash & Garbage concern was reported in'
    );
    expect(email.text).toContain('gsd@quezoncity.gov.ph');
    expect(email.text).toContain('Quezon City contact that handles this type of issue');
  });

  it('uses the mapped LGU email and omits the fallback note', () => {
    const report = makeReportRecord({
      primaryAgency: 'LGU_BARANGAY',
      category: 'garbage_sanitation',
      location: QUEZON_CITY_LOCATION,
    });
    const target = resolveDispatchRecipient(report);
    const email = buildAgencyDispatchEmail({ report, target, origin: 'https://ayosreport.test' });

    expect(target.basis).toBe('city_category');
    expect(target.to).toEqual(['gsd@quezoncity.gov.ph']);
    expect(target.cc).toEqual([]);
    expect(target.isNationalFallback).toBe(false);
    expect(email.text).not.toContain(NATIONAL_FALLBACK_NOTE);
    expect(email.text).not.toContain('Note: AyosReport attempted to route');
  });

  it('includes the fallback note for an unmapped Group 1 (road/drainage) report', () => {
    const report = makeReportRecord({
      primaryAgency: 'LGU_BARANGAY',
      category: 'roads_potholes',
      location: UNMAPPED_LOCATION,
    });
    const target = resolveDispatchRecipient(report);
    const email = buildAgencyDispatchEmail({ report, target, origin: 'https://ayosreport.test' });

    expect(target.isNationalFallback).toBe(true);
    expect(target.to).toEqual(['citizens_feedback@dpwh.gov.ph']);
    expect(target.cc).toEqual(['email@contactcenterngbayan.gov.ph']);
    expect(email.text).toContain(NATIONAL_FALLBACK_NOTE);
  });

  it('includes the fallback note for an unmapped Group 2 (local/utility) report', () => {
    const report = makeReportRecord({
      primaryAgency: 'LGU_BARANGAY',
      category: 'garbage_sanitation',
      location: UNMAPPED_LOCATION,
    });
    const target = resolveDispatchRecipient(report);
    const email = buildAgencyDispatchEmail({ report, target, origin: 'https://ayosreport.test' });

    expect(target.isNationalFallback).toBe(true);
    expect(target.to).toEqual(['email@contactcenterngbayan.gov.ph']);
    expect(target.cc).toEqual(['pcc@malacanang.gov.ph', 'paccrecords@gmail.com']);
    expect(email.text).toContain(NATIONAL_FALLBACK_NOTE);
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
    expect(email.text).toContain(
      'This is a follow-up update to our earlier report—at least 15 residents have now confirmed'
    );
    expect(email.text).not.toContain('We only send this initial notice once.');
    expect(email.text).not.toContain('PrivateHandle123');
    expect(email.text).toContain('https://ayosreport.test/r/8M3K2P');
    expect(email.text).not.toContain('Attached:');
  });
});

describe('mailto link encoding', () => {
  it('keeps To literal and percent-encodes Cc, subject and body', () => {
    const url = buildMailtoUrl({
      to: 'citizens_feedback@dpwh.gov.ph',
      cc: ['email@contactcenterngbayan.gov.ph'],
      subject: '[CITIZEN GRIEVANCE] #8M3K2P Pothole & hazard',
      body: `Hello,\n\n${NATIONAL_FALLBACK_NOTE}\n\nA & B?`,
    });

    expect(url.startsWith('mailto:citizens_feedback@dpwh.gov.ph?')).toBe(true);
    expect(url).toContain(
      'subject=%5BCITIZEN%20GRIEVANCE%5D%20%238M3K2P%20Pothole%20%26%20hazard'
    );
    expect(url).toContain('cc=email%40contactcenterngbayan.gov.ph');
    expect(url).toContain('body=Hello%2C%0A%0ANote%3A');
    expect(url).toContain('A%20%26%20B%3F');
  });

  it('omits cc when empty and returns an empty link for a blank recipient', () => {
    expect(buildMailtoUrl({ to: '', subject: 's', body: 'b' })).toBe('');
    expect(
      buildMailtoUrl({ to: 'gsd@quezoncity.gov.ph', cc: [], subject: 's', body: 'b' })
    ).toBe('mailto:gsd@quezoncity.gov.ph?subject=s&body=b');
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
