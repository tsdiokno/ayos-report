export interface RegionData {
  id: string;
  name: string;
  shortName: string;
  cities: CityData[];
}

export interface CityData {
  id: string;
  name: string;
  province: string;
  regionId: string;
  barangays: string[];
}

export const PH_NCR_CITIES: CityData[] = [
  {
    id: 'quezon_city',
    name: 'Quezon City',
    province: 'Metro Manila',
    regionId: 'NCR',
    barangays: [
      'Batasan Hills',
      'Commonwealth',
      'Holy Spirit',
      'Bagong Silangan',
      'Greater Lagro',
      'Fairview',
      'Payatas',
      'Diliman / UP Campus',
      'Cubao (Kaunlaran)',
      'Loyola Heights',
      'Tatalon',
      'Kamuning',
      'Project 6',
      'Novaliches Proper',
      'San Bartolome',
    ],
  },
  {
    id: 'city_of_manila',
    name: 'City of Manila',
    province: 'Metro Manila',
    regionId: 'NCR',
    barangays: [
      'Tondo (Zone 1-9)',
      'Binondo',
      'Sta. Cruz',
      'Sampaloc',
      'Quiapo',
      'San Miguel',
      'Ermita',
      'Malate',
      'Paco',
      'Pandacan',
      'Santa Ana',
      'Intramuros',
      'Port Area',
    ],
  },
  {
    id: 'makati_city',
    name: 'Makati City',
    province: 'Metro Manila',
    regionId: 'NCR',
    barangays: [
      'Poblacion',
      'Bel-Air',
      'San Lorenzo',
      'Guadalupe Nuevo',
      'Guadalupe Viejo',
      'Pio del Pilar',
      'Bangkal',
      'Palanan',
      'San Antonio',
      'Pembo',
      'Comembo',
      'Valenzuela',
    ],
  },
  {
    id: 'pasig_city',
    name: 'Pasig City',
    province: 'Metro Manila',
    regionId: 'NCR',
    barangays: [
      'San Antonio (Ortigas)',
      'Kapitolyo',
      'Kapasigan',
      'Ugong',
      'Santolan',
      'Rosario',
      'Maybunga',
      'Caniogan',
      'Pinagbuhatan',
      'Manggahan',
      'Bagong Ilog',
    ],
  },
  {
    id: 'taguig_city',
    name: 'Taguig City',
    province: 'Metro Manila',
    regionId: 'NCR',
    barangays: [
      'Fort Bonifacio (BGC)',
      'Ususan',
      'Tuktukan',
      'Bagumbayan',
      'Western Bicutan',
      'Upper Bicutan',
      'Signal Village',
      'Hagonoy',
      'Ibayo-Tipas',
      'Pinagsama',
    ],
  },
  {
    id: 'pasay_city',
    name: 'Pasay City',
    province: 'Metro Manila',
    regionId: 'NCR',
    barangays: [
      'San Isidro (Buendia/Taft)',
      'Barangay 76 (MOA Complex)',
      'Barangay 183 (Villamor/Airport)',
      'Malibay',
      'Maricaban',
      'San Jose',
      'San Rafael',
      'Barangay 14',
      'Barangay 41',
    ],
  },
  {
    id: 'mandaluyong_city',
    name: 'Mandaluyong City',
    province: 'Metro Manila',
    regionId: 'NCR',
    barangays: [
      'Wack-Wack Greenhills',
      'Highway Hills (EDSA)',
      'Plainview',
      'Hulo',
      'Barangka Ilaya',
      'Barangka Ibaba',
      'Malamig',
      'Addition Hills',
      'Pleasant Hills',
    ],
  },
  {
    id: 'paranaque_city',
    name: 'Parañaque City',
    province: 'Metro Manila',
    regionId: 'NCR',
    barangays: [
      'San Dionisio (Sucat)',
      'BF Homes',
      'Baclaran',
      'Tambo',
      'Don Bosco',
      'Sun Valley',
      'Moonwalk',
      'San Antonio',
      'La Huerta',
    ],
  },
  {
    id: 'caloocan_city',
    name: 'Caloocan City',
    province: 'Metro Manila',
    regionId: 'NCR',
    barangays: [
      'Bagong Silang (Barangay 176)',
      'Barangay 12 (Monumento)',
      'Barangay 171 (Bagumbong)',
      'Camarin (Barangay 174)',
      'Grace Park West',
      'Grace Park East',
      'Maypajo',
      'Barangay 168 (Deparo)',
    ],
  },
  {
    id: 'marikina_city',
    name: 'Marikina City',
    province: 'Metro Manila',
    regionId: 'NCR',
    barangays: [
      'Concepcion Uno',
      'Concepcion Dos',
      'Marikina Heights',
      'Barangka',
      'Industrial Valley',
      'San Roque',
      'Sto. Niño',
      'Tumana',
      'Malanday',
    ],
  },
  {
    id: 'muntinlupa_city',
    name: 'Muntinlupa City',
    province: 'Metro Manila',
    regionId: 'NCR',
    barangays: [
      'Alabang',
      'Ayala Alabang',
      'Putatan',
      'Poblacion',
      'Tunasan',
      'Bayanan',
      'Sucat',
      'Cupang',
      'Buli',
    ],
  },
  {
    id: 'las_pinas_city',
    name: 'Las Piñas City',
    province: 'Metro Manila',
    regionId: 'NCR',
    barangays: [
      'Pamplona Tres',
      'Pamplona Uno',
      'BF International / CAA',
      'Pulang Lupa Uno',
      'Pulang Lupa Dos',
      'Talon Uno',
      'Talon Singko',
      'Almanza Uno',
      'Zapote',
    ],
  },
  {
    id: 'valenzuela_city',
    name: 'Valenzuela City',
    province: 'Metro Manila',
    regionId: 'NCR',
    barangays: [
      'Karuhatan',
      'Malinta',
      'Gen. T. de Leon',
      'Malanday',
      'Marulas',
      'Poblacion',
      'Punturin',
      'Ugong',
    ],
  },
];

