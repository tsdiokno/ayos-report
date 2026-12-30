import type { IssueCategory } from '../types';
import type { RoutingContactRecord } from './contactResolver';
import {
  DPWH_FEEDBACK_EMAIL,
  getDefaultRecipients,
  NATIONAL_ROAD_FALLBACK_CATEGORIES,
} from './defaultRecipients';
import { DISPATCH_RECIPIENTS } from './recipients.data';

/**
 * Runtime routing records for the v1 resolver, compiled from the generated LGU city table plus
 * the explicit national-road and national-fallback records. One record shape for every contact;
 * the resolver is the only reader.
 *
 * No utility record is marked `serviceAreaVerified`, so no utility can override an LGU in v1.
 * The national fallback split (DPWH + Contact Center ng Bayan for road/drainage categories, the
 * Contact Center for everything else) is owned by `defaultRecipients.ts`.
 */
export const ROAD_RELATED_CATEGORIES: readonly IssueCategory[] = [
  'roads_potholes',
  'bridges_structures',
  'traffic_signals_signs',
  'sidewalk_hazards',
];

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
    email: DPWH_FEEDBACK_EMAIL,
    officeName: 'Department of Public Works and Highways',
    agencyCode: 'DPWH',
    jurisdictionLabel: 'National roads and bridges',
    status: 'active' as const,
  })
);

const NATIONAL_FALLBACK_RECORDS: RoutingContactRecord[] = NATIONAL_ROAD_FALLBACK_CATEGORIES.map(
  (category) => {
    const defaults = getDefaultRecipients(category);
    return {
      id: `fallback-national-${category}`,
      category,
      jurisdiction: 'national' as const,
      isFallback: true,
      email: defaults.to[0],
      cc: defaults.cc,
      officeName: defaults.officeName,
      agencyCode: defaults.agencyCode,
      jurisdictionLabel: `${defaults.jurisdictionLabel} · Contact Center ng Bayan copied`,
      status: 'active' as const,
    };
  }
);

const WILDCARD_FALLBACK_RECORD: RoutingContactRecord = (() => {
  const defaults = getDefaultRecipients(undefined);
  return {
    id: 'fallback-national-*',
    category: '*',
    jurisdiction: 'national',
    isFallback: true,
    email: defaults.to[0],
    cc: defaults.cc,
    officeName: defaults.officeName,
    agencyCode: defaults.agencyCode,
    jurisdictionLabel: defaults.jurisdictionLabel,
    status: 'active',
  };
})();

export const ROUTING_RECORDS: readonly RoutingContactRecord[] = [
  ...LGU_RECORDS,
  ...NATIONAL_ROAD_RECORDS,
  ...NATIONAL_FALLBACK_RECORDS,
  WILDCARD_FALLBACK_RECORD,
];
