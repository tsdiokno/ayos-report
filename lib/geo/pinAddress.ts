/**
 * The one way to turn coordinates into an address: PSGC polygons decide the barangay, city,
 * province and region, and one Nominatim call supplies the street, landmark and road class.
 *
 * Two callers need exactly this composition — the pin picker (`components/LocationMapPicker.tsx`)
 * and the report form's automatic acquisition (EXIF GPS or the device fix, which arrive as bare
 * coordinates) — so it lives here instead of being re-assembled inline. Neither half can block the
 * other: they run in parallel, and both take the caller's abort signal so a closed modal or a new
 * photo cancels the work instead of leaving a request running.
 *
 * Precedence is `mergeGeocodedAddress`'s, never this module's: a name from the citizen and the
 * official PSGC unit win, and an unresolved layer stays blank.
 */
import { mergeGeocodedAddress, resolveAdminBoundary } from '@/lib/geo/adminBoundary';
import { reverseGeocodePinWithProxy, type GeocodedAddress } from '@/lib/photoMetadata';

export async function resolvePinAddress(
  coordinates: { lat: number; lng: number },
  callerSignal?: AbortSignal
): Promise<GeocodedAddress> {
  const [osm, admin] = await Promise.all([
    reverseGeocodePinWithProxy(coordinates.lat, coordinates.lng, callerSignal),
    resolveAdminBoundary(coordinates.lat, coordinates.lng, callerSignal),
  ]);
  return mergeGeocodedAddress({ osm, admin });
}