/**
 * Immediate CSAM 451 / blocklist takedown, private R2 quarantine,
 * feed refresh, and Philippine legal compliance artifact orchestrator.
 */
import crypto from 'node:crypto';
import { extractR2MediaKey } from '@/lib/assetUrl';
import { syncReportsFeedToR2 } from '@/lib/feedSync';
import { isR2Configured, putR2Object, quarantineR2Object } from '@/lib/r2Storage';
import { invalidateSystemStatusCache } from '@/lib/systemConfig';
import { getCsamOperatorProfile } from './config';
import { archiveEntriesByMediaKey } from './archiveMedia';
import { saveCsamIncident } from './incidentStore';
import {
  buildPhilippineLegalArtifacts,
  type CsamChainOfCustodyEvent,
  type CsamForensicNetworkMetadata,
  type CsamIncidentRecord,
  type CsamTriggerSource,
  formatManilaTimestamp,
} from './legalArtifacts';

export interface ExecuteTakedownParams {
  triggerSource: CsamTriggerSource;
  r2PublicKey?: string | null;
  mediaUrl?: string | null;
  reportId?: string | null;
  proofId?: string | null;
  rawBytes?: Uint8Array | Buffer | null;
  mimeType?: string | null;
  uploaderDeviceId?: string | null;
  uploaderAlias?: string | null;
  ipHash?: string | null;
  networkMetadata?: Partial<CsamForensicNetworkMetadata>;
}

function buildIncidentId(now: Date): string {
  const ymd = now.toISOString().slice(0, 10).replace(/-/g, '');
  const rand = crypto.randomBytes(4).toString('hex').toUpperCase();
  return `CSAM-${ymd}-${rand}`;
}

