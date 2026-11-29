import { AgencyId, GeoCoordinates, IssueCategory, UrbanReport } from './types';
import { getCoordinatesForReport, getDistanceKm } from './photoMetadata';

// Common Philippine road and civic stop words to ignore when comparing text
const STOP_WORDS = new Set([
  'the', 'a', 'an', 'and', 'or', 'in', 'at', 'on', 'near', 'along', 'corner', 'cor',
  'front', 'fronting', 'across', 'beside', 'behind', 'between', 'opposite',
  'st', 'street', 'ave', 'avenue', 'rd', 'road', 'blvd', 'boulevard', 'hwy', 'highway',
  'dr', 'drive', 'lane', 'ln', 'brgy', 'barangay', 'city', 'ph', 'philippines',
  'is', 'are', 'was', 'were', 'very', 'big', 'small', 'huge', 'bad', 'dangerous',
  'may', 'meron', 'sa', 'ng', 'mga', 'ang', 'na', 'tapat', 'kanto', 'harap',
]);

// Filipino & English civic synonym canonical mapping
const SYNONYMS: Record<string, string> = {
  // Roads / Potholes
  lubak: 'pothole',
  malubak: 'pothole',
  bitak: 'crack',
  cracks: 'crack',
  hukay: 'pothole',
  butas: 'hole',
  sinkhole: 'pothole',
  crater: 'pothole',
  asphalt: 'road',
  aspalto: 'road',
  semento: 'road',
  pavement: 'road',
  kalsada: 'road',
  daan: 'road',

  // Wires / Power
  kawad: 'wire',
  wires: 'wire',
  kuryente: 'power',
  poste: 'pole',
  transformer: 'power',
  electric: 'power',
  cables: 'wire',
  cable: 'wire',
  nakalaylay: 'dangling',
  hanging: 'dangling',
  laylay: 'dangling',
  spaghetti: 'tangled',
  buhol: 'tangled',

  // Flooding / Drainage
  baha: 'flood',
  binaha: 'flood',
  flooding: 'flood',
  flooded: 'flood',
  tubig: 'water',
  drainage: 'drain',
  kanal: 'drain',
  esteros: 'drain',
  estero: 'drain',
  manhole: 'drain',
  culvert: 'drain',
  barado: 'clogged',
  clog: 'clogged',
  gutter: 'drain',
  overflow: 'flood',
  apaw: 'flood',

  // Garbage
  basura: 'garbage',
  kalat: 'garbage',
  trash: 'garbage',
  waste: 'garbage',
  tambak: 'dump',
  dumping: 'dump',
  mabaho: 'smell',

  // Streetlights
  ilaw: 'light',
  madilim: 'dark',
  busted: 'broken',
  pundido: 'broken',
  dilim: 'dark',
  lamppost: 'light',
  streetlight: 'light',
  streetlights: 'light',

  // Transit & Sidewalks
  bangketa: 'sidewalk',
  sidewalks: 'sidewalk',
  harang: 'obstruction',
  nakaharang: 'obstruction',
  obstacle: 'obstruction',
  vendor: 'obstruction',
  illegal: 'obstruction',

  // Water Leaks
  tagas: 'leak',
  leaking: 'leak',
  tubo: 'pipe',
  pipes: 'pipe',
  maynilad: 'water',
  manila: 'water',

  // Illegal Parking & Obstructions
  parking: 'parked',
  parked: 'parked',
  nakaparada: 'parked',
  parada: 'parked',
  nakahambalang: 'obstruction',
  hambalang: 'obstruction',
  mabuhay: 'obstruction',
  abandoned: 'obstruction',
  towing: 'parked',

  // Encroachment & Easement
  squatter: 'encroachment',
  squatters: 'encroachment',
  shanty: 'encroachment',
  shanties: 'encroachment',
  barongbarong: 'encroachment',
  extension: 'encroachment',
  easement: 'encroachment',
  tindahan: 'encroachment',
  iskwater: 'encroachment',
  colonized: 'encroachment',

  // Traffic Signals, Signs & Markings
  stoplight: 'signal',
  trafficlight: 'signal',
  crosswalk: 'signage',
  pedestrian: 'signage',
  signage: 'signage',
  guardrail: 'barrier',

  // Bridges & Structures
  tulay: 'bridge',
  overpass: 'bridge',
  footbridge: 'bridge',
  railings: 'bridge',
  shed: 'structure',

  // Fallen Trees & Vegetation
  puno: 'tree',
  trees: 'tree',
  branch: 'tree',
  branches: 'tree',
  sanga: 'tree',
  overgrown: 'vegetation',
  damo: 'vegetation',

  // Environmental & Waterway Pollution
  oil: 'pollution',
  sewage: 'pollution',
  septic: 'pollution',
  usok: 'smoke',
  smoke: 'smoke',
  burn: 'smoke',
  chemical: 'pollution',
  runoff: 'pollution',
};

