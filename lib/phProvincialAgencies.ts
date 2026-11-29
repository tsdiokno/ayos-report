// Location-aware resolver mapping national agency buckets to named Philippine provincial utilities and regional offices.

import type { AgencyInfo, GeoCoordinates } from './types';

export interface RegionalAgencyMatch {
  code: string;
  shortName: string;
  fullName: string;
  hotline?: string;
  phoneCallNumber?: string;
  email?: string;
  portalUrl?: string;
  portalName?: string;
  socialHandle?: string;
}

interface ProvincialUtilityEntry extends RegionalAgencyMatch {
  matchTerms: readonly string[];
}

export interface AgencyLocationContext {
  city?: string;
  province?: string;
  regionId?: string;
  region?: string;
  coordinates?: GeoCoordinates;
}

const MERALCO_SERVICE_TERMS = [
  'manila', 'quezon city', 'makati', 'pasig', 'taguig', 'pasay', 'mandaluyong',
  'paranaque', 'parañaque', 'caloocan', 'marikina', 'muntinlupa', 'las pinas',
  'las piñas', 'valenzuela', 'san juan', 'malabon', 'navotas', 'pateros',
  'metro manila', 'ncr', 'antipolo', 'rizal', 'bacoor', 'dasmarinas', 'dasmariñas',
  'imus', 'cavite', 'calamba', 'santa rosa', 'binan', 'biñan', 'san pedro',
  'cabuyao', 'laguna', 'bulacan', 'malolos', 'meycauayan', 'marilao', 'san jose del monte',
  'lucena', 'tayabas', 'batangas city',
];

