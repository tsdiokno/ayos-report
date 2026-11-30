// Server-side capacity limits, usage metrics, and multi-condition spike circuit breakers.
import { DEFAULT_SYSTEM_LIMITS } from './constants';
import { SystemConfigLimits, SystemStatusResponse, ThrottleStage } from './types';
import { getSupabaseClient, isSupabaseConfigured } from './db/supabaseStore';
import { loadStateFromDisk, persistStateToDisk, withDbLock } from './db/serverLocalIo';
import { hashClientIp } from './serverSecurity';
import { isProductionModeRuntime } from './demoConfig';
import { parseEnvBool, parseEnvInt } from './utils';
import {
  countRecentAbuseRejections,
  evaluateSystemThrottleState,
  getEffectivePerIp24hLimit,
  recordAbuseRejectionSignal,
  resolveSpikeProtectionConfig,
  setAbuseRejectionSink,
  type SpikeProtectionConfig,
} from './spikeProtection';

const CONFIG_CACHE_TTL_MS = 15_000;
const DAY_MS = 24 * 60 * 60 * 1000;

const globalForSystem = globalThis as unknown as {
  __civicReporterLimitsCache?: {
    expiresAt: number;
    limits: SystemConfigLimits;
    spikeConfig: SpikeProtectionConfig;
  };
  __civicReporterStorageCache?: { expiresAt: number; storageBytesUsed: number };
  __civicReporterStatusCache?: { expiresAt: number; status: SystemStatusResponse };
};

export function invalidateSystemStatusCache(): void {
  globalForSystem.__civicReporterLimitsCache = undefined;
  globalForSystem.__civicReporterStorageCache = undefined;
  globalForSystem.__civicReporterStatusCache = undefined;
}

export function getCachedThrottleStage(): ThrottleStage {
  const cached = globalForSystem.__civicReporterStatusCache;
  if (cached && cached.expiresAt > Date.now() && cached.status.throttleStage) {
    return cached.status.throttleStage;
  }
  return 'normal';
}

function getEnvLimits(): SystemConfigLimits {
  return {
    maxDailyReports: parseEnvInt(
      process.env.MAX_DAILY_REPORTS,
      DEFAULT_SYSTEM_LIMITS.maxDailyReports
    ),
    maxStorageBytes: parseEnvInt(
      process.env.MAX_STORAGE_BYTES,
      DEFAULT_SYSTEM_LIMITS.maxStorageBytes
    ),
    maxReportsPerIp24h: parseEnvInt(
      process.env.MAX_REPORTS_PER_IP_24H,
      DEFAULT_SYSTEM_LIMITS.maxReportsPerIp24h
    ),
    forceReadOnly: parseEnvBool(
      process.env.FORCE_READ_ONLY,
      DEFAULT_SYSTEM_LIMITS.forceReadOnly
    ),
  };
}

function mergeLimitsOverride(
  base: SystemConfigLimits,
  override?: Partial<Record<string, unknown>> | null
): SystemConfigLimits {
  if (!override || typeof override !== 'object') return base;
  const next = { ...base };

  const numField = (snake: string, camel: keyof SystemConfigLimits) => {
    const val = override[snake] ?? override[camel];
    if (typeof val === 'number' && Number.isFinite(val) && val >= 0) {
      (next[camel] as number) = Math.floor(val);
    }
  };

  numField('max_daily_reports', 'maxDailyReports');
  numField('max_storage_bytes', 'maxStorageBytes');
  numField('max_reports_per_ip_24h', 'maxReportsPerIp24h');

  const rawForce = override.force_read_only ?? override.forceReadOnly;
  if (typeof rawForce === 'boolean') {
    next.forceReadOnly = rawForce;
  }

  return next;
}