const RELATED_CATEGORIES: Record<IssueCategory, IssueCategory[]> = {
  roads_potholes: ['sidewalk_hazards', 'flooding_drainage', 'bridges_structures'],
  sidewalk_hazards: ['roads_potholes', 'encroachment_easement', 'illegal_parking_obstruction'],
  flooding_drainage: ['water_leaks', 'roads_potholes', 'garbage_sanitation', 'environmental_pollution'],
  water_leaks: ['flooding_drainage', 'roads_potholes'],
  streetlights_power: ['spaghetti_wires', 'traffic_signals_signs'],
  spaghetti_wires: ['streetlights_power', 'fallen_trees_vegetation'],
  garbage_sanitation: ['flooding_drainage', 'environmental_pollution', 'encroachment_easement'],
  public_transit: ['sidewalk_hazards', 'illegal_parking_obstruction', 'traffic_signals_signs'],
  illegal_parking_obstruction: ['sidewalk_hazards', 'encroachment_easement', 'public_transit'],
  encroachment_easement: ['sidewalk_hazards', 'illegal_parking_obstruction', 'environmental_pollution'],
  traffic_signals_signs: ['roads_potholes', 'illegal_parking_obstruction', 'streetlights_power'],
  bridges_structures: ['roads_potholes', 'sidewalk_hazards'],
  fallen_trees_vegetation: ['spaghetti_wires', 'illegal_parking_obstruction', 'sidewalk_hazards'],
  environmental_pollution: ['flooding_drainage', 'garbage_sanitation', 'encroachment_easement'],
};

/**
 * Normalizes and extracts key terms from a string, stripping noise words and applying civic synonyms.
 */
export function extractTokens(text: string): string[] {
  if (!text) return [];

  const cleaned = text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .trim();

  const rawWords = cleaned.split(/\s+/).filter(Boolean);
  const resultTokens: string[] = [];

  for (const word of rawWords) {
    if (STOP_WORDS.has(word) || word.length < 2) continue;
    const canonical = SYNONYMS[word] || word;
    resultTokens.push(canonical);
  }

  return Array.from(new Set(resultTokens));
}

function buildCharTrigrams(text: string): Set<string> {
  const norm = text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const trigrams = new Set<string>();
  if (norm.length < 3) return trigrams;
  for (let i = 0; i <= norm.length - 3; i++) {
    trigrams.add(norm.slice(i, i + 3));
  }
  return trigrams;
}

function computeCharTrigramDice(a: string, b: string): number {
  const setA = buildCharTrigrams(a);
  const setB = buildCharTrigrams(b);
  if (setA.size === 0 || setB.size === 0) return 0;

  let overlap = 0;
  for (const tri of setA) {
    if (setB.has(tri)) overlap++;
  }
  return (2 * overlap) / (setA.size + setB.size);
}

function calculateTokenSimilarity(tokensA: string[], tokensB: string[]): {
  score: number;
  shared: string[];
} {
  if (tokensA.length === 0 || tokensB.length === 0) {
    return { score: 0, shared: [] };
  }

  const setA = new Set(tokensA);
  const setB = new Set(tokensB);
  const shared: string[] = [];

  for (const item of setA) {
    if (setB.has(item)) {
      shared.push(item);
    }
  }

  if (shared.length === 0) {
    return { score: 0, shared: [] };
  }

  const unionSize = new Set([...tokensA, ...tokensB]).size;
  const minSize = Math.min(setA.size, setB.size);
  const jaccard = unionSize > 0 ? shared.length / unionSize : 0;
  const overlapCoeff = minSize > 0 ? shared.length / minSize : 0;

  return {
    score: 0.6 * jaccard + 0.4 * overlapCoeff,
    shared,
  };
}

