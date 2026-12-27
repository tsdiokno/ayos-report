/**
 * Per-device photo-check budget: the one gate between a picked photo and the paid vision call.
 *
 * One ledger row is one `(device, validated image)` pair. The stored `result` is the vision
 * answer itself, so re-picking a photo this device already checked is a cache read (no provider
 * call, no new row). `settledAt` records that a report/fix submission consumed that check, which
 * is the refund: only validated-but-unsubmitted photos count against the window, so a citizen
 * who actually posts can never hit the wall, while a device cycling images it never submits
 * stops spending tokens.
 *
 * Rejections and upstream skips never create an outstanding row (the route releases the
 * reservation), so hunting for a usable photo is never locked out — the per-IP limiter and R2
 * draft cleanup already bound that path.
 *
 * Failure mode: **fail open**. A storage outage must never stop a citizen from posting, so every
 * error returns `reserved` and leaves one `[photo-check] decision=fail_open` line behind. The
 * caller (`app/api/gemini/analyze-photo/route.ts`) owns the response; this module owns the
 * decision, the storage seam (hosted `photo_check_ledger` ↔ local `.civicreporter-db`) and the
 * only ledger line.
 */
import {
  PHOTO_CHECK_LEDGER_RETENTION_MS,
  PHOTO_CHECK_MAX_OUTSTANDING,
  PHOTO_CHECK_OUTSTANDING_WINDOW_MS,
} from './constants';
import { loadStateFromDisk, persistStateToDisk, withDbLock } from './db/serverLocalIo';
import { getSupabaseClient, isSupabaseConfigured } from './db/supabaseStore';
import { AnalyzePhotoVisualEnvironments } from './moderation/schemas';
import { traceSuffix } from './api/trace';
import { ISSUE_CATEGORIES, type PhotoCheckLedgerEntry } from './types';

export type PhotoCheckResult = NonNullable<PhotoCheckLedgerEntry['result']>;

export type PhotoCheckReservation =
  | { decision: 'reserved' }
  | { decision: 'reuse'; result: PhotoCheckResult }
  | { decision: 'blocked'; outstanding: number; retryAfterMs: number };

interface LedgerRow {
  imageSha256: string;
  result: PhotoCheckResult | null;
  createdAtMs: number;
  settledAtMs: number | null;
}

const MAX_ROWS_READ = 100;
const CHECK_LEDGER_TABLE = 'photo_check_ledger';

/** The one ledger line for this path. Never carries a device id, a hash or photo text. */
function logPhotoCheck(decision: string, detail?: string, traceId?: string): void {
  console.info(
    `[photo-check] decision=${decision}${detail ? ` ${detail}` : ''}${traceSuffix(traceId)}`
  );
}

function failureDetail(err: unknown): string {
  const name = (err as { name?: unknown } | null)?.name;
  return `err=${typeof name === 'string' && name ? name : 'unknown'}`;
}

function normalizeSha(value: unknown): string {
  if (typeof value !== 'string') return '';
  const trimmed = value.trim().toLowerCase();
  return /^[a-f0-9]{64}$/.test(trimmed) ? trimmed : '';
}

/** Accepts only the public-safe analysis fields a vision reply may carry. */
function normalizeResult(raw: unknown): PhotoCheckResult | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const value = raw as Record<string, unknown>;
  const category = value.category;
  const description =
    typeof value.description === 'string' ? value.description.trim().slice(0, 200) : '';
  if (
    typeof category !== 'string' ||
    !(ISSUE_CATEGORIES as readonly string[]).includes(category) ||
    !description
  ) {
    return null;
  }
  const visualEnvironment = value.visualEnvironment;
  const evidence =
    typeof value.visualContextEvidence === 'string'
      ? value.visualContextEvidence.trim().slice(0, 200)
      : '';
  return {
    category: category as PhotoCheckResult['category'],
    description,
    visualEnvironment:
      typeof visualEnvironment === 'string' &&
      (AnalyzePhotoVisualEnvironments as readonly string[]).includes(visualEnvironment)
        ? (visualEnvironment as PhotoCheckResult['visualEnvironment'])
        : 'unknown',
    ...(evidence ? { visualContextEvidence: evidence } : {}),
  };
}

function toLedgerRow(entry: PhotoCheckLedgerEntry): LedgerRow | null {
  const imageSha256 = normalizeSha(entry.imageSha256);
  const createdAtMs = new Date(entry.createdAt).getTime();
  if (!imageSha256 || !Number.isFinite(createdAtMs)) return null;
  const settledAtMs = entry.settledAt ? new Date(entry.settledAt).getTime() : null;
  return {
    imageSha256,
    result: entry.result ? normalizeResult(entry.result) : null,
    createdAtMs,
    settledAtMs: settledAtMs !== null && Number.isFinite(settledAtMs) ? settledAtMs : null,
  };
}

