import { createClient, SupabaseClient } from '@supabase/supabase-js';
import { ROUTING_VERSION_CURRENT } from '../constants';
import { DeviceIdentityRecord, FixProofRecord, ReportRecord } from '../types';
import { normalizeFixProofRecord, normalizeReportRecord } from './migrations';
import { deriveReportDisplayTitle } from '../reportTitle';

export interface DbReportRow {
  id: string;
  schema_version: number;
  report_number?: string | null;
  title?: string | null;
  description: string | null;
  category: string;
  primary_agency: string;
  secondary_agencies: string[] | null;
  agency_rationale: string;
  street: string;
  barangay: string;
  city: string;
  city_code?: string | null;
  barangay_code?: string | null;
  province: string;
  /** Routing system that claimed the report (`v1`); NULL on the pre-v1 backlog. */
  routing_version?: string | null;
  /** Backfill processing marker: sent | skipped_resolved | triage | already_dispatched | deferred | failed. */
  routing_status?: string | null;
  agency_emailed_at?: string | null;
  region_id: string | null;
  region: string | null;
  landmark: string | null;
  road_class?: string | null;
  latitude: number | null;
  longitude: number | null;
  image_url: string;
  secondary_image_url?: string | null;
  image_thumbnail_url: string | null;
  image_size_kb: number;
  image_bytes?: number;
  verifications_count: number;
  fix_votes_count: number;
  fix_photos_count: number;
  status: string;
  severity: string;
  anonymous_alias: string;
  is_demo?: boolean;
  created_at: string;
  updated_at: string;
  resolved_at?: string | null;
  compacted_at?: string | null;
  archived_at: string | null;
}

export interface DbFixProofRow {
  id: string;
  schema_version: number;
  report_id: string;
  image_url: string;
  image_bytes?: number;
  notes?: string | null;
  contributor_alias: string;
  submitted_at: string;
  is_demo?: boolean;
  compacted_at?: string | null;
  archived_at: string | null;
}

export interface DbDeviceIdentityRow {
  device_id: string;
  public_key_jwk: JsonWebKey | null;
  account_id?: string | null;
  is_demo?: boolean;
  created_at: string;
  updated_at: string;
}

export const globalForSupabase = globalThis as unknown as {
  __civicReporterSupabaseClient?: SupabaseClient;
  __civicReporterSupabaseSeeded?: boolean;
  __civicReporterSupabaseProdPurged?: boolean;
};

export class PersistenceConfigError extends Error {
  readonly status = 503;

  constructor(
    message = 'Database persistence is not configured on this hosted deployment. Please set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY.'
  ) {
    super(message);
    this.name = 'PersistenceConfigError';
  }
}

export function isHostedVercelRuntime(): boolean {
  return process.env.VERCEL === '1' || process.env.CF_WORKERS === '1';
}

function getSupabaseCredentials(): { url: string; serviceKey: string } | null {
  const url = (process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL || '').trim();
  const serviceKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  if (!url || !serviceKey) return null;
  return { url, serviceKey };
}

export function isSupabaseConfigured(): boolean {
  return Boolean(getSupabaseCredentials());
}

export function assertHostedPersistenceReady(): void {
  if (isHostedVercelRuntime() && !isSupabaseConfigured()) {
    throw new PersistenceConfigError();
  }
}

export function getSupabaseClient(): SupabaseClient {
  if (!globalForSupabase.__civicReporterSupabaseClient) {
    const creds = getSupabaseCredentials();
    if (!creds) {
      throw new PersistenceConfigError('Supabase credentials are not configured.');
    }
    globalForSupabase.__civicReporterSupabaseClient = createClient(creds.url, creds.serviceKey, {
      auth: {
        autoRefreshToken: false,
        persistSession: false,
      },
    });
  }
  return globalForSupabase.__civicReporterSupabaseClient;
}

export function isUndefinedColumnError(error: { code?: string; message?: string } | null): boolean {
  if (!error) return false;
  const msg = (error.message || '').toLowerCase();
  return (
    error.code === '42703' ||
    error.code === 'PGRST204' ||
    msg.includes('is_demo') ||
    msg.includes('secondary_image_url') ||
    msg.includes('image_bytes') ||
    msg.includes('resolved_at') ||
    msg.includes('compacted_at')
  );
}

export function isMissingDeviceTableError(error: { code?: string; message?: string } | null): boolean {
  if (!error) return false;
  return (
    error.code === '42P01' ||
    error.code === 'PGRST205' ||
    (error.message || '').toLowerCase().includes('device_identities')
  );
}

