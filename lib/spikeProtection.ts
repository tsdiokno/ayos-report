// Combined-condition automated spike evaluation and sliding-window abuse signal tracking.
import { DEFAULT_SPIKE_PROTECTION_CONFIG } from './constants';
import { parseEnvInt, parseEnvRatio } from './utils';
import type {
  SpikeSignalsSnapshot,
  SystemConfigLimits,
  SystemStatusCode,
  ThrottleStage,
} from './types';

export interface SpikeProtectionConfig {
  windowMinutes: number;
  burstWritesThreshold: number;
  distinctIpThreshold: number;
  softDailyRatio: number;
  softStorageRatio: number;
  rejectionWindowThreshold: number;
}

const MAX_REJECTION_BUFFER = 5000;

const globalForSpike = globalThis as unknown as {
  __civicReporterRejectionTimestamps?: number[];
  __civicReporterRejectionSink?: (timestampMs: number) => void;
};

export function resolveSpikeProtectionConfig(
  override?: Partial<Record<string, unknown>> | null
): SpikeProtectionConfig {
  const base: SpikeProtectionConfig = {
    windowMinutes: parseEnvInt(
      process.env.SPIKE_WINDOW_MINUTES,
      DEFAULT_SPIKE_PROTECTION_CONFIG.windowMinutes,
      1
    ),
    burstWritesThreshold: parseEnvInt(
      process.env.SPIKE_BURST_WRITES_THRESHOLD,
      DEFAULT_SPIKE_PROTECTION_CONFIG.burstWritesThreshold,
      0
    ),
    distinctIpThreshold: parseEnvInt(
      process.env.SPIKE_DISTINCT_IP_THRESHOLD,
      DEFAULT_SPIKE_PROTECTION_CONFIG.distinctIpThreshold,
      0
    ),
    softDailyRatio: parseEnvRatio(
      process.env.SPIKE_SOFT_DAILY_RATIO,
      DEFAULT_SPIKE_PROTECTION_CONFIG.softDailyRatio
    ),
    softStorageRatio: parseEnvRatio(
      process.env.SPIKE_SOFT_STORAGE_RATIO,
      DEFAULT_SPIKE_PROTECTION_CONFIG.softStorageRatio
    ),
    rejectionWindowThreshold: parseEnvInt(
      process.env.SPIKE_REJECTION_THRESHOLD,
      DEFAULT_SPIKE_PROTECTION_CONFIG.rejectionWindowThreshold,
      0
    ),
  };

  if (!override || typeof override !== 'object') return base;

  const pickInt = (snake: string, camel: keyof SpikeProtectionConfig, min = 0) => {
    const val = override[snake] ?? override[camel];
    if (typeof val === 'number' && Number.isFinite(val) && val >= min) {
      base[camel] = Math.floor(val);
    }
  };
  const pickRatio = (snake: string, camel: 'softDailyRatio' | 'softStorageRatio') => {
    const val = override[snake] ?? override[camel];
    if (typeof val === 'number' && Number.isFinite(val) && val > 0 && val <= 1) {
      base[camel] = val;
    }
  };

  pickInt('spike_window_minutes', 'windowMinutes', 1);
  pickInt('spike_burst_writes_threshold', 'burstWritesThreshold', 0);
  pickInt('spike_distinct_ip_threshold', 'distinctIpThreshold', 0);
  pickInt('spike_rejection_threshold', 'rejectionWindowThreshold', 0);
  pickRatio('spike_soft_daily_ratio', 'softDailyRatio');
  pickRatio('spike_soft_storage_ratio', 'softStorageRatio');

  return base;
}

export function recordAbuseRejectionSignal(): void {
  const now = Date.now();
  const list = globalForSpike.__civicReporterRejectionTimestamps || [];
  list.push(now);
  if (list.length > MAX_REJECTION_BUFFER) {
    list.splice(0, list.length - MAX_REJECTION_BUFFER);
  }
  globalForSpike.__civicReporterRejectionTimestamps = list;
  globalForSpike.__civicReporterRejectionSink?.(now);
}

/** Registers a persistence hook (for example, the shared Supabase ledger). Pass null to clear. */
export function setAbuseRejectionSink(sink: ((timestampMs: number) => void) | null): void {
  globalForSpike.__civicReporterRejectionSink = sink ?? undefined;
}

export function countRecentAbuseRejections(windowMs: number): number {
  const list = globalForSpike.__civicReporterRejectionTimestamps;
  if (!list || list.length === 0) return 0;
  const cutoff = Date.now() - Math.max(1000, windowMs);
  const pruned = list.filter((ts) => ts >= cutoff);
  globalForSpike.__civicReporterRejectionTimestamps = pruned;
  return pruned.length;
}

export function resetAbuseRejectionSignals(): void {
  globalForSpike.__civicReporterRejectionTimestamps = [];
}

export interface EvaluateThrottleInput {
  limits: SystemConfigLimits;
  spikeConfig: SpikeProtectionConfig;
  dailyReportsCount: number;
  storageBytesUsed: number;
  recentBurstCount: number;
  recentDistinctIps: number;
  recentRejectionCount: number;
}