const PROVINCIAL_ELECTRIC_COOPS: readonly ProvincialUtilityEntry[] = [
  {
    matchTerms: ['baguio', 'benguet', 'la trinidad', 'itogon', 'tuba'],
    code: 'BENECO',
    shortName: 'BENECO',
    fullName: 'Benguet Electric Cooperative (BENECO)',
    hotline: '(074) 619-1400 / 0917-823-6326',
    phoneCallNumber: '0746191400',
    email: 'customercare@beneco.com.ph',
    portalUrl: 'https://www.beneco.com.ph',
    portalName: 'BENECO Consumer Care',
    socialHandle: '@beneco_inc',
  },
  {
    matchTerms: ['cebu city', 'mandaue', 'talisay', 'minglanilla', 'consolacion', 'liloan', 'naga, cebu', 'san fernando, cebu'],
    code: 'VECO',
    shortName: 'Visayan Electric (VECO)',
    fullName: 'Visayan Electric Company (VECO)',
    hotline: '(032) 230-8326',
    phoneCallNumber: '0322308326',
    email: 'info@visayanelectric.com',
    portalUrl: 'https://www.visayanelectric.com',
    portalName: 'Visayan Electric Customer Desk',
    socialHandle: '@visayanelectric',
  },
  {
    matchTerms: ['lapu-lapu', 'lapu lapu', 'mactan', 'cordova'],
    code: 'MECO',
    shortName: 'MECO',
    fullName: 'Mactan Electric Company (MECO)',
    hotline: '(032) 340-3330',
    phoneCallNumber: '0323403330',
    socialHandle: '@mactanelectric',
  },
  {
    matchTerms: ['cebu', 'toledo', 'bogo', 'carcar', 'danao'],
    code: 'CEBECO',
    shortName: 'CEBECO',
    fullName: 'Cebu Electric Cooperative (CEBECO I / II / III)',
    hotline: '(032) 488-9004 / 8888',
    phoneCallNumber: '8888',
  },
  {
    matchTerms: ['davao city', 'davao del sur', 'panabo', 'tagum', 'davao del norte'],
    code: 'DLPC',
    shortName: 'Davao Light',
    fullName: 'Davao Light and Power Co.',
    hotline: '(082) 229-3572',
    phoneCallNumber: '0822293572',
    email: 'davaolight@aboitiz.com',
    portalUrl: 'https://www.davaolight.com',
    portalName: 'Davao Light Support',
    socialHandle: '@DavaoLight',
  },
  {
    matchTerms: ['iloilo city'],
    code: 'MORE POWER',
    shortName: 'MORE Power',
    fullName: 'MORE Electric and Power Corporation (Iloilo City)',
    hotline: '(033) 327-2000',
    phoneCallNumber: '0333272000',
    socialHandle: '@MOREPowerIloilo',
  },
  {
    matchTerms: ['iloilo', 'passi', 'oton', 'pavia', 'santa barbara'],
    code: 'ILECO',
    shortName: 'ILECO',
    fullName: 'Iloilo Electric Cooperative (ILECO I / II / III)',
    hotline: '(033) 333-1122 / 8888',
    phoneCallNumber: '8888',
  },
  {
    matchTerms: ['angeles', 'clark'],
    code: 'AEC',
    shortName: 'Angeles Electric',
    fullName: 'Angeles Electric Corporation (AEC)',
    hotline: '(045) 888-2888',
    phoneCallNumber: '0458882888',
  },
  {
    matchTerms: ['san fernando', 'pampanga'],
    code: 'SFELAPCO / PELCO',
    shortName: 'SFELAPCO / PELCO',
    fullName: 'San Fernando Electric Light & Power / Pampanga Electric Co-ops',
    hotline: '(045) 961-2711 / 8888',
    phoneCallNumber: '0459612711',
  },
  {
    matchTerms: ['batangas', 'lipa', 'tanauan', 'nasugbu', 'balayan'],
    code: 'BATELEC',
    shortName: 'BATELEC',
    fullName: 'Batangas Electric Cooperative (BATELEC I / II)',
    hotline: '(043) 756-1025 / 8888',
    phoneCallNumber: '8888',
  },
  {
    matchTerms: ['naga', 'camarines sur', 'pili', 'iriga'],
    code: 'CASURECO',
    shortName: 'CASURECO',
    fullName: 'Camarines Sur Electric Cooperative (CASURECO)',
    hotline: '(054) 473-2000 / 8888',
    phoneCallNumber: '8888',
  },
  {
    matchTerms: ['legazpi', 'albay', 'tabaco', 'ligao'],
    code: 'ALECO',
    shortName: 'ALECO',
    fullName: 'Albay Electric Cooperative (ALECO)',
    hotline: '(052) 480-0816 / 8888',
    phoneCallNumber: '8888',
  },
  {
    matchTerms: ['cagayan de oro', 'misamis oriental'],
    code: 'CEPALCO',
    shortName: 'CEPALCO / MORESCO',
    fullName: 'Cagayan Electric Power & Light Co. / MORESCO',
    hotline: '(088) 856-5677',
    phoneCallNumber: '0888565677',
  },
  {
    matchTerms: ['bacolod', 'negros occidental'],
    code: 'NEPC / NOCECO',
    shortName: 'Negros Power / NOCECO',
    fullName: 'Negros Electric and Power Corp. / Negros Occidental Co-ops',
    hotline: '(034) 435-3640 / 8888',
    phoneCallNumber: '8888',
  },
  {
    matchTerms: ['zamboanga'],
    code: 'ZAMCELCO',
    shortName: 'ZAMCELCO',
    fullName: 'Zamboanga City Electric Cooperative (ZAMCELCO)',
    hotline: '(062) 991-2117 / 8888',
    phoneCallNumber: '8888',
  },
  {
    matchTerms: ['general santos', 'gensan', 'koronadal', 'south cotabato'],
    code: 'SOCOTECO',
    shortName: 'SOCOTECO',
    fullName: 'South Cotabato Electric Cooperative (SOCOTECO I / II)',
    hotline: '(083) 552-3330 / 8888',
    phoneCallNumber: '8888',
  },
  {
    matchTerms: ['tacloban', 'leyte', 'ormoc'],
    code: 'LEYECO',
    shortName: 'LEYECO',
    fullName: 'Leyte Electric Cooperative (LEYECO)',
    hotline: '(053) 832-0800 / 8888',
    phoneCallNumber: '8888',
  },
  {
    matchTerms: ['puerto princesa', 'palawan'],
    code: 'PALECO',
    shortName: 'PALECO',
    fullName: 'Palawan Electric Cooperative (PALECO)',
    hotline: '(048) 433-2001 / 8888',
    phoneCallNumber: '8888',
  },
  {
    matchTerms: ['dagupan', 'pangasinan', 'urdaneta', 'alaminos'],
    code: 'DECORP / PANELCO',
    shortName: 'DECORP / PANELCO',
    fullName: 'Dagupan Electric Corp. / Pangasinan Electric Cooperatives',
    hotline: '(075) 522-2700 / 8888',
    phoneCallNumber: '8888',
  },
  {
    matchTerms: ['la union', 'san fernando, la union'],
    code: 'LUELCO',
    shortName: 'LUELCO',
    fullName: 'La Union Electric Cooperative (LUELCO)',
    hotline: '(072) 607-1208 / 8888',
    phoneCallNumber: '8888',
  },
  {
    matchTerms: ['laoag', 'ilocos norte'],
    code: 'INEC',
    shortName: 'INEC',
    fullName: 'Ilocos Norte Electric Cooperative (INEC)',
    hotline: '(077) 772-1231 / 8888',
    phoneCallNumber: '8888',
  },
  {
    matchTerms: ['vigan', 'ilocos sur'],
    code: 'ISECO',
    shortName: 'ISECO',
    fullName: 'Ilocos Sur Electric Cooperative (ISECO)',
    hotline: '(077) 722-2244 / 8888',
    phoneCallNumber: '8888',
  },
  {
    matchTerms: ['tuguegarao', 'cagayan'],
    code: 'CAGELCO',
    shortName: 'CAGELCO',
    fullName: 'Cagayan Electric Cooperative (CAGELCO I / II)',
    hotline: '(078) 844-1662 / 8888',
    phoneCallNumber: '8888',
  },
  {
    matchTerms: ['santiago', 'ilagan', 'isabela'],
    code: 'ISELCO',
    shortName: 'ISELCO',
    fullName: 'Isabela Electric Cooperative (ISELCO I / II)',
    hotline: '(078) 682-8122 / 8888',
    phoneCallNumber: '8888',
  },
  {
    matchTerms: ['tarlac'],
    code: 'TARELCO',
    shortName: 'TARELCO',
    fullName: 'Tarlac Electric Cooperative (TARELCO / TEI)',
    hotline: '(045) 982-0901 / 8888',
    phoneCallNumber: '8888',
  },
  {
    matchTerms: ['cabanatuan', 'nueva ecija'],
    code: 'NEECO',
    shortName: 'NEECO / CELCOR',
    fullName: 'Nueva Ecija Electric Cooperative (NEECO)',
    hotline: '(044) 463-1122 / 8888',
    phoneCallNumber: '8888',
  },
  {
    matchTerms: ['tagbilaran', 'bohol'],
    code: 'BOHECO',
    shortName: 'BOHECO / BLCI',
    fullName: 'Bohol Electric Cooperative / Bohol Light',
    hotline: '(038) 411-3144 / 8888',
    phoneCallNumber: '8888',
  },
  {
    matchTerms: ['butuan', 'agusan'],
    code: 'ANECO',
    shortName: 'ANECO',
    fullName: 'Agusan del Norte Electric Cooperative (ANECO)',
    hotline: '(085) 342-1934 / 8888',
    phoneCallNumber: '8888',
  },
];

