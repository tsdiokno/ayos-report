import {
  ActivityActionType,
  ActivityEventRecord,
  ClientInteractionState,
  DB_SCHEMA_VERSION,
  FixProofRecord,
  NormalizedDatabaseState,
  ReportRecord,
  UrbanReport,
} from '../types';
import { INITIAL_REPORTS } from '../initialData';
import { IS_DUMMY_MODE_ENABLED, isProductionModeRuntime } from '../demoConfig';
import {
  createSeedDatabaseState,
  hydrateUrbanReport,
  migrateFlatReportsToNormalized,
  upgradeDatabaseSnapshot,
} from '../db/migrations';
import { getActiveDeviceIdSync } from '../deviceAuth';
import {
  isNamespacedKeyFor,
  namespacedStorageKey,
  readNamespacedItem,
  writeNamespacedItem,
} from './stateNamespace';
import { formatReportTitle, formatSimpleLocationReadout } from '../reportTitle';
import { LEGACY_TO_CANONICAL_SEED_IDS } from '../reportId';
import { PRIVATE_AUTHOR_LABEL } from '../reportAuthorPrivacy';

export const STORAGE_KEY_DB_V2 = 'civicreporter_db_v2';
export const STORAGE_KEY_CLIENT_V2 = 'civicreporter_client_v2';
export const STORAGE_KEY_ENV_MODE = 'civicreporter_env_mode_v1';
export const LS_DEVICE_META_KEY = 'civicreporter_device_meta_v1';
export const STORAGE_KEY_FILTER_PRESETS_V1 = 'civicreporter_filter_presets_v1';

const LEGACY_KEY_DB_V2_AYUSIN = 'ayusin_db_v2';
const LEGACY_KEY_CLIENT_V2_AYUSIN = 'ayusin_client_v2';
const LEGACY_KEY_ENV_MODE_AYUSIN = 'ayusin_env_mode_v1';
const LEGACY_KEY_DEVICE_META_AYUSIN = 'ayusin_device_meta_v1';
const LEGACY_KEY_REPORTS_V1 = 'ayusin_reports_v1';
const LEGACY_KEY_UPVOTES_V1 = 'ayusin_user_upvotes_v1';
const LEGACY_KEY_FIX_VOTES_V1 = 'ayusin_user_fixvotes_v1';
const LEGACY_KEY_REPORTS_V0 = 'bantay_reports_v3';
const LEGACY_KEY_UPVOTES_V0 = 'bantay_user_upvotes_v1';
const LEGACY_KEY_FIX_VOTES_V0 = 'bantay_user_fixvotes_v1';

const MAX_ACTIVITY_EVENTS = 200;

/** One-time marker: cached report/proof handles are rewritten once on load. */
const STORAGE_KEY_AUTHOR_SCRUB_V1 = 'civicreporter_author_scrub_v1';

/**
 * Rewrites any author handle left in the cached database to the neutral public label.
 * Existing devices synced before public reads were redacted still hold real handles in
 * `localStorage`; this removes them from DevTools → Application without touching storage
 * that was already clean. The server keeps the audit copy.
 */
function scrubCachedAuthorHandles(db: NormalizedDatabaseState): NormalizedDatabaseState {
  if (typeof window === 'undefined') return db;
  try {
    if (localStorage.getItem(STORAGE_KEY_AUTHOR_SCRUB_V1) === '1') return db;
  } catch {
    return db;
  }

  const reports: Record<string, ReportRecord> = {};
  for (const [id, record] of Object.entries(db.reports)) {
    reports[id] =
      record.anonymousAlias && record.anonymousAlias !== PRIVATE_AUTHOR_LABEL
        ? { ...record, anonymousAlias: PRIVATE_AUTHOR_LABEL }
        : record;
  }
  const fixProofs: Record<string, FixProofRecord> = {};
  for (const [id, proof] of Object.entries(db.fixProofs)) {
    fixProofs[id] =
      proof.contributorAlias && proof.contributorAlias !== PRIVATE_AUTHOR_LABEL
        ? { ...proof, contributorAlias: PRIVATE_AUTHOR_LABEL }
        : proof;
  }

  try {
    localStorage.setItem(STORAGE_KEY_AUTHOR_SCRUB_V1, '1');
  } catch {
    // A failed marker write only means the scrub repeats next load; still harmless.
  }
  return { ...db, reports, fixProofs };
}

