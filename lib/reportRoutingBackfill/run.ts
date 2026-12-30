import { extractR2MediaKey, resolvePublicAssetUrl } from '../assetUrl';
import {
  ROUTING_BACKFILL_BATCH_SIZE,
  ROUTING_BACKFILL_CUTOFF_REPORT_ID,
  ROUTING_BACKFILL_PAGE_SIZE,
  ROUTING_VERSION_CURRENT,
  SHARE_CARD_IMAGE_TIMEOUT_MS,
  SHARE_CARD_MAX_SOURCE_BYTES,
} from '../constants';
import {
  fromDbReportRow,
  getSupabaseClient,
  isSupabaseConfigured,
  type DbReportRow,
} from '../db/supabaseMappers';
import { resolveAdminBoundary } from '../geo/adminBoundary';
import { dispatchReportEmail } from '../reportDispatch/dispatch';
import { renderReportShareCardDataUrl } from '../reportShareCardServer';
import { deriveReportDisplayTitle } from '../reportTitle';
import type { ReportRecord } from '../types';
import {
  buildBackfillLocationUpdate,
  describeBackfillRouting,
  formatBackfillPreviewLine,
  type RoutingBackfillPreview,
} from './plan';

/**
 * The armed weekly routing backfill orchestrator (run by `scripts/backfill-routing.mjs` from the
 * `backfill-routing.yml` GitHub Action; never reachable from the Next.js app).
 *
 * Selection is bounded twice: every row must predate the `ROUTING_BACKFILL_CUTOFF_REPORT_ID`
 * anchor (`ZD2MM7`, excluded by id) and belong to the pre-v1 backlog (missing PSGC city code /
 * routing version, or a previous deferred/failed attempt). Per record the order is fixed:
 *   1. re-resolve the stored coordinates through the PSGC seam (`resolveAdminBoundary`),
 *   2. update the report row (PSGC codes, location fields, corrected title) FIRST,
 *   3. route + mail through the consolidated dispatch pipeline (`dispatchReportEmail` with
 *      `allowStale`, the same milestone-0 ledger claim and idempotency key as the live flow),
 *   4. mark `agency_emailed_at` / `routing_status = 'sent'` only after the send succeeded.
 *
 * A coordinate that does not resolve to a PSGC city/municipality code never queues a mail:
 * the record is logged and left untouched. `resolved` reports get the location/title fix only.
 * The whole run stops on the first delivery-cap deferral so agencies are never flooded.
 * `dryRun` performs the same resolution and routing decisions with zero writes, sends or cache
 * pushes.
 */

export interface RoutingBackfillResult {
  ok: boolean;
  dryRun: boolean;
  locationsOnly: boolean;
  reason?: string;
  anchorId: string;
  anchorCreatedAt: string | null;
  scanned: number;
  updated: number;
  emailed: number;
  skipped: number;
  deferred: number;
  previews: RoutingBackfillPreview[];
  lines: string[];
  stoppedReason?: string;
}

const DEFERRABLE_SKIP_REASONS = new Set([
  'agency_rate_limited',
  'global_rate_limited',
  'disabled',
  'unconfigured',
  'missing_env',
  'provider',
]);

