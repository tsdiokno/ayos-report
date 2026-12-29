export const DB_SCHEMA_VERSION = 3;

export const AGENCY_IDS = [
  'DPWH',
  'MMDA',
  'LGU_BARANGAY',
  'PROVINCIAL_LGU',
  'DENR_EMB',
  'MERALCO_COOP',
  'MWSS_WATER',
  'DOTR_LTFRB',
  'TELCO_DICT',
  'BFP_PNP',
] as const;

export type AgencyId = (typeof AGENCY_IDS)[number];

export const ISSUE_CATEGORIES = [
  'roads_potholes',
  'spaghetti_wires',
  'flooding_drainage',
  'garbage_sanitation',
  'streetlights_power',
  'public_transit',
  'water_leaks',
  'sidewalk_hazards',
  'illegal_parking_obstruction',
  'encroachment_easement',
  'traffic_signals_signs',
  'bridges_structures',
  'fallen_trees_vegetation',
  'environmental_pollution',
] as const;

export type IssueCategory = (typeof ISSUE_CATEGORIES)[number];

export type ReportStatus =
  | 'reported'
  | 'viral_neglect'
  | 'acknowledged'
  | 'in_progress'
  | 'resolved';

export type ReportSeverity = 'critical' | 'high' | 'moderate';

export interface GeoCoordinates {
  lat: number;
  lng: number;
}

export const REVERSE_GEOCODE_ROAD_CLASSES = [
  'national_highway',
  'city_arterial',
  'local_street_or_alley',
  'unknown',
] as const;

export type ReverseGeocodeRoadClass = (typeof REVERSE_GEOCODE_ROAD_CLASSES)[number];

/**
 * How a report's pin was produced. Single home for these four values: the client tags them in
 * `lib/reportLocationDisclosure.ts`, the write schema accepts only these, and the card copy lives
 * in `describeLocationSource`.
 */
export const REPORT_LOCATION_SOURCES = ['exif', 'device_gps', 'manual_pin', 'search_pin'] as const;

export type ReportLocationSource = (typeof REPORT_LOCATION_SOURCES)[number];

export type VisualRoadEnvironment =
  | 'narrow_alley_eskinita'
  | 'residential_side_street'
  | 'major_highway_arterial'
  | 'transit_station_facility'
  | 'unknown';

export interface AgencyContradictionAdjustment {
  reasonCode: 'photo_shows_local_alley' | 'photo_shows_major_highway';
  originalAgency: AgencyId;
  adjustedAgency: AgencyId;
  badgeLabel: string;
  explanation: string;
}

export interface ReportLocation {
  street: string;
  barangay: string;
  city: string;
  /** PSGC code of the resolved city/municipality (`PH0102801`), the jurisdiction routing key. */
  cityCode?: string;
  province: string;
  regionId?: string;
  region?: string;
  landmark?: string;
  coordinates?: GeoCoordinates;
  /** OSM/road-name inferred road class, saved with the pin but not authoritative by itself. */
  roadClass?: ReverseGeocodeRoadClass;
  /** Provenance of `coordinates`; recorded at submit, never re-derived on read. */
  source?: ReportLocationSource;
  /** Horizontal accuracy radius in metres, when the acquisition reported one. */
  accuracyMeters?: number;
}

/**
 * Normalized persisted entity for a citizen fix verification proof.
 * Stored independently from `ReportRecord` so proof photos do not bloat feed documents.
 */
export interface FixProofRecord {
  id: string;
  schemaVersion: number;
  reportId: string;
  imageUrl: string;
  imageBytes?: number;
  submittedAt: string;
  contributorAlias: string;
  isDemo?: boolean;
  compactedAt?: string | null;
  archivedAt?: string | null;
}

/**
 * Client-supplied provenance for a fix photo. The server re-derives the deterministic
 * evidence tier from these raw facts; tier definitions, weights and radii are server-only.
 */
export interface FixPhotoMeta {
  exifGps?: GeoCoordinates;
  capturedAt?: string;
  exifReadable?: boolean;
  captureSource?: 'camera' | 'upload';
}

