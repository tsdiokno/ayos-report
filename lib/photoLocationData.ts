import { IS_DUMMY_MODE_ENABLED } from './demoConfig';

export type PhotoMetadataStatus = 'valid_ph' | 'outside_ph' | 'missing_metadata';

/** Where the photo came from: a live capture ("Take Photo") or a gallery/file pick. */
export type PhotoCaptureSource = 'camera' | 'upload';

export interface PhotoLocationMetadata {
  success: boolean;
  source:
    | 'exif_gps'
    | 'exif_outside_ph'
    | 'preset_metadata'
    | 'device_fallback'
    | 'no_metadata'
    | 'default_fallback';
  metadataStatus?: PhotoMetadataStatus;
  street: string;
  barangay: string;
  city: string;
  regionId: string;
  province: string;
  landmark?: string;
  coordinates?: { lat: number; lng: number };
  exifCoordinates?: { lat: number; lng: number };
  /**
   * Horizontal accuracy radius in metres. Only the device fix reports one; an EXIF GPS block
   * carries no such claim, so the field stays absent there instead of being invented.
   */
  accuracyMeters?: number;
  detailsText: string;
}

// Preset metadata map for instant extraction when users click test samples (stripped in production)
export const PRESET_PHOTO_METADATA: Record<string, PhotoLocationMetadata> = IS_DUMMY_MODE_ENABLED
  ? {
      '/images/ph_road_pothole_1793237331296.jpg': {
        success: true,
        source: 'preset_metadata',
        street: 'Commonwealth Avenue',
        barangay: 'Commonwealth',
        city: 'Quezon City',
        regionId: 'NCR',
        province: 'Metro Manila',
        landmark: 'Near Batasan Pambansa approach',
        coordinates: { lat: 14.6974, lng: 121.0841 },
        detailsText: 'Extracted from image metadata: Commonwealth Ave, QC (14.6974° N, 121.0841° E)',
      },
      '/images/ph_spaghetti_wires_1793237330975.jpg': {
        success: true,
        source: 'preset_metadata',
        street: 'Taft Avenue corner Pedro Gil',
        barangay: 'Ermita',
        city: 'City of Manila',
        regionId: 'NCR',
        province: 'Metro Manila',
        landmark: 'Beside LRT-1 Pedro Gil Station',
        coordinates: { lat: 14.5772, lng: 120.9886 },
        detailsText: 'Extracted from image metadata: Ermita, Manila (14.5772° N, 120.9886° E)',
      },
      '/images/ph_flooded_street_1793237331597.jpg': {
        success: true,
        source: 'preset_metadata',
        street: 'Taft Avenue',
        barangay: 'Malate',
        city: 'City of Manila',
        regionId: 'NCR',
        province: 'Metro Manila',
        landmark: 'Front of PGH / UN Avenue corridor',
        coordinates: { lat: 14.5647, lng: 120.9932 },
        detailsText: 'Extracted from image metadata: Taft Ave, Malate, Manila (14.5647° N, 120.9932° E)',
      },
    }
  : {};

interface PresetPhotoTriage {
  category: 'roads_potholes' | 'spaghetti_wires' | 'flooding_drainage';
  description: string;
  visualEnvironment:
    | 'narrow_alley_eskinita'
    | 'residential_side_street'
    | 'major_highway_arterial'
    | 'transit_station_facility'
    | 'unknown';
  visualContextEvidence?: string;
}

export const PRESET_PHOTO_TRIAGE: Record<string, PresetPhotoTriage> = IS_DUMMY_MODE_ENABLED
  ? {
      '/images/ph_road_pothole_1793237331296.jpg': {
        category: 'roads_potholes',
        description: 'Deep asphalt pothole exposing broken road base along inner lane',
        visualEnvironment: 'major_highway_arterial',
        visualContextEvidence: 'Multi-lane asphalt thoroughfare lane',
      },
      '/images/ph_spaghetti_wires_1793237330975.jpg': {
        category: 'spaghetti_wires',
        description: 'Tangled overhead utility and fiber cables sagging above street corner',
        visualEnvironment: 'major_highway_arterial',
        visualContextEvidence: 'Commercial intersection utility span',
      },
      '/images/ph_flooded_street_1793237331597.jpg': {
        category: 'flooding_drainage',
        description: 'Standing murky floodwater submerging street lane and roadside curb',
        visualEnvironment: 'major_highway_arterial',
        visualContextEvidence: 'Wide urban avenue submerged in floodwater',
      },
    }
  : {};

/**
 * Known coordinate anchors for major Philippine cities.
 *
 * The anchors are a *proximity hint only*: they carry no street or barangay. A city-level
 * constant used to be pasted in as the answer whenever reverse geocoding was unavailable or a
 * photo carried EXIF GPS, which labelled every Quezon City report "Brgy. Commonwealth" and every
 * Manila report "Brgy. Ermita". The authoritative answer now comes from PSGC polygons
 * (`lib/geo/adminBoundary.ts`); an unknown location stays unknown.
 */
export const CITY_COORDINATE_ANCHORS = [
  { city: 'Quezon City', regionId: 'NCR', province: 'Metro Manila', lat: 14.6544, lng: 121.0504 },
  { city: 'City of Manila', regionId: 'NCR', province: 'Metro Manila', lat: 14.5995, lng: 120.9842 },
  { city: 'Makati City', regionId: 'NCR', province: 'Metro Manila', lat: 14.5547, lng: 121.0244 },
  { city: 'Pasig City', regionId: 'NCR', province: 'Metro Manila', lat: 14.5869, lng: 121.0614 },
  { city: 'Taguig City', regionId: 'NCR', province: 'Metro Manila', lat: 14.5176, lng: 121.0509 },
  { city: 'Caloocan City', regionId: 'NCR', province: 'Metro Manila', lat: 14.6416, lng: 120.9762 },
  { city: 'Cebu City', regionId: 'REGION_7', province: 'Cebu', lat: 10.3157, lng: 123.8854 },
  { city: 'Davao City', regionId: 'REGION_11', province: 'Davao del Sur', lat: 7.1907, lng: 125.4553 },
  { city: 'Baguio City', regionId: 'CAR', province: 'Benguet', lat: 16.4023, lng: 120.596 },
  { city: 'Iloilo City', regionId: 'REGION_6', province: 'Iloilo', lat: 10.7202, lng: 122.5621 },
];

/**
 * Calculates distance (km) between two coordinates using the Haversine formula
 */
export function getDistanceKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLon / 2) *
      Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}