const PROVINCIAL_WATER_DISTRICTS: readonly ProvincialUtilityEntry[] = [
  {
    matchTerms: ['baguio', 'benguet'],
    code: 'BAWADI',
    shortName: 'BAWADI',
    fullName: 'Baguio Water District (BAWADI)',
    hotline: '(074) 442-3456',
    phoneCallNumber: '0744423456',
    email: 'customercare@bawadi.gov.ph',
    portalUrl: 'https://bawadi.gov.ph',
    portalName: 'Baguio Water District Desk',
    socialHandle: '@BaguioWater',
  },
  {
    matchTerms: ['cebu city', 'mandaue', 'lapu-lapu', 'talisay', 'cebu'],
    code: 'MCWD',
    shortName: 'MCWD',
    fullName: 'Metro Cebu Water District (MCWD)',
    hotline: '(032) 254-8434',
    phoneCallNumber: '0322548434',
    email: 'customercare@mcwd.gov.ph',
    portalUrl: 'https://www.mcwd.gov.ph',
    portalName: 'MCWD Public Assistance',
    socialHandle: '@MCWD_Official',
  },
  {
    matchTerms: ['davao city', 'davao del sur'],
    code: 'DCWD',
    shortName: 'DCWD',
    fullName: 'Davao City Water District (DCWD)',
    hotline: '(082) 235-3293',
    phoneCallNumber: '0822353293',
    email: 'customercare@davao-water.gov.ph',
    portalUrl: 'https://www.davao-water.gov.ph',
    portalName: 'DCWD Customer Care',
    socialHandle: '@davaowater',
  },
  {
    matchTerms: ['iloilo'],
    code: 'MIWD / MPIW',
    shortName: 'Metro Iloilo Water',
    fullName: 'Metro Iloilo Water District (MIWD / Metro Pacific Iloilo Water)',
    hotline: '(033) 337-1111',
    phoneCallNumber: '0333371111',
  },
  {
    matchTerms: ['cagayan de oro', 'misamis oriental'],
    code: 'COWD',
    shortName: 'COWD',
    fullName: 'Cagayan de Oro Water District (COWD)',
    hotline: '(088) 856-4347',
    phoneCallNumber: '0888564347',
  },
  {
    matchTerms: ['zamboanga'],
    code: 'ZCWD',
    shortName: 'ZCWD',
    fullName: 'Zamboanga City Water District (ZCWD)',
    hotline: '(062) 991-1556',
    phoneCallNumber: '0629911556',
  },
  {
    matchTerms: ['bacolod', 'negros occidental'],
    code: 'BACIWA',
    shortName: 'BACIWA / PrimeWater',
    fullName: 'Bacolod City Water District (BACIWA)',
    hotline: '(034) 434-7063',
    phoneCallNumber: '0344347063',
  },
  {
    matchTerms: ['san fernando', 'pampanga', 'angeles'],
    code: 'WATER DISTRICT',
    shortName: 'Pampanga Water District',
    fullName: 'City of San Fernando / Angeles City Water District',
    hotline: '(045) 961-3148 / 8888',
    phoneCallNumber: '8888',
  },
  {
    matchTerms: ['laguna', 'calamba', 'santa rosa', 'binan', 'biñan'],
    code: 'LAGUNA WATER',
    shortName: 'Laguna Water / Local WD',
    fullName: 'Laguna Water / Local Municipal Water District',
    hotline: '(049) 502-8800 / 8888',
    phoneCallNumber: '8888',
  },
  {
    matchTerms: ['batangas', 'lipa'],
    code: 'WATER DISTRICT',
    shortName: 'Batangas Water District',
    fullName: 'Batangas / Metro Lipa Water District',
    hotline: '(043) 723-1991 / 8888',
    phoneCallNumber: '8888',
  },
];

