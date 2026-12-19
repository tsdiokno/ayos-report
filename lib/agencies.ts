import {
  AgencyContradictionAdjustment,
  AgencyId,
  AgencyInfo,
  IssueCategory,
  ReverseGeocodeRoadClass,
  VisualRoadEnvironment,
} from './types';
import { resolveJurisdictionFromMap } from './phJurisdictionMap';
import { resolveRegionalAgencyInfo } from './phProvincialAgencies';

export const AGENCIES: Record<AgencyId, AgencyInfo> = {
  DPWH: {
    id: 'DPWH',
    code: 'DPWH',
    shortName: 'DPWH',
    fullName: 'Department of Public Works and Highways',
    filipinoName: 'Kagawaran ng Pagawaing Bayan at Lansangan',
    jurisdiction: 'Maintains national highways, inter-city bridges, and major flood control dikes across the Philippines.',
    primaryResponsibilities: [
      'Repair of national highways (EDSA, C-5, MacArthur Hwy, Maharlika Hwy, regional arteries)',
      'Construction and repair of national bridges and flyovers',
      'Major river flood control masterplans and coastal dikes',
      'Removal of substandard asphalt and open road digging hazards',
    ],
    hotline: '165-02 / (02) 5304-3000',
    phoneCallNumber: '16502',
    email: 'citizens_feedback@dpwh.gov.ph',
    smsNumber: '2920',
    complaintPortalUrl: 'https://8888.gov.ph',
    portalName: "8888 Citizens' Complaint Portal",
    socialHandle: '@DPWHph',
    color: 'text-yellow-950',
    accentBg: 'bg-yellow-100 border-yellow-300',
    badgeBorder: 'border-yellow-400',
  },
  MMDA: {
    id: 'MMDA',
    code: 'MMDA',
    shortName: 'MMDA (NCR)',
    fullName: 'Metropolitan Manila Development Authority',
    filipinoName: 'Pangasiwaan sa Pagpapaunlad ng Kalakhang Maynila',
    jurisdiction: 'Tames Metro Manila traffic, Mabuhay lane clearing, footbridges, and NCR flood pumps.',
    primaryResponsibilities: [
      'Traffic light signals malfunctioning along major Metro Manila thoroughfares',
      'Pumping station operations along Metro Manila esteros and floodways',
      'Busway barriers, pedestrian elevated footbridges & Mabuhay lane clearing',
      'Towing of illegally parked vehicles on Metro Manila primary roads',
    ],
    hotline: '136 / (02) 8882-4151',
    phoneCallNumber: '136',
    email: 'email@mmda.gov.ph',
    smsNumber: '136',
    complaintPortalUrl: 'https://8888.gov.ph',
    portalName: 'MMDA Action & 8888 Portal',
    socialHandle: '@MMDA',
    color: 'text-yellow-950',
    accentBg: 'bg-yellow-100 border-yellow-300',
    badgeBorder: 'border-yellow-400',
  },
  LGU_BARANGAY: {
    id: 'LGU_BARANGAY',
    code: 'LGU',
    shortName: 'City / Municipal Hall & Barangay',
    fullName: 'Local Government Unit / City Engineering & Barangay Council',
    filipinoName: 'Pamahalaang Lungsod o Bayan / Tanggapan ng Barangay',
    jurisdiction: 'Fixes local city/municipal streets, sidewalks, local gutters, trash collection, and neighborhood streetlights nationwide.',
    primaryResponsibilities: [
      'Local city, municipal, and barangay street potholes and interior alleys',
      'Sidewalk obstruction clearing, illegal parking on local streets, and right-of-way enforcement',
      'Uncollected residential trash and clogged neighborhood drainage canals',
      'Broken neighborhood streetlamps and local pedestrian walkways',
    ],
    hotline: 'Dial Local City/Municipal Hotline / 8888 Citizens Hotline',
    phoneCallNumber: '8888',
    email: 'complaints@dilg.gov.ph',
    smsNumber: '8888',
    complaintPortalUrl: 'https://8888.gov.ph',
    portalName: "8888 Citizens' Complaint Portal",
    socialHandle: '@DILGPhilippines',
    color: 'text-yellow-950',
    accentBg: 'bg-yellow-100 border-yellow-300',
    badgeBorder: 'border-yellow-400',
  },
  PROVINCIAL_LGU: {
    id: 'PROVINCIAL_LGU',
    code: 'PROVINCE',
    shortName: 'Provincial Gov’t & Engineering',
    fullName: 'Provincial Engineering Office & Provincial Capitol',
    filipinoName: 'Pamahalaang Panlalawigan / Tanggapan ng Inhinyeriya',
    jurisdiction: 'Maintains provincial roads, inter-town bridges, and provincial flood/landslide clearing outside Metro Manila.',
    primaryResponsibilities: [
      'Provincial roads and inter-municipal connector highways outside NCR',
      'Provincial bridges, retaining walls, and slope stabilization',
      'Provincial storm-felled tree clearing and roadside drainage maintenance',
    ],
    hotline: '8888 Citizens Hotline / Provincial Capitol Trunkline',
    phoneCallNumber: '8888',
    email: 'complaints@dilg.gov.ph',
    smsNumber: '8888',
    complaintPortalUrl: 'https://8888.gov.ph',
    portalName: 'Provincial / 8888 Complaint Portal',
    socialHandle: '@DILGPhilippines',
    color: 'text-yellow-950',
    accentBg: 'bg-yellow-100 border-yellow-300',
    badgeBorder: 'border-yellow-400',
  },
  DENR_EMB: {
    id: 'DENR_EMB',
    code: 'DENR-EMB',
    shortName: 'DENR & EMB',
    fullName: 'Department of Environment and Natural Resources & Environmental Management Bureau',
    filipinoName: 'Kagawaran ng Kapaligiran at Likas na Yaman',
    jurisdiction: 'Enforces waterway easement protection, pollution cleanup, open burning bans, and urban tree permits nationwide.',
    primaryResponsibilities: [
      'River, creek, and estero pollution, illegal sewage/chemical runoff, and oil spills',
      'Waterway easement encroachments and illegal waste dumping near rivers',
      'Fallen heritage/public trees requiring DENR-coordinated clearing and pruning',
    ],
    hotline: '(02) 8929-6626 / 8888',
    phoneCallNumber: '8888',
    email: 'web@denr.gov.ph',
    smsNumber: '8888',
    complaintPortalUrl: 'https://emb.gov.ph',
    portalName: 'DENR-EMB Pollution & Action Desk',
    socialHandle: '@DENROfficial',
    color: 'text-yellow-950',
    accentBg: 'bg-yellow-100 border-yellow-300',
    badgeBorder: 'border-yellow-400',
  },
  MERALCO_COOP: {
    id: 'MERALCO_COOP',
    code: 'ELECTRIC',
    shortName: 'Meralco / Electric Co-ops',
    fullName: 'Power Distribution Utility (Meralco & Regional Electric Cooperatives / NEA)',
    filipinoName: 'Kumpanya ng Kuryente / Kooperatiba ng Elektrisidad',
    jurisdiction: 'Maintains power grids, utility poles, and overhead electric spans nationwide via Meralco and regional electric co-ops.',
    primaryResponsibilities: [
      'Tangled chaotic wires (buhol-buhol na kable / spaghetti wires)',
      'Leaning, cracked, or falling concrete power posts',
      'Sparking overhead transformers and hanging high-voltage live lines',
      'Unlighted utility post fixtures and distribution outages',
    ],
    hotline: 'Meralco: 16211 / Regional Co-op or 8888',
    phoneCallNumber: '16211',
    email: 'customercare@meralco.com.ph',
    smsNumber: '2222',
    complaintPortalUrl: 'https://online.meralco.com.ph',
    portalName: 'Electric Utility / 8888 Desk',
    socialHandle: '@meralco',
    color: 'text-yellow-950',
    accentBg: 'bg-yellow-100 border-yellow-300',
    badgeBorder: 'border-yellow-400',
  },
  MWSS_WATER: {
    id: 'MWSS_WATER',
    code: 'WATER',
    shortName: 'Water Utilities & Districts',
    fullName: 'Water Concessionaires & Local Water Districts (MWSS / LWUA)',
    filipinoName: 'Pangasiwaan ng Tubig at Lokal na Water District',
    jurisdiction: 'Maintains clean water mains, valve chambers, and pipe excavation repairs via MWSS concessionaires and local water districts nationwide.',
    primaryResponsibilities: [
      'Burst underground water mains gushing onto roads and causing sinkholes',
      'Murky brown contaminated tap water supply or zero water pressure',
      'Abandoned un-asphalted excavation trenches after pipe repairs',
      'Missing manhole covers for sewer and water inspection chambers',
    ],
    hotline: 'Maynilad: 1626 / Manila Water: 1627 / Local WD',
    phoneCallNumber: '1626',
    email: 'customer.helpdesk@mayniladwater.com.ph',
    smsNumber: '09988641446',
    complaintPortalUrl: 'https://8888.gov.ph',
    portalName: 'Water Utility / 8888 Desk',
    socialHandle: '@maynilad / @ManilaWaterCorp',
    color: 'text-yellow-950',
    accentBg: 'bg-yellow-100 border-yellow-300',
    badgeBorder: 'border-yellow-400',
  },
  DOTR_LTFRB: {
    id: 'DOTR_LTFRB',
    code: 'DOTR',
    shortName: 'DOTr & LTFRB',
    fullName: 'Department of Transportation & Land Transportation Franchising and Regulatory Board',
    filipinoName: 'Kagawaran ng Transportasyon',
    jurisdiction: 'Governs rail stations, public utility terminals, jeepneys, and buses nationwide.',
    primaryResponsibilities: [
      'MRT/LRT station escalator, elevator, and ticketing turnstile breakdowns',
      'PUV passenger overcharging, trip cutting, or unsafe terminal bays',
      'Lack of designated commuter loading bays and transit shelters',
      'Dangerous or obstructed designated bicycle lanes',
    ],
    hotline: 'DOTr: 7890 / LTFRB: 1342',
    phoneCallNumber: '7890',
    email: 'actioncenter@dotr.gov.ph',
    smsNumber: '09209640680',
    complaintPortalUrl: 'https://dotr.gov.ph',
    portalName: 'DOTr Public Assistance Desk',
    socialHandle: '@DOTrPH / @LTFRB_Official',
    color: 'text-yellow-950',
    accentBg: 'bg-yellow-100 border-yellow-300',
    badgeBorder: 'border-yellow-400',
  },
  TELCO_DICT: {
    id: 'TELCO_DICT',
    code: 'TELCO',
    shortName: 'Telcos (PLDT/Globe) & DICT',
    fullName: 'Telecommunications Concessionaires & Department of Information and Communications Technology',
    filipinoName: 'Mga Kumpanya ng Telekomunikasyon at DICT',
    jurisdiction: 'Maintains overhead fiber lines, telecom pedestals, and open street splice boxes nationwide.',
    primaryResponsibilities: [
      'Low-hanging black fiber optic cables snagging trucks and pedestrians',
      'Abandoned copper wire bundles left dangling on sidewalks',
      'Damaged telecom pedestals and open street splice boxes',
    ],
    hotline: 'PLDT: 171 / Globe: 211 / DICT: 1326',
    phoneCallNumber: '1326',
    email: 'consumer@ntc.gov.ph',
    smsNumber: '1326',
    complaintPortalUrl: 'https://ntc.gov.ph',
    portalName: 'NTC Telecom Consumer Desk',
    socialHandle: '@pldt / @enjoyglobe',
    color: 'text-yellow-950',
    accentBg: 'bg-yellow-100 border-yellow-300',
    badgeBorder: 'border-yellow-400',
  },
  BFP_PNP: {
    id: 'BFP_PNP',
    code: 'BFP_PNP',
    shortName: 'BFP & Local Police',
    fullName: 'Bureau of Fire Protection & Philippine National Police Local Stations',
    filipinoName: 'Kawanihan ng Pagtatanggol sa Sunog at Pambansang Pulisya',
    jurisdiction: 'Protects fire lanes, public hydrants, and local public safety corridors.',
    primaryResponsibilities: [
      'Obstructed or damaged public fire hydrants blocked by vehicles or vendors',
      'Blocked fire lanes and narrow gated streets',
      'Local traffic and public order enforcement with barangay stations',
    ],
    hotline: '911 / (02) 8426-0219',
    phoneCallNumber: '911',
    email: 'ofcbfp@gmail.com',
    smsNumber: '911',
    complaintPortalUrl: 'https://8888.gov.ph',
    portalName: '911 / 8888 Public Safety Desk',
    socialHandle: '@BFP_National',
    color: 'text-yellow-950',
    accentBg: 'bg-yellow-100 border-yellow-300',
    badgeBorder: 'border-yellow-400',
  },
};

