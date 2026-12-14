import {
  ClientInteractionState,
  FixLocationInput,
  FixPhotoMeta,
  NormalizedDatabaseState,
  ReportRecord,
  UrbanReport,
} from '../types';
import { hydrateUrbanReport, normalizeFixProofRecord, normalizeReportRecord } from '../db/migrations';
import {
  bindDeviceUsernameOnSubmit,
  DeviceIdentitySnapshot,
  getSignedDeviceHeaders,
  initDeviceAuth,
} from '../deviceAuth';
import { sanitizeUsername } from '../security';
import { clearVerifySessionToken, getVerifySessionHeaders } from '../verifySession';
import { formatReportTitle } from '../reportTitle';
import { generateUniqueCanonicalId } from '../reportId';
import type { ModerationErrorCode, ModerationField } from '../moderation/types';
import {
  OWN_REPORT_ALREADY_FIXED_MESSAGE,
  OWN_REPORT_CONFIRM_MESSAGE,
  resolveBeenHereVote,
  resolveFixedVote,
} from '../reportVoting';
import { markSystemQuotaReached } from '@/hooks/useSystemStatus';
import { deleteUnsubmittedDraftPhoto } from '../r2ClientUpload';
import {
  appendActivityEvent,
  buildCompactReportLocation,
  getClientInteractionState,
  getNormalizedDatabase,
  saveClientInteractionState,
  saveNormalizedDatabase,
} from './localCache';

/**
 * Shown when the server answered but did not persist anything. The optimistic local write is
 * rolled back in that case, so the UI never claims a post that no other device can see.
 */
const SERVER_SAVE_FAILED_MESSAGE =
  'The server could not save this submission, so it was not posted. Please try again.';

/** Shown when the request never completed (offline, aborted, DNS/TLS failure). */
const NETWORK_FAILURE_MESSAGE =
  'We could not reach the server, so nothing was posted. Check your connection and try again.';

interface ModerationRejectionDetails {
  error: string;
  field?: ModerationField;
  code?: ModerationErrorCode;
  terminal?: boolean;
  readOnly?: boolean;
  /** Bug-report fine print: HTTP status plus the server-side diagnostic, when provided. */
  technicalDetail?: string;
}

async function rollbackAndParseRejection(
  res: Response,
  previousClient: ClientInteractionState,
  previousDb: NormalizedDatabaseState,
  fallbackMessage: string
): Promise<ModerationRejectionDetails> {
  saveClientInteractionState(previousClient);
  saveNormalizedDatabase(previousDb);
  const data = (await res.json().catch(() => ({}))) as {
    error?: string;
    message?: string;
    reason?: string;
    field?: ModerationField;
    code?: ModerationErrorCode;
    terminal?: boolean;
    readOnly?: boolean;
    diagnostic?: string;
    turnstileRequired?: boolean;
  };
  const serverMessage = data.reason || data.message || data.error || '';
  // A 5xx means nothing was persisted, so never reuse the moderation-flavoured fallback copy.
  const msg = res.status >= 500 ? SERVER_SAVE_FAILED_MESSAGE : serverMessage || fallbackMessage;
  if (res.status === 429 && data.readOnly) {
    markSystemQuotaReached(msg);
  }
  // Expired/missing verify session: drop the cached proof so the gate can re-mint one.
  if (data.turnstileRequired) {
    clearVerifySessionToken();
  }
  const httpLabel = `HTTP ${res.status}`;
  const detailParts = [httpLabel];
  if (data.diagnostic) {
    detailParts.push(data.diagnostic);
  } else if (res.status >= 500 && serverMessage) {
    detailParts.push(serverMessage);
  }
  return {
    error: msg,
    field: data.field,
    code: data.code,
    terminal: data.terminal,
    readOnly: data.readOnly,
    technicalDetail: detailParts.join(' · '),
  };
}

async function postSignedMutationAndSyncAlias<
  TResponse extends { deviceIdentity?: { username?: string | null } },