function generateClientId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `client-${crypto.randomUUID()}`;
  }
  return `client-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function readLegacyJsonArray(keyA: string, keyB: string): string[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = localStorage.getItem(keyA) || localStorage.getItem(keyB);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed)
      ? Array.from(new Set(parsed.filter((v): v is string => typeof v === 'string')))
      : [];
  } catch {
    return [];
  }
}

export function buildCompactReportLocation(location?: {
  street?: string;
  barangay?: string;
  city?: string;
  province?: string;
}): string {
  return formatSimpleLocationReadout(location);
}

export function normalizeActivityEvents(rawEvents: unknown): ActivityEventRecord[] {
  if (!Array.isArray(rawEvents)) return [];
  const validActions = new Set<ActivityActionType>(['reported', 'verified', 'fixed', 'saved']);
  const cleaned: ActivityEventRecord[] = [];
  const seenIds = new Set<string>();
  for (const item of rawEvents) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Partial<ActivityEventRecord>;
    if (
      typeof rec.id !== 'string' ||
      !rec.id ||
      typeof rec.reportId !== 'string' ||
      !rec.reportId ||
      typeof rec.action !== 'string' ||
      !validActions.has(rec.action as ActivityActionType) ||
      typeof rec.occurredAt !== 'string' ||
      Number.isNaN(new Date(rec.occurredAt).getTime())
    ) {
      continue;
    }
    if (seenIds.has(rec.id)) continue;
    seenIds.add(rec.id);
    cleaned.push({
      id: rec.id,
      reportId: rec.reportId,
      action: rec.action as ActivityActionType,
      occurredAt: rec.occurredAt,
      titleSnapshot: typeof rec.titleSnapshot === 'string' ? rec.titleSnapshot : undefined,
      locationSnapshot: typeof rec.locationSnapshot === 'string' ? rec.locationSnapshot : undefined,
    });
  }
  return cleaned
    .sort((a, b) => new Date(b.occurredAt).getTime() - new Date(a.occurredAt).getTime())
    .slice(0, MAX_ACTIVITY_EVENTS);
}

export function appendActivityEvent(
  events: ActivityEventRecord[] | undefined,
  entry: Omit<ActivityEventRecord, 'id'>
): ActivityEventRecord[] {
  const id = `evt-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const next = [{ id, ...entry }, ...(events || [])];
  return next
    .sort((a, b) => new Date(b.occurredAt).getTime() - new Date(a.occurredAt).getTime())
    .slice(0, MAX_ACTIVITY_EVENTS);
}

// Subscriber mechanism for useSyncExternalStore
const listeners = new Set<() => void>();

function notifyStorageListeners(): void {
  listeners.forEach((listener) => {
    try {
      listener();
    } catch (err) {
      console.error('Error notifying storage listener:', err);
    }
  });
}

let cachedDbRaw: string | null = null;
let cachedClientRaw: string | null = null;
let cachedHydratedReports: UrbanReport[] = IS_DUMMY_MODE_ENABLED ? INITIAL_REPORTS : [];
let hasVerifiedProdStorage = false;

export function subscribeStorage(callback: () => void) {
  listeners.add(callback);
  const handleStorageEvent = () => {
    cachedDbRaw = null;
    cachedClientRaw = null;
    notifyStorageListeners();
  };
  if (typeof window !== 'undefined') {
    window.addEventListener('storage', handleStorageEvent);
  }
  return () => {
    listeners.delete(callback);
    if (typeof window !== 'undefined') {
      window.removeEventListener('storage', handleStorageEvent);
    }
  };
}

