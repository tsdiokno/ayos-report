import { IssueCategory, UrbanReport } from './types';
import {
  extractExifGps,
  GeocodedAddress,
  getCoordinatesForReport,
  getDistanceKm,
  PhotoMetadataStatus,
  reverseGeocodeWithOSM,
} from './photoMetadata';
import { isWithinPhilippines } from './phBounds';
import { extractTokens } from './similarity';

export interface FixPhotoGeoInference {
  hasGps: boolean;
  metadataStatus: PhotoMetadataStatus;
  coordinates?: { lat: number; lng: number };
  address?: GeocodedAddress;
}

export interface FixLikelihoodAssessment {
  likelihoodPercent: number;
  level: 'high' | 'moderate' | 'low';
  label: string;
  locationSummary: string;
  reasons: string[];
}

const REPAIR_TERMS = new Set([
  'fixed',
  'fix',
  'repaired',
  'repair',
  'patched',
  'patch',
  'paved',
  'repaved',
  'asphalt',
  'cemented',
  'concrete',
  'cleared',
  'clean',
  'cleaned',
  'removed',
  'replaced',
  'restored',
  'lit',
  'working',
  'resolved',
  'done',
  'solved',
  'okay',
  'ok',
  'naayos',
  'ayos',
  'tapal',
  'tinapalan',
  'linis',
  'nilinis',
  'ginawa',
  'tapos',
  'gumagana',
  'tinanggal',
  'pinalitan',
]);

const CATEGORY_CORE_TOKENS: Record<IssueCategory, string[]> = {
  roads_potholes: ['pothole', 'road', 'crack', 'hole', 'asphalt', 'lane', 'street'],
  spaghetti_wires: ['wire', 'dangling', 'pole', 'cable', 'power', 'fiber'],
  flooding_drainage: ['flood', 'drain', 'water', 'clogged', 'gutter', 'culvert'],
  garbage_sanitation: ['garbage', 'trash', 'dump', 'waste', 'smell', 'pile'],
  streetlights_power: ['light', 'dark', 'broken', 'power', 'lamp', 'bulb', 'pole'],
  public_transit: ['bus', 'train', 'mrt', 'lrt', 'station', 'escalator', 'elevator'],
  water_leaks: ['water', 'pipe', 'leak', 'burst', 'valve', 'trench'],
  sidewalk_hazards: ['sidewalk', 'obstruction', 'manhole', 'cover', 'walkway', 'slab'],
  illegal_parking_obstruction: ['parked', 'car', 'truck', 'obstruction', 'lane', 'vehicle', 'towed'],
  encroachment_easement: ['encroachment', 'sidewalk', 'easement', 'stall', 'structure', 'cleared'],
  traffic_signals_signs: ['signal', 'light', 'stoplight', 'signage', 'crosswalk', 'painted'],
  bridges_structures: ['bridge', 'footbridge', 'overpass', 'railing', 'wall', 'shed'],
  fallen_trees_vegetation: ['tree', 'branch', 'branches', 'trimmed', 'cut', 'vegetation'],
  environmental_pollution: ['pollution', 'river', 'creek', 'drain', 'smoke', 'spill', 'cleaned'],
};

function formatDistanceLabel(distanceKm: number): string {
  if (distanceKm < 1) {
    return `${Math.max(5, Math.round(distanceKm * 1000))}m`;
  }
  return `${distanceKm.toFixed(1)} km`;
}

/**
 * Runs photo geotagging inference on a fix proof image file using EXIF GPS + OSM reverse geocoding,
 * flagging missing or out-of-Philippines metadata.
 */
export async function inferFixPhotoLocation(file: File): Promise<FixPhotoGeoInference> {
  try {
    const gps = await extractExifGps(file);
    if (!gps || !Number.isFinite(gps.lat) || !Number.isFinite(gps.lng)) {
      return { hasGps: false, metadataStatus: 'missing_metadata' };
    }
    const address = await reverseGeocodeWithOSM(gps.lat, gps.lng);
    const inPh =
      isWithinPhilippines(gps.lat, gps.lng) && address.isInPhilippines !== false;
    return {
      hasGps: true,
      metadataStatus: inPh ? 'valid_ph' : 'outside_ph',
      coordinates: gps,
      address,
    };
  } catch {
    return { hasGps: false, metadataStatus: 'missing_metadata' };
  }
}

/**
 * Deterministically estimates the likelihood (0-100%) that a submitted fix confirmation
 * matches the subject report based on geotagged photo proximity, inferred address overlap,
 * and note keyword alignment.
 */
