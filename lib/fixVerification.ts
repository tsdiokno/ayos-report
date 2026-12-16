import {
  GeocodedAddress,
  PhotoMetadataStatus,
  reverseGeocodeLocalPH,
} from './photoMetadata';
import { isWithinPhilippines } from './phBounds';

export interface FixPhotoGeoInference {
  hasGps: boolean;
  metadataStatus: PhotoMetadataStatus;
  coordinates?: { lat: number; lng: number };
  address?: GeocodedAddress;
}

/**
 * Builds fix-photo geo inference from already-extracted EXIF GPS (pipeline stage 0),
 * so the fix flow never re-reads the original file after compression.
 *
 * This is raw provenance only — it carries no scoring or confidence logic; the server
 * derives the deterministic evidence tier privately.
 */
export async function buildFixGeoInferenceFromGps(gps: {
  lat: number;
  lng: number;
} | null): Promise<FixPhotoGeoInference> {
  if (!gps || !Number.isFinite(gps.lat) || !Number.isFinite(gps.lng)) {
    return { hasGps: false, metadataStatus: 'missing_metadata' };
  }
  const address = await reverseGeocodeLocalPH(gps.lat, gps.lng);
  const inPh = isWithinPhilippines(gps.lat, gps.lng) && address.isInPhilippines !== false;
  return {
    hasGps: true,
    metadataStatus: inPh ? 'valid_ph' : 'outside_ph',
    coordinates: gps,
    address,
  };
}