const MANILA_WATER_EAST_CITIES = [
  'makati', 'pasig', 'marikina', 'mandaluyong', 'san juan', 'taguig', 'pateros',
  'antipolo', 'rizal', 'cainta', 'taytay', 'binangonan', 'angono',
];

const MAYNILAD_WEST_CITIES = [
  'manila', 'caloocan', 'malabon', 'navotas', 'valenzuela', 'pasay',
  'paranaque', 'parañaque', 'las pinas', 'las piñas', 'muntinlupa',
  'bacoor', 'imus', 'kawit', 'cavite',
];

function buildLocationHaystack(loc?: AgencyLocationContext): string {
  if (!loc) return '';
  return `${loc.city || ''} ${loc.province || ''} ${loc.regionId || ''} ${loc.region || ''}`
    .toLowerCase()
    .trim();
}

function isInNcrContext(loc?: AgencyLocationContext): boolean {
  if (!loc) return false;
  if (loc.regionId === 'NCR') return true;
  const hay = buildLocationHaystack(loc);
  if (hay.includes('metro manila') || hay.includes('ncr')) return true;
  if (loc.coordinates) {
    const { lat, lng } = loc.coordinates;
    if (lat >= 14.35 && lat <= 14.79 && lng >= 120.9 && lng <= 121.14) return true;
  }
  return false;
}

