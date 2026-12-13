import { describe, expect, it } from 'vitest';
import { makeReportRecord } from './helpers/testFactories';
import {
  DISPATCH_DEFAULT_RECIPIENTS,
  resolveDispatchRecipient,
} from '@/lib/reportDispatch/recipients';
import { buildAgencyDispatchEmail } from '@/lib/reportDispatch/template';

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
});