/** The location the fix was reported at (EXIF, device fix, or manual pin). */
export interface FixLocationInput {
  coordinates: GeoCoordinates;
  source?: ReportLocationSource;
  accuracyMeters?: number;
}

/**
 * Normalized persisted entity for a civic hazard report.
 * `id` (6-char uppercase Crockford Base32, e.g. `7K4M9P`) is the sole canonical heading/identifier.
 * All other attributes under `id` may vary and display titles are derived dynamically on read.
 */
export interface ReportRecord {
  id: string;
  schemaVersion: number;
  description?: string;
  category: IssueCategory;
  primaryAgency: AgencyId;
  secondaryAgencies?: AgencyId[];
  agencyRationale: string;
  location: ReportLocation;
  imageUrl: string;
  secondaryImageUrl?: string;
  imageThumbnailUrl?: string;
  imageSizeKb: number;
  imageBytes?: number;
  verificationsCount: number;
  fixVotesCount: number;
  fixPhotosCount: number;
  status: ReportStatus;
  severity: ReportSeverity;
  anonymousAlias: string;
  createdAt: string;
  updatedAt: string;
  resolvedAt?: string | null;
  compactedAt?: string | null;
  isDemo?: boolean;
  archivedAt?: string | null;
}

/**
 * Persistent server-bound device identity mapping a device public key to a silent-registered username.
 */
export interface DeviceIdentityRecord {
  deviceId: string;
  publicKeyJwk?: JsonWebKey | null;
  /** The account this device is linked to (opaque id); null until provisioned/restored. */
  accountId: string | null;
  isDemo?: boolean;
  createdAt: string;
  updatedAt: string;
}

/**
 * One account identity: a recovery-phrase-derived public key. The private half never leaves
 * the device, and no readable alias is ever stored — the account id is an opaque token.
 */
export interface AccountRecord {
  accountId: string;
  publicKeyJwk: JsonWebKey;
  createdAt: string;
  updatedAt: string;
}

export type ActivityActionType = 'reported' | 'verified' | 'fixed' | 'saved';

export interface ActivityEventRecord {
  id: string;
  reportId: string;
  action: ActivityActionType;
  occurredAt: string;
  titleSnapshot?: string;
  locationSnapshot?: string;
}

/**
 * Per-client interaction state kept separate from shared report records.
 */
export interface ClientInteractionState {
  schemaVersion: number;
  environmentMode?: 'demo' | 'production';
  clientId: string;
  username?: string;
  usernameLockedAt?: string;
  verifiedReportIds: string[];
  fixedVoteReportIds: string[];
  savedReportIds?: string[];
  authoredReportIds?: string[];
  authoredProofIds?: string[];
  activityEvents?: ActivityEventRecord[];
  updatedAt: string;
}

export type ExplorePreset = 'all' | 'near_me' | 'saved';
export type DateRangePreset = 'all' | 'week' | 'month' | 'custom';
export type SortMode = 'most_upvotes' | 'recent' | 'critical' | 'nearest';
export type StatusFilter = 'all' | 'active' | 'resolved';

export interface NormalizedGeoFilter {
  lat: number;
  lng: number;
  radiusKm: number;
  source: 'gps' | 'pin';
  label?: string;
  /**
   * Epoch ms when the anchored device fix was retrieved (a live fix, or the `savedAt` of a
   * restored last-known-location cache). Absent on a hand-dropped pin: a pin was never
   * "retrieved", so it carries no freshness claim (`lib/nearMeAnchor.ts`).
   */
  capturedAt?: number;
  /**
   * Horizontal accuracy radius in metres reported by the device fix that produced the anchor.
   * Absent on a hand-dropped pin and on a cached fix restored from before accuracy was kept.
   */
  accuracyMeters?: number;
}

export interface SystemConfigLimits {
  maxDailyReports: number;
  maxStorageBytes: number;
  maxReportsPerIp24h: number;
  forceReadOnly: boolean;
}

export type ThrottleStage = 'normal' | 'elevated' | 'read_only';