function retentionCutoffIso(): string {
  return new Date(Date.now() - PHOTO_CHECK_LEDGER_RETENTION_MS).toISOString();
}

async function readRows(deviceId: string): Promise<LedgerRow[]> {
  if (isSupabaseConfigured()) {
    const supabase = getSupabaseClient();
    const cutoff = retentionCutoffIso();
    // Mirrors `recordIpSubmission`: prune on the way in, so the ledger is self-trimming.
    await supabase.from(CHECK_LEDGER_TABLE).delete().lt('created_at', cutoff);
    const { data } = await supabase
      .from(CHECK_LEDGER_TABLE)
      .select('image_sha256, result, created_at, settled_at')
      .eq('device_id', deviceId)
      .gte('created_at', cutoff)
      .order('created_at', { ascending: false })
      .limit(MAX_ROWS_READ);
    return (data ?? [])
      .map((row) => {
        const record = row as {
          image_sha256?: unknown;
          result?: unknown;
          created_at?: unknown;
          settled_at?: unknown;
        };
        const imageSha256 = normalizeSha(record.image_sha256);
        const createdAtMs = new Date(String(record.created_at)).getTime();
        if (!imageSha256 || !Number.isFinite(createdAtMs)) return null;
        const settledAtMs = record.settled_at
          ? new Date(String(record.settled_at)).getTime()
          : null;
        return {
          imageSha256,
          result: normalizeResult(record.result),
          createdAtMs,
          settledAtMs: settledAtMs !== null && Number.isFinite(settledAtMs) ? settledAtMs : null,
        } satisfies LedgerRow;
      })
      .filter((row): row is LedgerRow => row !== null);
  }

  const cutoffMs = Date.now() - PHOTO_CHECK_LEDGER_RETENTION_MS;
  return withDbLock(async () => {
    const state = await loadStateFromDisk();
    return (state.photoChecks || [])
      .filter((entry) => entry.deviceId === deviceId)
      .map(toLedgerRow)
      .filter((row): row is LedgerRow => row !== null && row.createdAtMs >= cutoffMs);
  });
}

async function mutateLocal(mutate: (entries: PhotoCheckLedgerEntry[]) => void): Promise<void> {
  await withDbLock(async () => {
    const state = await loadStateFromDisk();
    const cutoffMs = Date.now() - PHOTO_CHECK_LEDGER_RETENTION_MS;
    const kept = (state.photoChecks || []).filter((entry) => {
      const ts = new Date(entry.createdAt).getTime();
      return Number.isFinite(ts) && ts >= cutoffMs;
    });
    mutate(kept);
    state.photoChecks = kept.slice(-5000);
    await persistStateToDisk(state);
  });
}

async function insertRow(deviceId: string, imageSha256: string): Promise<void> {
  if (isSupabaseConfigured()) {
    await getSupabaseClient()
      .from(CHECK_LEDGER_TABLE)
      .insert({ device_id: deviceId, image_sha256: imageSha256 });
    return;
  }
  await mutateLocal((entries) => {
    entries.push({ deviceId, imageSha256, createdAt: new Date().toISOString() });
  });
}

/**
 * Decides whether this device may spend a vision call on this image, reuses the stored answer
 * when the same image was already checked, or blocks with the time until the oldest outstanding
 * check leaves the window.
 */
export async function reservePhotoCheck(params: {
  deviceId: string;
  imageSha256: string;
  /** Request trace id (`lib/api/trace.ts`), appended to this decision's ledger line. */
  traceId?: string;
}): Promise<PhotoCheckReservation> {
  const deviceId = (params.deviceId || '').trim();
  const imageSha256 = normalizeSha(params.imageSha256);
  // No trusted device identity (dev/test, or Turnstile disabled): the IP limiter is the bound.
  if (!deviceId || !imageSha256) return { decision: 'reserved' };

  try {
    const rows = await readRows(deviceId);
    const existing = rows.find((row) => row.imageSha256 === imageSha256);
    if (existing?.result) {
      logPhotoCheck('reuse', undefined, params.traceId);
      return { decision: 'reuse', result: existing.result };
    }

    const now = Date.now();
    const outstanding = rows
      .filter(
        (row) =>
          row.result !== null &&
          row.settledAtMs === null &&
          now - row.createdAtMs < PHOTO_CHECK_OUTSTANDING_WINDOW_MS
      )
      .sort((a, b) => a.createdAtMs - b.createdAtMs);

    if (outstanding.length >= PHOTO_CHECK_MAX_OUTSTANDING) {
      const oldest = outstanding[0];
      const retryAfterMs = Math.max(
        60_000,
        oldest.createdAtMs + PHOTO_CHECK_OUTSTANDING_WINDOW_MS - now
      );
      logPhotoCheck('blocked', `outstanding=${outstanding.length}`, params.traceId);
      return { decision: 'blocked', outstanding: outstanding.length, retryAfterMs };
    }

    // A row without a result is this same image's earlier reservation (client retry).
    if (!existing) await insertRow(deviceId, imageSha256);
    logPhotoCheck('reserved', `outstanding=${outstanding.length}`, params.traceId);
    return { decision: 'reserved' };
  } catch (err) {
    logPhotoCheck('fail_open', failureDetail(err));
    return { decision: 'reserved' };
  }
}

