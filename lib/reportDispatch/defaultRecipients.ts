import type { IssueCategory } from '../types';

/**
 * The one owner of AyosReport's national default recipients.
 *
 * Used only when no LGU/utility email is mapped for a report's location (the
 * `national_fallback` rule in `contactResolver`). Two groups:
 *  - road/drainage/bridge infrastructure → DPWH, with Contact Center ng Bayan copied;
 *  - everything else → Contact Center ng Bayan, with PCC and PACC copied.
 *
 * The addresses, category split and the fallback explanation note live here and nowhere else,
 * so the email template, the mailto link and the routing records cannot drift apart.
 */

export const DPWH_FEEDBACK_EMAIL = 'citizens_feedback@dpwh.gov.ph';
const CONTACT_CENTER_NG_BAYAN_EMAIL = 'email@contactcenterngbayan.gov.ph';
const PCC_EMAIL = 'pcc@malacanang.gov.ph';
const PACCRECORDS_EMAIL = 'paccrecords@gmail.com';

/** Categories routed to DPWH (Contact Center ng Bayan copied) when no LGU contact is mapped. */
export const NATIONAL_ROAD_FALLBACK_CATEGORIES: readonly IssueCategory[] = [
  'roads_potholes',
  'flooding_drainage',
  'traffic_signals_signs',
  'bridges_structures',
  'sidewalk_hazards',
];

/**
 * Shown in the dispatch e-mail (and the citizen's mailto draft) only when the national default
 * fallback is used because no verified LGU e-mail is mapped for the report's location.
 */
export const NATIONAL_FALLBACK_NOTE =
  'Note: AyosReport attempted to route this report directly to the concerned Local Government Unit (LGU), but we currently do not have a verified email address on record for this LGU—either because no public contact email is available online, or because the municipality/city is not yet included in our initial priority rollout (which currently covers the top ~70–75 major cities). We are forwarding this report to your office for proper referral and assistance.';

export interface NationalDefaultRecipients {
  to: string[];
  cc: string[];
  officeName: string;
  jurisdictionLabel: string;
  agencyCode: string;
}

function isNationalRoadFallbackCategory(
  category: IssueCategory | string | null | undefined
): boolean {
  return (NATIONAL_ROAD_FALLBACK_CATEGORIES as readonly string[]).includes(category || '');
}

export function getDefaultRecipients(
  category: IssueCategory | string | null | undefined
): NationalDefaultRecipients {
  if (isNationalRoadFallbackCategory(category)) {
    return {
      to: [DPWH_FEEDBACK_EMAIL],
      cc: [CONTACT_CENTER_NG_BAYAN_EMAIL],
      officeName: 'Department of Public Works and Highways',
      jurisdictionLabel: 'National roads and bridges',
      agencyCode: 'DPWH',
    };
  }
  return {
    to: [CONTACT_CENTER_NG_BAYAN_EMAIL],
    cc: [PCC_EMAIL, PACCRECORDS_EMAIL],
    officeName: 'Contact Center ng Bayan / Office of the President',
    jurisdictionLabel: 'Contact Center ng Bayan · Office of the President',
    agencyCode: 'CCB',
  };
}

export function isContactCenterAddress(email: string): boolean {
  return (email || '').trim().toLowerCase() === CONTACT_CENTER_NG_BAYAN_EMAIL;
}