export function toDbReportRow(record: ReportRecord, includeExtendedCols = true): DbReportRow {
  const row: DbReportRow = {
    id: record.id,
    schema_version: record.schemaVersion,
    report_number: record.id,
    title: deriveReportDisplayTitle({
      category: record.category,
      location: record.location,
      primaryAgency: record.primaryAgency,
      severity: record.severity,
    }),
    description: record.description || '',
    category: record.category,
    primary_agency: record.primaryAgency,
    secondary_agencies: record.secondaryAgencies || [],
    agency_rationale: record.agencyRationale,
    street: record.location.street,
    barangay: record.location.barangay || '',
    city: record.location.city,
    city_code: record.location.cityCode || null,
    province: record.location.province,
    region_id: record.location.regionId || null,
    region: record.location.region || null,
    landmark: record.location.landmark || null,
    latitude: record.location.coordinates?.lat ?? null,
    longitude: record.location.coordinates?.lng ?? null,
    image_url: record.imageUrl,
    image_thumbnail_url: record.imageThumbnailUrl || record.imageUrl,
    image_size_kb: record.imageSizeKb,
    verifications_count: record.verificationsCount,
    fix_votes_count: record.fixVotesCount,
    fix_photos_count: record.fixPhotosCount,
    status: record.status,
    severity: record.severity,
    anonymous_alias: record.anonymousAlias,
    created_at: record.createdAt,
    updated_at: record.updatedAt,
    archived_at: record.archivedAt || null,
  };
  if (includeExtendedCols) {
    row.is_demo = Boolean(record.isDemo);
    row.secondary_image_url = record.secondaryImageUrl || null;
    row.image_bytes = record.imageBytes ?? record.imageSizeKb * 1024;
    row.resolved_at = record.resolvedAt || null;
    row.compacted_at = record.compactedAt || null;
    // Kept in the extended block so an un-migrated database still inserts by falling back to
    // the base row (the routing key is additive, never load-bearing for persistence).
    row.city_code = record.location.cityCode || null;
    row.road_class = record.location.roadClass || null;
    // Stamping every new report with the current routing version keeps the weekly backfill
    // job (which only selects pre-v1 / unversioned rows) away from live submissions.
    row.routing_version = ROUTING_VERSION_CURRENT;
  }
  return row;
}

export function fromDbReportRow(row: DbReportRow): ReportRecord | null {
  return normalizeReportRecord({
    id: row.id,
    schemaVersion: row.schema_version,
    title: row.title ?? undefined,
    description: row.description ?? undefined,
    category: row.category,
    primaryAgency: row.primary_agency,
    secondaryAgencies: row.secondary_agencies ?? undefined,
    agencyRationale: row.agency_rationale,
    location: {
      street: row.street,
      barangay: row.barangay,
      city: row.city,
      cityCode: row.city_code ?? undefined,
      province: row.province,
      regionId: row.region_id ?? undefined,
      region: row.region ?? undefined,
      landmark: row.landmark ?? undefined,
      roadClass: row.road_class ?? undefined,
      ...(typeof row.latitude === 'number' && typeof row.longitude === 'number'
        ? { coordinates: { lat: row.latitude, lng: row.longitude } }
        : {}),
    },
    imageUrl: row.image_url,
    secondaryImageUrl: row.secondary_image_url ?? undefined,
    imageThumbnailUrl: row.image_thumbnail_url ?? row.image_url,
    imageSizeKb: row.image_size_kb,
    imageBytes: row.image_bytes ?? undefined,
    verificationsCount: row.verifications_count,
    fixVotesCount: row.fix_votes_count,
    fixPhotosCount: row.fix_photos_count,
    status: row.status,
    severity: row.severity,
    anonymousAlias: row.anonymous_alias,
    isDemo: Boolean(row.is_demo),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    resolvedAt: row.resolved_at ?? null,
    compactedAt: row.compacted_at ?? null,
    archivedAt: row.archived_at,
  });
}

export function toDbProofRow(proof: FixProofRecord, includeExtendedCols = true): DbFixProofRow {
  const row: DbFixProofRow = {
    id: proof.id,
    schema_version: proof.schemaVersion,
    report_id: proof.reportId,
    image_url: proof.imageUrl,
    contributor_alias: proof.contributorAlias,
    submitted_at: proof.submittedAt,
    archived_at: proof.archivedAt || null,
  };
  if (includeExtendedCols) {
    row.is_demo = Boolean(proof.isDemo);
    row.image_bytes = proof.imageBytes ?? 0;
    row.compacted_at = proof.compactedAt || null;
  }
  return row;
}

export function fromDbProofRow(row: DbFixProofRow): FixProofRecord | null {
  return normalizeFixProofRecord({
    id: row.id,
    schemaVersion: row.schema_version,
    reportId: row.report_id,
    imageUrl: row.image_url,
    imageBytes: row.image_bytes ?? undefined,
    contributorAlias: row.contributor_alias,
    submittedAt: row.submitted_at,
    isDemo: Boolean(row.is_demo),
    compactedAt: row.compacted_at ?? null,
    archivedAt: row.archived_at,
  });
}

export function fromDbDeviceRow(row: DbDeviceIdentityRow): DeviceIdentityRecord {
  return {
    deviceId: row.device_id,
    publicKeyJwk: row.public_key_jwk || null,
    accountId: row.account_id || null,
    isDemo: Boolean(row.is_demo),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}