function findUtilityMatch(
  entries: readonly ProvincialUtilityEntry[],
  haystack: string
): ProvincialUtilityEntry | null {
  if (!haystack) return null;
  for (const entry of entries) {
    if (entry.matchTerms.some((term) => haystack.includes(term))) {
      return entry;
    }
  }
  return null;
}

function formatPlaceLabel(loc?: AgencyLocationContext): string {
  const city = loc?.city?.trim();
  const province = loc?.province?.trim();
  if (city && province && province.toLowerCase() !== city.toLowerCase()) {
    return `${city}, ${province}`;
  }
  return city || province || '';
}

/**
 * Resolves a canonical `AgencyId` + pinned Philippine location into the closest helpful
 * regional/provincial agency or utility name, hotline, and contact details.
 */
export function resolveRegionalAgencyInfo(
  baseAgency: AgencyInfo,
  location?: AgencyLocationContext
): AgencyInfo {
  if (!location) return baseAgency;
  const haystack = buildLocationHaystack(location);
  const inNcr = isInNcrContext(location);
  const placeLabel = formatPlaceLabel(location);
  const cityOrProv = location.city?.trim() || location.province?.trim();
  const provinceLabel = location.province?.trim();

  if (baseAgency.id === 'MERALCO_COOP') {
    const provMatch = findUtilityMatch(PROVINCIAL_ELECTRIC_COOPS, haystack);
    if (provMatch && !inNcr) {
      return {
        ...baseAgency,
        code: provMatch.code,
        shortName: provMatch.shortName,
        fullName: provMatch.fullName,
        hotline: provMatch.hotline || baseAgency.hotline,
        phoneCallNumber: provMatch.phoneCallNumber || baseAgency.phoneCallNumber,
        email: provMatch.email || 'complaints@nea.gov.ph',
        complaintPortalUrl: provMatch.portalUrl || 'https://8888.gov.ph',
        portalName: provMatch.portalName || `${provMatch.code} / 8888 Action Desk`,
        socialHandle: provMatch.socialHandle || baseAgency.socialHandle,
      };
    }

    const isMeralco =
      inNcr ||
      location.regionId === 'REGION_4A' ||
      MERALCO_SERVICE_TERMS.some((term) => haystack.includes(term));

    if (isMeralco) {
      return {
        ...baseAgency,
        code: 'MERALCO',
        shortName: 'Meralco',
        fullName: 'Manila Electric Company (Meralco)',
      };
    }

    const areaSuffix = placeLabel ? ` (${placeLabel})` : '';
    return {
      ...baseAgency,
      code: 'ELECTRIC CO-OP',
      shortName: cityOrProv ? `${cityOrProv} Electric Co-op` : 'Local Electric Co-op',
      fullName: `Local Electric Cooperative${areaSuffix} / NEA`,
      hotline: '8888 Citizens Hotline / Local Electric Co-op',
      phoneCallNumber: '8888',
      email: 'complaints@nea.gov.ph',
      complaintPortalUrl: 'https://8888.gov.ph',
      portalName: 'NEA / 8888 Citizens Complaint Portal',
      socialHandle: '@NEAgovph',
    };
  }

  if (baseAgency.id === 'MWSS_WATER') {
    const provWater = findUtilityMatch(PROVINCIAL_WATER_DISTRICTS, haystack);
    if (provWater && !inNcr) {
      return {
        ...baseAgency,
        code: provWater.code,
        shortName: provWater.shortName,
        fullName: provWater.fullName,
        hotline: provWater.hotline || '8888 Citizens Hotline',
        phoneCallNumber: provWater.phoneCallNumber || '8888',
        email: provWater.email || '8888@op.gov.ph',
        complaintPortalUrl: provWater.portalUrl || 'https://8888.gov.ph',
        portalName: provWater.portalName || `${provWater.code} / 8888 Portal`,
        socialHandle: provWater.socialHandle || '@LWUA_Official',
      };
    }

    if (inNcr || haystack.includes('rizal') || haystack.includes('cavite')) {
      if (MANILA_WATER_EAST_CITIES.some((t) => haystack.includes(t))) {
        return {
          ...baseAgency,
          code: 'MANILA WATER',
          shortName: 'Manila Water',
          fullName: 'Manila Water Company (MWSS East Zone)',
          hotline: '1627',
          phoneCallNumber: '1627',
          email: 'customercare@manilawater.com',
          complaintPortalUrl: 'https://www.manilawater.com',
          portalName: 'Manila Water Customer Desk',
          socialHandle: '@ManilaWaterCorp',
        };
      }
      if (MAYNILAD_WEST_CITIES.some((t) => haystack.includes(t))) {
        return {
          ...baseAgency,
          code: 'MAYNILAD',
          shortName: 'Maynilad Water',
          fullName: 'Maynilad Water Services (MWSS West Zone)',
          hotline: '1626',
          phoneCallNumber: '1626',
          email: 'customer.helpdesk@mayniladwater.com.ph',
          complaintPortalUrl: 'https://www.mayniladwater.com.ph',
          portalName: 'Maynilad Customer Desk',
          socialHandle: '@maynilad',
        };
      }
      return baseAgency;
    }

    const areaSuffix = placeLabel ? ` (${placeLabel})` : '';
    return {
      ...baseAgency,
      code: 'WATER DISTRICT',
      shortName: cityOrProv ? `${cityOrProv} Water District` : 'Local Water District',
      fullName: `Local Water District${areaSuffix} / LWUA`,
      hotline: '8888 Citizens Hotline / Local Water District',
      phoneCallNumber: '8888',
      email: 'complaints@lwua.gov.ph',
      complaintPortalUrl: 'https://8888.gov.ph',
      portalName: 'LWUA / 8888 Citizens Complaint Portal',
      socialHandle: '@LWUA_Official',
    };
  }

  if (baseAgency.id === 'DPWH') {
    if (inNcr) {
      return {
        ...baseAgency,
        fullName: 'DPWH NCR Regional / District Engineering Office',
      };
    }
    const officeTarget = provinceLabel && provinceLabel !== 'Metro Manila' ? provinceLabel : cityOrProv;
    if (officeTarget) {
      return {
        ...baseAgency,
        shortName: `DPWH ${officeTarget} DEO`,
        fullName: `DPWH ${officeTarget} District Engineering Office`,
      };
    }
    return baseAgency;
  }

  if (baseAgency.id === 'LGU_BARANGAY' && cityOrProv) {
    return {
      ...baseAgency,
      shortName: `${cityOrProv} LGU & Barangay`,
      fullName: `${cityOrProv} Engineering Office & Barangay Council`,
    };
  }

  if (baseAgency.id === 'PROVINCIAL_LGU') {
    const targetProv =
      provinceLabel && provinceLabel.toLowerCase() !== 'metro manila'
        ? provinceLabel
        : cityOrProv;
    if (targetProv) {
      return {
        ...baseAgency,
        shortName: `${targetProv} Provincial Gov't`,
        fullName: `Provincial Government & Engineering Office of ${targetProv}`,
      };
    }
    return baseAgency;
  }

  if (baseAgency.id === 'DENR_EMB' && !inNcr && (location.region || provinceLabel)) {
    const regName = location.region || provinceLabel;
    return {
      ...baseAgency,
      shortName: `DENR-EMB (${regName})`,
      fullName: `DENR Environmental Management Bureau · ${regName}`,
    };
  }

  return baseAgency;
}