export const CATEGORY_LABELS: Record<
  IssueCategory,
  {
    label: string;
    icon: string;
    description: string;
    defaultAgency: AgencyId;
    /**
     * The agencies `deduceAccountableAgency` can name (primary or secondary) for this category.
     * The filter drawer uses it to disable every other agency once a category is chosen, so a
     * category + agency pair can never contradict the routing engine.
     */
    concernedAgencies: readonly AgencyId[];
  }
> = {
  roads_potholes: {
    label: 'Potholes & Broken Roads',
    icon: 'construction',
    description: 'Crater potholes, broken asphalt, unfinished diggings, or collapsed pavement.',
    defaultAgency: 'DPWH',
    concernedAgencies: ['DPWH', 'MMDA', 'LGU_BARANGAY', 'PROVINCIAL_LGU'],
  },
  spaghetti_wires: {
    label: 'Spaghetti Wires & Utility Poles',
    icon: 'cable',
    description: 'Chaotic tangled overhead cables, leaning concrete posts, sagging low-voltage lines.',
    defaultAgency: 'MERALCO_COOP',
    concernedAgencies: ['MERALCO_COOP', 'TELCO_DICT', 'LGU_BARANGAY'],
  },
  flooding_drainage: {
    label: 'Flooding & Clogged Gutters',
    icon: 'waves',
    description: 'Standing monsoon water, clogged catch basins, blocked culverts, poor drainage.',
    defaultAgency: 'LGU_BARANGAY',
    concernedAgencies: ['MMDA', 'DPWH', 'LGU_BARANGAY', 'PROVINCIAL_LGU'],
  },
  garbage_sanitation: {
    label: 'Uncollected Trash & Garbage',
    icon: 'trash',
    description: 'Piles of uncollected household garbage, rotting waste, illegal roadside dumping.',
    defaultAgency: 'LGU_BARANGAY',
    concernedAgencies: ['MMDA', 'LGU_BARANGAY'],
  },
  streetlights_power: {
    label: 'Broken Streetlights & Power Failures',
    icon: 'lamp',
    description: 'Pitch-black streets from non-functioning lamps, sparking transformers, or power lines.',
    defaultAgency: 'LGU_BARANGAY',
    concernedAgencies: ['MERALCO_COOP', 'MMDA', 'DPWH', 'LGU_BARANGAY'],
  },
  public_transit: {
    label: 'Public Transit & Station Breakdowns',
    icon: 'bus',
    description: 'Broken MRT/LRT elevators, unsafe busway stops, missing commuter sheds.',
    defaultAgency: 'DOTR_LTFRB',
    concernedAgencies: ['DOTR_LTFRB', 'MMDA', 'LGU_BARANGAY'],
  },
  water_leaks: {
    label: 'Burst Water Pipes & Sinkholes',
    icon: 'droplets',
    description: 'Gushing clean water leaks on roadways, contaminated tap water, open water trenches.',
    defaultAgency: 'MWSS_WATER',
    concernedAgencies: ['MWSS_WATER', 'DPWH', 'LGU_BARANGAY'],
  },
  sidewalk_hazards: {
    label: 'Damaged Sidewalks & Open Manholes',
    icon: 'footprints',
    description: 'Missing open manholes, broken walkway slabs, and unsafe pedestrian paths.',
    defaultAgency: 'LGU_BARANGAY',
    concernedAgencies: ['MMDA', 'LGU_BARANGAY', 'MWSS_WATER'],
  },
  illegal_parking_obstruction: {
    label: 'Illegal Parking & Road Obstructions',
    icon: 'car',
    description: 'Double-parked or abandoned vehicles, Mabuhay lane blockages, cones or material obstacles.',
    defaultAgency: 'LGU_BARANGAY',
    concernedAgencies: ['MMDA', 'LGU_BARANGAY', 'DPWH', 'PROVINCIAL_LGU'],
  },
  encroachment_easement: {
    label: 'Public Easement & Sidewalk Encroachment',
    icon: 'home',
    description: 'Informal structures, unauthorized extensions, or stalls occupying sidewalks, alleys, or creeks.',
    defaultAgency: 'LGU_BARANGAY',
    concernedAgencies: ['MMDA', 'DENR_EMB', 'LGU_BARANGAY', 'DPWH', 'PROVINCIAL_LGU'],
  },
  traffic_signals_signs: {
    label: 'Traffic Signals, Signs & Road Markings',
    icon: 'traffic-cone',
    description: 'Malfunctioning traffic lights, faded pedestrian lanes, missing or knocked-down road signs.',
    defaultAgency: 'LGU_BARANGAY',
    concernedAgencies: ['MMDA', 'DPWH', 'LGU_BARANGAY'],
  },
  bridges_structures: {
    label: 'Damaged Bridges & Public Structures',
    icon: 'landmark',
    description: 'Cracked bridge railings, unsafe footbridges, damaged waiting sheds, crumbling retaining walls.',
    defaultAgency: 'DPWH',
    concernedAgencies: ['DPWH', 'MMDA', 'LGU_BARANGAY', 'PROVINCIAL_LGU'],
  },
  fallen_trees_vegetation: {
    label: 'Fallen Trees & Overgrown Vegetation',
    icon: 'trees',
    description: 'Storm-felled trees blocking lanes or wires, overgrown brush obstructing sightlines.',
    defaultAgency: 'LGU_BARANGAY',
    concernedAgencies: ['MERALCO_COOP', 'DENR_EMB', 'DPWH', 'LGU_BARANGAY', 'PROVINCIAL_LGU'],
  },
  environmental_pollution: {
    label: 'Waterway Pollution & Illegal Runoff',
    icon: 'cloud-rain',
    description: 'Sewage or chemical runoff into rivers and esteros, oil spills, illegal smoke or waste discharge.',
    defaultAgency: 'DENR_EMB',
    concernedAgencies: ['DENR_EMB', 'MMDA', 'LGU_BARANGAY', 'PROVINCIAL_LGU'],
  },
};

