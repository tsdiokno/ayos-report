import { AGENCIES, CATEGORY_LABELS } from './agencies';
import type { AgencyId, IssueCategory, ReportSeverity, UrbanReport } from './types';

export interface SimpleLocationInput {
  street?: string;
  barangay?: string;
  city?: string;
  province?: string;
  landmark?: string;
}

export interface DisplayTitleInput {
  category?: IssueCategory | string;
  location?: SimpleLocationInput | UrbanReport['location'];
  primaryAgency?: AgencyId | string;
  severity?: ReportSeverity | string;
  isLikelyFixed?: boolean;
  includeLandmark?: boolean;
  includeAgency?: boolean;
  includeSeverityPrefix?: boolean;
  includeStatusSuffix?: boolean;
}

const LEADING_PROXIMITY_REGEX =
  /^(near(?:\s*:|\s+to)?|beside|across(?:\s+from)?|in\s+front\s+of|front\s+of|along|behind|opposite|corner(?:\s+of)?)\s+/i;

/**
 * Formats a landmark string with a `"Near "` prefix only when it does not already
 * start with `"Near"` or a spatial preposition (preventing `"Near Near [Place]"`).
 */
export function formatLandmarkProximity(
  landmark?: string,
  options?: { lowercasePrefix?: boolean; colon?: boolean }
): string {
  const trimmed = landmark?.trim();
  if (!trimmed) return '';
  if (LEADING_PROXIMITY_REGEX.test(trimmed)) {
    if (options?.lowercasePrefix) {
      return trimmed.charAt(0).toLowerCase() + trimmed.slice(1);
    }
    return trimmed;
  }
  const prefix = options?.lowercasePrefix ? 'near' : options?.colon ? 'Near:' : 'Near';
  return `${prefix} ${trimmed}`;
}

/**
 * Prepends `"Near "` to a fallback place name only when it does not already start with `"Near "`.
 */
export function formatNearPlaceFallback(place?: string): string {
  const trimmed = place?.trim();
  if (!trimmed) return '';
  return /^near\b/i.test(trimmed) ? trimmed : `Near ${trimmed}`;
}

/**
 * Produces the canonical simple location readout (`"Barangay, City"` with clean fallbacks)
 * used in report cards, activity entries, and derived display titles.
 */
export function formatSimpleLocationReadout(location?: SimpleLocationInput): string {
  if (!location) return 'Unknown location';
  const brgy = location.barangay?.trim();
  const city = location.city?.trim();
  if (brgy && city) return `${brgy}, ${city}`;
  if (city) return city;
  if (brgy) return brgy;
  if (location.street?.trim()) return location.street.trim();
  if (location.province?.trim()) return location.province.trim();
  return 'Unknown location';
}

/**
 * Produces the full location readout (`Street, Brgy. Barangay, City, Province`) with deduplication
 * for report card titles.
 */
export function formatFullLocationReadout(location?: SimpleLocationInput): string {
  if (!location) return 'Unknown location';
  const street = location.street?.trim();
  const barangay = location.barangay?.trim();
  const city = location.city?.trim();
  const province = location.province?.trim();

  const parts: string[] = [];
  const seen = new Set<string>();

  const pushPart = (val?: string) => {
    if (!val) return;
    const trimmed = val.trim();
    if (!trimmed) return;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    parts.push(trimmed);
  };

  pushPart(street);

  if (barangay && !street?.toLowerCase().includes(barangay.toLowerCase())) {
    const brgyFormatted = /^brgy\.?\s/i.test(barangay) ? barangay : `Brgy. ${barangay}`;
    if (!seen.has(brgyFormatted.toLowerCase())) {
      seen.add(barangay.toLowerCase());
      seen.add(brgyFormatted.toLowerCase());
      parts.push(brgyFormatted);
    }
  }

  pushPart(city);

  if (province && province.toLowerCase() !== city?.toLowerCase()) {
    pushPart(province);
  }

  return parts.length > 0 ? parts.join(', ') : 'Unknown location';
}

/**
 * Derives a human-readable display title dynamically from any attributes related to an entry.
 * Defaults to `[Issue category] at [simple Location readout]` so report headings remain independent
 * of the immutable canonical entry `id`.
 */
export function deriveReportDisplayTitle(input: DisplayTitleInput): string {
  const categoryLabel =
    (input.category && CATEGORY_LABELS[input.category as IssueCategory]?.label) || 'Civic Issue';
  const locationReadout = formatSimpleLocationReadout(input.location);
  const landmark = input.includeLandmark ? input.location?.landmark?.trim() : undefined;
  const formattedLandmark = landmark
    ? formatLandmarkProximity(landmark, { lowercasePrefix: true })
    : '';
  const baseTitle = formattedLandmark
    ? `${categoryLabel} at ${locationReadout} (${formattedLandmark})`
    : `${categoryLabel} at ${locationReadout}`;

  const parts: string[] = [];
  if (input.includeSeverityPrefix && input.severity === 'critical') {
    parts.push('Dangerous:');
  }
  parts.push(baseTitle);

  if (input.includeAgency && input.primaryAgency) {
    const agencyCode = AGENCIES[input.primaryAgency as AgencyId]?.code || input.primaryAgency;
    parts.push(`· ${agencyCode}`);
  }
  if (input.includeStatusSuffix && input.isLikelyFixed) {
    parts.push('(Resolved)');
  }

  return parts.join(' ');
}

/**
 * Generates the standardized report display title: `[Issue category] at [simple Location readout]`.
 */
export function formatReportTitle(
  category: IssueCategory | string | undefined,
  location?: SimpleLocationInput | UrbanReport['location']
): string {
  return deriveReportDisplayTitle({ category, location });
}

/**
 * Formats an ISO timestamp as `Mmm d, yyyy` (UTC) for report card and detail subtitles.
 */
export function formatReportDate(isoString: string): string {
  try {
    const d = new Date(isoString);
    if (isNaN(d.getTime())) return 'Recent';
    const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    return `${months[d.getUTCMonth()]} ${d.getUTCDate()}, ${d.getUTCFullYear()}`;
  } catch {
    return 'Recent';
  }
}