/** Reads the stored photo bytes for the share card; `null` falls back to the placeholder plate. */
async function fetchReportPhotoBytes(
  report: Pick<ReportRecord, 'imageUrl'>,
  origin: string
): Promise<Buffer | null> {
  const raw = (report.imageUrl || '').trim();
  if (!raw) return null;

  if (raw.startsWith('data:')) {
    const comma = raw.indexOf(',');
    if (comma < 0) return null;
    try {
      const decoded = Buffer.from(raw.slice(comma + 1), 'base64');
      if (decoded.byteLength === 0 || decoded.byteLength > SHARE_CARD_MAX_SOURCE_BYTES) return null;
      return decoded;
    } catch {
      return null;
    }
  }

  const base = origin.replace(/\/+$/, '');
  const key = extractR2MediaKey(raw);
  let target = '';
  if (key && base) {
    target = `${base}/cdn/${key}`;
  } else {
    const resolved = resolvePublicAssetUrl(raw);
    if (resolved && /^https?:\/\//i.test(resolved)) target = resolved;
  }
  if (!target) return null;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), SHARE_CARD_IMAGE_TIMEOUT_MS);
  try {
    const response = await fetch(target, {
      headers: { Accept: 'image/*' },
      signal: controller.signal,
    });
    if (!response.ok) return null;
    const declared = Number(response.headers.get('content-length') || '0');
    if (declared > SHARE_CARD_MAX_SOURCE_BYTES) return null;
    const bytes = Buffer.from(await response.arrayBuffer());
    if (bytes.byteLength === 0 || bytes.byteLength > SHARE_CARD_MAX_SOURCE_BYTES) return null;
    return bytes;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export async function runRoutingBackfill(params: {
  dryRun: boolean;
  origin: string;
  batchSize?: number;
  /**
   * `--locations-only`: fix PSGC location fields + `barangay_code` + `title` for the whole anchored
   * backlog and never email. `routing_version`, `routing_status` and `agency_emailed_at` are left
   * untouched (NULL) so the weekly email job still selects and emails these rows later.
   */
  locationsOnly?: boolean;
  anchorId?: string;
  log?: (line: string) => void;
}): Promise<RoutingBackfillResult> {
  const log = params.log ?? ((line: string) => console.log(line));
  const locationsOnly = params.locationsOnly === true;
  const startedAt = Date.now();
  const anchorId = (params.anchorId || ROUTING_BACKFILL_CUTOFF_REPORT_ID).trim();
  // Email mode is one controlled batch (10). Locations-only walks everything; an explicit
  // `batchSize` still caps it when the caller passes one.
  const emailBatchSize = Math.max(
    1,
    Math.min(50, Math.floor(params.batchSize ?? ROUTING_BACKFILL_BATCH_SIZE))
  );
  const locationCap =
    typeof params.batchSize === 'number' && Number.isFinite(params.batchSize) && params.batchSize > 0
      ? Math.max(1, Math.floor(params.batchSize))
      : undefined;

  const result: RoutingBackfillResult = {
    ok: false,
    dryRun: params.dryRun,
    locationsOnly,
    anchorId,
    anchorCreatedAt: null,
    scanned: 0,
    updated: 0,
    emailed: 0,
    skipped: 0,
    deferred: 0,
    previews: [],
    lines: [],
  };
  const pushLine = (line: string) => {
    result.lines.push(line);
    log(line);
  };

  if (!isSupabaseConfigured()) {
    return { ...result, reason: 'supabase_unconfigured' };
  }
  const supabase = getSupabaseClient();

  // The anchor row's creation time is the hard upper bound: nothing newer is ever touched.
  const anchorRes = await supabase
    .from('reports')
    .select('id, created_at')
    .eq('id', anchorId)
    .maybeSingle();
  if (anchorRes.error) {
    return { ...result, reason: `anchor_read_failed:${anchorRes.error.message}` };
  }
  const anchorRow = anchorRes.data as { id?: string; created_at?: string } | null;
  const anchorCreatedAt =
    typeof anchorRow?.created_at === 'string' ? anchorRow.created_at.trim() : '';
  if (!anchorId || !anchorCreatedAt) {
    return { ...result, reason: 'anchor_missing' };
  }
  result.anchorCreatedAt = anchorCreatedAt;

  const candidateFilter = [
    'city_code.is.null',
    'routing_version.is.null',
    `routing_version.neq.${ROUTING_VERSION_CURRENT}`,
    'routing_status.is.null',
    'routing_status.eq.deferred',
    'routing_status.eq.failed',
  ].join(',');
  const mapCandidateError = (err: { code?: string; message?: string }): string => {
    const missingColumn =
      err.code === '42703' ||
      /agency_emailed_at|routing_status|routing_version|barangay_code/i.test(err.message || '');
    return missingColumn ? 'migration_0021_required' : `candidates_read_failed:${err.message}`;
  };

  const rows: DbReportRow[] = [];
  if (locationsOnly) {
    // Read the whole anchored backlog in pages BEFORE any write, so the selection predicate is
    // stable (updates would otherwise drop rows out of the query mid-run). Failed resolutions
    // stay in the table untouched, and this run still visits every other row once.
    for (let offset = 0; ; offset += ROUTING_BACKFILL_PAGE_SIZE) {
      const pageRes = await supabase
        .from('reports')
        .select('*')
        .neq('id', anchorId)
        .lt('created_at', anchorCreatedAt)
        .eq('is_demo', false)
        .is('archived_at', null)
        .is('agency_emailed_at', null)
        .not('latitude', 'is', null)
        .not('longitude', 'is', null)
        .or(candidateFilter)
        .order('created_at', { ascending: true })
        .order('id', { ascending: true })
        .range(offset, offset + ROUTING_BACKFILL_PAGE_SIZE - 1);
      if (pageRes.error) {
        return { ...result, reason: mapCandidateError(pageRes.error) };
      }
      const pageRows = (pageRes.data ?? []) as DbReportRow[];
      rows.push(...pageRows);
      if (pageRows.length < ROUTING_BACKFILL_PAGE_SIZE) break;
      if (locationCap && rows.length >= locationCap) break;
    }
    if (locationCap && rows.length > locationCap) rows.length = locationCap;
  } else {
    const candidatesRes = await supabase
      .from('reports')
      .select('*')
      .neq('id', anchorId)
      .lt('created_at', anchorCreatedAt)
      .eq('is_demo', false)
      .is('archived_at', null)
      .is('agency_emailed_at', null)
      .not('latitude', 'is', null)
      .not('longitude', 'is', null)
      .or(candidateFilter)
      .order('created_at', { ascending: true })
      .limit(emailBatchSize);
    if (candidatesRes.error) {
      return { ...result, reason: mapCandidateError(candidatesRes.error) };
    }
    rows.push(...((candidatesRes.data ?? []) as DbReportRow[]));
  }

  result.scanned = rows.length;
  if (rows.length === 0) {
    result.ok = true;
    pushLine(
      `[backfill] anchor=${anchorId} scanned=0 dry=${params.dryRun ? 1 : 0} locations_only=${locationsOnly ? 1 : 0}`
    );
    return result;
  }

  for (const row of rows) {
    const recordStarted = Date.now();
    const report = fromDbReportRow(row);
    if (!report) {
      result.skipped += 1;
      pushLine(
        `[backfill] report=${row.id} step=parse outcome=skipped reason=invalid_row ms=${Date.now() - recordStarted}`
      );
      continue;
    }

    try {
      const coordinates = report.location.coordinates;
      if (!coordinates || !Number.isFinite(coordinates.lat) || !Number.isFinite(coordinates.lng)) {
        result.skipped += 1;
        pushLine(
          `[backfill] report=${report.id} step=resolve outcome=skipped reason=no_coordinates ms=${Date.now() - recordStarted}`
        );
        continue;
      }

      const admin = await resolveAdminBoundary(coordinates.lat, coordinates.lng);
      const update = buildBackfillLocationUpdate(report, admin);
      if (!update) {
        result.skipped += 1;
        pushLine(
          `[backfill] report=${report.id} step=resolve outcome=skipped reason=unresolved admin=${admin.adminSource} ms=${Date.now() - recordStarted}`
        );
        continue;
      }

      const patchedReport: ReportRecord = { ...report, location: update.location };
      const target = describeBackfillRouting({
        category: report.category,
        location: update.location,
      });
      const isResolved = report.status === 'resolved';
      const isTriage = target.to.length === 0 || target.basis === 'triage';
      const preview: RoutingBackfillPreview = {
        id: report.id,
        createdAt: report.createdAt,
        status: report.status,
        previous: {
          title: deriveReportDisplayTitle({ category: report.category, location: report.location }),
          barangay: report.location.barangay,
          city: report.location.city,
          province: report.location.province,
          region: report.location.region || '',
          cityCode: report.location.cityCode || '',
        },
        resolved: {
          barangay: admin.barangay,
          barangayCode: admin.barangayCode,
          city: admin.city,
          cityCode: admin.cityCode,
          province: admin.province,
          region: admin.region,
          regionId: admin.regionId,
        },
        correctedTitle: update.title,
        routing: {
          agencyCode: target.agencyCode,
          rule: target.basis,
          to: target.to,
          cc: target.cc,
          tier: target.tier,
          officeName: target.officeName,
          jurisdiction: target.jurisdiction,
        },
        action: locationsOnly
          ? 'update_only_locations'
          : isResolved
            ? 'update_only_resolved'
            : isTriage
              ? 'skip_triage'
              : 'update_and_email',
        ...(!locationsOnly && isTriage && !isResolved ? { reason: 'triage' } : {}),
      };
      result.previews.push(preview);

      if (params.dryRun) {
        pushLine(formatBackfillPreviewLine(preview));
        continue;
      }

      if (locationsOnly) {
        // Locations-only: PSGC codes, location fields and corrected title ONLY. `routing_version`,
        // `routing_status` and `agency_emailed_at` stay untouched so the weekly e-mail job still
        // selects this row (its `routing_status IS NULL` / `routing_version IS NULL` branches)
        // and emails it later. No dispatch, no share card, no photo fetch.
        const locationOnlyPatch: Record<string, unknown> = {
          barangay: update.location.barangay || '',
          barangay_code: admin.barangayCode || null,
          city: update.location.city,
          city_code: admin.cityCode,
          province: update.location.province,
          region_id: admin.regionId || null,
          region: admin.region || null,
          title: update.title,
          updated_at: new Date().toISOString(),
        };
        const updateRes = await supabase
          .from('reports')
          .update(locationOnlyPatch)
          .eq('id', report.id);
        if (updateRes.error) {
          throw new Error(`update_failed:${updateRes.error.message}`);
        }
        result.updated += 1;
        pushLine(
          `[backfill] report=${report.id} step=locations outcome=updated ms=${Date.now() - recordStarted}`
        );
        continue;
      }

      // Step 2 — update the post record FIRST: PSGC codes, location fields and corrected title.
      const nowIso = new Date().toISOString();
      const locationPatch: Record<string, unknown> = {
        barangay: update.location.barangay || '',
        barangay_code: admin.barangayCode || null,
        city: update.location.city,
        city_code: admin.cityCode,
        province: update.location.province,
        region_id: admin.regionId || null,
        region: admin.region || null,
        title: update.title,
        routing_version: ROUTING_VERSION_CURRENT,
        updated_at: nowIso,
      };
      if (isResolved) locationPatch.routing_status = 'skipped_resolved';
      if (isTriage && !isResolved) locationPatch.routing_status = 'triage';

      const updateRes = await supabase.from('reports').update(locationPatch).eq('id', report.id);
      if (updateRes.error) {
        throw new Error(`update_failed:${updateRes.error.message}`);
      }
      result.updated += 1;

      if (isResolved) {
        result.skipped += 1;
        pushLine(
          `[backfill] report=${report.id} step=email outcome=skipped reason=resolved ms=${Date.now() - recordStarted}`
        );
        continue;
      }
      if (isTriage) {
        result.skipped += 1;
        pushLine(
          `[backfill] report=${report.id} step=email outcome=skipped reason=triage ms=${Date.now() - recordStarted}`
        );
        continue;
      }

      // Step 3 — route + mail through the consolidated dispatch pipeline (same recipient
      // resolver, template, transport, milestone-0 ledger claim and idempotency key).
      const photoBytes = await fetchReportPhotoBytes(report, params.origin);
      const card = await renderReportShareCardDataUrl({
        report: patchedReport,
        origin: params.origin,
        photoBytes,
      });
      const outcome = await dispatchReportEmail({
        report: patchedReport,
        origin: params.origin,
        cardDataUrl: card.dataUrl,
        allowStale: true,
      });

      if (outcome.status === 'sent') {
        // Step 4 — mark processed only after the provider accepted the mail.
        const markedAt = new Date().toISOString();
        const markRes = await supabase
          .from('reports')
          .update({
            agency_emailed_at: markedAt,
            routing_status: 'sent',
            routing_version: ROUTING_VERSION_CURRENT,
            updated_at: markedAt,
          })
          .eq('id', report.id);
        if (markRes.error) {
          throw new Error(`mark_failed:${markRes.error.message}`);
        }
        result.emailed += 1;
        pushLine(
          `[backfill] report=${report.id} step=email outcome=sent agency=${target.agencyCode} rule=${target.basis} card=${card.bytes} ms=${Date.now() - recordStarted}`
        );
        continue;
      }

      if (outcome.status === 'skipped') {
        const reason = outcome.reason;
        const deferred = DEFERRABLE_SKIP_REASONS.has(reason);
        const status = deferred
          ? 'deferred'
          : reason === 'triage'
            ? 'triage'
            : reason === 'already_dispatched'
              ? 'already_dispatched'
              : 'failed';
        await supabase
          .from('reports')
          .update({ routing_status: status, updated_at: new Date().toISOString() })
          .eq('id', report.id);
        if (deferred) {
          result.deferred += 1;
          result.stoppedReason = reason;
          pushLine(
            `[backfill] report=${report.id} step=email outcome=deferred reason=${reason} ms=${Date.now() - recordStarted}`
          );
          break;
        }
        result.skipped += 1;
        pushLine(
          `[backfill] report=${report.id} step=email outcome=skipped reason=${reason} ms=${Date.now() - recordStarted}`
        );
        continue;
      }

      await supabase
        .from('reports')
        .update({ routing_status: 'failed', updated_at: new Date().toISOString() })
        .eq('id', report.id);
      result.skipped += 1;
      pushLine(
        `[backfill] report=${report.id} step=email outcome=failed reason=${outcome.reason} ms=${Date.now() - recordStarted}`
      );
    } catch (err) {
      result.skipped += 1;
      const name = err instanceof Error ? err.name : 'unknown';
      const detail = (err instanceof Error ? err.message : String(err))
        .slice(0, 160)
        .replace(/\s+/g, '_');
      pushLine(
        `[backfill] report=${row.id} step=error outcome=skipped reason=${name} detail=${detail} ms=${Date.now() - recordStarted}`
      );
    }
  }

  result.ok = true;
  pushLine(
    `[backfill] anchor=${anchorId} dry=${params.dryRun ? 1 : 0} locations_only=${locationsOnly ? 1 : 0} scanned=${result.scanned} updated=${result.updated} emailed=${result.emailed} skipped=${result.skipped} deferred=${result.deferred} ms=${Date.now() - startedAt}${result.stoppedReason ? ` stopped=${result.stoppedReason}` : ''}`
  );
  return result;
}