/**
 * The agencies concerned with a filter's issue category, or `null` when the filter is `'all'`
 * (or an unknown key): a null answer means "no agency is disabled".
 */
export function getConcernedAgencies(category: string): readonly AgencyId[] | null {
  if (!category || category === 'all') return null;
  const meta = (CATEGORY_LABELS as Record<string, { concernedAgencies?: readonly AgencyId[] }>)[
    category
  ];
  return meta?.concernedAgencies ?? null;
}

/**
 * Cascade for the Category → Concerned Agency pair: an `'all'` or concerned agency is kept,
 * any other agency resets to `'all'` so the two filters can never contradict each other.
 */
export function reconcileAgencyForCategory(category: string, agency: string): string {
  const concerned = getConcernedAgencies(category);
  if (!concerned || agency === 'all') return agency;
  return (concerned as readonly string[]).includes(agency) ? agency : 'all';
}

export interface AgencyDeductionResult {
  agencyId: AgencyId;
  rationale: string;
  secondaryAgencies: AgencyId[];
  jurisdictionZone: string;
  adjustment?: AgencyContradictionAdjustment;
}

export interface AgencyMapContext {
  lat?: number;
  lng?: number;
  street?: string;
  city?: string;
  province?: string;
  regionId?: string;
  roadClass?: ReverseGeocodeRoadClass;
  roadType?: string;
}