export function assessFixSubjectMatch(params: {
  report: UrbanReport;
  hasPhoto: boolean;
  geoInference: FixPhotoGeoInference | null;
  notes: string;
}): FixLikelihoodAssessment {
  const { report, hasPhoto, geoInference, notes } = params;
  const reasons: string[] = [];

  // Baseline when nothing entered yet
  if (!hasPhoto && !notes.trim()) {
    return {
      likelihoodPercent: 45,
      level: 'moderate',
      label: 'Unverified Word of Mouth',
      locationSummary: 'No photo or note added yet',
      reasons: ['Add a photo or short note to improve match confidence.'],
    };
  }

  let score = 20;
  let locationSummary = hasPhoto ? 'No GPS tag found in photo' : 'Location not verified via photo';

  // 1. Geotag proximity check
  if (hasPhoto && geoInference?.hasGps && geoInference.coordinates) {
    const reportCoords = getCoordinatesForReport(report);
    const distanceKm = getDistanceKm(
      geoInference.coordinates.lat,
      geoInference.coordinates.lng,
      reportCoords.lat,
      reportCoords.lng
    );
    const distText = formatDistanceLabel(distanceKm);
    const detectedPlace = geoInference.address?.city || 'detected spot';

    if (distanceKm <= 0.15) {
      score += 55;
      locationSummary = `Photo GPS is ${distText} from subject (${detectedPlace})`;
      reasons.push('Same spot verified via photo GPS');
    } else if (distanceKm <= 0.5) {
      score += 45;
      locationSummary = `Photo GPS is ${distText} from subject (${detectedPlace})`;
      reasons.push('Same block verified via photo GPS');
    } else if (distanceKm <= 2.0) {
      score += 30;
      locationSummary = `Photo GPS is ${distText} from subject (${detectedPlace})`;
      reasons.push('Nearby neighborhood match via photo GPS');
    } else if (distanceKm <= 8.0) {
      score += 12;
      locationSummary = `Photo GPS is ${distText} away (${detectedPlace})`;
      reasons.push('Same city area, check exact street');
    } else {
      score -= 18;
      locationSummary = `Photo GPS is ${distText} away (${detectedPlace})`;
      reasons.push('Photo GPS appears far from reported location');
    }

    // Inferred address overlap bonus
    if (geoInference.address) {
      const reportCity = report.location.city.toLowerCase();
      const inferredCity = geoInference.address.city.toLowerCase();
      if (reportCity && inferredCity && (reportCity.includes(inferredCity) || inferredCity.includes(reportCity))) {
        score += 10;
      }

      const reportStreet = report.location.street.toLowerCase();
      const inferredStreet = geoInference.address.street.toLowerCase();
      const reportBrgy = report.location.barangay.toLowerCase();
      const inferredBrgy = geoInference.address.barangay.toLowerCase();

      const streetMatch =
        reportStreet.length >= 4 &&
        inferredStreet.length >= 4 &&
        (reportStreet.includes(inferredStreet) || inferredStreet.includes(reportStreet));
      const brgyMatch =
        reportBrgy.length >= 3 &&
        inferredBrgy.length >= 3 &&
        (reportBrgy.includes(inferredBrgy) || inferredBrgy.includes(reportBrgy));

      if (streetMatch || brgyMatch) {
        score += 12;
        reasons.push('Inferred street/barangay matches report');
      }
    }
  } else if (hasPhoto) {
    // Web / compressed upload with stripped EXIF GPS
    score += 28;
    reasons.push('Photo attached (metadata stripped)');
  }

  // 2. Deterministic note alignment with subject issue + repair terms
  const trimmedNote = notes.trim();
  if (trimmedNote.length > 0) {
    const noteTokens = extractTokens(trimmedNote);
    const subjectTokens = extractTokens(
      `${report.displayTitle} ${report.location.street} ${report.location.barangay} ${report.location.city}`
    );
    const categoryTokens = CATEGORY_CORE_TOKENS[report.category] || [];

    const subjectOverlap = noteTokens.filter((t) => subjectTokens.includes(t));
    const categoryOverlap = noteTokens.filter((t) => categoryTokens.includes(t));
    const hasRepairWord = noteTokens.some((t) => REPAIR_TERMS.has(t));

    if (subjectOverlap.length > 0) {
      score += Math.min(24, subjectOverlap.length * 10);
      reasons.push(`Mentions "${subjectOverlap.slice(0, 2).join(', ')}"`);
    } else if (categoryOverlap.length > 0) {
      score += 14;
      reasons.push('Matches issue type');
    }

    if (hasRepairWord) {
      score += 14;
    } else if (trimmedNote.length >= 8) {
      score += 6;
    }
  }

  const likelihoodPercent = Math.max(10, Math.min(98, Math.round(score)));
  const level: FixLikelihoodAssessment['level'] =
    likelihoodPercent >= 70 ? 'high' : likelihoodPercent >= 45 ? 'moderate' : 'low';
  const label =
    level === 'high'
      ? 'High Subject Match'
      : level === 'moderate'
      ? 'Moderate Match'
      : 'Low Match';

  return {
    likelihoodPercent,
    level,
    label,
    locationSummary,
    reasons: reasons.slice(0, 2),
  };
}
