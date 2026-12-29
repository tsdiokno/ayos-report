/**
 * Philippine legal preservation & reporting artifact builder (RA 11930, RA 10175 Sec. 13, RA 9775).
 * Generates structured forensic manifests and authority filing templates strictly for backend/developer use.
 */
import { APP_NAME } from '@/lib/brand';
import type { CsamOperatorProfile } from './config';

export type CsamTriggerSource =
  | 'live_451_probe'
  | 'cdn_451_intercept'
  | 'email_worker_alert'
  | 'local_hash_blocklist'
  | 'upstream_minors_flag';

export interface CsamForensicNetworkMetadata {
  detectedAtUtc: string;
  detectedAtPht: string;
  cfRay?: string;
  cfCacheStatus?: string;
  probeUrl?: string;
  probeHttpStatus?: number;
  sourceIpHash?: string;
  userAgent?: string;
  emailSubject?: string;
  emailMessageId?: string;
  emailSender?: string;
  rawHeadersExcerpt?: Record<string, string>;
}

export interface CsamChainOfCustodyEvent {
  timestampUtc: string;
  timestampPht: string;
  actor: string;
  action: string;
  details: string;
}

export interface CsamIncidentRecord {
  incidentId: string;
  triggerSource: CsamTriggerSource;
  status: 'quarantined_and_preserved';
  detectedAtUtc: string;
  detectedAtPht: string;
  preservationExpiresAtUtc: string;
  reportId: string | null;
  proofId: string | null;
  r2PublicKey: string | null;
  quarantineKey: string | null;
  sha256Digest: string | null;
  sha512Digest: string | null;
  contentLengthBytes: number;
  mimeType: string;
  uploaderDeviceId: string | null;
  uploaderAlias: string | null;
  ipHash: string | null;
  networkMetadata: CsamForensicNetworkMetadata;
  chainOfCustody: CsamChainOfCustodyEvent[];
  legalManifestJson: Record<string, unknown>;
  incidentReportMarkdown: string;
}

export function formatManilaTimestamp(isoOrDate: string | Date): string {
  const date = typeof isoOrDate === 'string' ? new Date(isoOrDate) : isoOrDate;
  const parts = new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'Asia/Manila',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).formatToParts(date);

  const get = (type: string) => parts.find((p) => p.type === type)?.value || '00';
  return `${get('year')}-${get('month')}-${get('day')}T${get('hour')}:${get('minute')}:${get('second')}+08:00`;
}

/**
 * Renders one chain-of-custody value safely inside a Markdown table cell: the backslash that
 * introduces an escape is escaped first (so `\|` stays literal), then the column separator,
 * inline-code delimiter and row-breaking newlines.
 */