export function isProdStorageRuntime(): boolean {
  return !IS_DUMMY_MODE_ENABLED || isProductionModeRuntime();
}

export function resetStorageRuntimeCacheForTests(): void {
  cachedDbRaw = null;
  cachedClientRaw = null;
  cachedHydratedReports = IS_DUMMY_MODE_ENABLED ? INITIAL_REPORTS : [];
  hasVerifiedProdStorage = false;
}

/**
 * Ensures stale dev/demo browser caches (reports, activity history, dev aliases)
 * saved on the same origin are automatically cleared when running in production.
 */
export function ensureProductionStorageClean(): void {
  if (typeof window === 'undefined' || !isProdStorageRuntime()) return;
  if (hasVerifiedProdStorage) return;

  try {
    // Seamlessly promote production-stamped legacy ayusin_* localStorage state to civicreporter_*
    if (!localStorage.getItem(STORAGE_KEY_ENV_MODE)) {
      const legacyMarker = localStorage.getItem(LEGACY_KEY_ENV_MODE_AYUSIN);
      if (legacyMarker === 'production') {
        let legacyClientProd = true;
        const legacyRawClient = localStorage.getItem(LEGACY_KEY_CLIENT_V2_AYUSIN);
        if (legacyRawClient) {
          try {
            const parsedLegacyClient = JSON.parse(legacyRawClient) as { environmentMode?: string };
            legacyClientProd = parsedLegacyClient?.environmentMode === 'production';
          } catch {
            legacyClientProd = false;
          }
        }
        if (legacyClientProd) {
          const legacyDb = localStorage.getItem(LEGACY_KEY_DB_V2_AYUSIN);
          const legacyMeta = localStorage.getItem(LEGACY_KEY_DEVICE_META_AYUSIN);
          if (legacyDb && !localStorage.getItem(STORAGE_KEY_DB_V2)) {
            localStorage.setItem(STORAGE_KEY_DB_V2, legacyDb);
          }
          if (legacyRawClient && !localStorage.getItem(STORAGE_KEY_CLIENT_V2)) {
            localStorage.setItem(STORAGE_KEY_CLIENT_V2, legacyRawClient);
          }
          if (legacyMeta && !localStorage.getItem(LS_DEVICE_META_KEY)) {
            localStorage.setItem(LS_DEVICE_META_KEY, legacyMeta);
          }
          localStorage.setItem(STORAGE_KEY_ENV_MODE, 'production');
          localStorage.removeItem(LEGACY_KEY_ENV_MODE_AYUSIN);
          localStorage.removeItem(LEGACY_KEY_DB_V2_AYUSIN);
          localStorage.removeItem(LEGACY_KEY_CLIENT_V2_AYUSIN);
          localStorage.removeItem(LEGACY_KEY_DEVICE_META_AYUSIN);
        }
      }
    }

    const currentMarker = localStorage.getItem(STORAGE_KEY_ENV_MODE);
    let clientHasNonProdEnv = false;
    try {
      const rawClient =
        localStorage.getItem(STORAGE_KEY_CLIENT_V2) ||
        localStorage.getItem(namespacedStorageKey(STORAGE_KEY_CLIENT_V2));
      if (rawClient) {
        const parsedClient = JSON.parse(rawClient) as { environmentMode?: string };
        if (parsedClient?.environmentMode !== 'production') {
          clientHasNonProdEnv = true;
        }
      }
    } catch {
      clientHasNonProdEnv = true;
    }

    if (currentMarker !== 'production' || clientHasNonProdEnv) {
      const keysToClear = [
        STORAGE_KEY_DB_V2,
        STORAGE_KEY_CLIENT_V2,
        LS_DEVICE_META_KEY,
        LEGACY_KEY_DB_V2_AYUSIN,
        LEGACY_KEY_CLIENT_V2_AYUSIN,
        LEGACY_KEY_ENV_MODE_AYUSIN,
        LEGACY_KEY_DEVICE_META_AYUSIN,
        LEGACY_KEY_REPORTS_V1,
        LEGACY_KEY_UPVOTES_V1,
        LEGACY_KEY_FIX_VOTES_V1,
        LEGACY_KEY_REPORTS_V0,
        LEGACY_KEY_UPVOTES_V0,
        LEGACY_KEY_FIX_VOTES_V0,
      ];
      for (const k of keysToClear) {
        localStorage.removeItem(k);
      }
      // Session state is namespaced per handle, so clear every identity bucket too.
      for (let i = localStorage.length - 1; i >= 0; i -= 1) {
        const key = localStorage.key(i);
        if (!key) continue;
        if (
          isNamespacedKeyFor(key, STORAGE_KEY_CLIENT_V2) ||
          isNamespacedKeyFor(key, STORAGE_KEY_FILTER_PRESETS_V1)
        ) {
          localStorage.removeItem(key);
        }
      }
      cachedDbRaw = null;
      cachedClientRaw = null;
      cachedHydratedReports = [];
      localStorage.setItem(STORAGE_KEY_ENV_MODE, 'production');
    }
    hasVerifiedProdStorage = true;
  } catch {
    // Ignore storage access errors in restricted privacy modes
  }
}