export const PH_REGIONS: RegionData[] = [
  {
    id: 'NCR',
    name: 'National Capital Region (Metro Manila)',
    shortName: 'NCR',
    cities: PH_NCR_CITIES,
  },
  {
    id: 'REGION_4A',
    name: 'Region IV-A (CALABARZON)',
    shortName: 'Region IV-A',
    cities: [
      {
        id: 'antipolo_city',
        name: 'Antipolo City',
        province: 'Rizal',
        regionId: 'REGION_4A',
        barangays: [
          'San Roque',
          'Dela Paz',
          'Mayamot (Marcos Highway)',
          'Mambugan',
          'Cupang',
          'Sta. Cruz',
          'Beverly Hills',
          'Bagong Nayon',
        ],
      },
      {
        id: 'bacoor_city',
        name: 'Bacoor City',
        province: 'Cavite',
        regionId: 'REGION_4A',
        barangays: [
          'Molino III',
          'Molino IV',
          'Talaba IV (Aguinaldo Hwy)',
          'Habay II',
          'Niog I',
          'Zapote V',
          'Panapaan',
          'Mambog',
        ],
      },
      {
        id: 'dasmarinas_city',
        name: 'Dasmariñas City',
        province: 'Cavite',
        regionId: 'REGION_4A',
        barangays: [
          'Salawag',
          'Paliparan III',
          'Burol Main',
          'Zone I (Poblacion)',
          'Salitran II',
          'Sampaloc I',
          'Langkaan I',
        ],
      },
      {
        id: 'calamba_city',
        name: 'Calamba City',
        province: 'Laguna',
        regionId: 'REGION_4A',
        barangays: [
          'Canlubang',
          'Real (Crossing)',
          'Parian',
          'Poblacion I',
          'Halang',
          'Bucal',
          'Turbina',
          'Mayapa',
        ],
      },
    ],
  },
  {
    id: 'REGION_3',
    name: 'Region III (Central Luzon)',
    shortName: 'Region III',
    cities: [
      {
        id: 'san_fernando_pampanga',
        name: 'City of San Fernando',
        province: 'Pampanga',
        regionId: 'REGION_3',
        barangays: [
          'Dolores (MacArthur Hwy)',
          'San Agustin',
          'San Jose',
          'Sindalan',
          'Telabastagan',
          'Santo Rosario',
          'San Nicolas',
        ],
      },
      {
        id: 'angeles_city',
        name: 'Angeles City',
        province: 'Pampanga',
        regionId: 'REGION_3',
        barangays: [
          'Balibago',
          'Malabanias',
          'Anunas',
          'Pandan',
          'Cutcut',
          'Santo Rosario',
          'Pulung Maragul',
        ],
      },
    ],
  },
  {
    id: 'CAR',
    name: 'Cordillera Administrative Region (CAR)',
    shortName: 'CAR',
    cities: [
      {
        id: 'baguio_city',
        name: 'Baguio City',
        province: 'Benguet',
        regionId: 'CAR',
        barangays: [
          'Session Road',
          'Burnham-Legarda',
          'Camp 7',
          'Irisan',
          'Loakan Proper',
          'Bakakeng Central',
          'Pacdal',
        ],
      },
    ],
  },
  {
    id: 'REGION_6',
    name: 'Region VI (Western Visayas)',
    shortName: 'Region VI',
    cities: [
      {
        id: 'iloilo_city',
        name: 'Iloilo City',
        province: 'Iloilo',
        regionId: 'REGION_6',
        barangays: [
          'City Proper',
          'Jaro',
          'Mandurriao',
          'Molo',
          'La Paz',
          'Arevalo',
        ],
      },
    ],
  },
  {
    id: 'REGION_7',
    name: 'Region VII (Central Visayas)',
    shortName: 'Region VII',
    cities: [
      {
        id: 'cebu_city',
        name: 'Cebu City',
        province: 'Cebu',
        regionId: 'REGION_7',
        barangays: [
          'Lahug (IT Park)',
          'Mabolo',
          'Guadalupe',
          'Banilad',
          'Kasambagan',
          'Poblacion Pardo',
          'Labangon',
          'Talamban',
          'T. Padilla',
          'Capitol Site',
        ],
      },
      {
        id: 'mandaue_city',
        name: 'Mandaue City',
        province: 'Cebu',
        regionId: 'REGION_7',
        barangays: [
          'Subangdaku',
          'Tipolo',
          'Centro',
          'Bakilid',
          'Banilad',
          'Alang-alang',
          'Guizo',
        ],
      },
    ],
  },
  {
    id: 'REGION_11',
    name: 'Region XI (Davao Region)',
    shortName: 'Region XI',
    cities: [
      {
        id: 'davao_city',
        name: 'Davao City',
        province: 'Davao del Sur',
        regionId: 'REGION_11',
        barangays: [
          'Poblacion (Districts 1-11)',
          'Buhangin Proper',
          'Matina Crossing',
          'Talomo Proper',
          'Agdao Proper',
          'Sasa',
          'Toril Proper',
          'Bucana',
          'Catalunan Grande',
        ],
      },
    ],
  },
];

// Helper to get all cities in flat array
const ALL_PREDETERMINED_CITIES: CityData[] = PH_REGIONS.flatMap((r) => r.cities);

// Helper to find a city by name or id
export function getCityByName(name: string): CityData | undefined {
  return ALL_PREDETERMINED_CITIES.find(
    (c) => c.name.toLowerCase() === name.toLowerCase() || c.id === name
  );
}

/**
 * Helper to get barangays for a given city name.
 *
 * An LGU outside the curated list has no known barangay vocabulary, so the answer is empty.
 * The previous fallback (`['Barangay Central', 'Poblacion', 'San Jose']`) offered filter options
 * that no report could ever match.
 */
export function getBarangaysForCity(cityName: string): string[] {
  const city = getCityByName(cityName);
  return city ? city.barangays : [];
}
