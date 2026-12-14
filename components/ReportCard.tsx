'use client';

import React, { useState } from 'react';
import dynamic from 'next/dynamic';
import {
  Eye,
  Camera,
  Wrench,
  Bookmark,
  Check,
  CheckCircle2,
  ArrowRight,
} from 'lucide-react';
import { UrbanReport } from '@/lib/types';
import { CATEGORY_LABELS } from '@/lib/agencies';
import { resolveBeenHereVote, resolveFixedVote } from '@/lib/reportVoting';
import { formatFullLocationReadout } from '@/lib/reportTitle';
import { formatReportAgeLabel } from '@/lib/reportAge';
import type { VoteFixedPayload, VoteFixedResult } from '@/hooks/useMarkFixedForm';
import { FixedStatusPill } from './FixedStatusPill';
import { Button } from './Button';
import { purgeCachedMediaIf451 } from '@/lib/r2ClientUpload';
import { pickNativePhoto } from '@/lib/photoPicker';
import { cn } from '@/lib/utils';
import { SurfaceCard } from './SurfaceCard';

const MarkFixedModal = dynamic(
  () => import('./MarkFixedModal').then((m) => m.MarkFixedModal),
  { ssr: false }
);
const ReportDetailsModal = dynamic(
  () => import('./ReportDetailsModal').then((m) => m.ReportDetailsModal),
  { ssr: false }
);
const BeenHereModal = dynamic(
  () => import('./BeenHereModal').then((m) => m.BeenHereModal),
  { ssr: false }
);
const RemoveBookmarkModal = dynamic(
  () => import('./RemoveBookmarkModal').then((m) => m.RemoveBookmarkModal),
  { ssr: false }
);

interface ReportCardProps {
  report: UrbanReport;
  rankIndex: number;
  onUpvote?: (
    id: string,
    candidateUsername?: string
  ) => Promise<{
    ok: boolean;
    error?: string;
    field?: import('@/lib/moderation/types').ModerationField;
    code?: import('@/lib/moderation/types').ModerationErrorCode;
    terminal?: boolean;
  }> | void;
  onVoteFixed?: (params: VoteFixedPayload) => Promise<VoteFixedResult> | VoteFixedResult;
  onSelectAgency?: (agencyId: string) => void;
  onToggleSave?: (id: string) => void;
  distanceKm?: number;
  customFooter?: React.ReactNode;
  className?: string;
}

function formatCompactCount(rawCount: number): string {
  if (!Number.isFinite(rawCount)) return '0';
  const n = Math.max(0, Math.floor(rawCount));
  if (n < 1_000) return String(n);

  const units = [
    { threshold: 1_000_000_000, suffix: 'B' },
    { threshold: 1_000_000, suffix: 'M' },
    { threshold: 1_000, suffix: 'K' },
  ];

  for (const { threshold, suffix } of units) {
    if (n >= threshold) {
      const tenths = Math.floor((n * 10) / threshold);
      if (tenths < 1_000) {
        const whole = Math.floor(tenths / 10);
        const decimal = tenths % 10;
        return decimal === 0 ? `${whole}${suffix}` : `${whole}.${decimal}${suffix}`;
      }
      return `${Math.floor(n / threshold)}${suffix}`;
    }
  }

  return String(n);
}

/**
 * Feed photos are shown in a fixed 4:3 frame (`object-cover`) that keeps
 * whichever orientation — landscape `4:3` or portrait `3:4` — sits closest to
 * the photo's own aspect ratio. Distance is measured in log-ratio space so the
 * choice is scale-symmetric: what matters is the *factor* between the frame and
 * the photo, not the raw difference (a 2:1 panorama is exactly as far from
 * `4:3` as a 2:3 portrait is from `3:4`). A square photo ties and stays
 * landscape, which is also the pre-measurement default so the frame only ever
 * changes once, on image load.
 */