export function getClientInteractionState(): ClientInteractionState {
  const isProd = isProdStorageRuntime();
  const envMode = isProd ? 'production' : 'demo';

  if (typeof window === 'undefined') {
    return {
      schemaVersion: DB_SCHEMA_VERSION,
      environmentMode: envMode,
      clientId: 'server-ssr',
      verifiedReportIds: [],
      fixedVoteReportIds: [],
      savedReportIds: [],
      authoredReportIds: [],
      authoredProofIds: [],
      activityEvents: [],
      updatedAt: '',
    };
  }

  ensureProductionStorageClean();
  const activeDeviceId = getActiveDeviceIdSync();

  try {
    const raw =
      readNamespacedItem(STORAGE_KEY_CLIENT_V2) ||
      localStorage.getItem(LEGACY_KEY_CLIENT_V2_AYUSIN);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<ClientInteractionState>;
      const resolvedClientId =
        activeDeviceId ||
        (typeof parsed.clientId === 'string' && parsed.clientId.trim()
          ? parsed.clientId
          : generateClientId());
      const remapClientId = (rawId: string): string =>
        !isProd && LEGACY_TO_CANONICAL_SEED_IDS[rawId]
          ? LEGACY_TO_CANONICAL_SEED_IDS[rawId]
          : rawId;
      const remapIds = (arr: unknown): string[] =>
        Array.isArray(arr)
          ? Array.from(
              new Set(arr.filter((v): v is string => typeof v === 'string').map(remapClientId))
            )
          : [];
      const nextClientState: ClientInteractionState = {
        schemaVersion: DB_SCHEMA_VERSION,
        environmentMode: envMode,
        clientId: resolvedClientId,
        verifiedReportIds: remapIds(parsed.verifiedReportIds),
        fixedVoteReportIds: remapIds(parsed.fixedVoteReportIds),
        savedReportIds: remapIds(parsed.savedReportIds),
        authoredReportIds: remapIds(parsed.authoredReportIds),
        authoredProofIds: remapIds(parsed.authoredProofIds),
        activityEvents: normalizeActivityEvents(parsed.activityEvents).map((evt) => ({
          ...evt,
          reportId: remapClientId(evt.reportId),
        })),
        updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : new Date().toISOString(),
      };
      if (!localStorage.getItem(namespacedStorageKey(STORAGE_KEY_CLIENT_V2))) {
        localStorage.setItem(STORAGE_KEY_ENV_MODE, envMode);
        writeNamespacedItem(STORAGE_KEY_CLIENT_V2, JSON.stringify(nextClientState));
        localStorage.removeItem(LEGACY_KEY_CLIENT_V2_AYUSIN);
      }
      return nextClientState;
    }

    const migrated: ClientInteractionState = {
      schemaVersion: DB_SCHEMA_VERSION,
      environmentMode: envMode,
      clientId: activeDeviceId || generateClientId(),
      verifiedReportIds: isProd ? [] : readLegacyJsonArray(LEGACY_KEY_UPVOTES_V1, LEGACY_KEY_UPVOTES_V0),
      fixedVoteReportIds: isProd ? [] : readLegacyJsonArray(LEGACY_KEY_FIX_VOTES_V1, LEGACY_KEY_FIX_VOTES_V0),
      savedReportIds: [],
      authoredReportIds: [],
      authoredProofIds: [],
      activityEvents: [],
      updatedAt: new Date().toISOString(),
    };
    localStorage.setItem(STORAGE_KEY_ENV_MODE, envMode);
    writeNamespacedItem(STORAGE_KEY_CLIENT_V2, JSON.stringify(migrated));
    return migrated;
  } catch {
    return {
      schemaVersion: DB_SCHEMA_VERSION,
      environmentMode: envMode,
      clientId: activeDeviceId || generateClientId(),
      verifiedReportIds: [],
      fixedVoteReportIds: [],
      savedReportIds: [],
      authoredReportIds: [],
      authoredProofIds: [],
      activityEvents: [],
      updatedAt: new Date().toISOString(),
    };
  }
}

