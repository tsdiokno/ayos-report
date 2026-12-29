import {
  DB_SCHEMA_VERSION,
  DispatchBounceEntry,
  DispatchLedgerEntry,
  FixProofRecord,
  HandleStateRecord,
  ISSUE_CATEGORIES,
  NormalizedDatabaseState,
  PhotoCheckLedgerEntry,
  ReportRecord,
  VerificationEventEntry,
  type IssueCategory,
  type VisualRoadEnvironment,
} from '../types';
import { INITIAL_REPORTS } from '../initialData';
import {
  DISPATCH_BOUNCE_LOCAL_MAX_ENTRIES,
  DISPATCH_LEDGER_MAX_LOCAL_ENTRIES,
  PHOTO_CHECK_LEDGER_RETENTION_MS,
} from '../constants';
import { AnalyzePhotoVisualEnvironments } from '../moderation/schemas';
import {
  isDummyProofId,
  isDummyReportId,
  isProductionModeRuntime,
} from '../demoConfig';
import { isValidSafeId, sanitizeText, stripForbiddenObjectKeys } from '../security';
import {
  normalizeFixProofRecord,
  normalizeReportRecordWithOrigin,
  toSafeIsoString,
} from './recordNormalizers';

export {
  normalizeFixProofRecord,
  normalizeReportRecord,
  normalizeReportRecordWithOrigin,
  type NormalizeReportOptions,
} from './recordNormalizers';
export { hydrateUrbanReport } from './reportHydration';

export const APPLIED_MIGRATIONS = [
  '001_initial_legacy_bantay_to_ayusin',
  '002_normalize_reports_and_fix_proofs',
  '003_security_validation_and_bounds',
  '004_isolate_and_purge_dev_data',
  '005_canonical_entry_ids',
  '006_viral_hardening',
];

/**
 * Migrates any flat report list into the normalized multi-collection store with canonical 6-char IDs.
 */
export function migrateFlatReportsToNormalized(
  rawReports: unknown[],
  verificationsByReport: Record<string, string[]> = {},
  fixVotesByReport: Record<string, string[]> = {}
): NormalizedDatabaseState {
  const reports: Record<string, ReportRecord> = {};
  const fixProofs: Record<string, FixProofRecord> = {};
  const takenIds = new Set<string>();
  const idRemap: Record<string, string> = {};

  for (const item of rawReports) {
    const normalized = normalizeReportRecordWithOrigin(item, { takenIds });
    if (!normalized) continue;

    reports[normalized.record.id] = normalized.record;
    if (normalized.sourceId !== normalized.record.id) {
      idRemap[normalized.sourceId] = normalized.record.id;
    }

    const rawObj = item as Record<string, unknown>;
    if (Array.isArray(rawObj.fixProofs)) {
      for (const rawProof of rawObj.fixProofs) {
        const normalizedProof = normalizeFixProofRecord(rawProof, normalized.record.id);
        if (normalizedProof) {
          fixProofs[normalizedProof.id] = {
            ...normalizedProof,
            reportId: normalized.record.id,
          };
        }
      }
    }
  }

  const remapVoteMap = (input: Record<string, string[]>): Record<string, string[]> => {
    const out: Record<string, string[]> = {};
    for (const [key, voters] of Object.entries(input)) {
      const targetKey = idRemap[key] || key;
      if (reports[targetKey] && Array.isArray(voters)) {
        out[targetKey] = Array.from(new Set([...(out[targetKey] || []), ...voters]));
      }
    }
    return out;
  };

  return {
    schemaVersion: DB_SCHEMA_VERSION,
    updatedAt: new Date().toISOString(),
    appliedMigrations: [...APPLIED_MIGRATIONS],
    reports,
    fixProofs,
    verificationsByReport: remapVoteMap(verificationsByReport),
    fixVotesByReport: remapVoteMap(fixVotesByReport),
  };
}

/**
 * Upgrades an existing `NormalizedDatabaseState` (or malformed snapshot) to the latest schema version,
 * re-keying legacy `rep-*` IDs cleanly to canonical 6-character Crockford Base32 IDs.
 */