async function resolveLimitsAndSpikeConfig(): Promise<{
  limits: SystemConfigLimits;
  spikeConfig: SpikeProtectionConfig;
}> {
  const now = Date.now();
  if (globalForSystem.__civicReporterLimitsCache && globalForSystem.__civicReporterLimitsCache.expiresAt > now) {
    return {
      limits: globalForSystem.__civicReporterLimitsCache.limits,
      spikeConfig: globalForSystem.__civicReporterLimitsCache.spikeConfig,
    };
  }

  let limits = getEnvLimits();
  let overrideRecord: Partial<Record<string, unknown>> | null = null;

  if (isSupabaseConfigured()) {
    try {
      const supabase = getSupabaseClient();
      const { data } = await supabase
        .from('system_config')
        .select('value')
        .eq('key', 'limits')
        .maybeSingle();

      if (data?.value && typeof data.value === 'object') {
        overrideRecord = data.value as Record<string, unknown>;
        limits = mergeLimitsOverride(limits, overrideRecord);
      }
    } catch {
      // Fail open to environment config if system_config table is absent or unreachable
    }
  } else {
    try {
      const state = await withDbLock(() => loadStateFromDisk());
      if (state.systemConfig) {
        overrideRecord = state.systemConfig as Record<string, unknown>;
        limits = mergeLimitsOverride(limits, overrideRecord);
      }
    } catch {
      // Ignore local state read errors
    }
  }

  const spikeConfig = resolveSpikeProtectionConfig(overrideRecord);
  globalForSystem.__civicReporterLimitsCache = {
    expiresAt: now + CONFIG_CACHE_TTL_MS,
    limits,
    spikeConfig,
  };
  return { limits, spikeConfig };
}

/**
 * Resolves active capacity limits from env vars with optional runtime overrides in `system_config`.
 * Cached briefly (15s) so quota increases propagate rapidly without hammering Postgres.
 */
export async function resolveSystemLimits(): Promise<SystemConfigLimits> {
  const { limits } = await resolveLimitsAndSpikeConfig();
  return limits;
}

function getUtcDayStartIso(): string {
  const d = new Date();
  d.setUTCHours(0, 0, 0, 0);
  return d.toISOString();
}

