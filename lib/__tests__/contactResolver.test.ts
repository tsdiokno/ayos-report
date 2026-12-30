import { describe, expect, it } from 'vitest';
import {
  DuplicateRoutingMatchError,
  resolveContact,
  validateRoutingRecords,
  type RoutingContactRecord,
  type RoutingQuery,
} from '@/lib/reportDispatch/contactResolver';
import { ROUTING_RECORDS } from '@/lib/reportDispatch/routingRecords';

const RECORDS: readonly RoutingContactRecord[] = ROUTING_RECORDS;

const qc = (
  category: RoutingQuery['category'],
  roadClass?: string,
  roadClassVerified?: boolean
): RoutingQuery => ({
  category,
  location: { city: 'Quezon City', province: 'Metro Manila', regionId: 'NCR' },
  roadClass,
  roadClassVerified,
});

describe('v1 contact resolver', () => {
  it('lets the LGU city contact win for utility, transit, environment and MMDA categories', () => {
    expect(resolveContact(RECORDS, qc('water_leaks'))).toMatchObject({
      recipient: 'helpdesk@quezoncity.gov.ph',
      cc: [],
      rule: 'city_category',
    });
    expect(resolveContact(RECORDS, qc('public_transit'))).toMatchObject({
      recipient: 'ttmd@quezoncity.gov.ph',
      cc: [],
      rule: 'city_category',
    });
    expect(resolveContact(RECORDS, qc('environmental_pollution'))).toMatchObject({
      recipient: 'helpdesk@quezoncity.gov.ph',
      rule: 'city_category',
    });
    expect(resolveContact(RECORDS, qc('garbage_sanitation'))).toMatchObject({
      recipient: 'gsd@quezoncity.gov.ph',
      rule: 'city_category',
    });
  });

  it('does not let primaryAgency override the LGU (resolver has no primaryAgency input)', () => {
    const query = qc('roads_potholes');
    expect(Object.hasOwn(query, 'primaryAgency')).toBe(false);
    expect(resolveContact(RECORDS, query)).toMatchObject({
      recipient: 'engineering@quezoncity.gov.ph',
      cc: [],
      rule: 'city_category',
    });
  });

  it('does not let an inferred national road override the LGU', () => {
    expect(resolveContact(RECORDS, qc('roads_potholes', 'national_highway'))).toMatchObject({
      recipient: 'engineering@quezoncity.gov.ph',
      cc: [],
      rule: 'city_category',
    });
    expect(
      resolveContact(RECORDS, qc('roads_potholes', 'national_highway', false))
    ).toMatchObject({
      recipient: 'engineering@quezoncity.gov.ph',
      rule: 'city_category',
    });
  });

  it('sends a confirmed national road to DPWH with the LGU in Cc', () => {
    expect(
      resolveContact(RECORDS, qc('roads_potholes', 'national_highway', true))
    ).toMatchObject({
      recipient: 'citizens_feedback@dpwh.gov.ph',
      cc: ['engineering@quezoncity.gov.ph'],
      rule: 'national_road_dpwh',
    });
  });

  it('sends a confirmed national road to DPWH even with no LGU, copying Contact Center ng Bayan', () => {
    const banguedHighway: RoutingQuery = {
      category: 'roads_potholes',
      location: { city: 'Bangued', province: 'Abra', regionId: 'CAR' },
      roadClass: 'national_highway',
      roadClassVerified: true,
    };
    expect(resolveContact(RECORDS, banguedHighway)).toMatchObject({
      recipient: 'citizens_feedback@dpwh.gov.ph',
      cc: ['email@contactcenterngbayan.gov.ph'],
      rule: 'national_road_dpwh',
    });
  });

  it('keeps the LGU when the category is not road-owned', () => {
    expect(
      resolveContact(RECORDS, qc('garbage_sanitation', 'national_highway', true))
    ).toMatchObject({
      recipient: 'gsd@quezoncity.gov.ph',
      rule: 'city_category',
    });
  });

  it('applies a utility only when explicitly verified for the service area, with LGU in Cc', () => {
    const unverified: RoutingContactRecord = {
      id: 'maynilad-qc-unverified',
      category: 'water_leaks',
      jurisdiction: 'utility',
      area: 'Quezon City',
      email: 'utility@example.test',
      serviceAreaVerified: false,
      status: 'active',
    };
    expect(resolveContact([...RECORDS, unverified], qc('water_leaks'))).toMatchObject({
      recipient: 'helpdesk@quezoncity.gov.ph',
      rule: 'city_category',
    });

    const verified: RoutingContactRecord = {
      ...unverified,
      id: 'maynilad-qc-verified',
      serviceAreaVerified: true,
    };
    expect(resolveContact([...RECORDS, verified], qc('water_leaks'))).toMatchObject({
      recipient: 'utility@example.test',
      cc: ['helpdesk@quezoncity.gov.ph'],
      rule: 'verified_utility',
    });
  });

  it('uses the national fallback split: Contact Center ng Bayan for local categories, DPWH for road/drainage categories', () => {
    const paranaque: RoutingQuery = {
      category: 'garbage_sanitation',
      location: { city: 'Parañaque', province: 'Metro Manila', regionId: 'NCR' },
    };
    expect(resolveContact(RECORDS, paranaque)).toMatchObject({
      recipient: 'email@contactcenterngbayan.gov.ph',
      cc: ['pcc@malacanang.gov.ph', 'paccrecords@gmail.com'],
      rule: 'national_fallback',
    });

    const banguedFlooding: RoutingQuery = {
      category: 'flooding_drainage',
      location: { city: 'Bangued', province: 'Abra', regionId: 'CAR' },
    };
    expect(resolveContact(RECORDS, banguedFlooding)).toMatchObject({
      recipient: 'citizens_feedback@dpwh.gov.ph',
      cc: ['email@contactcenterngbayan.gov.ph'],
      rule: 'national_fallback',
    });

    const banguedInferredRoad: RoutingQuery = {
      category: 'roads_potholes',
      location: { city: 'Bangued', province: 'Abra', regionId: 'CAR' },
      roadClass: 'national_highway',
    };
    expect(resolveContact(RECORDS, banguedInferredRoad)).toMatchObject({
      recipient: 'citizens_feedback@dpwh.gov.ph',
      cc: ['email@contactcenterngbayan.gov.ph'],
      rule: 'national_fallback',
    });
  });

  it('rejects duplicate matches in validation and fails safe at runtime', () => {
    expect(() => validateRoutingRecords(ROUTING_RECORDS)).not.toThrow();

    const duplicate: RoutingContactRecord = {
      id: 'duplicate-qc-garbage',
      category: 'garbage_sanitation',
      jurisdiction: 'city',
      area: 'City of Quezon',
      email: 'other@quezoncity.gov.ph',
      status: 'active',
    };
    const records = [...RECORDS, duplicate];
    expect(() => validateRoutingRecords(records)).toThrow(DuplicateRoutingMatchError);
    expect(resolveContact(records, qc('garbage_sanitation'))).toMatchObject({
      recipient: null,
      cc: [],
      rule: 'triage',
      reason: 'duplicate_match',
    });
  });

  it('returns recipient, Cc and rule for dispatch persistence', () => {
    const decision = resolveContact(
      RECORDS,
      qc('roads_potholes', 'national_highway', true)
    );
    expect(Object.keys(decision).sort()).toEqual(['cc', 'matchedId', 'recipient', 'rule']);
    expect(decision).toEqual({
      recipient: 'citizens_feedback@dpwh.gov.ph',
      cc: ['engineering@quezoncity.gov.ph'],
      rule: 'national_road_dpwh',
      matchedId: 'dpwh-national-road-roads_potholes',
    });
  });
});