export function saveClientInteractionState(state: ClientInteractionState): void {
  if (typeof window === 'undefined') return;
  try {
    const envMode = isProdStorageRuntime() ? 'production' : 'demo';
    const nextState: ClientInteractionState = {
      ...state,
      schemaVersion: DB_SCHEMA_VERSION,
      environmentMode: envMode,
      updatedAt: new Date().toISOString(),
    };
    const serialized = JSON.stringify(nextState);
    localStorage.setItem(STORAGE_KEY_ENV_MODE, envMode);
    writeNamespacedItem(STORAGE_KEY_CLIENT_V2, serialized);
    cachedClientRaw = null;
  } catch (err) {
    console.error('Error saving client interaction state:', err);
  }
}

export function getNormalizedDatabase(): NormalizedDatabaseState {
  if (typeof window === 'undefined') {
    return createSeedDatabaseState();
  }

  ensureProductionStorageClean();
  const isProd = isProdStorageRuntime();

  try {
    const rawV2 = localStorage.getItem(STORAGE_KEY_DB_V2);
    if (rawV2) {
      const parsed = JSON.parse(rawV2);
      const upgraded = upgradeDatabaseSnapshot(parsed);
      const scrubbed = scrubCachedAuthorHandles(upgraded);
      if (parsed?.schemaVersion !== DB_SCHEMA_VERSION || scrubbed !== upgraded) {
        localStorage.setItem(STORAGE_KEY_DB_V2, JSON.stringify(scrubbed));
      }
      return scrubbed;
    }

    const legacyV2Raw = localStorage.getItem(LEGACY_KEY_DB_V2_AYUSIN);
    if (legacyV2Raw) {
      const parsed = JSON.parse(legacyV2Raw);
      const upgraded = upgradeDatabaseSnapshot(parsed);
      const scrubbed = scrubCachedAuthorHandles(upgraded);
      localStorage.setItem(STORAGE_KEY_ENV_MODE, isProd ? 'production' : 'demo');
      localStorage.setItem(STORAGE_KEY_DB_V2, JSON.stringify(scrubbed));
      localStorage.removeItem(LEGACY_KEY_DB_V2_AYUSIN);
      return scrubbed;
    }

    const legacyRaw = isProd
      ? null
      : localStorage.getItem(LEGACY_KEY_REPORTS_V1) || localStorage.getItem(LEGACY_KEY_REPORTS_V0);

    let initialV2: NormalizedDatabaseState;
    if (legacyRaw) {
      const legacyParsed = JSON.parse(legacyRaw);
      initialV2 = Array.isArray(legacyParsed)
        ? migrateFlatReportsToNormalized(legacyParsed)
        : upgradeDatabaseSnapshot(legacyParsed);
    } else {
      initialV2 = createSeedDatabaseState();
    }

    localStorage.setItem(STORAGE_KEY_ENV_MODE, isProd ? 'production' : 'demo');
    const scrubbedInitial = scrubCachedAuthorHandles(initialV2);
    localStorage.setItem(STORAGE_KEY_DB_V2, JSON.stringify(scrubbedInitial));
    return scrubbedInitial;
  } catch (err) {
    console.error('Error loading normalized DB:', err);
    return scrubCachedAuthorHandles(createSeedDatabaseState());
  }
}

