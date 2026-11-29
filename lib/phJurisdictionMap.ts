// Static Philippine geospatial jurisdiction map data (arterial roads, transit corridors, floodways, NCR & utility bounds).

import type { ReverseGeocodeRoadClass } from './types';
import { PH_NCR_CITIES } from './phLocations';

export interface ArterialCorridor {
  id: string;
  name: string;
  authority: 'DPWH' | 'MMDA';
  bufferMeters: number;
  inNcr: boolean;
  isMmdaBusway?: boolean;
  points: ReadonlyArray<readonly [number, number]>;
}

export interface FloodZoneCorridor {
  id: string;
  name: string;
  bufferMeters: number;
  points: ReadonlyArray<readonly [number, number]>;
}

export interface MapJurisdictionResolution {
  inMetroManila: boolean;
  arterialRoad: { name: string; authority: 'DPWH' | 'MMDA'; isMmdaBusway?: boolean } | null;
  roadClass: ReverseGeocodeRoadClass;
  roadType?: string;
  isNationalHighwayFromReverseGeocode: boolean;
  isLocalStreetFromReverseGeocode: boolean;
  inTransitCorridor: boolean;
  transitLineName: string | null;
  floodZoneName: string | null;
  inMeralcoArea: boolean;
  inMwssArea: boolean;
  zoneLabel: string;
}

const EXTRA_NCR_MUNICIPALITIES = [
  'san juan city',
  'san juan',
  'malabon city',
  'malabon',
  'navotas city',
  'navotas',
  'pateros',
];

const NCR_CITIES_SET = new Set<string>([
  ...PH_NCR_CITIES.flatMap((city) => {
    const lower = city.name.toLowerCase();
    const ascii = lower.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    const variants = [lower, ascii];
    const shortLower = lower.replace(/^city of\s+/, '').replace(/\s+city$/, '');
    const shortAscii = ascii.replace(/^city of\s+/, '').replace(/\s+city$/, '');
    if (shortAscii && shortAscii !== 'quezon') {
      variants.push(shortLower, shortAscii);
    }
    return variants;
  }),
  ...EXTRA_NCR_MUNICIPALITIES,
]);

const MERALCO_PROVINCES_AND_CITIES = new Set([
  'antipolo', 'antipolo city', 'rizal', 'bacoor', 'bacoor city', 'dasmarinas', 'dasmariñas',
  'dasmariñas city', 'dasmarinas city', 'cavite', 'calamba', 'calamba city', 'laguna',
  'bulacan', 'batangas', 'quezon',
]);

const MWSS_PROVINCES_AND_CITIES = new Set([
  'antipolo', 'antipolo city', 'rizal', 'bacoor', 'bacoor city', 'cavite', 'bulacan',
]);