async function measureDailyStorageAndBurstUsage(windowMinutes: number): Promise<{
  dailyReportsCount: number;
  storageBytesUsed: number;
  recentBurstCount: number;
  recentDistinctIps: number;
}> {
  const now = Date.now();
  const dayStartIso = getUtcDayStartIso();
  const windowStartMs = now - Math.max(1, windowMinutes) * 60_000;
  const windowStartIso = new Date(windowStartMs).toISOString();
  const isProd = isProductionModeRuntime();

  if (isSupabaseConfigured()) {
    const supabase = getSupabaseClient();
    const cachedStorage =
      globalForSystem.__civicReporterStorageCache && globalForSystem.__civicReporterStorageCache.expiresAt > now
        ? globalForSystem.__civicReporterStorageCache.storageBytesUsed
        : null;

    const [
      { count: dailyCount },
      { count: recentReportsCount },
      { count: recentFixProofsCount },
      recentIpRowsResult,
      storageBytesUsed,
    ] = await Promise.all([
      supabase
        .from('reports')
        .select('id', { count: 'exact', head: true })
        .gte('created_at', dayStartIso)
        .eq('is_demo', false),
      supabase
        .from('reports')
        .select('id', { count: 'exact', head: true })
        .gte('created_at', windowStartIso)
        .eq('is_demo', false),
      supabase
        .from('fix_proofs')
        .select('id', { count: 'exact', head: true })
        .gte('submitted_at', windowStartIso)
        .eq('is_demo', false),
      Promise.resolve(
        supabase
          .from('ip_submission_ledger')
          .select('ip_hash')
          .gte('created_at', windowStartIso)
          .limit(500)
      ).catch(() => ({ data: [] as Array<{ ip_hash?: string }> })),
      cachedStorage !== null
        ? Promise.resolve(cachedStorage)
        : Promise.all([
            supabase.from('reports').select('image_bytes, is_demo').is('archived_at', null),
            supabase.from('fix_proofs').select('image_bytes, is_demo').is('archived_at', null),
          ]).then(([{ data: reportBytesRows }, { data: proofBytesRows }]) => {
            const sumBytes = (
              rows: Array<{ image_bytes?: number | null; is_demo?: boolean | null }> | null
            ) =>
              (rows || []).reduce((acc, row) => {
                if (isProd && row.is_demo) return acc;
                const b =
                  typeof row.image_bytes === 'number' && row.image_bytes > 0 ? row.image_bytes : 0;
                return acc + b;
              }, 0);
            const total = sumBytes(reportBytesRows) + sumBytes(proofBytesRows);
            globalForSystem.__civicReporterStorageCache = {
              expiresAt: now + CONFIG_CACHE_TTL_MS,
              storageBytesUsed: total,
            };
            return total;
          }),
    ]);

    const ipRows = (recentIpRowsResult?.data || []) as Array<{ ip_hash?: string | null }>;
    const distinctIps = new Set(
      ipRows.map((row) => row.ip_hash).filter((h): h is string => Boolean(h))
    );
    const writesInWindow = (recentReportsCount ?? 0) + (recentFixProofsCount ?? 0);

    return {
      dailyReportsCount: dailyCount ?? 0,
      storageBytesUsed,
      recentBurstCount: Math.max(writesInWindow, ipRows.length),
      recentDistinctIps: distinctIps.size,
    };
  }

  return withDbLock(async () => {
    const state = await loadStateFromDisk();
    const dayStartMs = new Date(dayStartIso).getTime();

    let dailyReportsCount = 0;
    let storageBytesUsed = 0;
    let recentWritesCount = 0;

    for (const report of Object.values(state.reports)) {
      if (report.archivedAt) continue;
      if (isProd && report.isDemo) continue;
      const createdMs = new Date(report.createdAt).getTime();
      if (!report.isDemo && Number.isFinite(createdMs)) {
        if (createdMs >= dayStartMs) dailyReportsCount += 1;
        if (createdMs >= windowStartMs) recentWritesCount += 1;
      }
      const bytes =
        typeof report.imageBytes === 'number' && report.imageBytes > 0
          ? report.imageBytes
          : (report.imageSizeKb || 0) * 1024;
      storageBytesUsed += bytes;
    }

    for (const proof of Object.values(state.fixProofs)) {
      if (proof.archivedAt) continue;
      if (isProd && proof.isDemo) continue;
      const submittedMs = new Date(proof.submittedAt).getTime();
      if (!proof.isDemo && Number.isFinite(submittedMs) && submittedMs >= windowStartMs) {
        recentWritesCount += 1;
      }
      storageBytesUsed +=
        typeof proof.imageBytes === 'number' && proof.imageBytes > 0 ? proof.imageBytes : 0;
    }

    const recentIps = (state.ipSubmissions || []).filter((entry) => {
      const ts = new Date(entry.createdAt).getTime();
      return Number.isFinite(ts) && ts >= windowStartMs;
    });
    const distinctIpHashes = new Set(recentIps.map((entry) => entry.ipHash).filter(Boolean));

    return {
      dailyReportsCount,
      storageBytesUsed,
      recentBurstCount: Math.max(recentWritesCount, recentIps.length),
      recentDistinctIps: distinctIpHashes.size,
    };
  });
}

/**
 * Returns live submission status, capacity metrics, and combined-condition spike throttling state.
 */