export type SystemStatusCode =
  | 'FORCE_READ_ONLY'
  | 'STORAGE_QUOTA_REACHED'
  | 'SPIKE_THROTTLE_ACTIVE'
  | 'DAILY_QUOTA_REACHED'
  | 'ELEVATED_TRAFFIC_THROTTLE';

export interface SpikeSignalsSnapshot {
  recentBurstCount: number;
  recentDistinctIps: number;
  recentRejectionCount: number;
  highVelocity: boolean;
  distributedChurn: boolean;
  dailyVolumePressure: boolean;
  dailyCapReached: boolean;
  storagePressure: boolean;
  elevatedAbuseRate: boolean;
}

export interface SystemStatusResponse {
  canSubmit: boolean;
  readOnly: boolean;
  throttleStage?: ThrottleStage;
  reason?: string;
  code?: SystemStatusCode;
  dailyReportsCount?: number;
  storageBytesUsed?: number;
  spikeSignals?: SpikeSignalsSnapshot;
  limits: SystemConfigLimits;
}

export interface IpSubmissionEntry {
  ipHash: string;
  createdAt: string;
}

/**
 * One device's paid photo check (`lib/photoCheckBudget.ts`): the stored answer doubles as a
 * per-device result cache, and `settledAt` records that a submission consumed it.
 * Local-store mirror of the hosted `photo_check_ledger` table.
 */
export interface PhotoCheckLedgerEntry {
  deviceId: string;
  imageSha256: string;
  /** Absent while the check is reserved but the provider has not answered yet. */
  result?: {
    category: IssueCategory;
    description: string;
    visualEnvironment: VisualRoadEnvironment;
    visualContextEvidence?: string;
  };
  createdAt: string;
  /** Set when a report/fix submission used this photo's clearance token. */
  settledAt?: string;
}

/**
 * One outbound agency e-mail claim (`lib/reportDispatch/ledger.ts`): the unique report id is the
 * once-per-report lock and the timestamps feed the per-agency and app-wide send caps.
 * Local-store mirror of the hosted `dispatch_ledger` table.
 */
export interface DispatchLedgerEntry {
  reportId: string;
  agencyEmail: string;
  /** Cc addresses saved with the initial decision and reused by follow-ups. */
  ccEmails?: string[];
  /** Resolver rule (`city_category`, `national_road_dpwh`, `verified_utility`, `national_fallback`, `triage`). */
  rule?: string;
  tier?: string;
  /** 0 = initial dispatch; 5 / 15 / 45 = confirmation-milestone follow-up. */
  milestone?: number;
  kind?: 'initial' | 'followup';
  createdAt: string;
}

/**
 * One server-only confirmation record's scoring metadata (`lib/reportDispatch/followupScore.ts`).
 * `ipPrefixHash` is a salted hash of the network prefix, never a raw IP. Local-store mirror of
 * the hosted `report_verifications` columns.
 */
export interface VerificationEventEntry {
  clientId: string;
  createdAt: string;
  ipPrefixHash?: string;
}

/**
 * Normalized multi-collection database snapshot (used by server store & versioned local cache).
 */
export interface NormalizedDatabaseState {
  schemaVersion: number;
  updatedAt: string;
  appliedMigrations: string[];
  reports: Record<string, ReportRecord>;
  fixProofs: Record<string, FixProofRecord>;
  verificationsByReport: Record<string, string[]>;
  fixVotesByReport: Record<string, string[]>;
  deviceIdentities?: Record<string, DeviceIdentityRecord>;
  /** Account identities keyed by opaque account id (recovery public keys only). */
  accounts?: Record<string, AccountRecord>;
  /** Account-scoped session snapshot carried across a restore (account id → state). */
  handleStates?: Record<string, HandleStateRecord>;
  systemConfig?: Partial<SystemConfigLimits>;
  ipSubmissions?: IpSubmissionEntry[];
  /** Per-device photo-check ledger (`lib/photoCheckBudget.ts`), pruned to its retention. */
  photoChecks?: PhotoCheckLedgerEntry[];
  /** Outbound agency-dispatch claims (`lib/reportDispatch/ledger.ts`). */
  dispatchLedger?: DispatchLedgerEntry[];
  /** Bounce/complaint events from the signed Resend webhook (`lib/reportDispatch/bounceLedger.ts`). */
  dispatchBounces?: DispatchBounceEntry[];
  /** Local mirror of hosted `report_verifications` scoring metadata (never public). */
  verificationEventsByReport?: Record<string, VerificationEventEntry[]>;
}