export const PH_ARTERIAL_CORRIDORS: readonly ArterialCorridor[] = [
  {
    id: 'edsa',
    name: 'EDSA (C-4)',
    authority: 'DPWH',
    bufferMeters: 95,
    inNcr: true,
    isMmdaBusway: true,
    points: [
      [14.6574, 120.9841], [14.6561, 121.0033], [14.6524, 121.0322], [14.6199, 121.0513],
      [14.5872, 121.0566], [14.5673, 121.0457], [14.5508, 121.0281], [14.5378, 121.0014],
      [14.5351, 120.9822],
    ],
  },
  {
    id: 'c5',
    name: 'C-5 Road',
    authority: 'DPWH',
    bufferMeters: 90,
    inNcr: true,
    points: [
      [14.6526, 121.0746], [14.6345, 121.0747], [14.6029, 121.0785], [14.5841, 121.0762],
      [14.5608, 121.0631], [14.5446, 121.0558], [14.5176, 121.0457], [14.4892, 121.0384],
    ],
  },
  {
    id: 'commonwealth',
    name: 'Commonwealth Avenue',
    authority: 'DPWH',
    bufferMeters: 95,
    inNcr: true,
    points: [
      [14.6542, 121.0499], [14.6685, 121.0642], [14.6851, 121.0758], [14.7009, 121.0875],
      [14.7143, 121.0638],
    ],
  },
  {
    id: 'quezon_ave',
    name: 'Quezon Avenue / España Blvd',
    authority: 'DPWH',
    bufferMeters: 85,
    inNcr: true,
    points: [
      [14.6041, 120.9873], [14.6147, 120.9978], [14.6214, 121.0057], [14.6378, 121.0251],
      [14.6512, 121.0459],
    ],
  },
  {
    id: 'roxas_blvd',
    name: 'Roxas Boulevard',
    authority: 'DPWH',
    bufferMeters: 85,
    inNcr: true,
    points: [
      [14.5933, 120.9718], [14.5776, 120.9794], [14.5594, 120.9871], [14.5378, 120.9901],
      [14.5042, 120.9909],
    ],
  },
  {
    id: 'taft_ave',
    name: 'Taft Avenue',
    authority: 'DPWH',
    bufferMeters: 75,
    inNcr: true,
    points: [
      [14.5944, 120.9808], [14.5818, 120.9845], [14.5681, 120.9912], [14.5542, 120.9971],
      [14.5376, 121.0002],
    ],
  },
  {
    id: 'marcos_hwy',
    name: 'Marcos Highway (Marikina–Infanta)',
    authority: 'DPWH',
    bufferMeters: 85,
    inNcr: true,
    points: [
      [14.6311, 121.0746], [14.6231, 121.0872], [14.6223, 121.1021], [14.6248, 121.1219],
    ],
  },
  {
    id: 'ortigas_ave',
    name: 'Ortigas Avenue',
    authority: 'DPWH',
    bufferMeters: 80,
    inNcr: true,
    points: [
      [14.6022, 121.0321], [14.5906, 121.0574], [14.5881, 121.0764], [14.5887, 121.1128],
    ],
  },
  {
    id: 'shaw_blvd',
    name: 'Shaw Boulevard',
    authority: 'DPWH',
    bufferMeters: 75,
    inNcr: true,
    points: [
      [14.5877, 121.0249], [14.5818, 121.0459], [14.5798, 121.0579], [14.5724, 121.0695],
    ],
  },
  {
    id: 'slex_osmena',
    name: 'Osmeña Highway / SLEX',
    authority: 'DPWH',
    bufferMeters: 95,
    inNcr: true,
    points: [
      [14.5728, 121.0007], [14.5548, 121.0079], [14.5413, 121.0169], [14.5131, 121.0332],
      [14.4819, 121.0445], [14.4173, 121.0456],
    ],
  },
  {
    id: 'macarthur_hwy',
    name: 'MacArthur Highway',
    authority: 'DPWH',
    bufferMeters: 85,
    inNcr: true,
    points: [
      [14.6574, 120.9841], [14.6776, 120.9806], [14.6994, 120.9718], [14.7253, 120.9585],
    ],
  },
  {
    id: 'alabang_zapote',
    name: 'Alabang–Zapote Road',
    authority: 'DPWH',
    bufferMeters: 80,
    inNcr: true,
    points: [
      [14.4651, 120.9648], [14.4488, 120.9846], [14.4337, 121.0124], [14.4178, 121.0432],
    ],
  },
  {
    id: 'cebu_osmena_srp',
    name: 'Osmeña Blvd / Cebu South Coastal Rd',
    authority: 'DPWH',
    bufferMeters: 85,
    inNcr: false,
    points: [
      [10.3182, 123.8902], [10.3081, 123.8938], [10.2932, 123.9019], [10.2704, 123.8806],
    ],
  },
  {
    id: 'davao_macarthur_jp',
    name: 'MacArthur Hwy / J.P. Laurel Ave (Davao)',
    authority: 'DPWH',
    bufferMeters: 85,
    inNcr: false,
    points: [
      [7.0568, 125.5955], [7.0641, 125.6085], [7.0811, 125.6143], [7.0994, 125.6295],
    ],
  },
];

