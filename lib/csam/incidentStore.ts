/**
 * Persistence adapter for CSAM 451 legal preservation incidents.
 * Strictly backend-only; supports Supabase Postgres and local JSON fallback.
 */
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { getSupabaseClient, isSupabaseConfigured } from '@/lib/db/supabaseMappers';
import type { CsamIncidentRecord } from './legalArtifacts';

const INCIDENTS_DIR = path.join(process.cwd(), '.civicreporter-db');
const INCIDENTS_FILE = path.join(INCIDENTS_DIR, 'csam-incidents.json');

const globalForIncidents = globalThis as unknown as {
  __civicReporterCsamIncidents?: CsamIncidentRecord[];
  __civicReporterCsamIncidentsLock?: Promise<void>;
  __civicReporterCsamFsReadOnly?: boolean;
};

async function withIncidentLock<T>(fn: () => Promise<T>): Promise<T> {
  const prev = globalForIncidents.__civicReporterCsamIncidentsLock || Promise.resolve();
  let release!: () => void;
  const current = new Promise<void>((resolve) => {
    release = resolve;
  });
  globalForIncidents.__civicReporterCsamIncidentsLock = prev.then(() => current);
  await prev;
  try {
    return await fn();
  } finally {
    release();
  }
}

async function readLocalIncidents(): Promise<CsamIncidentRecord[]> {
  if (globalForIncidents.__civicReporterCsamIncidents) {
    return globalForIncidents.__civicReporterCsamIncidents;
  }
  try {
    const raw = await fs.readFile(INCIDENTS_FILE, 'utf-8');
    const parsed = JSON.parse(raw);
    const list = Array.isArray(parsed) ? (parsed as CsamIncidentRecord[]) : [];
    globalForIncidents.__civicReporterCsamIncidents = list;
    return list;
  } catch {
    globalForIncidents.__civicReporterCsamIncidents = [];
    return [];
  }
}

async function writeLocalIncidents(records: CsamIncidentRecord[]): Promise<void> {
  globalForIncidents.__civicReporterCsamIncidents = records;
  if (globalForIncidents.__civicReporterCsamFsReadOnly) return;
  try {
    await fs.mkdir(INCIDENTS_DIR, { recursive: true });
    const tmp = `${INCIDENTS_FILE}.${process.pid}.${Date.now()}.tmp`;
    await fs.writeFile(tmp, JSON.stringify(records, null, 2), 'utf-8');
    await fs.rename(tmp, INCIDENTS_FILE);
  } catch {
    globalForIncidents.__civicReporterCsamFsReadOnly = true;
  }
}

export function resetLocalCsamIncidentsForTests(options?: { readOnly?: boolean }): void {
  if (options?.readOnly !== undefined) {
    globalForIncidents.__civicReporterCsamFsReadOnly = options.readOnly;
  }
  globalForIncidents.__civicReporterCsamIncidents = options?.readOnly ? [] : undefined;
}

export async function saveCsamIncident(record: CsamIncidentRecord): Promise<void> {
  if (isSupabaseConfigured()) {
    try {
      const supabase = getSupabaseClient();
      const { error } = await supabase.from('csam_incidents').upsert({
        incident_id: record.incidentId,
        trigger_source: record.triggerSource,
        status: record.status,
        detected_at_utc: record.detectedAtUtc,
        detected_at_pht: record.detectedAtPht,
        preservation_expires_at_utc: record.preservationExpiresAtUtc,
        report_id: record.reportId,
        proof_id: record.proofId,
        r2_public_key: record.r2PublicKey,
        quarantine_key: record.quarantineKey,
        sha256_digest: record.sha256Digest,
        sha512_digest: record.sha512Digest,
        content_length_bytes: record.contentLengthBytes,
        mime_type: record.mimeType,
        uploader_device_id: record.uploaderDeviceId,
        uploader_alias: record.uploaderAlias,
        ip_hash: record.ipHash,
        network_metadata: record.networkMetadata,
        chain_of_custody: record.chainOfCustody,
        legal_manifest_json: record.legalManifestJson,
        incident_report_markdown: record.incidentReportMarkdown,
      });
      if (!error) return;
      console.warn('Supabase csam_incidents upsert failed, writing local fallback:', error.message);
    } catch (err) {
      console.warn('Supabase csam_incidents unavailable, writing local fallback:', err);
    }
  }

  await withIncidentLock(async () => {
    const list = await readLocalIncidents();
    const filtered = list.filter((item) => item.incidentId !== record.incidentId);
    filtered.unshift(record);
    await writeLocalIncidents(filtered.slice(0, 500));
  });
}