export function saveNormalizedDatabase(db: NormalizedDatabaseState): void {
  if (typeof window === 'undefined') return;
  try {
    const envMode = isProdStorageRuntime() ? 'production' : 'demo';
    const stamped: NormalizedDatabaseState = {
      ...db,
      schemaVersion: DB_SCHEMA_VERSION,
      updatedAt: new Date().toISOString(),
    };
    const serialized = JSON.stringify(stamped);
    localStorage.setItem(STORAGE_KEY_ENV_MODE, envMode);
    localStorage.setItem(STORAGE_KEY_DB_V2, serialized);
    cachedDbRaw = null;
    notifyStorageListeners();
  } catch (err) {
    console.error('Error saving normalized DB to localStorage:', err);
  }
}

function buildHydratedList(
  db: NormalizedDatabaseState,
  clientState: ClientInteractionState
): UrbanReport[] {
  const proofsByReport: Record<string, FixProofRecord[]> = {};
  for (const proof of Object.values(db.fixProofs)) {
    if (proof.archivedAt) continue;
    if (!proofsByReport[proof.reportId]) {
      proofsByReport[proof.reportId] = [];
    }
    proofsByReport[proof.reportId].push(proof);
  }

  return Object.values(db.reports)
    .filter((r) => !r.archivedAt)
    .map((record) =>
      hydrateUrbanReport(record, proofsByReport[record.id] || [], clientState)
    );
}

export function getStoredUpvotes(): string[] {
  return getClientInteractionState().verifiedReportIds;
}

export function getStoredFixVotes(): string[] {
  return getClientInteractionState().fixedVoteReportIds;
}

export function getStoredSavedReportIds(): string[] {
  return getClientInteractionState().savedReportIds || [];
}

export function getStoredAuthoredReportIds(): string[] {
  return getClientInteractionState().authoredReportIds || [];
}

export function getStoredActivityEvents(): ActivityEventRecord[] {
  return getClientInteractionState().activityEvents || [];
}

/**
 * Toggles bookmark ("Saved") status for a report on this device and notifies subscribers.
 * Returns the next saved state (`true` if now saved, `false` if removed).
 */
export function toggleSaveReport(reportId: string): boolean {
  const client = getClientInteractionState();
  const db = getNormalizedDatabase();
  const target = db.reports[reportId];
  const currentSaved = client.savedReportIds || [];
  const isCurrentlySaved = currentSaved.includes(reportId);
  const nextSavedIds = isCurrentlySaved
    ? currentSaved.filter((id) => id !== reportId)
    : Array.from(new Set([...currentSaved, reportId]));

  const nextEvents = isCurrentlySaved
    ? (client.activityEvents || []).filter(
        (evt) => !(evt.reportId === reportId && evt.action === 'saved')
      )
    : appendActivityEvent(client.activityEvents, {
        reportId,
        action: 'saved',
        occurredAt: new Date().toISOString(),
        titleSnapshot: target ? formatReportTitle(target.category, target.location) : undefined,
        locationSnapshot: buildCompactReportLocation(target?.location),
      });

  saveClientInteractionState({
    ...client,
    savedReportIds: nextSavedIds,
    activityEvents: nextEvents,
  });
  notifyStorageListeners();
  return !isCurrentlySaved;
}