const FEED_LANDSCAPE_ASPECT = 4 / 3;
const FEED_PORTRAIT_ASPECT = 3 / 4;

type FeedPhotoOrientation = 'landscape' | 'portrait';

function resolveFeedPhotoOrientation(width: number, height: number): FeedPhotoOrientation {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    return 'landscape';
  }
  const ratio = width / height;
  const landscapeDelta = Math.abs(Math.log(ratio / FEED_LANDSCAPE_ASPECT));
  const portraitDelta = Math.abs(Math.log(ratio / FEED_PORTRAIT_ASPECT));
  return portraitDelta < landscapeDelta ? 'portrait' : 'landscape';
}

export const ReportCard: React.FC<ReportCardProps> = ({
  report,
  rankIndex,
  onUpvote,
  onVoteFixed,
  onSelectAgency,
  onToggleSave,
  distanceKm,
  customFooter,
  className,
}) => {
  // Modal states
  const [isBeenHereOpen, setIsBeenHereOpen] = useState(false);
  const [isDetailsOpen, setIsDetailsOpen] = useState(false);
  const [detailsInitialMediaIndex, setDetailsInitialMediaIndex] = useState(0);
  const [isMarkFixedOpen, setIsMarkFixedOpen] = useState(false);
  // The proof photo chosen through the native picker before the fix sheet mounts.
  const [initialFixPhotoFile, setInitialFixPhotoFile] = useState<File | null>(null);
  const [isRemoveBookmarkOpen, setIsRemoveBookmarkOpen] = useState(false);
  const [failedMediaUrl, setFailedMediaUrl] = useState<string | null>(null);
  const [photoFrame, setPhotoFrame] = useState<{
    url: string;
    orientation: FeedPhotoOrientation;
  } | null>(null);

  const openDetails = (mediaIndex = 0) => {
    setDetailsInitialMediaIndex(mediaIndex);
    setIsDetailsOpen(true);
  };

  /**
   * Picker-first fix entry (`lib/photoPicker.ts`): the native sheet opens first, then the fix
   * sheet mounts with the chosen proof. A cancelled sheet still opens it empty — the proof is
   * optional, so that path must keep working.
   */
  const openMarkFixed = async () => {
    const file = await pickNativePhoto();
    setInitialFixPhotoFile(file);
    setIsMarkFixedOpen(true);
  };

  const closeMarkFixed = () => {
    setIsMarkFixedOpen(false);
    setInitialFixPhotoFile(null);
  };

  const isSaved = !!report.userSaved;

  const handleBookmarkClick = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (!onToggleSave) return;
    if (isSaved) {
      setIsRemoveBookmarkOpen(true);
      return;
    }
    if (typeof window !== 'undefined' && 'vibrate' in navigator) {
      try {
        navigator.vibrate(15);
      } catch {}
    }
    onToggleSave(report.id);
  };

  const isQuorumReached = Boolean(report.isLikelyFixed);

  const handleUpvote = (candidateUsername?: string) => {
    if (isQuorumReached || !onUpvote) return;
    if (typeof window !== 'undefined' && 'vibrate' in navigator) {
      try {
        navigator.vibrate(25);
      } catch {}
    }
    return onUpvote(report.id, candidateUsername);
  };

  // Verification count & state
  const isConfirmedBeenHere = !!report.userVerified;
  const count = report.verificationsCount || 0;
  const compactCount = formatCompactCount(count);
  const sawThisTooLabel = `I saw this too (${compactCount})`;
  const sawThisTooAriaLabel = `I saw this too (${count.toLocaleString()} ${count === 1 ? 'vote' : 'votes'})`;
  // The author is never a witness to their own report, and their one "Fixed" vote is
  // single-use (`lib/reportVoting.ts`).
  const beenHereVote = resolveBeenHereVote(report);
  const fixedVote = resolveFixedVote(report);

  const ageLabel = formatReportAgeLabel(report);
  const fullLocationReadout = formatFullLocationReadout(report.location);
  const categoryLabel = CATEGORY_LABELS[report.category]?.label || 'Civic Issue';
  const fixProofs = report.fixProofs || [];
  const proofCount = Math.max(fixProofs.length, report.fixPhotosCount || 0);
  const latestProof = fixProofs.length > 0 ? fixProofs[fixProofs.length - 1] : null;
  const showProofAsPrimaryImage = Boolean(isQuorumReached && latestProof?.imageUrl);
  const cardImageUrl =
    showProofAsPrimaryImage && latestProof ? latestProof.imageUrl : report.imageUrl;
  const defaultMediaIndex = showProofAsPrimaryImage ? fixProofs.length : 0;
  // The frame is measured from the loaded photo, so a card that swaps its
  // primary image (proof replaces report photo) never inherits a stale aspect.
  const photoOrientation: FeedPhotoOrientation =
    photoFrame && photoFrame.url === cardImageUrl ? photoFrame.orientation : 'landscape';
  const photoAspectClass = photoOrientation === 'portrait' ? 'aspect-[3/4]' : 'aspect-[4/3]';

  return (
    <>
      <SurfaceCard as="article" className={cn('transition-all flex flex-col justify-between', className)}>
        <div>

          {/* Top Header: Canonical #ID & metadata + upper-right Bookmark toggle */}
          <div className="p-4 sm:p-5 pb-3">
            <div className="flex items-start justify-between gap-2 text-xs text-stone-500 mb-1">
              <div className="flex items-center gap-1.5 flex-wrap pt-0.5">
                <span className="text-stone-500 font-semibold tabular-nums tracking-wide">
                  #{report.id}
                </span>
                {typeof distanceKm === 'number' && Number.isFinite(distanceKm) && (
                  <>
                    <span aria-hidden="true" className="text-stone-300">·</span>
                    <span className="text-stone-700 font-semibold tabular-nums">
                      {distanceKm < 0.1 ? '<0.1' : distanceKm.toFixed(1)} km away
                    </span>
                  </>
                )}
                {report.severity === 'critical' && (
                  <>
                    <span aria-hidden="true" className="text-stone-300">·</span>
                    <span className="text-stone-800 font-semibold inline-flex items-center gap-1.5">
                      <span
                        aria-hidden="true"
                        className="w-1.5 h-1.5 rounded-full bg-danger shrink-0"
                      />
                      <span>Dangerous</span>
                    </span>
                  </>
                )}
              </div>

              {onToggleSave && (
                <Button
                  variant="ghost"
                  size="icon-md"
                  active={isSaved}
                  onClick={handleBookmarkClick}
                  aria-label={isSaved ? 'Remove report from Saved' : 'Save report'}
                  aria-pressed={isSaved}
                  title={isSaved ? 'Saved' : 'Save report'}
                  className={`-mr-2.5 -mt-2.5 shrink-0 ${
                    isSaved
                      ? 'text-stone-950'
                      : 'text-stone-400'
                  }`}
                >
                  <Bookmark
                    className={`w-5 h-5 transition-transform active:scale-90 ${
                      isSaved ? 'fill-stone-950 text-stone-950' : ''
                    }`}
                    strokeWidth={2}
                  />
                </Button>
              )}
            </div>

            {/* Title: Inline [Fixed] neutral pill + Full location readout - Clicking opens details modal */}
            <Button
              variant="link"
              size="inline"
              onClick={() => openDetails(defaultMediaIndex)}
              className="text-left block w-full"
              aria-label={`View details for #${report.id} ${categoryLabel} at ${fullLocationReadout}`}
            >
              <h2 className="text-base sm:text-lg font-black text-stone-950 leading-snug">
                {isQuorumReached && <FixedStatusPill tone="muted" />}
                <span>{fullLocationReadout}</span>
                <ArrowRight
                  aria-hidden="true"
                  className="inline-block w-4 h-4 ml-1.5 align-[-0.15em] text-stone-400"
                  strokeWidth={2.5}
                />
              </h2>
            </Button>

            {/* Subtitle: Report age (unresolved / fixed) · Issue category */}
            <div className="flex items-center gap-1.5 flex-wrap min-w-0 text-xs text-stone-500 mt-1.5">
              <span className="font-medium" suppressHydrationWarning>
                {ageLabel}
              </span>
              <span aria-hidden="true" className="text-stone-300">·</span>
              <span className="font-semibold text-stone-700">
                {categoryLabel}
              </span>
            </div>
          </div>

          {/* Media Frame with 100% natural color (NO filter) - Shows proof photo once resolved */}
          <div
            role="button"
            tabIndex={0}
            onClick={() => openDetails(defaultMediaIndex)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                openDetails(defaultMediaIndex);
              }
            }}
            aria-label={`View details for #${report.id} ${report.displayTitle}`}
            className={`relative w-full ${photoAspectClass} bg-stone-100 overflow-hidden flex items-center justify-center cursor-pointer focus:outline-hidden`}
          >
            {cardImageUrl && failedMediaUrl !== cardImageUrl ? (
              /* eslint-disable-next-line @next/next/no-img-element */
              <img
                src={cardImageUrl}
                alt={
                  showProofAsPrimaryImage
                    ? `Proof photo for #${report.id} ${fullLocationReadout}`
                    : `#${report.id} ${categoryLabel} at ${fullLocationReadout}`
                }
                className="w-full h-full object-cover"
                loading="lazy"
                decoding="async"
                referrerPolicy="no-referrer"
                onLoad={(e) => {
                  const { naturalWidth, naturalHeight } = e.currentTarget;
                  const next = resolveFeedPhotoOrientation(naturalWidth, naturalHeight);
                  setPhotoFrame((prev) =>
                    prev && prev.url === cardImageUrl && prev.orientation === next
                      ? prev
                      : { url: cardImageUrl, orientation: next }
                  );
                }}
                onError={() => {
                  setFailedMediaUrl(cardImageUrl);
                  void purgeCachedMediaIf451({
                    url: cardImageUrl,
                    reportId: report.id,
                    proofId:
                      showProofAsPrimaryImage && latestProof ? latestProof.id : undefined,
                  });
                }}
              />
            ) : (
              <div className="flex flex-col items-center justify-center text-stone-400 text-xs gap-1.5">
                <Camera className="w-7 h-7" />
                <span>Photo unavailable</span>
              </div>
            )}

            {/* Proof badge overlay if citizen proof photos exist */}
            {proofCount > 0 && (
              <Button
                variant="overlay"
                size="xs"
                onClick={(e) => {
                  e.stopPropagation();
                  openDetails(1);
                }}
                className="absolute bottom-2.5 right-2.5 gap-1.5"
              >
                <Camera className="w-3.5 h-3.5 text-positive-300" />
                <span>See Proof</span>
              </Button>
            )}
          </div>
        </div>

        {/* Bottom Bar: Custom footer override, or 'I saw this too' and 'Fixed' action buttons, or resolved notice */}
        <div className="px-4 sm:px-5 py-3 bg-stone-50 border-t border-stone-200/70 flex items-center justify-between gap-2">
          {customFooter ? (
            customFooter
          ) : isQuorumReached ? (
            <div className="min-h-[38px] flex items-center gap-1.5 text-xs font-semibold text-stone-700">
              <CheckCircle2 className="w-4 h-4 text-positive-600 shrink-0" strokeWidth={2.2} />
              <span>Likely fixed. Thank you!</span>
            </div>
          ) : (
            <>
              {/* Left: Contained Eye (or green Check when confirmed) + I saw this too button.
                  On the author's own report the same count stays visible as plain text: they were
                  there when they filed it and cannot confirm it (`lib/reportVoting.ts`). */}
              {beenHereVote.allowed ? (
                <Button
                  variant="default"
                  size="sm"
                  active={isConfirmedBeenHere}
                  onClick={() => setIsBeenHereOpen(true)}
                  aria-pressed={isConfirmedBeenHere}
                  className="min-w-0 px-3 text-stone-800"
                  aria-label={sawThisTooAriaLabel}
                  title={`${count.toLocaleString()} ${count === 1 ? 'vote' : 'votes'}`}
                >
                  {isConfirmedBeenHere ? (
                    <Check className="w-3.5 h-3.5 text-positive-600 shrink-0" strokeWidth={2.5} />
                  ) : (
                    <Eye className="w-3.5 h-3.5 shrink-0" strokeWidth={2.2} />
                  )}
                  <span className="truncate">
                    {sawThisTooLabel}
                  </span>
                </Button>
              ) : beenHereVote.reason === 'own_report' ? (
                <div className="min-h-[38px] min-w-0 flex items-center gap-1.5 px-1 text-xs font-semibold text-stone-700">
                  <Eye className="w-3.5 h-3.5 shrink-0" strokeWidth={2.2} />
                  <span className="truncate">{sawThisTooLabel}</span>
                </div>
              ) : null}

              {/* Right: Contained Wrench + fixed button, or the terminal state once the
                  author has spent their single "Fixed" vote on this report. */}
              {fixedVote.allowed ? (
                <Button
                  variant="default"
                  size="sm"
                  onClick={() => void openMarkFixed()}
                  className="shrink-0 text-stone-800"
                  aria-label="Is this issue fixed?"
                >
                  <Wrench className="w-3.5 h-3.5 shrink-0" strokeWidth={2} />
                  <span>Fixed</span>
                </Button>
              ) : (
                <div className="min-h-[38px] flex items-center gap-1.5 text-xs font-semibold text-stone-700">
                  <Wrench className="w-4 h-4 text-positive-600 shrink-0" strokeWidth={2.2} />
                  <span>You marked this fixed.</span>
                </div>
              )}
            </>
          )}
        </div>
      </SurfaceCard>

      {/* Unified Report Details Modal */}
      {isDetailsOpen && (
        <ReportDetailsModal
          isOpen={isDetailsOpen}
          onClose={() => setIsDetailsOpen(false)}
          report={report}
          rankIndex={rankIndex}
          initialMediaIndex={detailsInitialMediaIndex}
          onSelectAgency={onSelectAgency}
          onOpenMarkFixed={
            isQuorumReached || !onVoteFixed || !fixedVote.allowed
              ? undefined
              : () => void openMarkFixed()
          }
        />
      )}

      {/* Mark Fixed / Removal Vote Modal */}
      {isMarkFixedOpen && onVoteFixed && (
        <MarkFixedModal
          isOpen={isMarkFixedOpen}
          onClose={closeMarkFixed}
          report={report}
          onVoteFixed={onVoteFixed}
          initialPhotoFile={initialFixPhotoFile}
        />
      )}

      {/* Been Here Modal */}
      {isBeenHereOpen && onUpvote && (
        <BeenHereModal
          isOpen={isBeenHereOpen}
          onClose={() => setIsBeenHereOpen(false)}
          report={report}
          onToggleBeenHere={handleUpvote}
        />
      )}

      {/* Confirm Removal from Saved Modal */}
      {isRemoveBookmarkOpen && (
        <RemoveBookmarkModal
          isOpen={isRemoveBookmarkOpen}
          reportTitle={`#${report.id} ${report.displayTitle}`}
          onCancel={() => setIsRemoveBookmarkOpen(false)}
          onConfirmRemove={() => {
            setIsRemoveBookmarkOpen(false);
            onToggleSave?.(report.id);
          }}
        />
      )}
    </>
  );
};