interface DbCsamIncidentRow {
  incident_id: string;
  trigger_source: CsamIncidentRecord['triggerSource'];
  status: CsamIncidentRecord['status'];
  detected_at_utc: string;
  detected_at_pht: string;
  preservation_expires_at_utc: string;
  report_id: string | null;
  proof_id: string | null;
  r2_public_key: string | null;
  quarantine_key: string | null;
  sha256_digest: string | null;
  sha512_digest: string | null;
  content_length_bytes: number;
  mime_type: string;
  uploader_device_id: string | null;
  uploader_alias: string | null;
  ip_hash: string | null;
  network_metadata: CsamIncidentRecord['networkMetadata'];
  chain_of_custody: CsamIncidentRecord['chainOfCustody'];
  legal_manifest_json: Record<string, unknown>;
  incident_report_markdown: string;
}

function fromDbIncidentRow(row: DbCsamIncidentRow): CsamIncidentRecord {
  return {
    incidentId: row.incident_id,
    triggerSource: row.trigger_source,
    status: row.status,
    detectedAtUtc: row.detected_at_utc,
    detectedAtPht: row.detected_at_pht,
    preservationExpiresAtUtc: row.preservation_expires_at_utc,
    reportId: row.report_id,
    proofId: row.proof_id,
    r2PublicKey: row.r2_public_key,
    quarantineKey: row.quarantine_key,
    sha256Digest: row.sha256_digest,
    sha512Digest: row.sha512_digest,
    contentLengthBytes: row.content_length_bytes,
    mimeType: row.mime_type,
    uploaderDeviceId: row.uploader_device_id,
    uploaderAlias: row.uploader_alias,
    ipHash: row.ip_hash,
    networkMetadata: row.network_metadata,
    chainOfCustody: row.chain_of_custody,
    legalManifestJson: row.legal_manifest_json,
    incidentReportMarkdown: row.incident_report_markdown,
  };
}

export async function listCsamIncidents(limit = 50): Promise<CsamIncidentRecord[]> {
  const capped = Math.min(200, Math.max(1, limit));
  if (isSupabaseConfigured()) {
    try {
      const supabase = getSupabaseClient();
      const { data, error } = await supabase
        .from('csam_incidents')
        .select('*')
        .order('detected_at_utc', { ascending: false })
        .limit(capped);
      if (!error && Array.isArray(data)) {
        return (data as DbCsamIncidentRow[]).map(fromDbIncidentRow);
      }
    } catch {
      // Fall through to local incidents store
    }
  }

  return withIncidentLock(async () => {
    const list = await readLocalIncidents();
    return list.slice(0, capped);
  });
}

export async function getCsamIncidentById(incidentId: string): Promise<CsamIncidentRecord | null> {
  if (!incidentId) return null;
  if (isSupabaseConfigured()) {
    try {
      const supabase = getSupabaseClient();
      const { data, error } = await supabase
        .from('csam_incidents')
        .select('*')
        .eq('incident_id', incidentId)
        .maybeSingle();
      if (!error && data) {
        return fromDbIncidentRow(data as DbCsamIncidentRow);
      }
    } catch {
      // Fall through to local store
    }
  }

  return withIncidentLock(async () => {
    const list = await readLocalIncidents();
    return list.find((item) => item.incidentId === incidentId) || null;
  });
}