function escapeMarkdownTableCell(value: string): string {
  return String(value ?? '')
    .replace(/\\/g, '\\\\')
    .replace(/\|/g, '\\|')
    .replace(/`/g, '\\`')
    .replace(/\r?\n/g, ' ');
}

export function buildPhilippineLegalArtifacts(params: {
  incidentId: string;
  triggerSource: CsamTriggerSource;
  detectedAtUtc: string;
  preservationExpiresAtUtc: string;
  reportId: string | null;
  proofId: string | null;
  r2PublicKey: string | null;
  quarantineKey: string | null;
  sha256Digest: string | null;
  sha512Digest: string | null;
  contentLengthBytes: number;
  mimeType: string;
  uploaderDeviceId: string | null;
  uploaderAlias: string | null;
  ipHash: string | null;
  networkMetadata: CsamForensicNetworkMetadata;
  chainOfCustody: CsamChainOfCustodyEvent[];
  operator: CsamOperatorProfile;
  affectedRecordsSummary?: {
    archivedReportIds: string[];
    archivedProofIds: string[];
    feedSynced: boolean;
  };
}): {
  legalManifestJson: Record<string, unknown>;
  incidentReportMarkdown: string;
} {
  const detectedAtPht = formatManilaTimestamp(params.detectedAtUtc);
  const preservationExpiresAtPht = formatManilaTimestamp(params.preservationExpiresAtUtc);

  const statutoryBasis = [
    {
      law: 'Republic Act No. 11930',
      title:
        'Anti-Online Sexual Abuse or Exploitation of Children (OSAEC) and Anti-Child Sexual Abuse or Exploitation Materials (CSAEM) Act',
      relevantProvisions: [
        'Section 9 (Duties of Internet Intermediaries): Immediate blocking/removal upon notice or knowledge, preservation of subscriber/traffic/content computer data, and reporting to law enforcement authorities.',
      ],
    },
    {
      law: 'Republic Act No. 10175',
      title: 'Cybercrime Prevention Act of 2012',
      relevantProvisions: [
        'Section 13 (Preservation of Computer Data): Mandatory integrity preservation of traffic data, subscriber information, and content data for a minimum period of six (6) months from detection/notice.',
      ],
    },
    {
      law: 'Republic Act No. 9775',
      title: 'Anti-Child Pornography Act of 2009',
      relevantProvisions: [
        'Section 9 (Duties of an Internet Service Provider): Notice-and-takedown compliance, preservation of evidence, and non-disclosure to unauthorized parties.',
      ],
    },
  ];

  const reportingAuthorities = [
    {
      agency: 'DOJ Office of Cybercrime (DOJ-OOC)',
      role: 'Central Authority for Cybercrime & OSAEC/CSAEM Coordination',
      email: 'cybercrime@doj.gov.ph',
      portal: 'https://www.doj.gov.ph',
    },
    {
      agency: 'PNP Anti-Cybercrime Group (PNP-ACG)',
      role: 'Philippine National Police Cybercrime Investigation & Takedown Reporting',
      hotline: '(02) 8414-1560 / +63 998-598-8116',
      portal: 'https://acg.pnp.gov.ph',
    },
    {
      agency: 'NBI Cybercrime Division (NBI-CCD)',
      role: 'National Bureau of Investigation Digital Forensics & Case Referral',
      email: 'ccd@nbi.gov.ph',
      hotline: '(02) 8523-8231 loc. 3454',
    },
    {
      agency: 'NCC-OSAEC-CSAEM (Inter-Agency Council)',
      role: 'National Coordinating Center against OSAEC and CSAEM (RA 11930)',
      portal: 'https://doj.gov.ph',
    },
  ];

  const legalManifestJson: Record<string, unknown> = {
    schema: 'ayosreport.ph-csam-preservation.v1',
    incidentId: params.incidentId,
    platform: {
      name: APP_NAME,
      legalEntity: params.operator.legalEntity,
      complianceOfficer: params.operator.operatorName,
      contactEmail: params.operator.operatorEmail || null,
      appUrl: params.operator.appUrl || null,
    },
    detection: {
      triggerSource: params.triggerSource,
      detectedAtUtc: params.detectedAtUtc,
      detectedAtPht,
      preservationExpiresAtUtc: params.preservationExpiresAtUtc,
      preservationExpiresAtPht,
      minimumPreservationDays: 180,
    },
    takedownActions: {
      publicAccessDisabled: true,
      quarantinedToPrivatePrefix: Boolean(params.quarantineKey),
      publicObjectDeleted: true,
      archivedReportIds: params.affectedRecordsSummary?.archivedReportIds || [],
      archivedProofIds: params.affectedRecordsSummary?.archivedProofIds || [],
      staticFeedRefreshed: params.affectedRecordsSummary?.feedSynced ?? true,
    },
    evidenceArtifact: {
      r2PublicKeyRemoved: params.r2PublicKey,
      r2QuarantineKey: params.quarantineKey,
      mimeType: params.mimeType,
      contentLengthBytes: params.contentLengthBytes,
      hashes: {
        sha256: params.sha256Digest,
        sha512: params.sha512Digest,
      },
      nonDisclosureWarning:
        'RESTRICTED EVIDENCE: Do NOT redistribute, view unnecessarily, or attach raw media outside official law-enforcement evidence channels.',
    },
    subscriberAndTrafficData: {
      reportId: params.reportId,
      proofId: params.proofId,
      uploaderDeviceId: params.uploaderDeviceId,
      uploaderAlias: params.uploaderAlias,
      saltedIpHash: params.ipHash,
      networkMetadata: params.networkMetadata,
    },
    chainOfCustody: params.chainOfCustody,
    statutoryBasis,
    reportingAuthorities,
  };

  const custodyRows = params.chainOfCustody
    .map(
      (evt, idx) =>
        `| ${idx + 1} | \`${escapeMarkdownTableCell(evt.timestampPht)}\` | \`${escapeMarkdownTableCell(evt.timestampUtc)}\` | ${escapeMarkdownTableCell(evt.actor)} | ${escapeMarkdownTableCell(evt.action)} | ${escapeMarkdownTableCell(evt.details)} |`
    )
    .join('\n');

  const incidentReportMarkdown = `# CSAEM / Suspected CSAM Takedown & Preservation Incident Report

**Incident Reference ID:** \`${params.incidentId}\`  
**Platform / Service:** ${APP_NAME} (${params.operator.legalEntity})  
**Compliance Contact:** ${params.operator.operatorName}${params.operator.operatorEmail ? ` (${params.operator.operatorEmail})` : ''}  
**Detection Timestamp (PHT):** \`${detectedAtPht}\`  
**Detection Timestamp (UTC):** \`${params.detectedAtUtc}\`  
**Minimum Statutory Preservation Until (RA 10175 Sec. 13 — 6 Months):** \`${preservationExpiresAtPht}\` (\`${params.preservationExpiresAtUtc}\`)

---

## 1. Executive Summary & Statutory Basis

Pursuant to **Republic Act No. 11930** (*Anti-OSAEC and Anti-CSAEM Act*, Section 9), **Republic Act No. 10175** (*Cybercrime Prevention Act of 2012*, Section 13), and **Republic Act No. 9775** (*Anti-Child Pornography Act of 2009*, Section 9), the platform executed an automated immediate takedown and forensic preservation sequence upon receiving a **${params.triggerSource}** signal.

- **Public Takedown Status:** Completed immediately (public object removed, database entry archived, public feed updated).
- **AI Non-Forwarding Compliance:** Suspected material was **not** transmitted to external AI classification or moderation endpoints after detection.
- **Evidence Quarantine:** Preserved exclusively in private non-public storage (\`${params.quarantineKey || 'N/A'}\`) for law enforcement production upon lawful order or formal referral.

---

## 2. Preserved Evidence & Cryptographic Integrity (RA 10175 Sec. 13)

| Field | Value |
| :--- | :--- |
| **Removed Public Key** | \`${params.r2PublicKey || 'N/A'}\` |
| **Private Quarantine Key** | \`${params.quarantineKey || 'N/A'}\` |
| **MIME Type** | \`${params.mimeType}\` |
| **Byte Length** | \`${params.contentLengthBytes}\` bytes |
| **SHA-256 Digest** | \`${params.sha256Digest || 'Unavailable'}\` |
| **SHA-512 Digest** | \`${params.sha512Digest || 'Unavailable'}\` |
| **Archived Report ID(s)** | \`${(params.affectedRecordsSummary?.archivedReportIds || []).join(', ') || params.reportId || 'Pre-submission draft'}\` |
| **Archived Fix Proof ID(s)** | \`${(params.affectedRecordsSummary?.archivedProofIds || []).join(', ') || params.proofId || 'None'}\` |

---

## 3. Subscriber, Device & Traffic Metadata

| Field | Value |
| :--- | :--- |
| **Device Identifier** | \`${params.uploaderDeviceId || 'Not bound / pre-submit'}\` |
| **Submitted Alias** | \`${params.uploaderAlias || 'N/A'}\` |
| **Salted IP Hash** | \`${params.ipHash || params.networkMetadata.sourceIpHash || 'N/A'}\` |
| **Cloudflare Ray ID** | \`${params.networkMetadata.cfRay || 'N/A'}\` |
| **Cloudflare Cache Status** | \`${params.networkMetadata.cfCacheStatus || 'N/A'}\` |
| **Probe / Alert HTTP Status** | \`${params.networkMetadata.probeHttpStatus ?? 'N/A'}\` |
| **User-Agent** | \`${params.networkMetadata.userAgent || 'N/A'}\` |
| **Alert Email Subject** | \`${params.networkMetadata.emailSubject || 'N/A'}\` |
| **Alert Email Message-ID** | \`${params.networkMetadata.emailMessageId || 'N/A'}\` |

---

## 4. Automated Chain of Custody Log

| # | Timestamp (PHT) | Timestamp (UTC) | Actor | Action | Details |
| :--- | :--- | :--- | :--- | :--- | :--- |
${custodyRows}

---

## 5. Philippine Law Enforcement Referral Directory

1. **DOJ Office of Cybercrime (DOJ-OOC):** \`cybercrime@doj.gov.ph\` (https://www.doj.gov.ph)
2. **PNP Anti-Cybercrime Group (PNP-ACG):** \`(02) 8414-1560\` / \`+63 998-598-8116\` (https://acg.pnp.gov.ph)
3. **NBI Cybercrime Division (NBI-CCD):** \`ccd@nbi.gov.ph\` / \`(02) 8523-8231 loc. 3454\`
4. **NCC-OSAEC-CSAEM (RA 11930 Inter-Agency Council):** Coordinated via DOJ-OOC

> **Handling Notice:** Do not transmit raw suspected CSAM media via unencrypted email. Submit this incident report and cryptographic digests first, and transfer quarantined bytes only via official law enforcement subpoena/warrant or encrypted evidence portal as instructed by DOJ-OOC / PNP-ACG / NBI-CCD.
`;

  return { legalManifestJson, incidentReportMarkdown };
}
