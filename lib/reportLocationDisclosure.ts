/**
 * Which location surface the report form shows, and what its summary card may claim.
 *
 * Two states, one decision:
 *
 * - `card`   a location was acquired for the citizen (photo EXIF GPS, or the device fix after a
 *            live capture) and they never opened the map, or they explicitly confirmed a
 *            correction. The map and the street search stay closed. The address on it is resolved
 *            automatically from the acquired coordinates, so opening the drawer is never the way to
 *            find out where the photo was taken.
 * - `drawer` the citizen tapped `Change`, or nothing usable was acquired (gallery pick,
 *            out-of-Philippines EXIF, no metadata at all, a denied device fix). This is where
 *            the interactive map and the street search live.
 * - `hidden` nothing about location is disclosed or asked for until the photo passed
 *            verification; the cascade in `lib/photoLocationSource.ts` runs only then.
 *
 * Presentation only. Whether a pin may be *submitted* is still decided by `requiresExplicitPhPin`
 * and `hasUserPinnedInPh` in `lib/uploadFormHelpers.ts`, so collapsing the drawer can never
 * bypass a gate.
 *
 * Where the pin came from and whether the citizen stands behind it are two different facts, so the
 * decision reads `isCommitted`, never the provenance source. A hand-moved or search-picked pin
 * writes a source (`manual_pin` / `search_pin`) while the drawer is still open, and inferring the
 * card from it dismissed the picker the moment a suggestion was chosen — before the address it
 * jumped to had even settled. Commitment is either programmatic (an EXIF GPS block or a device fix
 * acquired for the photo) or the drawer's explicit `Confirm`; nothing else collapses it, and a live
 * pin therefore renders as a draft the citizen can keep adjusting.
 */
import type { AddressSearchSuggestion } from './geo/addressSearch/addressSearchContract';
import type { GeocodedAddress } from './photoMetadata';
import type { ReportLocationSource } from './types';

export type { ReportLocationSource };

export type LocationDisclosureMode = 'hidden' | 'card' | 'drawer';

/** A search hit handed to the picker: coordinates and a label, never an address. */
export interface ReportLocationSearchTarget {
  lat: number;
  lng: number;
  /** Display only: what the citizen typed or picked. */
  label: string;
  /** Monotonic marker, so picking the same hit twice still moves the map. */
  nonce: number;
}

export function resolveLocationDisclosure(input: {
  isPhotoVerified: boolean;
  /** True once the location was committed: acquired automatically, or confirmed by the citizen. */
  isCommitted: boolean;
  isEditRequested: boolean;
}): LocationDisclosureMode {
  if (!input.isPhotoVerified) return 'hidden';
  if (input.isEditRequested) return 'drawer';
  return input.isCommitted ? 'card' : 'drawer';
}

/** Provenance chip on the card; the only home for these four labels. */
export function describeLocationSource(source: ReportLocationSource | null): string {
  switch (source) {
    case 'exif':
      return 'From photo GPS';
    case 'device_gps':
      return 'From your current location';
    case 'manual_pin':
      return 'Placed on the map';
    case 'search_pin':
      return 'Found by search';
    default:
      return 'No location yet';
  }
}

/**
 * The device fix is the only acquisition that reports an accuracy radius; an EXIF GPS block never
 * does, so the card omits the chip there instead of inventing a precision claim.
 */
export function formatAccuracyLabel(accuracyMeters: number | null | undefined): string | null {
  if (typeof accuracyMeters !== 'number' || !Number.isFinite(accuracyMeters)) return null;
  if (accuracyMeters <= 0) return null;
  return `\u00b1${Math.round(accuracyMeters)} m`;
}

const SUMMARY_SEPARATOR = ' \u00b7 ';

/**
 * The card's two text lines. `primaryLine` names the street, falling back to the barangay or city
 * when the street is unresolved (which is what an OSM outage leaves behind); `secondaryLine` adds
 * administrative context without repeating a word already on the primary line.
 */
export function formatLocationSummaryLines(input: {
  street?: string;
  barangay?: string;
  city?: string;
  province?: string;
}): { primaryLine: string; secondaryLine: string } {
  const street = (input.street || '').trim();
  const barangay = (input.barangay || '').trim();
  const city = (input.city || '').trim();
  const province = (input.province || '').trim();

  const barangayLine = barangay ? `Brgy. ${barangay}` : '';
  const primaryLine = street || barangayLine || city || province;

  const seen = new Set<string>();
  if (primaryLine) seen.add(primaryLine.toLowerCase());
  const secondaryParts: string[] = [];
  for (const candidate of [street ? barangayLine : '', city, province]) {
    const value = candidate.trim();
    if (!value || seen.has(value.toLowerCase())) continue;
    seen.add(value.toLowerCase());
    secondaryParts.push(value);
  }

  return { primaryLine, secondaryLine: secondaryParts.join(SUMMARY_SEPARATOR) };
}

/** The flat view model `components/upload/ReportLocationSection.tsx` renders. */
export interface ReportLocationView {
  mode: LocationDisclosureMode;
  source: ReportLocationSource | null;
  provenanceLabel: string;
  primaryLine: string;
  secondaryLine: string;
  coordinates: { lat: number; lng: number };
  accuracyMeters: number | null;
  isPinInPh: boolean;
  /** True while an acquired fix's address is being resolved for the card. */
  isResolvingAddress: boolean;
  requiresExplicitPin: boolean;
  hasUserPinned: boolean;
  /** False in `manual_pin` mode: there is nothing to go back to, so no Cancel is offered. */
  canCancel: boolean;
  initialAddress: GeocodedAddress | null;
  originalPhotoCoordinates: { lat: number; lng: number };
  searchTarget: ReportLocationSearchTarget | null;
  beginEdit: () => void;
  confirmEdit: () => void;
  cancelEdit: () => void;
  onLocationChange: (
    address: GeocodedAddress & { lat: number; lng: number },
    isUserAction: boolean
  ) => void;
  onSearchPick: (suggestion: AddressSearchSuggestion) => void;
}