export const PH_TRANSIT_CORRIDORS: ReadonlyArray<{
  name: string;
  bufferMeters: number;
  points: ReadonlyArray<readonly [number, number]>;
}> = [
  {
    name: 'MRT-3 / EDSA Busway',
    bufferMeters: 120,
    points: [
      [14.6524, 121.0322], [14.6199, 121.0513], [14.5872, 121.0566], [14.5545, 121.0342],
      [14.5378, 121.0014],
    ],
  },
  {
    name: 'LRT-1 Line',
    bufferMeters: 120,
    points: [
      [14.6574, 120.9841], [14.6246, 120.9829], [14.6039, 120.9824], [14.5818, 120.9845],
      [14.5542, 120.9971], [14.5376, 121.0002],
    ],
  },
  {
    name: 'LRT-2 Line',
    bufferMeters: 120,
    points: [
      [14.6037, 120.9834], [14.6015, 121.0114], [14.6135, 121.0341], [14.6219, 121.0532],
      [14.6223, 121.0872], [14.6248, 121.1219],
    ],
  },
];

export const NCR_FLOOD_ZONES: readonly FloodZoneCorridor[] = [
  {
    id: 'pasig_river',
    name: 'Pasig River / Estero Pumping Zone',
    bufferMeters: 350,
    points: [
      [14.5955, 120.9648], [14.5944, 120.9896], [14.5872, 121.0079], [14.5681, 121.0348],
      [14.5621, 121.0642],
    ],
  },
  {
    id: 'marikina_manggahan',
    name: 'Marikina River / Manggahan Floodway',
    bufferMeters: 420,
    points: [
      [14.6591, 121.0972], [14.6331, 121.0938], [14.6061, 121.0852], [14.5861, 121.0972],
      [14.5592, 121.1145],
    ],
  },
  {
    id: 'espana_taft_basin',
    name: 'Manila Estero / España–Taft Flood Basin',
    bufferMeters: 380,
    points: [
      [14.6147, 120.9978], [14.6041, 120.9873], [14.5772, 120.9886], [14.5647, 120.9932],
    ],
  },
];

function pointToSegmentDistanceMeters(
  lat: number,
  lng: number,
  a: readonly [number, number],
  b: readonly [number, number]
): number {
  const meanLatRad = (((a[0] + b[0] + lat) / 3) * Math.PI) / 180;
  const metersPerLat = 111_132;
  const metersPerLng = 111_320 * Math.cos(meanLatRad);

  const px = lng * metersPerLng;
  const py = lat * metersPerLat;
  const ax = a[1] * metersPerLng;
  const ay = a[0] * metersPerLat;
  const bx = b[1] * metersPerLng;
  const by = b[0] * metersPerLat;

  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  if (lenSq === 0) return Math.hypot(px - ax, py - ay);

  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lenSq));
  const projX = ax + t * dx;
  const projY = ay + t * dy;
  return Math.hypot(px - projX, py - projY);
}

function minPolylineDistanceMeters(
  lat: number,
  lng: number,
  points: ReadonlyArray<readonly [number, number]>
): number {
  let min = Infinity;
  for (let i = 0; i < points.length - 1; i++) {
    const d = pointToSegmentDistanceMeters(lat, lng, points[i], points[i + 1]);
    if (d < min) min = d;
  }
  return min;
}

function isWithinMetroManilaNcr(lat?: number, lng?: number, regionId?: string, city?: string): boolean {
  if (regionId === 'NCR') return true;
  if (city && NCR_CITIES_SET.has(city.trim().toLowerCase())) return true;
  if (typeof lat === 'number' && typeof lng === 'number' && Number.isFinite(lat) && Number.isFinite(lng)) {
    return lat >= 14.35 && lat <= 14.79 && lng >= 120.90 && lng <= 121.14;
  }
  return false;
}