export async function getSystemStatus(options?: { bypassCache?: boolean }): Promise<SystemStatusResponse> {
  const now = Date.now();
  if (
    !options?.bypassCache &&
    globalForSystem.__civicReporterStatusCache &&
    globalForSystem.__civicReporterStatusCache.expiresAt > now
  ) {
    return globalForSystem.__civicReporterStatusCache.status;
  }

  const { limits, spikeConfig } = await resolveLimitsAndSpikeConfig();
  if (limits.forceReadOnly) {
    const decision = evaluateSystemThrottleState({
      limits,
      spikeConfig,
      dailyReportsCount: 0,
      storageBytesUsed: 0,
      recentBurstCount: 0,
      recentDistinctIps: 0,
      recentRejectionCount: 0,
    });
    const status: SystemStatusResponse = {
      ...decision,
      limits,
    };
    globalForSystem.__civicReporterStatusCache = { expiresAt: now + CONFIG_CACHE_TTL_MS, status };
    return status;
  }

  const { dailyReportsCount, storageBytesUsed, recentBurstCount, recentDistinctIps } =
    await measureDailyStorageAndBurstUsage(spikeConfig.windowMinutes);
  const windowMs = spikeConfig.windowMinutes * 60_000;
  const localRejectionCount = countRecentAbuseRejections(windowMs);
  const sharedRejectionCount = await countSharedAbuseRejections(windowMs);
  const recentRejectionCount = Math.max(localRejectionCount, sharedRejectionCount);

  const decision = evaluateSystemThrottleState({
    limits,
    spikeConfig,
    dailyReportsCount,
    storageBytesUsed,
    recentBurstCount,
    recentDistinctIps,
    recentRejectionCount,
  });

  const status: SystemStatusResponse = {
    ...decision,
    dailyReportsCount,
    storageBytesUsed,
    limits,
  };
  globalForSystem.__civicReporterStatusCache = { expiresAt: now + CONFIG_CACHE_TTL_MS, status };
  return status;
}

async function countRecentIpSubmissions(ipHash: string): Promise<number> {
  const cutoffIso = new Date(Date.now() - DAY_MS).toISOString();

  if (isSupabaseConfigured()) {
    try {
      const supabase = getSupabaseClient();
      const { count } = await supabase
        .from('ip_submission_ledger')
        .select('id', { count: 'exact', head: true })
        .eq('ip_hash', ipHash)
        .gte('created_at', cutoffIso);
      return count ?? 0;
    } catch {
      return 0;
    }
  }

  return withDbLock(async () => {
    const state = await loadStateFromDisk();
    const cutoffMs = Date.now() - DAY_MS;
    return (state.ipSubmissions || []).filter((entry) => {
      if (entry.ipHash !== ipHash) return false;
      const ts = new Date(entry.createdAt).getTime();
      return Number.isFinite(ts) && ts >= cutoffMs;
    }).length;
  });
}

export async function recordIpSubmission(ipHash: string): Promise<void> {
  invalidateSystemStatusCache();
  if (!ipHash) return;

  if (isSupabaseConfigured()) {
    try {
      const supabase = getSupabaseClient();
      await supabase.from('ip_submission_ledger').insert({ ip_hash: ipHash });
      const cutoffIso = new Date(Date.now() - DAY_MS * 2).toISOString();
      await supabase.from('ip_submission_ledger').delete().lt('created_at', cutoffIso);
    } catch {
      // Non-fatal if table not yet migrated
    }
    return;
  }

  await withDbLock(async () => {
    const state = await loadStateFromDisk();
    const cutoffMs = Date.now() - DAY_MS;
    const recent = (state.ipSubmissions || []).filter((entry) => {
      const ts = new Date(entry.createdAt).getTime();
      return Number.isFinite(ts) && ts >= cutoffMs;
    });
    recent.push({ ipHash, createdAt: new Date().toISOString() });
    state.ipSubmissions = recent.slice(-2000);
    await persistStateToDisk(state);
  });
}

const SHARED_REJECTION_RETENTION_MS = 2 * DAY_MS;