export function upgradeDatabaseSnapshot(raw: unknown): NormalizedDatabaseState {
  if (!raw || typeof raw !== 'object') {
    return createSeedDatabaseState();
  }

  if (Array.isArray(raw)) {
    return migrateFlatReportsToNormalized(raw);
  }

  const candidate = stripForbiddenObjectKeys(raw as Record<string, unknown>);

  const rawReportsMap =
    candidate.reports && typeof candidate.reports === 'object' && !Array.isArray(candidate.reports)
      ? stripForbiddenObjectKeys(candidate.reports as Record<string, unknown>)
      : null;

  if (!rawReportsMap) {
    return createSeedDatabaseState();
  }

  const reports: Record<string, ReportRecord> = {};
  const fixProofs: Record<string, FixProofRecord> = {};
  const takenIds = new Set<string>();
  const idRemap: Record<string, string> = {};

  const isProd = isProductionModeRuntime();

  for (const [entryKey, rawReport] of Object.entries(rawReportsMap)) {
    const srcCandidate =
      rawReport && typeof rawReport === 'object' && !Array.isArray(rawReport)
        ? (rawReport as Record<string, unknown>)
        : {};
    const rawIdForProdCheck = isValidSafeId(srcCandidate.id) ? srcCandidate.id.trim() : entryKey;
    if (isProd && (isDummyReportId(rawIdForProdCheck) || Boolean(srcCandidate.isDemo))) {
      continue;
    }

    const normalized = normalizeReportRecordWithOrigin(rawReport, { takenIds });
    if (!normalized) continue;
    if (isProd && (isDummyReportId(normalized.record.id) || normalized.record.isDemo)) {
      takenIds.delete(normalized.record.id);
      continue;
    }

    reports[normalized.record.id] = normalized.record;
    idRemap[entryKey] = normalized.record.id;
    idRemap[normalized.sourceId] = normalized.record.id;

    const rawObj = rawReport as Record<string, unknown>;
    if (Array.isArray(rawObj.fixProofs)) {
      for (const rawProof of rawObj.fixProofs) {
        const normalizedProof = normalizeFixProofRecord(rawProof, normalized.record.id);
        if (
          normalizedProof &&
          (!isProd || (!isDummyProofId(normalizedProof.id) && !normalizedProof.isDemo))
        ) {
          fixProofs[normalizedProof.id] = {
            ...normalizedProof,
            reportId: normalized.record.id,
          };
        }
      }
    }
  }

  const rawProofsMap =
    candidate.fixProofs &&
    typeof candidate.fixProofs === 'object' &&
    !Array.isArray(candidate.fixProofs)
      ? stripForbiddenObjectKeys(candidate.fixProofs as Record<string, unknown>)
      : {};

  for (const rawProof of Object.values(rawProofsMap)) {
    const normalizedProof = normalizeFixProofRecord(rawProof);
    if (!normalizedProof) continue;
    const remappedReportId = idRemap[normalizedProof.reportId] || normalizedProof.reportId;
    if (
      reports[remappedReportId] &&
      (!isProd || (!isDummyProofId(normalizedProof.id) && !normalizedProof.isDemo))
    ) {
      fixProofs[normalizedProof.id] = {
        ...normalizedProof,
        reportId: remappedReportId,
      };
    }
  }

  const sanitizeVoteMap = (input: unknown): Record<string, string[]> => {
    if (!input || typeof input !== 'object' || Array.isArray(input)) return {};
    const cleanInput = stripForbiddenObjectKeys(input as Record<string, unknown>);
    const out: Record<string, string[]> = {};
    for (const [rawReportId, voters] of Object.entries(cleanInput)) {
      if (isProd && isDummyReportId(rawReportId)) continue;
      const mappedId = idRemap[rawReportId] || rawReportId;
      if (isProd && (isDummyReportId(mappedId) || !reports[mappedId])) continue;
      if (isValidSafeId(mappedId) && reports[mappedId] && Array.isArray(voters)) {
        const cleanVoters = voters.filter((v): v is string => isValidSafeId(v));
        out[mappedId] = Array.from(new Set([...(out[mappedId] || []), ...cleanVoters]));
      }
    }
    return out;
  };

  const sanitizeDeviceIdentities = (input: unknown) => {
    if (!input || typeof input !== 'object' || Array.isArray(input)) return {};
    const cleanInput = stripForbiddenObjectKeys(input as Record<string, unknown>);
    const out: Record<
      string,
      {
        deviceId: string;
        publicKeyJwk?: JsonWebKey | null;
        accountId: string | null;
        isDemo?: boolean;
        createdAt: string;
        updatedAt: string;
      }
    > = {};

    for (const [id, rawRec] of Object.entries(cleanInput)) {
      if (!isValidSafeId(id) || !rawRec || typeof rawRec !== 'object' || Array.isArray(rawRec)) {
        continue;
      }
      const rec = stripForbiddenObjectKeys(rawRec as Record<string, unknown>);
      const recIsDemo = Boolean(rec.isDemo);
      if (isProd && recIsDemo) continue;
      const accountId = typeof rec.accountId === 'string' ? sanitizeText(rec.accountId, 64) : '';
      out[id] = {
        deviceId: id,
        publicKeyJwk:
          rec.publicKeyJwk && typeof rec.publicKeyJwk === 'object'
            ? (rec.publicKeyJwk as JsonWebKey)
            : null,
        accountId: accountId || null,
        isDemo: recIsDemo,
        createdAt: toSafeIsoString(rec.createdAt),
        updatedAt: toSafeIsoString(rec.updatedAt),
      };
    }
    return out;
  };

  const sanitizeAccounts = (input: unknown) => {
    if (!input || typeof input !== 'object' || Array.isArray(input)) return {};
    const cleanInput = stripForbiddenObjectKeys(input as Record<string, unknown>);
    const out: Record<
      string,
      { accountId: string; publicKeyJwk: JsonWebKey; createdAt: string; updatedAt: string }
    > = {};
    for (const [id, rawRec] of Object.entries(cleanInput)) {
      if (!isValidSafeId(id) || !rawRec || typeof rawRec !== 'object' || Array.isArray(rawRec)) {
        continue;
      }
      const rec = stripForbiddenObjectKeys(rawRec as Record<string, unknown>);
      const jwk = rec.publicKeyJwk;
      if (!jwk || typeof jwk !== 'object' || Array.isArray(jwk)) continue;
      const key = jwk as Record<string, unknown>;
      if (key.kty !== 'EC' || key.crv !== 'P-256') continue;
      if (typeof key.x !== 'string' || typeof key.y !== 'string') continue;
      out[id] = {
        accountId: id,
        publicKeyJwk: { kty: 'EC', crv: 'P-256', x: key.x, y: key.y },
        createdAt: toSafeIsoString(rec.createdAt),
        updatedAt: toSafeIsoString(rec.updatedAt),
      };
    }
    return out;
  };

  const rawSystemConfig =
    candidate.systemConfig &&
    typeof candidate.systemConfig === 'object' &&
    !Array.isArray(candidate.systemConfig)
      ? stripForbiddenObjectKeys(candidate.systemConfig as Record<string, unknown>)
      : {};

  const systemConfig: NormalizedDatabaseState['systemConfig'] = {};
  if (typeof rawSystemConfig.maxDailyReports === 'number' && Number.isFinite(rawSystemConfig.maxDailyReports)) {
    systemConfig.maxDailyReports = Math.max(0, Math.floor(rawSystemConfig.maxDailyReports));
  }
  if (typeof rawSystemConfig.maxStorageBytes === 'number' && Number.isFinite(rawSystemConfig.maxStorageBytes)) {
    systemConfig.maxStorageBytes = Math.max(0, Math.floor(rawSystemConfig.maxStorageBytes));
  }
  if (typeof rawSystemConfig.maxReportsPerIp24h === 'number' && Number.isFinite(rawSystemConfig.maxReportsPerIp24h)) {
    systemConfig.maxReportsPerIp24h = Math.max(0, Math.floor(rawSystemConfig.maxReportsPerIp24h));
  }
  if (typeof rawSystemConfig.forceReadOnly === 'boolean') {
    systemConfig.forceReadOnly = rawSystemConfig.forceReadOnly;
  }

  const cutoff24hMs = Date.now() - 24 * 60 * 60 * 1000;
  const ipSubmissions = Array.isArray(candidate.ipSubmissions)
    ? candidate.ipSubmissions
        .filter(
          (entry): entry is { ipHash: string; createdAt: string } =>
            Boolean(
              entry &&
                typeof entry === 'object' &&
                typeof (entry as { ipHash?: unknown }).ipHash === 'string' &&
                typeof (entry as { createdAt?: unknown }).createdAt === 'string'
            )
        )
        .filter((entry) => {
          const ts = new Date(entry.createdAt).getTime();
          return Number.isFinite(ts) && ts >= cutoff24hMs;
        })
        .slice(-2000)
    : [];

  const sanitizePhotoChecks = (input: unknown): PhotoCheckLedgerEntry[] => {
    if (!Array.isArray(input)) return [];
    const cutoffMs = Date.now() - PHOTO_CHECK_LEDGER_RETENTION_MS;
    const entries: PhotoCheckLedgerEntry[] = [];
    for (const raw of input) {
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue;
      const rec = raw as Record<string, unknown>;
      if (typeof rec.deviceId !== 'string' || typeof rec.imageSha256 !== 'string') continue;
      const createdAt = toSafeIsoString(rec.createdAt);
      const createdMs = new Date(createdAt).getTime();
      if (!Number.isFinite(createdMs) || createdMs < cutoffMs) continue;
      const entry: PhotoCheckLedgerEntry = {
        deviceId: sanitizeText(rec.deviceId, 128),
        imageSha256: rec.imageSha256.toLowerCase(),
        createdAt,
      };
      const rawResult = rec.result;
      if (rawResult && typeof rawResult === 'object' && !Array.isArray(rawResult)) {
        const result = rawResult as Record<string, unknown>;
        const category = result.category;
        const visualEnvironment = result.visualEnvironment;
        const description =
          typeof result.description === 'string' ? sanitizeText(result.description, 200) : '';
        if (
          typeof category === 'string' &&
          (ISSUE_CATEGORIES as readonly string[]).includes(category) &&
          description
        ) {
          entry.result = {
            category: category as IssueCategory,
            description,
            visualEnvironment:
              typeof visualEnvironment === 'string' &&
              (AnalyzePhotoVisualEnvironments as readonly string[]).includes(visualEnvironment)
                ? (visualEnvironment as VisualRoadEnvironment)
                : 'unknown',
            ...(typeof result.visualContextEvidence === 'string' &&
            result.visualContextEvidence.trim()
              ? { visualContextEvidence: sanitizeText(result.visualContextEvidence, 120) }
              : {}),
          };
        }
      }
      if (typeof rec.settledAt === 'string') {
        entry.settledAt = toSafeIsoString(rec.settledAt);
      }
      entries.push(entry);
    }
    return entries.slice(-5000);
  };

  const sanitizeDispatchLedger = (input: unknown): DispatchLedgerEntry[] => {
    if (!Array.isArray(input)) return [];
    const entries: DispatchLedgerEntry[] = [];
    const seen = new Set<string>();
    for (const raw of input) {
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue;
      const rec = raw as Record<string, unknown>;
      if (typeof rec.reportId !== 'string' || typeof rec.agencyEmail !== 'string') continue;
      const reportId = sanitizeText(rec.reportId, 32);
      const agencyEmail = sanitizeText(rec.agencyEmail, 320).toLowerCase();
      const createdAt = toSafeIsoString(rec.createdAt);
      if (!reportId || !agencyEmail || !Number.isFinite(new Date(createdAt).getTime())) continue;
      const milestoneRaw = Number(rec.milestone);
      const milestone =
        Number.isFinite(milestoneRaw) && milestoneRaw >= 0 ? Math.floor(milestoneRaw) : 0;
      const dedupeKey = `${reportId}:${milestone}`;
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);
      const ccEmails = Array.isArray(rec.ccEmails)
        ? rec.ccEmails
            .filter((value): value is string => typeof value === 'string')
            .map((value) => sanitizeText(value, 320).toLowerCase())
            .filter(Boolean)
            .slice(0, 10)
        : [];
      entries.push({
        reportId,
        agencyEmail,
        ...(ccEmails.length > 0 ? { ccEmails } : {}),
        ...(typeof rec.rule === 'string' && rec.rule.trim()
          ? { rule: sanitizeText(rec.rule, 40) }
          : {}),
        ...(typeof rec.tier === 'string' && rec.tier.trim()
          ? { tier: sanitizeText(rec.tier, 32) }
          : {}),
        milestone,
        kind: rec.kind === 'followup' ? 'followup' : 'initial',
        createdAt,
      });
    }
    return entries
      .sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime())
      .slice(-DISPATCH_LEDGER_MAX_LOCAL_ENTRIES);
  };

  const sanitizeDispatchBounces = (input: unknown): DispatchBounceEntry[] => {
    if (!Array.isArray(input)) return [];
    const entries: DispatchBounceEntry[] = [];
    const seen = new Set<string>();
    for (const raw of input) {
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue;
      const rec = raw as Record<string, unknown>;
      if (typeof rec.messageId !== 'string' || typeof rec.agencyEmail !== 'string') continue;
      if (rec.eventType !== 'email.bounced' && rec.eventType !== 'email.complained') continue;
      const messageId = sanitizeText(rec.messageId, 200);
      const agencyEmail = sanitizeText(rec.agencyEmail, 320).toLowerCase();
      const createdAt = toSafeIsoString(rec.createdAt);
      if (!messageId || !agencyEmail || !Number.isFinite(new Date(createdAt).getTime())) continue;
      const dedupeKey = `${messageId}:${agencyEmail}`;
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);
      entries.push({
        messageId,
        agencyEmail,
        eventType: rec.eventType,
        ...(typeof rec.bounceType === 'string' && rec.bounceType.trim()
          ? { bounceType: sanitizeText(rec.bounceType, 64) }
          : {}),
        ...(typeof rec.bounceSubtype === 'string' && rec.bounceSubtype.trim()
          ? { bounceSubtype: sanitizeText(rec.bounceSubtype, 64) }
          : {}),
        createdAt,
      });
    }
    return entries
      .sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime())
      .slice(-DISPATCH_BOUNCE_LOCAL_MAX_ENTRIES);
  };

  const sanitizeVerificationEvents = (
    input: unknown
  ): Record<string, VerificationEventEntry[]> => {
    if (!input || typeof input !== 'object' || Array.isArray(input)) return {};
    const out: Record<string, VerificationEventEntry[]> = {};
    let reportCount = 0;
    for (const [rawReportId, rawEvents] of Object.entries(
      stripForbiddenObjectKeys(input as Record<string, unknown>)
    )) {
      if (reportCount >= 2000) break;
      const reportId = sanitizeText(rawReportId, 32);
      if (!reportId || !Array.isArray(rawEvents)) continue;
      const events: VerificationEventEntry[] = [];
      for (const raw of rawEvents) {
        if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue;
        const rec = raw as Record<string, unknown>;
        if (typeof rec.clientId !== 'string') continue;
        const clientId = sanitizeText(rec.clientId, 128);
        const createdAt = toSafeIsoString(rec.createdAt);
        if (!clientId || !Number.isFinite(new Date(createdAt).getTime())) continue;
        events.push({
          clientId,
          createdAt,
          ...(typeof rec.ipPrefixHash === 'string' && rec.ipPrefixHash.trim()
            ? { ipPrefixHash: sanitizeText(rec.ipPrefixHash, 80).toLowerCase() }
            : {}),
        });
      }
      if (events.length > 0) {
        out[reportId] = events.slice(-2000);
        reportCount += 1;
      }
    }
    return out;
  };

  const sanitizeHandleStates = (input: unknown) => {
    if (!input || typeof input !== 'object' || Array.isArray(input)) return {};
    const cleanInput = stripForbiddenObjectKeys(input as Record<string, unknown>);
    const out: Record<string, HandleStateRecord> = {};
    for (const [accountKey, rawRec] of Object.entries(cleanInput)) {
      if (!rawRec || typeof rawRec !== 'object' || Array.isArray(rawRec)) continue;
      const rec = stripForbiddenObjectKeys(rawRec as Record<string, unknown>);
      const accountId = isValidSafeId(accountKey) ? accountKey : '';
      if (!accountId) continue;
      const asIds = (value: unknown): string[] =>
        Array.isArray(value)
          ? Array.from(new Set(value.filter((v): v is string => isValidSafeId(v)))).slice(0, 500)
          : [];
      out[accountId] = {
        accountId,
        deviceId: typeof rec.deviceId === 'string' ? sanitizeText(rec.deviceId, 128) : '',
        filterPresets: Array.isArray(rec.filterPresets) ? rec.filterPresets.slice(0, 50) : [],
        activityEvents: Array.isArray(rec.activityEvents) ? rec.activityEvents.slice(0, 200) : [],
        verifiedReportIds: asIds(rec.verifiedReportIds),
        fixedVoteReportIds: asIds(rec.fixedVoteReportIds),
        savedReportIds: asIds(rec.savedReportIds),
        authoredReportIds: asIds(rec.authoredReportIds),
        authoredProofIds: asIds(rec.authoredProofIds),
        restoreCount: Number.isFinite(Number(rec.restoreCount)) ? Number(rec.restoreCount) : 0,
        updatedAt: toSafeIsoString(rec.updatedAt),
      };
    }
    return out;
  };

  return {
    schemaVersion: DB_SCHEMA_VERSION,
    updatedAt: toSafeIsoString(candidate.updatedAt),
    appliedMigrations: [...APPLIED_MIGRATIONS],
    reports,
    fixProofs,
    verificationsByReport: sanitizeVoteMap(candidate.verificationsByReport),
    fixVotesByReport: sanitizeVoteMap(candidate.fixVotesByReport),
    deviceIdentities: sanitizeDeviceIdentities(candidate.deviceIdentities),
    accounts: sanitizeAccounts(candidate.accounts),
    handleStates: sanitizeHandleStates(candidate.handleStates),
    systemConfig,
    ipSubmissions,
    photoChecks: sanitizePhotoChecks(candidate.photoChecks),
    dispatchLedger: sanitizeDispatchLedger(candidate.dispatchLedger),
    dispatchBounces: sanitizeDispatchBounces(candidate.dispatchBounces),
    verificationEventsByReport: sanitizeVerificationEvents(candidate.verificationEventsByReport),
  };
}

function createEmptyDatabaseState(): NormalizedDatabaseState {
  return {
    schemaVersion: DB_SCHEMA_VERSION,
    updatedAt: new Date().toISOString(),
    appliedMigrations: [...APPLIED_MIGRATIONS],
    reports: {},
    fixProofs: {},
    verificationsByReport: {},
    fixVotesByReport: {},
    deviceIdentities: {},
    accounts: {},
    handleStates: {},
    systemConfig: {},
    ipSubmissions: [],
    photoChecks: [],
    dispatchLedger: [],
    dispatchBounces: [],
    verificationEventsByReport: {},
  };
}

/**
 * Generates the initial normalized seed database from `INITIAL_REPORTS` in dev/demo mode,
 * or an empty production database when dummy content is offloaded.
 */
export function createSeedDatabaseState(): NormalizedDatabaseState {
  if (isProductionModeRuntime()) {
    return createEmptyDatabaseState();
  }
  return migrateFlatReportsToNormalized(INITIAL_REPORTS);
}