/**
 * One writer for every ledger mutation: validates the identity/hash pair, picks the storage seam,
 * and swallows (with one ledger line) any storage error so a ledger outage never blocks a photo.
 * The callbacks receive the resolved ids, so no caller re-parses or re-guards them.
 */
async function writeLedgerRow(
  params: { deviceId: string; imageSha256: string },
  write: (ctx: {
    deviceId: string;
    imageSha256: string;
    supabase: ReturnType<typeof getSupabaseClient> | null;
  }) => Promise<void>
): Promise<void> {
  const deviceId = (params.deviceId || '').trim();
  const imageSha256 = normalizeSha(params.imageSha256);
  if (!deviceId || !imageSha256) return;
  try {
    await write({
      deviceId,
      imageSha256,
      supabase: isSupabaseConfigured() ? getSupabaseClient() : null,
    });
  } catch (err) {
    logPhotoCheck('fail_open', failureDetail(err));
  }
}

/** Stores the paid answer on the open reservation: the row now counts until it is settled. */
export async function completePhotoCheck(params: {
  deviceId: string;
  imageSha256: string;
  result: PhotoCheckResult;
}): Promise<void> {
  const result = normalizeResult(params.result);
  if (!result) return;
  await writeLedgerRow(params, async ({ deviceId, imageSha256, supabase }) => {
    if (supabase) {
      await supabase
        .from(CHECK_LEDGER_TABLE)
        .update({ result })
        .eq('device_id', deviceId)
        .eq('image_sha256', imageSha256)
        .is('settled_at', null);
      return;
    }
    await mutateLocal((entries) => {
      for (const entry of entries) {
        if (entry.deviceId === deviceId && entry.imageSha256 === imageSha256 && !entry.settledAt) {
          entry.result = result;
        }
      }
    });
  });
}

/** Drops the reservation when the provider produced no answer (rejected/skipped/throttled). */
export async function releasePhotoCheck(params: {
  deviceId: string;
  imageSha256: string;
}): Promise<void> {
  await writeLedgerRow(params, async ({ deviceId, imageSha256, supabase }) => {
    if (supabase) {
      await supabase
        .from(CHECK_LEDGER_TABLE)
        .delete()
        .eq('device_id', deviceId)
        .eq('image_sha256', imageSha256)
        .is('result', null);
      return;
    }
    await mutateLocal((entries) => {
      for (let index = entries.length - 1; index >= 0; index -= 1) {
        const entry = entries[index];
        if (entry.deviceId === deviceId && entry.imageSha256 === imageSha256 && !entry.result) {
          entries.splice(index, 1);
        }
      }
    });
  });
}

/**
 * The refund: a successful report/fix submission consumed this photo, so it stops counting
 * against the device's window. Idempotent, and a no-op when the row is unknown.
 */
export async function settlePhotoCheck(params: {
  deviceId: string;
  imageSha256: string;
}): Promise<void> {
  await writeLedgerRow(params, async ({ deviceId, imageSha256, supabase }) => {
    if (supabase) {
      await supabase
        .from(CHECK_LEDGER_TABLE)
        .update({ settled_at: new Date().toISOString() })
        .eq('device_id', deviceId)
        .eq('image_sha256', imageSha256)
        .not('result', 'is', null)
        .is('settled_at', null);
      return;
    }
    const settledAt = new Date().toISOString();
    await mutateLocal((entries) => {
      for (const entry of entries) {
        if (entry.deviceId === deviceId && entry.imageSha256 === imageSha256 && entry.result) {
          entry.settledAt = entry.settledAt || settledAt;
        }
      }
    });
  });
}