>(params: {
  apiPath: string;
  payload: unknown;
  previousClient: ClientInteractionState;
  previousDb: NormalizedDatabaseState;
  fallbackErrorMessage: string;
  devSnap: DeviceIdentitySnapshot | null;
  candidateCleanUser: string;
  logLabel: string;
  onSuccessData?: (data: TResponse) => void;
}): Promise<{ rejected?: ModerationRejectionDetails }> {
  const {
    apiPath,
    payload,
    previousClient,
    previousDb,
    fallbackErrorMessage,
    devSnap,
    candidateCleanUser,
    logLabel,
    onSuccessData,
  } = params;

  try {
    const signedHeaders = await getSignedDeviceHeaders('POST', apiPath);
    const res = await fetch(apiPath, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...signedHeaders,
        ...getVerifySessionHeaders(),
      },
      credentials: 'same-origin',
      body: JSON.stringify(payload),
    });

    if (!res.ok) {
      const rejection = await rollbackAndParseRejection(
        res,
        previousClient,
        previousDb,
        fallbackErrorMessage
      );
      return { rejected: rejection };
    }

    const data = (await res.json().catch(() => ({}))) as TResponse;
    onSuccessData?.(data);
    const lockedName =
      data.deviceIdentity?.username || (!devSnap?.isLocked ? candidateCleanUser : '');
    if (lockedName) {
      await bindDeviceUsernameOnSubmit(lockedName);
    }
  } catch (err) {
    // The request never completed. Roll the optimistic write back so the UI cannot claim a
    // post the server never received, and let the caller surface a retryable failure.
    console.warn(`${logLabel} failed:`, err);
    saveClientInteractionState(previousClient);
    saveNormalizedDatabase(previousDb);
    const errName = (err as { name?: string } | null)?.name;
    return {
      rejected: {
        error: NETWORK_FAILURE_MESSAGE,
        technicalDetail: errName ? `network · ${errName}` : 'network',
      },
    };
  }

  return {};
}

/**
 * Toggle user crowdsourced verification ("Been Here") optimistically and persist to server
 * with device cryptographic proof-of-possession and silent username binding.
 */
export async function toggleUpvote(
  reportId: string,
  candidateUsername?: string,
  options?: { forceVerify?: boolean }
): Promise<{
  ok: boolean;
  error?: string;
  field?: ModerationField;
  code?: ModerationErrorCode;
  terminal?: boolean;
}> {
  const forceVerify = Boolean(options?.forceVerify);
  const db = getNormalizedDatabase();
  const client = getClientInteractionState();
  const target = db.reports[reportId];
  if (!target) {
    return { ok: false, error: 'Report not found.' };
  }

  const targetProofs = Object.values(db.fixProofs).filter(
    (p) => !p.archivedAt && p.reportId === reportId
  );
  const hydratedTarget = hydrateUrbanReport(target, targetProofs, {
    verifiedReportIds: client.verifiedReportIds,
    fixedVoteReportIds: client.fixedVoteReportIds,
    savedReportIds: client.savedReportIds || [],
    authoredReportIds: client.authoredReportIds || [],
    authoredProofIds: client.authoredProofIds || [],
  });
  // One decision for the author's own report and the quorum lock (`lib/reportVoting.ts`).
  const beenHereVote = resolveBeenHereVote(hydratedTarget);
  if (!beenHereVote.allowed) {
    if (beenHereVote.reason === 'own_report') {
      // The duplicate-check flow ("Same issue") only acknowledges the existing report; the
      // author's own report is never confirmed, so there is nothing to write.
      if (forceVerify) {
        return { ok: true };
      }
      return { ok: false, error: OWN_REPORT_CONFIRM_MESSAGE };
    }
    if (forceVerify) {
      return { ok: true };
    }
    return {
      ok: false,
      error: 'This issue has reached resolution quorum and confirmations are closed.',
    };
  }

  const hasVerified = client.verifiedReportIds.includes(reportId);
  if (forceVerify && hasVerified) {
    return { ok: true };
  }
  const nextVerified = forceVerify ? true : !hasVerified;

  const devSnap = typeof window !== 'undefined' ? await initDeviceAuth() : null;
  const cleanUser = sanitizeUsername(candidateUsername);

  const nextVerifiedIds = nextVerified
    ? Array.from(new Set([...client.verifiedReportIds, reportId]))
    : client.verifiedReportIds.filter((id) => id !== reportId);

  const nextActivityEvents = nextVerified
    ? appendActivityEvent(client.activityEvents, {
        reportId,
        action: 'verified',
        occurredAt: new Date().toISOString(),
        titleSnapshot: formatReportTitle(target.category, target.location),
        locationSnapshot: buildCompactReportLocation(target.location),
      })
    : (client.activityEvents || []).filter(
        (evt) => !(evt.reportId === reportId && evt.action === 'verified')
      );

  saveClientInteractionState({
    ...client,
    verifiedReportIds: nextVerifiedIds,
    activityEvents: nextActivityEvents,
  });

  const updatedReport: ReportRecord = {
    ...target,
    verificationsCount: Math.max(1, (target.verificationsCount || 1) + (nextVerified ? 1 : -1)),
    updatedAt: new Date().toISOString(),
  };

  saveNormalizedDatabase({
    ...db,
    reports: {
      ...db.reports,
      [reportId]: updatedReport,
    },
  });

  if (typeof window !== 'undefined') {
    const { rejected } = await postSignedMutationAndSyncAlias({
      apiPath: `/api/reports/${encodeURIComponent(reportId)}/verify`,
      payload: {
        clientId: devSnap?.deviceId || client.clientId,
        verified: nextVerified,
        registeredUsername: !devSnap?.isLocked && cleanUser ? cleanUser : undefined,
      },
      previousClient: client,
      previousDb: db,
      fallbackErrorMessage: 'Confirmation was rejected. Please try again.',
      devSnap,
      candidateCleanUser: cleanUser,
      logLabel: 'Background verification sync',
    });
    if (rejected) {
      return { ok: false, ...rejected };
    }
  }

  return { ok: true };
}