/**
 * Deterministic rule engine fusing issue category + live reverse-geotagged road class
 * + Philippine map jurisdiction (national highway corridors, transit lines, NCR floodways,
 * Metro Manila vs. provincial bounds, and utility areas).
 */
export function deduceAccountableAgency(
  category: IssueCategory,
  locationText: string,
  descriptionText: string,
  mapContext?: AgencyMapContext
): AgencyDeductionResult {
  const text = `${locationText} ${descriptionText}`.toLowerCase();
  const jurisdiction = resolveJurisdictionFromMap({
    lat: mapContext?.lat,
    lng: mapContext?.lng,
    street: mapContext?.street || locationText,
    city: mapContext?.city,
    regionId: mapContext?.regionId,
    roadClass: mapContext?.roadClass,
    roadType: mapContext?.roadType,
  });

  const locContext = {
    city: mapContext?.city,
    province: mapContext?.province,
    regionId: mapContext?.regionId,
    coordinates:
      typeof mapContext?.lat === 'number' && typeof mapContext?.lng === 'number'
        ? { lat: mapContext.lat, lng: mapContext.lng }
        : undefined,
  };

  const isKeywordNationalArtery =
    text.includes('edsa') ||
    text.includes('commonwealth') ||
    text.includes('c-5') ||
    text.includes('c5') ||
    text.includes('roxas blvd') ||
    text.includes('roxas boulevard') ||
    text.includes('macarthur') ||
    text.includes('maharlika') ||
    text.includes('espana') ||
    text.includes('españa') ||
    text.includes('quezon ave') ||
    text.includes('marcos highway') ||
    text.includes('ortigas ave') ||
    text.includes('shaw blvd') ||
    text.includes('slex') ||
    text.includes('arterial') ||
    text.includes('national highway') ||
    text.includes('flyover') ||
    text.includes('skyway');

  const isProvincialRoad =
    !jurisdiction.inMetroManila &&
    (text.includes('provincial road') ||
      text.includes('provincial highway') ||
      text.includes('circumferential') ||
      text.includes('inter-town'));

  const isNationalArtery = jurisdiction.isLocalStreetFromReverseGeocode
    ? false
    : Boolean(jurisdiction.arterialRoad) ||
      jurisdiction.isNationalHighwayFromReverseGeocode ||
      isKeywordNationalArtery;
  const roadLabel =
    jurisdiction.arterialRoad?.name ||
    (jurisdiction.isNationalHighwayFromReverseGeocode && mapContext?.street?.trim()
      ? mapContext.street.trim()
      : undefined);

  if (category === 'roads_potholes') {
    if (isNationalArtery) {
      return {
        agencyId: 'DPWH',
        rationale: roadLabel
          ? `${roadLabel} is a national arterial corridor maintained by DPWH.`
          : 'National highways and major arteries fall under DPWH maintenance.',
        secondaryAgencies: jurisdiction.inMetroManila ? ['MMDA'] : ['LGU_BARANGAY'],
        jurisdictionZone: jurisdiction.zoneLabel,
      };
    }
    if (isProvincialRoad) {
      return {
        agencyId: 'PROVINCIAL_LGU',
        rationale: 'Provincial connector roads outside Metro Manila fall under the Provincial Engineering Office.',
        secondaryAgencies: ['DPWH', 'LGU_BARANGAY'],
        jurisdictionZone: jurisdiction.zoneLabel,
      };
    }
    return {
      agencyId: 'LGU_BARANGAY',
      rationale: 'Local streets and neighborhood roads fall under City/Municipal Engineering & Barangay jurisdiction.',
      secondaryAgencies: jurisdiction.inMetroManila ? ['DPWH'] : ['PROVINCIAL_LGU', 'DPWH'],
      jurisdictionZone: jurisdiction.zoneLabel,
    };
  }

  if (category === 'spaghetti_wires') {
    if (
      text.includes('pldt') ||
      text.includes('globe') ||
      text.includes('fiber') ||
      text.includes('converge') ||
      text.includes('wifi') ||
      text.includes('black cable')
    ) {
      return {
        agencyId: 'TELCO_DICT',
        rationale: 'Low-hanging fiber and telecom cables fall under telcos and DICT / NTC.',
        secondaryAgencies: ['MERALCO_COOP'],
        jurisdictionZone: jurisdiction.zoneLabel,
      };
    }
    const resolvedPower = resolveRegionalAgencyInfo(AGENCIES.MERALCO_COOP, locContext);
    return {
      agencyId: 'MERALCO_COOP',
      rationale: `Utility poles and overhead power spans in this area fall under ${resolvedPower.shortName}.`,
      secondaryAgencies: ['TELCO_DICT', 'LGU_BARANGAY'],
      jurisdictionZone: `${jurisdiction.zoneLabel} · ${resolvedPower.code}`,
    };
  }

  if (category === 'flooding_drainage') {
    if (
      jurisdiction.inMetroManila &&
      (Boolean(jurisdiction.floodZoneName) ||
        isNationalArtery ||
        text.includes('pumping station') ||
        text.includes('estero') ||
        text.includes('manila floodway'))
    ) {
      return {
        agencyId: 'MMDA',
        rationale: jurisdiction.floodZoneName
          ? `${jurisdiction.floodZoneName} pumping and estero drainage are managed by MMDA.`
          : 'Metro Manila arterial drainage and pumping stations fall under MMDA.',
        secondaryAgencies: ['DPWH', 'LGU_BARANGAY'],
        jurisdictionZone: jurisdiction.zoneLabel,
      };
    }
    if (!jurisdiction.inMetroManila && isNationalArtery) {
      return {
        agencyId: 'DPWH',
        rationale: roadLabel
          ? `Highway drainage along ${roadLabel} outside Metro Manila falls under DPWH.`
          : 'National highway drainage outside Metro Manila falls under DPWH.',
        secondaryAgencies: ['LGU_BARANGAY'],
        jurisdictionZone: jurisdiction.zoneLabel,
      };
    }
    if (isProvincialRoad) {
      return {
        agencyId: 'PROVINCIAL_LGU',
        rationale: 'Provincial road drainage and flood channels fall under the Provincial Engineering Office.',
        secondaryAgencies: ['DPWH', 'LGU_BARANGAY'],
        jurisdictionZone: jurisdiction.zoneLabel,
      };
    }
    return {
      agencyId: 'LGU_BARANGAY',
      rationale: 'Local street gutters, catch basins, and barangay canals fall under City/Municipal Hall & Barangay.',
      secondaryAgencies: jurisdiction.inMetroManila ? ['MMDA', 'DPWH'] : ['PROVINCIAL_LGU', 'DPWH'],
      jurisdictionZone: jurisdiction.zoneLabel,
    };
  }

  if (category === 'water_leaks') {
    const resolvedWater = resolveRegionalAgencyInfo(AGENCIES.MWSS_WATER, locContext);
    return {
      agencyId: 'MWSS_WATER',
      rationale: `Water mains and pipe trench repairs in this area fall under ${resolvedWater.shortName}.`,
      secondaryAgencies: isNationalArtery ? ['DPWH', 'LGU_BARANGAY'] : ['LGU_BARANGAY'],
      jurisdictionZone: `${jurisdiction.zoneLabel} · ${resolvedWater.code}`,
    };
  }

  if (category === 'public_transit') {
    return {
      agencyId: 'DOTR_LTFRB',
      rationale: jurisdiction.transitLineName
        ? `Transit facilities along ${jurisdiction.transitLineName} fall under DOTr & LTFRB.`
        : 'Rail stations, bus bays, and PUV operations fall under DOTr & LTFRB.',
      secondaryAgencies: jurisdiction.inMetroManila ? ['MMDA'] : ['LGU_BARANGAY'],
      jurisdictionZone: jurisdiction.zoneLabel,
    };
  }

  if (category === 'garbage_sanitation') {
    if (jurisdiction.inMetroManila && isNationalArtery) {
      return {
        agencyId: 'MMDA',
        rationale: 'Roadside waste clearing along Metro Manila primary corridors falls under MMDA.',
        secondaryAgencies: ['LGU_BARANGAY'],
        jurisdictionZone: jurisdiction.zoneLabel,
      };
    }
    return {
      agencyId: 'LGU_BARANGAY',
      rationale: 'Curbside garbage collection and sanitation fall under City/Municipal Hall & Barangay.',
      secondaryAgencies: [],
      jurisdictionZone: jurisdiction.zoneLabel,
    };
  }

  if (category === 'streetlights_power') {
    if (text.includes('transformer') || text.includes('brownout') || text.includes('post sparked')) {
      const resolvedPower = resolveRegionalAgencyInfo(AGENCIES.MERALCO_COOP, locContext);
      return {
        agencyId: 'MERALCO_COOP',
        rationale: `Transformers and primary power lines fall under ${resolvedPower.shortName}.`,
        secondaryAgencies: ['LGU_BARANGAY'],
        jurisdictionZone: jurisdiction.zoneLabel,
      };
    }
    if (jurisdiction.inMetroManila && isNationalArtery) {
      return {
        agencyId: 'MMDA',
        rationale: 'Major Metro Manila thoroughfare streetlighting falls under MMDA / DPWH coordination.',
        secondaryAgencies: ['DPWH', 'MERALCO_COOP'],
        jurisdictionZone: jurisdiction.zoneLabel,
      };
    }
    return {
      agencyId: 'LGU_BARANGAY',
      rationale: 'Neighborhood streetlights are maintained by the local city/municipal government and barangay.',
      secondaryAgencies: ['MERALCO_COOP'],
      jurisdictionZone: jurisdiction.zoneLabel,
    };
  }

  if (category === 'sidewalk_hazards') {
    if (jurisdiction.inMetroManila && (isNationalArtery || jurisdiction.arterialRoad?.isMmdaBusway)) {
      return {
        agencyId: 'MMDA',
        rationale: 'Sidewalk maintenance and clearing along Metro Manila arterial roads fall under MMDA.',
        secondaryAgencies: ['LGU_BARANGAY'],
        jurisdictionZone: jurisdiction.zoneLabel,
      };
    }
    return {
      agencyId: 'LGU_BARANGAY',
      rationale: 'Damaged sidewalks and missing manhole covers fall under City/Municipal Engineering & Barangay.',
      secondaryAgencies: jurisdiction.inMetroManila ? ['MMDA'] : ['MWSS_WATER'],
      jurisdictionZone: jurisdiction.zoneLabel,
    };
  }

  if (category === 'illegal_parking_obstruction') {
    if (jurisdiction.inMetroManila && (isNationalArtery || text.includes('mabuhay'))) {
      return {
        agencyId: 'MMDA',
        rationale: 'Illegal parking and obstruction clearing along Metro Manila arterial and Mabuhay lanes fall under MMDA.',
        secondaryAgencies: ['LGU_BARANGAY'],
        jurisdictionZone: jurisdiction.zoneLabel,
      };
    }
    if (!jurisdiction.inMetroManila && isNationalArtery) {
      return {
        agencyId: 'LGU_BARANGAY',
        rationale: 'Road clearing and illegal parking enforcement along local and highway segments fall under local traffic enforcement & Barangay.',
        secondaryAgencies: ['DPWH', 'PROVINCIAL_LGU'],
        jurisdictionZone: jurisdiction.zoneLabel,
      };
    }
    return {
      agencyId: 'LGU_BARANGAY',
      rationale: 'Illegal parking, abandoned vehicles, and road obstructions fall under City/Municipal Traffic Management & Barangay.',
      secondaryAgencies: jurisdiction.inMetroManila ? ['MMDA'] : ['PROVINCIAL_LGU'],
      jurisdictionZone: jurisdiction.zoneLabel,
    };
  }

  if (category === 'encroachment_easement') {
    if (text.includes('creek') || text.includes('river') || text.includes('estero') || text.includes('waterway')) {
      return {
        agencyId: jurisdiction.inMetroManila ? 'MMDA' : 'DENR_EMB',
        rationale: jurisdiction.inMetroManila
          ? 'Estero and waterway easement clearing in Metro Manila falls under MMDA and LGU coordination.'
          : 'Riverbank and waterway easement encroachments fall under DENR and local LGU enforcement.',
        secondaryAgencies: ['LGU_BARANGAY', 'DPWH'],
        jurisdictionZone: jurisdiction.zoneLabel,
      };
    }
    if (jurisdiction.inMetroManila && isNationalArtery) {
      return {
        agencyId: 'MMDA',
        rationale: 'Right-of-way and sidewalk encroachments along Metro Manila primary corridors fall under MMDA.',
        secondaryAgencies: ['LGU_BARANGAY'],
        jurisdictionZone: jurisdiction.zoneLabel,
      };
    }
    return {
      agencyId: 'LGU_BARANGAY',
      rationale: 'Sidewalk colonization, unauthorized structures, and right-of-way encroachments fall under City/Municipal Engineering & Barangay.',
      secondaryAgencies: jurisdiction.inMetroManila ? ['MMDA'] : ['PROVINCIAL_LGU'],
      jurisdictionZone: jurisdiction.zoneLabel,
    };
  }

  if (category === 'traffic_signals_signs') {
    if (jurisdiction.inMetroManila && (isNationalArtery || text.includes('intersection') || text.includes('traffic light'))) {
      return {
        agencyId: 'MMDA',
        rationale: 'Metro Manila traffic signals and major intersection signage fall under MMDA.',
        secondaryAgencies: ['DPWH', 'LGU_BARANGAY'],
        jurisdictionZone: jurisdiction.zoneLabel,
      };
    }
    if (!jurisdiction.inMetroManila && isNationalArtery) {
      return {
        agencyId: 'DPWH',
        rationale: 'Traffic signs and highway markings on national corridors outside NCR fall under DPWH.',
        secondaryAgencies: ['LGU_BARANGAY'],
        jurisdictionZone: jurisdiction.zoneLabel,
      };
    }
    return {
      agencyId: 'LGU_BARANGAY',
      rationale: 'Local traffic signals, crosswalk markings, and street signage fall under City/Municipal Traffic Engineering.',
      secondaryAgencies: jurisdiction.inMetroManila ? ['MMDA'] : ['DPWH'],
      jurisdictionZone: jurisdiction.zoneLabel,
    };
  }

  if (category === 'bridges_structures') {
    if (isNationalArtery || text.includes('bridge') || text.includes('flyover') || text.includes('overpass') || text.includes('seawall')) {
      return {
        agencyId: 'DPWH',
        rationale: 'Bridges, overpasses, and major public civil structures fall under DPWH engineering maintenance.',
        secondaryAgencies: jurisdiction.inMetroManila ? ['MMDA'] : ['PROVINCIAL_LGU', 'LGU_BARANGAY'],
        jurisdictionZone: jurisdiction.zoneLabel,
      };
    }
    if (!jurisdiction.inMetroManila && isProvincialRoad) {
      return {
        agencyId: 'PROVINCIAL_LGU',
        rationale: 'Provincial bridges and public structures fall under the Provincial Engineering Office.',
        secondaryAgencies: ['DPWH', 'LGU_BARANGAY'],
        jurisdictionZone: jurisdiction.zoneLabel,
      };
    }
    return {
      agencyId: 'LGU_BARANGAY',
      rationale: 'Local footbridges, waiting sheds, and neighborhood public structures fall under City/Municipal Engineering.',
      secondaryAgencies: ['DPWH'],
      jurisdictionZone: jurisdiction.zoneLabel,
    };
  }

  if (category === 'fallen_trees_vegetation') {
    if (text.includes('power line') || text.includes('electric wire') || text.includes('pole')) {
      const resolvedPower = resolveRegionalAgencyInfo(AGENCIES.MERALCO_COOP, locContext);
      return {
        agencyId: 'MERALCO_COOP',
        rationale: `Trees entangled in overhead power lines require coordination with ${resolvedPower.shortName}.`,
        secondaryAgencies: ['LGU_BARANGAY', 'DENR_EMB'],
        jurisdictionZone: jurisdiction.zoneLabel,
      };
    }
    if (!jurisdiction.inMetroManila && (isNationalArtery || text.includes('landslide') || text.includes('slope'))) {
      return {
        agencyId: isNationalArtery ? 'DPWH' : 'PROVINCIAL_LGU',
        rationale: isNationalArtery
          ? 'Fallen trees and slope debris along national highways fall under DPWH clearing.'
          : 'Provincial roadside clearing and slope vegetation fall under the Provincial Engineering Office.',
        secondaryAgencies: ['DENR_EMB', 'LGU_BARANGAY'],
        jurisdictionZone: jurisdiction.zoneLabel,
      };
    }
    return {
      agencyId: 'LGU_BARANGAY',
      rationale: 'Fallen tree limbs and overgrown roadside brush fall under City/Municipal Parks & Barangay clearing.',
      secondaryAgencies: ['DENR_EMB'],
      jurisdictionZone: jurisdiction.zoneLabel,
    };
  }

  if (category === 'environmental_pollution') {
    return {
      agencyId: 'DENR_EMB',
      rationale: 'Waterway pollution, illegal runoff, and smoke hazards fall under DENR-EMB and local environment offices.',
      secondaryAgencies: jurisdiction.inMetroManila ? ['MMDA', 'LGU_BARANGAY'] : ['LGU_BARANGAY', 'PROVINCIAL_LGU'],
      jurisdictionZone: jurisdiction.zoneLabel,
    };
  }

  const fallbackInfo = (CATEGORY_LABELS as Record<string, { defaultAgency?: AgencyId }>)[
    category as string
  ];
  return {
    agencyId: fallbackInfo?.defaultAgency || 'LGU_BARANGAY',
    rationale: 'Standard municipal care under City/Municipal Hall and Barangay watch.',
    secondaryAgencies: [],
    jurisdictionZone: jurisdiction.zoneLabel,
  };
}