export async function executeCsam451Takedown(
  params: ExecuteTakedownParams
): Promise<CsamIncidentRecord> {
  const now = new Date();
  const detectedAtUtc = now.toISOString();
  const detectedAtPht = formatManilaTimestamp(now);
  // RA 10175 Sec. 13 requires at least 6 months preservation (180 days)
  const preservationExpiresAtUtc = new Date(now.getTime() + 180 * 24 * 60 * 60 * 1000).toISOString();
  const incidentId = buildIncidentId(now);

  const resolvedKey =
    params.r2PublicKey ||
    (params.mediaUrl ? extractR2MediaKey(params.mediaUrl) : null);
  const quarantinePrefix = `quarantine/csam/${incidentId}`;
  const evidenceKey = `${quarantinePrefix}/evidence.bin`;

  const chainOfCustody: CsamChainOfCustodyEvent[] = [
    {
      timestampUtc: detectedAtUtc,
      timestampPht: detectedAtPht,
      actor: 'system:csam-gatekeeper',
      action: 'DETECTION_SIGNAL_RECEIVED',
      details: `Trigger=${params.triggerSource}; key=${resolvedKey || 'inline-payload'}`,
    },
  ];

  let quarantineKey: string | null = null;
  let sha256Digest: string | null = null;
  let sha512Digest: string | null = null;
  let contentLengthBytes = 0;
  let mimeType = params.mimeType || 'image/webp';

  if (resolvedKey && isR2Configured()) {
    const qRes = await quarantineR2Object({
      sourceKey: resolvedKey,
      quarantineKey: evidenceKey,
    });
    if (qRes.quarantined) {
      quarantineKey = evidenceKey;
    }
    sha256Digest = qRes.sha256;
    sha512Digest = qRes.sha512;
    contentLengthBytes = qRes.bytes;
    mimeType = qRes.contentType || mimeType;
    chainOfCustody.push({
      timestampUtc: new Date().toISOString(),
      timestampPht: formatManilaTimestamp(new Date()),
      actor: 'system:r2-quarantine',
      action: qRes.quarantined ? 'EVIDENCE_QUARANTINED_AND_SCRUBBED' : 'PUBLIC_OBJECT_SCRUBBED',
      details: `quarantined=${qRes.quarantined}; publicDeleted=${qRes.publicDeleted}; sha256=${sha256Digest || 'unavailable'}`,
    });
  } else if (params.rawBytes && params.rawBytes.byteLength > 0) {
    const buf = Buffer.from(params.rawBytes);
    sha256Digest = crypto.createHash('sha256').update(buf).digest('hex').toLowerCase();
    sha512Digest = crypto.createHash('sha512').update(buf).digest('hex').toLowerCase();
    contentLengthBytes = buf.byteLength;
    if (isR2Configured()) {
      const uploaded = await putR2Object({
        key: evidenceKey,
        body: new Uint8Array(buf),
        contentType: mimeType,
        cacheControl: 'private, no-store, max-age=0',
      }).catch(() => false);
      if (uploaded) quarantineKey = evidenceKey;
    }
    chainOfCustody.push({
      timestampUtc: new Date().toISOString(),
      timestampPht: formatManilaTimestamp(new Date()),
      actor: 'system:inline-quarantine',
      action: quarantineKey ? 'INLINE_EVIDENCE_QUARANTINED' : 'INLINE_DIGESTS_PRESERVED',
      details: `bytes=${contentLengthBytes}; sha256=${sha256Digest}`,
    });
  }

  const archived = await archiveEntriesByMediaKey({
    mediaKey: resolvedKey,
    reportId: params.reportId,
    proofId: params.proofId,
  });

  chainOfCustody.push({
    timestampUtc: new Date().toISOString(),
    timestampPht: formatManilaTimestamp(new Date()),
    actor: 'system:db-takedown',
    action: 'DATABASE_RECORDS_ARCHIVED',
    details: `archivedReports=${archived.archivedReportIds.length}; archivedProofs=${archived.archivedProofIds.length}`,
  });

  invalidateSystemStatusCache();
  const feedRes = await syncReportsFeedToR2();
  chainOfCustody.push({
    timestampUtc: new Date().toISOString(),
    timestampPht: formatManilaTimestamp(new Date()),
    actor: 'system:cdn-feed-sync',
    action: 'STATIC_FEED_REFRESHED',
    details: `feedSynced=${feedRes.ok}; skipped=${Boolean(feedRes.skipped)}`,
  });

  const networkMetadata: CsamForensicNetworkMetadata = {
    detectedAtUtc,
    detectedAtPht,
    sourceIpHash: params.ipHash || params.networkMetadata?.sourceIpHash,
    ...params.networkMetadata,
  };

  const finalReportId = params.reportId || archived.inferredReportId || null;
  const finalProofId = params.proofId || archived.inferredProofId || null;
  const finalAlias = params.uploaderAlias || archived.inferredUploaderAlias || null;

  chainOfCustody.push({
    timestampUtc: new Date().toISOString(),
    timestampPht: formatManilaTimestamp(new Date()),
    actor: 'system:legal-compliance',
    action: 'PH_LEGAL_ARTIFACTS_GENERATED',
    details: 'Generated RA 11930 / RA 10175 Sec. 13 / RA 9775 manifest and law-enforcement filing report.',
  });

  const { legalManifestJson, incidentReportMarkdown } = buildPhilippineLegalArtifacts({
    incidentId,
    triggerSource: params.triggerSource,
    detectedAtUtc,
    preservationExpiresAtUtc,
    reportId: finalReportId,
    proofId: finalProofId,
    r2PublicKey: resolvedKey,
    quarantineKey,
    sha256Digest,
    sha512Digest,
    contentLengthBytes,
    mimeType,
    uploaderDeviceId: params.uploaderDeviceId || null,
    uploaderAlias: finalAlias,
    ipHash: params.ipHash || null,
    networkMetadata,
    chainOfCustody,
    operator: getCsamOperatorProfile(),
    affectedRecordsSummary: {
      archivedReportIds: archived.archivedReportIds,
      archivedProofIds: archived.archivedProofIds,
      feedSynced: feedRes.ok,
    },
  });

  if (isR2Configured()) {
    await Promise.all([
      putR2Object({
        key: `${quarantinePrefix}/manifest.json`,
        body: JSON.stringify(legalManifestJson, null, 2),
        contentType: 'application/json; charset=utf-8',
        cacheControl: 'private, no-store, max-age=0',
      }).catch(() => false),
      putR2Object({
        key: `${quarantinePrefix}/incident-report.md`,
        body: incidentReportMarkdown,
        contentType: 'text/markdown; charset=utf-8',
        cacheControl: 'private, no-store, max-age=0',
      }).catch(() => false),
    ]);
  }

  const record: CsamIncidentRecord = {
    incidentId,
    triggerSource: params.triggerSource,
    status: 'quarantined_and_preserved',
    detectedAtUtc,
    detectedAtPht,
    preservationExpiresAtUtc,
    reportId: finalReportId,
    proofId: finalProofId,
    r2PublicKey: resolvedKey,
    quarantineKey,
    sha256Digest,
    sha512Digest,
    contentLengthBytes,
    mimeType,
    uploaderDeviceId: params.uploaderDeviceId || null,
    uploaderAlias: finalAlias,
    ipHash: params.ipHash || null,
    networkMetadata,
    chainOfCustody,
    legalManifestJson,
    incidentReportMarkdown,
  };

  await saveCsamIncident(record);
  return record;
}