/**
 * Vote that an issue is fixed / submit proof photo.
 * Persists a normalized `FixProofRecord` separately from `ReportRecord`.
 */
export async function voteReportFixed(params: {
  reportId: string;
  hasPhoto: boolean;
  photoDataUrl?: string;
  moderationImageDataUrl?: string;
  imageBytes?: number;
  r2Key?: string;
  csamProbeToken?: string;
  photoClearanceToken?: string;
  draftDeleteToken?: string;
  photoMeta?: FixPhotoMeta;
  fixLocation?: FixLocationInput;
  contributorAlias?: string;
}): Promise<{
  success: boolean;
  isLikelyFixed: boolean;
  error?: string;
  field?: ModerationField;
  code?: ModerationErrorCode;
  terminal?: boolean;
}> {
  const {
    reportId,
    hasPhoto,
    photoDataUrl,
    moderationImageDataUrl,
    imageBytes,
    r2Key,
    csamProbeToken,
    photoClearanceToken,
    draftDeleteToken,
    photoMeta,
    fixLocation,
    contributorAlias,
  } = params;
  const db = getNormalizedDatabase();
  const client = getClientInteractionState();
  const target = db.reports[reportId];

  if (!target) {
    return { success: false, isLikelyFixed: false, error: 'Report not found.' };
  }

  // The author's own report accepts exactly one, irrevocable "Fixed" vote.
  const fixedVote = resolveFixedVote({
    userAuthored: (client.authoredReportIds || []).includes(reportId),
    userVotedFixed: client.fixedVoteReportIds.includes(reportId),
  });
  if (!fixedVote.allowed) {
    return {
      success: false,
      isLikelyFixed: false,
      error: OWN_REPORT_ALREADY_FIXED_MESSAGE,
    };
  }

  const devSnap = typeof window !== 'undefined' ? await initDeviceAuth() : null;
  const cleanUser = sanitizeUsername(contributorAlias);
  // The device handle is the submitter name; no alias prompt can block a fix vote.
  const effectiveAlias = sanitizeUsername(devSnap?.username || cleanUser);

  const now = new Date().toISOString();
  const nextFixedIds = Array.from(new Set([...client.fixedVoteReportIds, reportId]));
  const nextActivityEvents = appendActivityEvent(client.activityEvents, {
    reportId,
    action: 'fixed',
    occurredAt: now,
    titleSnapshot: formatReportTitle(target.category, target.location),
    locationSnapshot: buildCompactReportLocation(target.location),
  });
  const proofId = `proof-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  const nextFixProofs = { ...db.fixProofs };

  let addedPhoto = false;
  let createdProofId: string | null = null;
  if (hasPhoto && photoDataUrl) {
    const newProof = normalizeFixProofRecord(
      {
        id: proofId,
        reportId,
        imageUrl: photoDataUrl,
        submittedAt: now,
        contributorAlias: effectiveAlias,
      },
      reportId
    );
    if (newProof) {
      nextFixProofs[newProof.id] = newProof;
      createdProofId = newProof.id;
      addedPhoto = true;
    }
  }

  // Record the proof id alongside the vote so this device can later say "You" for its own
  // upload without the proof carrying a handle (`lib/reportAuthorPrivacy.ts`).
  const nextAuthoredProofIds = createdProofId
    ? Array.from(new Set([...(client.authoredProofIds || []), createdProofId]))
    : client.authoredProofIds || [];
  saveClientInteractionState({
    ...client,
    fixedVoteReportIds: nextFixedIds,
    activityEvents: nextActivityEvents,
    authoredProofIds: nextAuthoredProofIds,
  });

  const updatedReport: ReportRecord = {
    ...target,
    fixVotesCount: (target.fixVotesCount || 0) + (addedPhoto ? 0 : 1),
    fixPhotosCount: (target.fixPhotosCount || 0) + (addedPhoto ? 1 : 0),
    updatedAt: now,
  };

  const nextDb: NormalizedDatabaseState = {
    ...db,
    reports: {
      ...db.reports,
      [reportId]: updatedReport,
    },
    fixProofs: nextFixProofs,
  };

  saveNormalizedDatabase(nextDb);

  const reportProofs = Object.values(nextFixProofs).filter(
    (p) => p.reportId === reportId && !p.archivedAt
  );
  const hydrated = hydrateUrbanReport(updatedReport, reportProofs, {
    verifiedReportIds: client.verifiedReportIds,
    fixedVoteReportIds: nextFixedIds,
    savedReportIds: client.savedReportIds || [],
    authoredReportIds: client.authoredReportIds || [],
    authoredProofIds: nextAuthoredProofIds,
  });

  if (typeof window !== 'undefined') {
    const { rejected } = await postSignedMutationAndSyncAlias({
      apiPath: `/api/reports/${encodeURIComponent(reportId)}/fix`,
      payload: {
        clientId: devSnap?.deviceId || client.clientId,
        hasPhoto: addedPhoto,
        photoDataUrl: addedPhoto ? photoDataUrl : undefined,
        moderationImageDataUrl: addedPhoto ? moderationImageDataUrl : undefined,
        imageBytes: addedPhoto && typeof imageBytes === 'number' ? imageBytes : undefined,
        r2Key: addedPhoto ? r2Key : undefined,
        csamProbeToken: addedPhoto ? csamProbeToken : undefined,
        photoClearanceToken: addedPhoto ? photoClearanceToken : undefined,
        draftDeleteToken: addedPhoto ? draftDeleteToken : undefined,
        photoMeta,
        fixLocation,
        contributorAlias: effectiveAlias,
        registeredUsername: !devSnap?.isLocked && cleanUser ? cleanUser : undefined,
        proofId: addedPhoto ? proofId : undefined,
      },
      previousClient: client,
      previousDb: db,
      fallbackErrorMessage: 'Fix submission was rejected. Please try again.',
      devSnap,
      candidateCleanUser: cleanUser,
      logLabel: 'Background fix vote sync',
      onSuccessData: (data) => {
        // Reconcile the optimistic write with the server-confirmed state. A silent no-op
        // (equal/lower evidence) returns no proof, so the optimistic proof is dropped.
        const serverReport = (data as { report?: ReportRecord }).report;
        const serverProof = (data as { proof?: Parameters<typeof normalizeFixProofRecord>[0] }).proof;
        const latestDb = getNormalizedDatabase();
        const latestClient = getClientInteractionState();
        const nextFixProofs = { ...latestDb.fixProofs };
        if (createdProofId && !serverProof) {
          delete nextFixProofs[createdProofId];
          if (r2Key && draftDeleteToken) {
            void deleteUnsubmittedDraftPhoto({ r2Key, draftDeleteToken });
          }
        }
        const normalizedProof = serverProof ? normalizeFixProofRecord(serverProof) : null;
        if (normalizedProof) {
          nextFixProofs[normalizedProof.id] = normalizedProof;
        }
        const normalizedReport = serverReport ? normalizeReportRecord(serverReport) : null;
        saveNormalizedDatabase({
          ...latestDb,
          reports: normalizedReport
            ? { ...latestDb.reports, [reportId]: normalizedReport }
            : latestDb.reports,
          fixProofs: nextFixProofs,
        });
        if (createdProofId && !serverProof) {
          saveClientInteractionState({
            ...latestClient,
            authoredProofIds: (latestClient.authoredProofIds || []).filter(
              (id) => id !== createdProofId
            ),
          });
        }
      },
    });
    if (rejected) {
      return {
        success: false,
        isLikelyFixed: false,
        ...rejected,
      };
    }
  }

  return {
    success: true,
    isLikelyFixed: hydrated.isLikelyFixed,
  };
}

export async function addReport(
  newReport: UrbanReport,
  candidateUsername?: string,
  moderationImageDataUrl?: string,
  moderationMeta?: {
    r2Key?: string;
    csamProbeToken?: string;
    photoClearanceToken?: string;
    draftDeleteToken?: string;
  }
): Promise<{
  ok: boolean;
  report?: UrbanReport;
  error?: string;
  field?: ModerationField;
  code?: ModerationErrorCode;
  terminal?: boolean;
}> {
  const db = getNormalizedDatabase();
  const client = getClientInteractionState();
  const existingIds = new Set(Object.keys(db.reports));
  const normalized = normalizeReportRecord(newReport, { takenIds: existingIds });
  if (!normalized) {
    return { ok: false, error: 'Invalid report data.' };
  }
  const uniqueLocalId = db.reports[normalized.id]
    ? generateUniqueCanonicalId(existingIds)
    : normalized.id;

  const devSnap = typeof window !== 'undefined' ? await initDeviceAuth() : null;
  const cleanUser = sanitizeUsername(candidateUsername || newReport.anonymousAlias);
  // Never block a report on a missing name: the server derives the device handle.
  const lockedOrCandidate =
    sanitizeUsername(devSnap?.username || cleanUser) || newReport.anonymousAlias;
  const authoritativeReport: ReportRecord = {
    ...normalized,
    id: uniqueLocalId,
    anonymousAlias: lockedOrCandidate,
  };

  const nextVerifiedIds = Array.from(
    new Set([...client.verifiedReportIds, authoritativeReport.id])
  );
  const nextAuthoredIds = Array.from(
    new Set([...(client.authoredReportIds || []), authoritativeReport.id])
  );
  const nextActivityEvents = appendActivityEvent(client.activityEvents, {
    reportId: authoritativeReport.id,
    action: 'reported',
    occurredAt: authoritativeReport.createdAt || new Date().toISOString(),
    titleSnapshot: formatReportTitle(authoritativeReport.category, authoritativeReport.location),
    locationSnapshot: buildCompactReportLocation(authoritativeReport.location),
  });
  saveClientInteractionState({
    ...client,
    verifiedReportIds: nextVerifiedIds,
    authoredReportIds: nextAuthoredIds,
    activityEvents: nextActivityEvents,
  });

  saveNormalizedDatabase({
    ...db,
    reports: {
      ...db.reports,
      [authoritativeReport.id]: authoritativeReport,
    },
  });

  let finalRecord: ReportRecord = authoritativeReport;

  if (typeof window !== 'undefined') {
    const { rejected } = await postSignedMutationAndSyncAlias<{
      report?: ReportRecord;
      deviceIdentity?: { username?: string | null };
    }>({
      apiPath: '/api/reports',
      payload: {
        ...authoritativeReport,
        moderationImageDataUrl: moderationImageDataUrl || undefined,
        r2Key: moderationMeta?.r2Key,
        csamProbeToken: moderationMeta?.csamProbeToken,
        photoClearanceToken: moderationMeta?.photoClearanceToken,
        draftDeleteToken: moderationMeta?.draftDeleteToken,
        clientId: devSnap?.deviceId || client.clientId,
        registeredUsername: !devSnap?.isLocked && cleanUser ? cleanUser : undefined,
      },
      previousClient: client,
      previousDb: db,
      fallbackErrorMessage: 'Report submission was rejected. Please try again.',
      devSnap,
      candidateCleanUser: cleanUser,
      logLabel: 'Background report upload sync',
      onSuccessData: (data) => {
        if (!data.report) return;
        const normalizedServer = normalizeReportRecord(data.report);
        if (!normalizedServer) return;
        finalRecord = normalizedServer;
        if (normalizedServer.id !== authoritativeReport.id) {
          saveNormalizedDatabase({
            ...db,
            reports: { ...db.reports, [normalizedServer.id]: normalizedServer },
          });
          const remapList = (ids: string[] | undefined) =>
            Array.from(
              new Set(
                (ids || []).map((x) => (x === authoritativeReport.id ? normalizedServer.id : x))
              )
            );
          saveClientInteractionState({
            ...client,
            verifiedReportIds: remapList(nextVerifiedIds),
            authoredReportIds: remapList(nextAuthoredIds),
            activityEvents: nextActivityEvents.map((evt) =>
              evt.reportId === authoritativeReport.id
                ? { ...evt, reportId: normalizedServer.id }
                : evt
            ),
          });
        } else {
          saveNormalizedDatabase({
            ...db,
            reports: { ...db.reports, [normalizedServer.id]: normalizedServer },
          });
        }
      },
    });
    if (rejected) {
      return { ok: false, ...rejected };
    }
  }

  const hydratedFinal = hydrateUrbanReport(finalRecord, [], {
    verifiedReportIds: [finalRecord.id],
    fixedVoteReportIds: client.fixedVoteReportIds,
    savedReportIds: client.savedReportIds || [],
    authoredReportIds: Array.from(new Set([...(client.authoredReportIds || []), finalRecord.id])),
    authoredProofIds: client.authoredProofIds || [],
  });
  return { ok: true, report: hydratedFinal };
}