// Mirrors abuse rejections into Postgres so the elevated-abuse condition counts across
// Workers isolates. Fails open to the local per-isolate counter on any error.
async function persistSharedAbuseRejection(timestampMs: number): Promise<void> {
  if (!isSupabaseConfigured()) return;
  try {
    const supabase = getSupabaseClient();
    await supabase
      .from('abuse_rejection_ledger')
      .insert({ created_at: new Date(timestampMs).toISOString() });
  } catch {
    // Non-fatal: local per-isolate counting still applies
  }
}

setAbuseRejectionSink((timestampMs) => {
  void persistSharedAbuseRejection(timestampMs);
});

async function countSharedAbuseRejections(windowMs: number): Promise<number> {
  if (!isSupabaseConfigured()) return 0;
  try {
    const supabase = getSupabaseClient();
    const now = Date.now();
    await supabase
      .from('abuse_rejection_ledger')
      .delete()
      .lt('created_at', new Date(now - SHARED_REJECTION_RETENTION_MS).toISOString());
    const { count } = await supabase
      .from('abuse_rejection_ledger')
      .select('id', { count: 'exact', head: true })
      .gte('created_at', new Date(now - Math.max(1000, windowMs)).toISOString());
    return count ?? 0;
  } catch {
    return 0;
  }
}

export type QuotaEnforcementResult =
  | { ok: true; ipHash: string; throttleStage: ThrottleStage }
  | {
      ok: false;
      status: 429;
      body: {
        ok: false;
        code: 'QUOTA_REACHED';
        readOnly: boolean;
        throttleStage?: ThrottleStage;
        reason: string;
        error: string;
      };
    };

/**
 * Verifies hard stops (manual read-only, storage ceiling), combined-condition spike breakers,
 * and adaptive per-IP 24h limits before presigned uploads or report/fix inserts.
 */
export async function enforceSubmissionQuotaAndIp(params: {
  ip: string;
  incomingBytes?: number;
  checkIpLimit?: boolean;
}): Promise<QuotaEnforcementResult> {
  const status = await getSystemStatus({ bypassCache: true });

  if (!status.canSubmit) {
    const reason =
      status.reason ||
      'Submissions are currently paused while high traffic cools down. Public browsing remains online.';
    return {
      ok: false,
      status: 429,
      body: {
        ok: false,
        code: 'QUOTA_REACHED',
        readOnly: true,
        throttleStage: 'read_only',
        reason,
        error: reason,
      },
    };
  }

  const incomingBytes = Math.max(0, params.incomingBytes ?? 0);
  if (
    incomingBytes > 0 &&
    typeof status.storageBytesUsed === 'number' &&
    status.storageBytesUsed + incomingBytes > status.limits.maxStorageBytes
  ) {
    const reason =
      'Photo storage capacity is currently full. Existing reports and map browsing remain online.';
    return {
      ok: false,
      status: 429,
      body: {
        ok: false,
        code: 'QUOTA_REACHED',
        readOnly: true,
        throttleStage: 'read_only',
        reason,
        error: reason,
      },
    };
  }

  const ipHash = await hashClientIp(params.ip);
  const stage: ThrottleStage = status.throttleStage ?? 'normal';
  const effectiveIpLimit = getEffectivePerIp24hLimit(
    status.limits.maxReportsPerIp24h,
    stage,
    status.spikeSignals
  );

  if (params.checkIpLimit !== false && effectiveIpLimit > 0) {
    const count = await countRecentIpSubmissions(ipHash);
    if (count >= effectiveIpLimit) {
      recordAbuseRejectionSignal();
      const reason = `Daily limit of ${effectiveIpLimit} report${effectiveIpLimit === 1 ? '' : 's'} per network reached. Please try again in 24 hours.`;
      return {
        ok: false,
        status: 429,
        body: {
          ok: false,
          code: 'QUOTA_REACHED',
          readOnly: false,
          throttleStage: stage,
          reason,
          error: reason,
        },
      };
    }
  }

  return { ok: true, ipHash, throttleStage: stage };
}