export function getReportsSnapshot(): UrbanReport[] {
  const emptyOrInitial = IS_DUMMY_MODE_ENABLED ? INITIAL_REPORTS : [];
  if (typeof window === 'undefined') return emptyOrInitial;
  try {
    ensureProductionStorageClean();
    const db = getNormalizedDatabase();
    const client = getClientInteractionState();
    const rawDbCheck = localStorage.getItem(STORAGE_KEY_DB_V2) || '';
    const rawClientCheck =
      localStorage.getItem(namespacedStorageKey(STORAGE_KEY_CLIENT_V2)) || '';

    if (rawDbCheck !== cachedDbRaw || rawClientCheck !== cachedClientRaw) {
      cachedDbRaw = rawDbCheck;
      cachedClientRaw = rawClientCheck;
      cachedHydratedReports = buildHydratedList(db, client);
    }

    return cachedHydratedReports;
  } catch (err) {
    console.error('Error reading reports snapshot:', err);
    return emptyOrInitial;
  }
}

export function getReportsServerSnapshot(): UrbanReport[] {
  return IS_DUMMY_MODE_ENABLED ? INITIAL_REPORTS : [];
}

export function getStoredReports(): UrbanReport[] {
  return getReportsSnapshot();
}

/**
 * Immediately removes a taken-down report and its fix proofs from local browser cache
 * and notifies subscribed feed/hub components.
 */
export function removeReportFromLocalCache(reportId: string): void {
  if (typeof window === 'undefined' || !reportId) return;
  const db = getNormalizedDatabase();
  if (!db.reports[reportId]) return;

  const nextReports = { ...db.reports };
  delete nextReports[reportId];

  const nextProofs = { ...db.fixProofs };
  const removedProofIds = new Set<string>();
  for (const [proofId, proof] of Object.entries(nextProofs)) {
    if (proof.reportId === reportId) {
      removedProofIds.add(proofId);
      delete nextProofs[proofId];
    }
  }

  saveNormalizedDatabase({
    ...db,
    reports: nextReports,
    fixProofs: nextProofs,
  });

  const client = getClientInteractionState();
  saveClientInteractionState({
    ...client,
    verifiedReportIds: client.verifiedReportIds.filter((id) => id !== reportId),
    fixedVoteReportIds: client.fixedVoteReportIds.filter((id) => id !== reportId),
    savedReportIds: (client.savedReportIds || []).filter((id) => id !== reportId),
    authoredReportIds: (client.authoredReportIds || []).filter((id) => id !== reportId),
    authoredProofIds: (client.authoredProofIds || []).filter((id) => !removedProofIds.has(id)),
    activityEvents: (client.activityEvents || []).filter((evt) => evt.reportId !== reportId),
  });
}

/**
 * Immediately removes a taken-down fix proof photo from local browser cache.
 */
export function removeProofFromLocalCache(proofId: string, reportId?: string): void {
  if (typeof window === 'undefined' || !proofId) return;
  const db = getNormalizedDatabase();
  const target = db.fixProofs[proofId];
  if (!target) return;

  const parentId = reportId || target.reportId;
  const nextProofs = { ...db.fixProofs };
  delete nextProofs[proofId];

  const nextReports = { ...db.reports };
  if (nextReports[parentId]) {
    const remainingCount = Object.values(nextProofs).filter(
      (p) => !p.archivedAt && p.reportId === parentId
    ).length;
    nextReports[parentId] = {
      ...nextReports[parentId],
      fixPhotosCount: remainingCount,
    };
  }

  saveNormalizedDatabase({
    ...db,
    reports: nextReports,
    fixProofs: nextProofs,
  });

  const client = getClientInteractionState();
  const nextAuthoredProofIds = (client.authoredProofIds || []).filter((id) => id !== proofId);
  if (nextAuthoredProofIds.length !== (client.authoredProofIds || []).length) {
    saveClientInteractionState({ ...client, authoredProofIds: nextAuthoredProofIds });
  }
}