function evaluateStreetCorridorMatch(
  streetA: string,
  streetB: string
): 'exact_or_corridor' | 'fuzzy' | 'none' {
  const normA = streetA.toLowerCase().replace(/[^a-z0-9]/g, '');
  const normB = streetB.toLowerCase().replace(/[^a-z0-9]/g, '');

  if (!normA || !normB) return 'none';
  if (normA === normB) return 'exact_or_corridor';
  if (normA.length >= 4 && normB.includes(normA)) return 'exact_or_corridor';
  if (normB.length >= 4 && normA.includes(normB)) return 'exact_or_corridor';

  const tokensA = extractTokens(streetA);
  const tokensB = extractTokens(streetB);
  for (const ta of tokensA) {
    if (ta.length >= 3 && tokensB.includes(ta)) {
      return 'exact_or_corridor';
    }
  }

  if (computeCharTrigramDice(streetA, streetB) >= 0.45) {
    return 'fuzzy';
  }

  return 'none';
}

function geoDistanceLogOdds(distanceKm: number): number {
  if (distanceKm <= 0.05) return 2.4;
  if (distanceKm <= 0.15) return 2.4 - ((distanceKm - 0.05) / 0.1) * 0.35; // 2.40 -> 2.05
  if (distanceKm <= 0.4) return 2.05 - ((distanceKm - 0.15) / 0.25) * 0.45; // 2.05 -> 1.60
  if (distanceKm <= 1.2) return 1.6 - ((distanceKm - 0.4) / 0.8) * 0.9; // 1.60 -> 0.70
  if (distanceKm <= 3.5) return 0.7 - ((distanceKm - 1.2) / 2.3) * 1.1; // 0.70 -> -0.40
  if (distanceKm <= 10.0) return -0.4 - ((distanceKm - 3.5) / 6.5) * 1.25; // -0.40 -> -1.65
  return -2.1;
}

function formatProximityLabel(distanceKm: number): string {
  if (distanceKm < 1) {
    return `~${Math.max(10, Math.round(distanceKm * 1000))}m away`;
  }
  return `~${distanceKm.toFixed(1)} km away`;
}

export interface SimilarityCriteria {
  title?: string;
  description?: string;
  category: IssueCategory;
  primaryAgency?: AgencyId;
  region?: string;
  city: string;
  barangay: string;
  street: string;
  landmark?: string;
  coordinates?: GeoCoordinates;
}

export interface DuplicateProbabilityBreakdown {
  distanceKm?: number;
  locationSignals: string[];
  typeMatch: 'exact' | 'related' | 'mismatch';
  agencyMatch: 'primary' | 'secondary' | 'mismatch' | 'unknown';
  descriptionSimilarity: number; // 0 to 100
}

export interface SimilarityResult {
  report: UrbanReport;
  score: number; // 1 to 99 calibrated posterior probability percentage
  probability: number; // 1 to 99 calibrated posterior probability percentage
  confidence: 'high' | 'medium' | 'low';
  reasons: string[];
  breakdown: DuplicateProbabilityBreakdown;
}

/**
 * Deterministic Bayesian Log-Odds Duplicate Probability Algorithm (non-AI).
 *
 * Output: Calibrated posterior probability P(dup | E) in [1, 99]%.
 */