export function resolveJurisdictionFromMap(params: {
  lat?: number;
  lng?: number;
  street?: string;
  city?: string;
  regionId?: string;
  roadClass?: ReverseGeocodeRoadClass;
  roadType?: string;
}): MapJurisdictionResolution {
  const { lat, lng, street = '', city = '', regionId, roadClass = 'unknown', roadType } = params;
  const hasCoords =
    typeof lat === 'number' &&
    typeof lng === 'number' &&
    Number.isFinite(lat) &&
    Number.isFinite(lng);

  const inMetroManila = isWithinMetroManilaNcr(lat, lng, regionId, city);
  const cityLower = city.trim().toLowerCase();
  const streetLower = street.trim().toLowerCase();

  let arterialRoad: MapJurisdictionResolution['arterialRoad'] = null;
  if (hasCoords) {
    let bestDist = Infinity;
    for (const corridor of PH_ARTERIAL_CORRIDORS) {
      const dist = minPolylineDistanceMeters(lat!, lng!, corridor.points);
      if (dist <= corridor.bufferMeters && dist < bestDist) {
        bestDist = dist;
        arterialRoad = {
          name: corridor.name,
          authority: corridor.authority,
          isMmdaBusway: corridor.isMmdaBusway,
        };
      }
    }
  }

  let transitLineName: string | null = null;
  if (hasCoords) {
    for (const line of PH_TRANSIT_CORRIDORS) {
      if (minPolylineDistanceMeters(lat!, lng!, line.points) <= line.bufferMeters) {
        transitLineName = line.name;
        break;
      }
    }
  }

  let floodZoneName: string | null = null;
  if (hasCoords && inMetroManila) {
    for (const zone of NCR_FLOOD_ZONES) {
      if (minPolylineDistanceMeters(lat!, lng!, zone.points) <= zone.bufferMeters) {
        floodZoneName = zone.name;
        break;
      }
    }
  }

  const inMeralcoArea =
    inMetroManila ||
    regionId === 'REGION_4A' ||
    MERALCO_PROVINCES_AND_CITIES.has(cityLower) ||
    (hasCoords && lat! >= 13.7 && lat! <= 15.1 && lng! >= 120.7 && lng! <= 121.65);

  const inMwssArea =
    inMetroManila ||
    MWSS_PROVINCES_AND_CITIES.has(cityLower) ||
    (hasCoords && lat! >= 14.25 && lat! <= 14.85 && lng! >= 120.85 && lng! <= 121.3);

  const isKeywordArtery =
    !arterialRoad &&
    (streetLower.includes('edsa') ||
      streetLower.includes('commonwealth') ||
      streetLower.includes('c-5') ||
      streetLower.includes('c5') ||
      streetLower.includes('roxas') ||
      streetLower.includes('taft') ||
      streetLower.includes('quezon ave') ||
      streetLower.includes('españa') ||
      streetLower.includes('espana') ||
      streetLower.includes('macarthur') ||
      streetLower.includes('marcos hwy') ||
      streetLower.includes('marcos highway') ||
      streetLower.includes('national highway'));

  const isLocalStreetFromReverseGeocode =
    roadClass === 'local_street_or_alley' && !isKeywordArtery;
  const isNationalHighwayFromReverseGeocode = roadClass === 'national_highway';

  // If OSM reverse geotagging explicitly resolved an interior residential street or alley
  // (e.g. an eskinita 40m off a highway corridor), do not let the coarse corridor buffer override it.
  const effectiveArterialRoad = isLocalStreetFromReverseGeocode ? null : arterialRoad;

  const streetLabel = street.trim();
  const zoneLabel = effectiveArterialRoad
    ? `National Arterial Corridor (${effectiveArterialRoad.name})`
    : isNationalHighwayFromReverseGeocode
    ? `National Highway (${streetLabel || 'Reverse-Geotagged Primary Road'})`
    : isKeywordArtery
    ? `National Highway (${streetLabel})`
    : floodZoneName
    ? floodZoneName
    : transitLineName
    ? `Transit Corridor (${transitLineName})`
    : inMetroManila
    ? `Local Street · ${streetLabel ? `${streetLabel}, ` : ''}${city || 'Metro Manila'}`
    : `Local Street · ${streetLabel ? `${streetLabel}, ` : ''}${city || 'Provincial LGU'}`;

  return {
    inMetroManila,
    arterialRoad: effectiveArterialRoad,
    roadClass,
    roadType,
    isNationalHighwayFromReverseGeocode,
    isLocalStreetFromReverseGeocode,
    inTransitCorridor: Boolean(transitLineName),
    transitLineName,
    floodZoneName,
    inMeralcoArea,
    inMwssArea,
    zoneLabel,
  };
}
