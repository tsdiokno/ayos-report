import type { IssueCategory } from '../types';
import type { RoutingContactRecord } from './contactResolver';
import { DISPATCH_RECIPIENTS } from './recipients.data';

/**
 * Runtime routing records for the v1 resolver, compiled from the generated LGU city table plus
 * the explicit national-road and 8888 fallback records. One record shape for every contact;
 * the resolver is the only reader.
 *
 * No utility record is marked `serviceAreaVerified`, so no utility can override an LGU in v1.
 * DPWH is Cc'd only for road-related reports (the fallback and national-road records below).
 */
export const ROAD_RELATED_CATEGORIES: readonly IssueCategory[] = [
  'roads_potholes',
  'bridges_structures',
  'traffic_signals_signs',
  'sidewalk_hazards',
];

const FALLBACK_OFFICE = "8888 Citizens' Complaint Hotline / Office of the President";
const FALLBACK_JURISDICTION = "Office of the President · 8888 Citizens' Complaint Hotline";
const DPWH_EMAIL = 'citizens_feedback@dpwh.gov.ph';
const FALLBACK_EMAIL = '8888admin@malacanang.gov.ph';

const LGU_RECORDS: RoutingContactRecord[] = DISPATCH_RECIPIENTS.flatMap((row) =>
  (row.categories || []).map((category) => ({
    id: `${row.cityCode || row.city}-${category}-${row.email}`,
    category,
    jurisdiction: 'city' as const,
    area: row.city,
    areaCode: row.cityCode,
    province: row.province,
    regionId: row.regionId,
    email: row.email,
    officeName: row.officeName || `${row.city || 'City'} Local Government Unit`,
    agencyCode: 'LGU',
    jurisdictionLabel: [row.city, row.province].filter(Boolean).join(', '),
    status: 'active' as const,
  }))
);

const NATIONAL_ROAD_RECORDS: RoutingContactRecord[] = ROAD_RELATED_CATEGORIES.map(
  (category) => ({
    id: `dpwh-national-road-${category}`,
    category,
    jurisdiction: 'national' as const,
    roadClass: 'national_highway',
    email: DPWH_EMAIL,
    officeName: 'Department of Public Works and Highways',
    agencyCode: 'DPWH',
    jurisdictionLabel: 'National roads and bridges',
    status: 'active' as const,
  })
);

const ROAD_FALLBACK_RECORDS: RoutingContactRecord[] = ROAD_RELATED_CATEGORIES.map(
  (category) => ({
    id: `fallback-8888-${category}`,
    category,
    jurisdiction: 'national' as const,
    isFallback: true,
    email: FALLBACK_EMAIL,
    cc: [DPWH_EMAIL],
    officeName: FALLBACK_OFFICE,
    agencyCode: '8888',
    jurisdictionLabel: `${FALLBACK_JURISDICTION} · DPWH (for information)`,
    status: 'active' as const,
  })
);

const WILDCARD_FALLBACK_RECORD: RoutingContactRecord = {
  id: 'fallback-8888-*',
  category: '*',
  jurisdiction: 'national',
  isFallback: true,
  email: FALLBACK_EMAIL,
  cc: [],
  officeName: FALLBACK_OFFICE,
  agencyCode: '8888',
  jurisdictionLabel: FALLBACK_JURISDICTION,
  status: 'active',
};

export const ROUTING_RECORDS: readonly RoutingContactRecord[] = [
  ...LGU_RECORDS,
  ...NATIONAL_ROAD_RECORDS,
  ...ROAD_FALLBACK_RECORDS,
  WILDCARD_FALLBACK_RECORD,
];