export function findSimilarReports(
  input: SimilarityCriteria,
  existingReports: UrbanReport[],
  probabilityThreshold: number = 48
): SimilarityResult[] {
  if (!existingReports || existingReports.length === 0) {
    return [];
  }

  const trimmedInputText = (input.description || input.title || '').trim();
  const hasDescriptionText = trimmedInputText.length >= 3;
  const inputTokens = hasDescriptionText ? extractTokens(trimmedInputText) : [];
  const inputCityNorm = input.city?.trim().toLowerCase() || '';
  const inputBarangayNorm = input.barangay?.trim().toLowerCase() || '';
  const inputStreet = input.street?.trim() || '';
  const inputLandmark = input.landmark?.trim() || '';

  const nowMs = Date.now();
  const basePriorLogOdds = Math.log(0.03 / 0.97); // -3.4761
  const results: SimilarityResult[] = [];

  for (const report of existingReports) {
    let logOdds = basePriorLogOdds;
    const weightedReasons: { weight: number; label: string }[] = [];
    const locationSignals: string[] = [];

    // 1. Report Status & Recency Prior
    const ageDays = Math.max(
      0,
      (nowMs - new Date(report.createdAt).getTime()) / (1000 * 60 * 60 * 24)
    );
    if (report.isLikelyFixed) {
      logOdds -= 0.85;
    } else if (Number.isFinite(ageDays) && ageDays <= 14) {
      logOdds += 0.25;
    } else {
      logOdds += 0.1;
    }

    // 2. Location Evidence (Primary Driver: GPS Proximity + Street + Barangay + City)
    let distanceKm: number | undefined;
    if (
      input.coordinates &&
      Number.isFinite(input.coordinates.lat) &&
      Number.isFinite(input.coordinates.lng)
    ) {
      const reportCoords = getCoordinatesForReport(report);
      distanceKm = getDistanceKm(
        input.coordinates.lat,
        input.coordinates.lng,
        reportCoords.lat,
        reportCoords.lng
      );
      const geoDelta = geoDistanceLogOdds(distanceKm);
      logOdds += geoDelta;

      if (distanceKm <= 2.2) {
        const distLabel = formatProximityLabel(distanceKm);
        locationSignals.push(distLabel);
        weightedReasons.push({ weight: Math.max(0.5, geoDelta), label: distLabel });
      }
    }

    const reportCityNorm = report.location.city.trim().toLowerCase();
    const isSameCity = Boolean(
      inputCityNorm &&
        reportCityNorm &&
        (inputCityNorm === reportCityNorm ||
          reportCityNorm.includes(inputCityNorm) ||
          inputCityNorm.includes(reportCityNorm))
    );

    if (isSameCity) {
      logOdds += 0.3;
      locationSignals.push(report.location.city);
    } else if (distanceKm === undefined || distanceKm > 4) {
      logOdds -= 1.75;
    }

    const reportBarangayNorm = report.location.barangay.trim().toLowerCase();
    const isSameBarangay = Boolean(
      (isSameCity || (distanceKm !== undefined && distanceKm <= 3)) &&
        inputBarangayNorm &&
        reportBarangayNorm &&
        (inputBarangayNorm === reportBarangayNorm ||
          reportBarangayNorm.includes(inputBarangayNorm) ||
          inputBarangayNorm.includes(reportBarangayNorm))
    );

    if (isSameBarangay) {
      logOdds += 0.45;
      locationSignals.push(`Brgy. ${report.location.barangay}`);
      weightedReasons.push({
        weight: 0.75,
        label: `Same barangay (${report.location.barangay})`,
      });
    } else if (isSameCity && distanceKm === undefined) {
      weightedReasons.push({ weight: 0.35, label: `Same city (${report.location.city})` });
    }

    const reportStreet = report.location.street || '';
    const reportLandmark = report.location.landmark || '';
    const streetCorridor = evaluateStreetCorridorMatch(inputStreet, reportStreet);
    const streetVsLandmark =
      inputStreet && reportLandmark
        ? evaluateStreetCorridorMatch(inputStreet, reportLandmark)
        : 'none';

    if (streetCorridor === 'exact_or_corridor' || streetVsLandmark === 'exact_or_corridor') {
      logOdds += 0.9;
      locationSignals.push(report.location.street);
      weightedReasons.push({
        weight: 1.4,
        label: `Same corridor (${report.location.street})`,
      });
    } else if (streetCorridor === 'fuzzy') {
      logOdds += 0.45;
      locationSignals.push(report.location.street);
      weightedReasons.push({
        weight: 0.6,
        label: `Nearby street (${report.location.street})`,
      });
    }

    if (
      inputLandmark &&
      (evaluateStreetCorridorMatch(inputLandmark, reportLandmark) !== 'none' ||
        evaluateStreetCorridorMatch(inputLandmark, reportStreet) !== 'none')
    ) {
      logOdds += 0.45;
      weightedReasons.push({
        weight: 0.7,
        label: `Matching landmark`,
      });
    }

    // 3. Issue Type Evidence
    let typeMatch: DuplicateProbabilityBreakdown['typeMatch'] = 'mismatch';
    if (input.category === report.category) {
      typeMatch = 'exact';
      logOdds += 0.8;
      weightedReasons.push({ weight: 1.0, label: 'Same issue type' });
    } else if (RELATED_CATEGORIES[input.category]?.includes(report.category)) {
      typeMatch = 'related';
      logOdds += 0.25;
      weightedReasons.push({ weight: 0.3, label: 'Related issue type' });
    } else {
      logOdds -= 1.15;
    }

    // 4. Accountable Agency Evidence
    let agencyMatch: DuplicateProbabilityBreakdown['agencyMatch'] = 'unknown';
    if (input.primaryAgency) {
      if (report.primaryAgency === input.primaryAgency) {
        agencyMatch = 'primary';
        logOdds += 0.45;
        weightedReasons.push({ weight: 0.65, label: `Same agency (${input.primaryAgency})` });
      } else if (report.secondaryAgencies?.includes(input.primaryAgency)) {
        agencyMatch = 'secondary';
        logOdds += 0.2;
      } else {
        agencyMatch = 'mismatch';
        logOdds -= 0.45;
      }
    }

    // 5. Description / Title Evidence (blended synonym tokens + character trigram Dice)
    let descriptionSimilarity = 0;
    if (hasDescriptionText) {
      const reportDescText = report.description?.trim() || report.displayTitle;
      const reportCorpus = `${report.displayTitle} ${report.description || ''}`;
      const reportTokens = extractTokens(reportCorpus);
      const tokenSim = calculateTokenSimilarity(inputTokens, reportTokens);
      const trigramSim = computeCharTrigramDice(trimmedInputText, reportDescText);
      const blendedSim = Math.min(1, 0.65 * tokenSim.score + 0.35 * trigramSim);
      descriptionSimilarity = Math.round(blendedSim * 100);

      if (blendedSim >= 0.1) {
        const textDelta = 2.3 * Math.pow(blendedSim, 0.78);
        logOdds += textDelta;
        if (tokenSim.shared.length > 0) {
          weightedReasons.push({
            weight: textDelta + 0.3,
            label: `${descriptionSimilarity}% description match ("${tokenSim.shared
              .slice(0, 2)
              .join('", "')}")`,
          });
        } else {
          weightedReasons.push({
            weight: textDelta,
            label: `${descriptionSimilarity}% description match`,
          });
        }
      } else if (inputTokens.length >= 3) {
        const broadCorpusTokens = extractTokens(
          `${report.displayTitle} ${report.description || ''} ${report.location.street} ${report.location.landmark || ''}`
        );
        const anyOverlap = inputTokens.some((tok) => broadCorpusTokens.includes(tok));
        if (!anyOverlap) {
          logOdds -= 0.6;
        }
      }
    }

    const posteriorProb = 1 / (1 + Math.exp(-logOdds));
    const probabilityPercent = Math.max(1, Math.min(99, Math.round(posteriorProb * 100)));

    if (probabilityPercent >= probabilityThreshold) {
      const sortedReasons = weightedReasons
        .sort((a, b) => b.weight - a.weight)
        .map((r) => r.label);

      results.push({
        report,
        score: probabilityPercent,
        probability: probabilityPercent,
        confidence:
          probabilityPercent >= 75 ? 'high' : probabilityPercent >= 55 ? 'medium' : 'low',
        reasons: Array.from(new Set(sortedReasons)),
        breakdown: {
          distanceKm,
          locationSignals: Array.from(new Set(locationSignals)),
          typeMatch,
          agencyMatch,
          descriptionSimilarity,
        },
      });
    }
  }

  return results.sort((a, b) => b.probability - a.probability);
}