const ROAD_DEPENDENT_CATEGORIES = new Set<IssueCategory>([
  'roads_potholes',
  'flooding_drainage',
  'garbage_sanitation',
  'streetlights_power',
  'sidewalk_hazards',
  'illegal_parking_obstruction',
  'encroachment_easement',
  'traffic_signals_signs',
]);

/**
 * Reconciles the map-inferred deterministic agency against the photo's visual setting.
 * AI never directly assigns agencies; it only surfaces a visual road-environment signal,
 * and this deterministic check steps in solely when the photo clearly contradicts the
 * reverse-geotagged road jurisdiction (e.g., an eskinita photo pinned on a highway).
 */
export function reconcileJurisdictionWithPhoto(params: {
  category: IssueCategory;
  deterministicResult: AgencyDeductionResult;
  mapContext?: AgencyMapContext;
  visualEnvironment?: VisualRoadEnvironment | null;
  visualContextEvidence?: string;
}): AgencyDeductionResult {
  const {
    category,
    deterministicResult,
    mapContext,
    visualEnvironment,
    visualContextEvidence,
  } = params;

  if (!visualEnvironment || visualEnvironment === 'unknown') {
    return deterministicResult;
  }

  if (!ROAD_DEPENDENT_CATEGORIES.has(category)) {
    return deterministicResult;
  }

  const jurisdiction = resolveJurisdictionFromMap({
    lat: mapContext?.lat,
    lng: mapContext?.lng,
    street: mapContext?.street,
    city: mapContext?.city,
    regionId: mapContext?.regionId,
    roadClass: mapContext?.roadClass,
    roadType: mapContext?.roadType,
  });

  const evidenceText = (visualContextEvidence || '').trim();
  const baseAgency = deterministicResult.agencyId;

  // Contradiction 1: Map/reverse-geotag resolved to a highway/arterial agency (DPWH, MMDA, or Provincial LGU),
  // but the photo unmistakably shows a narrow interior eskinita or residential side street.
  if (
    (visualEnvironment === 'narrow_alley_eskinita' ||
      visualEnvironment === 'residential_side_street') &&
    (baseAgency === 'DPWH' || baseAgency === 'MMDA' || baseAgency === 'PROVINCIAL_LGU')
  ) {
    const visualLabel =
      visualEnvironment === 'narrow_alley_eskinita'
        ? 'a narrow interior alley (eskinita)'
        : 'a residential side street';
    const cue = evidenceText ? ` (${evidenceText})` : '';
    const streetContext = mapContext?.street?.trim()
      ? `${mapContext.street.trim()} (${AGENCIES[baseAgency].code})`
      : AGENCIES[baseAgency].code;

    const explanation = `Photo shows ${visualLabel}${cue}, while the map pin resolved to ${streetContext}. Auto-switched to City Hall & Barangay.`;

    return {
      agencyId: 'LGU_BARANGAY',
      rationale: explanation,
      secondaryAgencies: [baseAgency],
      jurisdictionZone: deterministicResult.jurisdictionZone,
      adjustment: {
        reasonCode: 'photo_shows_local_alley',
        originalAgency: baseAgency,
        adjustedAgency: 'LGU_BARANGAY',
        badgeLabel: 'Adjusted from photo',
        explanation,
      },
    };
  }

  // Contradiction 2: Map/reverse-geotag resolved to a local street (LGU_BARANGAY),
  // but the photo unmistakably shows a multi-lane national highway / arterial thoroughfare.
  if (
    visualEnvironment === 'major_highway_arterial' &&
    baseAgency === 'LGU_BARANGAY'
  ) {
    const targetAgency: AgencyId =
      category === 'roads_potholes'
        ? 'DPWH'
        : jurisdiction.inMetroManila
        ? 'MMDA'
        : category === 'flooding_drainage' || category === 'traffic_signals_signs'
        ? 'DPWH'
        : 'LGU_BARANGAY';

    if (targetAgency !== baseAgency) {
      const cue = evidenceText ? ` (${evidenceText})` : '';
      const explanation = `Photo shows a major arterial highway${cue}, while the map pin resolved to a local street. Auto-switched from LGU to ${AGENCIES[targetAgency].shortName}.`;

      return {
        agencyId: targetAgency,
        rationale: explanation,
        secondaryAgencies: ['LGU_BARANGAY'],
        jurisdictionZone: deterministicResult.jurisdictionZone,
        adjustment: {
          reasonCode: 'photo_shows_major_highway',
          originalAgency: baseAgency,
          adjustedAgency: targetAgency,
          badgeLabel: 'Adjusted from photo',
          explanation,
        },
      };
    }
  }

  return deterministicResult;
}