export interface EvaluatedThrottleDecision {
  canSubmit: boolean;
  readOnly: boolean;
  throttleStage: ThrottleStage;
  code?: SystemStatusCode;
  reason?: string;
  spikeSignals: SpikeSignalsSnapshot;
}

/**
 * Evaluates hard stops (manual read-only & storage ceiling) separately from
 * combined-condition automated spike throttling.
 */
export function evaluateSystemThrottleState(
  input: EvaluateThrottleInput
): EvaluatedThrottleDecision {
  const {
    limits,
    spikeConfig,
    dailyReportsCount,
    storageBytesUsed,
    recentBurstCount,
    recentDistinctIps,
    recentRejectionCount,
  } = input;

  const highVelocity =
    spikeConfig.burstWritesThreshold > 0 && recentBurstCount >= spikeConfig.burstWritesThreshold;
  const distributedChurn =
    spikeConfig.distinctIpThreshold > 0 && recentDistinctIps >= spikeConfig.distinctIpThreshold;
  const dailyVolumePressure =
    limits.maxDailyReports > 0 &&
    dailyReportsCount >= Math.max(1, Math.ceil(limits.maxDailyReports * spikeConfig.softDailyRatio));
  const dailyCapReached =
    limits.maxDailyReports > 0 && dailyReportsCount >= limits.maxDailyReports;
  const storagePressure =
    limits.maxStorageBytes > 0 &&
    storageBytesUsed >= Math.floor(limits.maxStorageBytes * spikeConfig.softStorageRatio);
  const elevatedAbuseRate =
    spikeConfig.rejectionWindowThreshold > 0 &&
    recentRejectionCount >= spikeConfig.rejectionWindowThreshold;

  const spikeSignals: SpikeSignalsSnapshot = {
    recentBurstCount,
    recentDistinctIps,
    recentRejectionCount,
    highVelocity,
    distributedChurn,
    dailyVolumePressure,
    dailyCapReached,
    storagePressure,
    elevatedAbuseRate,
  };

  // Standalone hard stop 1: Manual emergency switch
  if (limits.forceReadOnly) {
    return {
      canSubmit: false,
      readOnly: true,
      throttleStage: 'read_only',
      code: 'FORCE_READ_ONLY',
      reason: 'Submissions are temporarily paused for maintenance. Public browsing remains online.',
      spikeSignals,
    };
  }

  // Standalone hard stop 2: Physical storage ceiling
  if (storageBytesUsed >= limits.maxStorageBytes) {
    return {
      canSubmit: false,
      readOnly: true,
      throttleStage: 'read_only',
      code: 'STORAGE_QUOTA_REACHED',
      reason:
        'Photo storage capacity is currently full. Existing reports and map browsing remain online.',
      spikeSignals,
    };
  }

  // Combined-condition automated app-wide Read-Only Mode (requires velocity/cap + pressure/abuse)
  const spikeComboActive =
    highVelocity && (dailyVolumePressure || storagePressure || elevatedAbuseRate);
  const dailySpikeComboActive =
    dailyCapReached && (highVelocity || distributedChurn || storagePressure || elevatedAbuseRate);

  if (spikeComboActive || dailySpikeComboActive) {
    const code: SystemStatusCode =
      dailySpikeComboActive && !spikeComboActive ? 'DAILY_QUOTA_REACHED' : 'SPIKE_THROTTLE_ACTIVE';
    const reason =
      code === 'DAILY_QUOTA_REACHED'
        ? 'High daily submission traffic detected. Public map browsing remains online while submissions reopen at 00:00 UTC.'
        : 'Automated traffic protection is active during a submission surge. Public map browsing, upvotes, and agency hotlines remain online.';
    return {
      canSubmit: false,
      readOnly: true,
      throttleStage: 'read_only',
      code,
      reason,
      spikeSignals,
    };
  }

  // Stage 1: Elevated throttling (tightens per-IP caps and skips paid AI calls, keeps submissions open)
  if (
    highVelocity ||
    dailyCapReached ||
    dailyVolumePressure ||
    storagePressure ||
    elevatedAbuseRate
  ) {
    return {
      canSubmit: true,
      readOnly: false,
      throttleStage: 'elevated',
      code: 'ELEVATED_TRAFFIC_THROTTLE',
      spikeSignals,
    };
  }

  return {
    canSubmit: true,
    readOnly: false,
    throttleStage: 'normal',
    spikeSignals,
  };
}

export function getEffectivePerIp24hLimit(
  baseLimit: number,
  throttleStage: ThrottleStage,
  spikeSignals?: SpikeSignalsSnapshot
): number {
  if (baseLimit <= 0) return 0;
  if (throttleStage === 'normal') return baseLimit;
  if (spikeSignals?.dailyCapReached) return 1;
  return Math.max(1, Math.floor(baseLimit / 2));
}

export function getEffectiveRateLimitMax(baseMax: number, throttleStage: ThrottleStage): number {
  if (baseMax <= 1 || throttleStage === 'normal') return baseMax;
  return Math.max(1, Math.floor(baseMax / 2));
}