/**
 * One recipient address Resend reported as bounced or complained about, recorded from the signed
 * webhook (`app/api/internal/dispatch-bounce` → `lib/reportDispatch/bounceLedger.ts`). The weekly
 * contact refresh reads the hosted `dispatch_bounces` table to flag the matching registry entry.
 * Local-store mirror of that table; holds no report body, card bytes or citizen identifiers.
 */
export interface DispatchBounceEntry {
  /** Svix message id; Resend keeps it across retries, so `messageId + agencyEmail` dedupes. */
  messageId: string;
  agencyEmail: string;
  eventType: 'email.bounced' | 'email.complained';
  bounceType?: string;
  bounceSubtype?: string;
  createdAt: string;
}

/**
 * Server-side mirror of one account's session state (presets, activity, interaction ids).
 * Keyed by the opaque account id; `deviceId` records the last writer for audit trails.
 */
export interface HandleStateRecord {
  accountId: string;
  deviceId: string;
  filterPresets: unknown[];
  activityEvents: unknown[];
  verifiedReportIds: string[];
  fixedVoteReportIds: string[];
  savedReportIds: string[];
  authoredReportIds: string[];
  authoredProofIds: string[];
  restoreCount: number;
  updatedAt: string;
}

/**
 * Hydrated proof shape consumed by UI components.
 */
export interface FixProof {
  id: string;
  reportId?: string;
  imageUrl: string;
  submittedAt: string;
  contributorAlias: string;
  userAuthored?: boolean;
}

/**
 * Hydrated read-model combining canonical `id` + mutable `ReportRecord` attributes
 * + `displayTitle` (derived dynamically) + `FixProof[]` + computed resolution metrics
 * + current visitor interaction flags.
 */
export interface UrbanReport {
  id: string;
  schemaVersion?: number;
  displayTitle: string;
  description: string;
  category: IssueCategory;
  primaryAgency: AgencyId;
  secondaryAgencies?: AgencyId[];
  agencyRationale: string;
  location: ReportLocation;
  imageUrl: string;
  secondaryImageUrl?: string;
  imageThumbnailUrl?: string;
  imageSizeKb: number;
  imageBytes?: number;

  // Crowdsourced Verification / Public Notice (Upvote / "Been Here")
  verificationsCount: number;
  userVerified?: boolean;

  // Removal & Fixed voting mechanism with deterministic logic (derived on read)
  fixVotesCount: number; // Regular votes (+1 point)
  fixPhotosCount: number; // Votes with photo proof (+5 points each, heavier!)
  fixProofs: FixProof[];
  /** Final server-derived resolution state; scoring internals are never exposed. */
  isLikelyFixed: boolean;
  userVotedFixed?: boolean;

  status: ReportStatus;
  createdAt: string;
  updatedAt?: string;
  severity: ReportSeverity;
  anonymousAlias: string;
  userAuthored?: boolean;
  userSaved?: boolean;
}

export interface AgencyInfo {
  id: AgencyId;
  code: string;
  shortName: string;
  fullName: string;
  filipinoName?: string;
  jurisdiction: string;
  primaryResponsibilities: string[];
  hotline: string;
  phoneCallNumber: string;
  email: string;
  smsNumber?: string;
  complaintPortalUrl?: string;
  portalName?: string;
  socialHandle: string;
  color: string;
  accentBg: string;
  badgeBorder: string;
  logoPlaceholder?: string;
}

export interface BlameAggregate {
  agencyId: AgencyId;
  agencyInfo: AgencyInfo;
  totalReports: number;
  totalUpvotes: number;
  totalResolved: number;
  criticalReportsCount: number;
  topCategories: { category: IssueCategory; count: number }[];
  neglectScore: number; // 0 - 100 based on public upvotes/notice, volume and unresolved ratio
}
