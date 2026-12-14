'use client';

import React, { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import {
  ArrowLeft,
  Bookmark,
  Check,
  CheckCircle2,
  Eye,
  Megaphone,
  Wrench,
} from 'lucide-react';
import { UrbanReport } from '@/lib/types';
import { CATEGORY_LABELS } from '@/lib/agencies';
import { getCoordinatesForReport } from '@/lib/photoMetadata';
import { formatActivityTimestamp } from '@/lib/activityFormat';
import { formatFullLocationReadout, formatReportDate } from '@/lib/reportTitle';
import { resolveBeenHereVote, resolveFixedVote } from '@/lib/reportVoting';
import {
  buildReportHistoryTimeline,
  buildReportMediaSlides,
  getDistinctDescription,
} from '@/lib/reportDetailUtils';
import {
  getReportsServerSnapshot,
  getReportsSnapshot,
  subscribeStorage,
  syncReportsFromServer,
  toggleSaveReport,
  toggleUpvote,
  voteReportFixed,
} from '@/lib/storage';
import { initDeviceAuth } from '@/lib/deviceAuth';
import { pickNativePhoto } from '@/lib/photoPicker';
import { useFeedRefresh } from '@/hooks/useFeedRefresh';
import { FixedStatusPill } from './FixedStatusPill';
import { AgencyContactActions } from './AgencyContactActions';
import { ReportMediaViewer } from './report-detail/ReportMediaViewer';
import { ReportCopyIdButton } from './report-detail/ReportCopyIdButton';
import { ReportActivityTimeline } from './report-detail/ReportActivityTimeline';
import { Button, buttonVariants } from './Button';
import { ShareReportButton } from './ShareReportButton';
import { APP_NAME } from '@/lib/brand';

const ReportPinMap = dynamic(
  () => import('./ReportPinMap').then((m) => m.ReportPinMap),
  { ssr: false }
);
const BeenHereModal = dynamic(
  () => import('./BeenHereModal').then((m) => m.BeenHereModal),
  { ssr: false }
);
const MarkFixedModal = dynamic(
  () => import('./MarkFixedModal').then((m) => m.MarkFixedModal),
  { ssr: false }
);
const RemoveBookmarkModal = dynamic(
  () => import('./RemoveBookmarkModal').then((m) => m.RemoveBookmarkModal),
  { ssr: false }
);

interface PermalinkReportViewProps {
  initialReport: UrbanReport;
}

export const PermalinkReportView: React.FC<PermalinkReportViewProps> = ({ initialReport }) => {
  const storeReports = useSyncExternalStore(
    subscribeStorage,
    getReportsSnapshot,
    getReportsServerSnapshot
  );

  useEffect(() => {
    void initDeviceAuth().then(() => syncReportsFromServer());
  }, []);

  // Keeps a shared/permalink view current while it stays open on another screen.
  useFeedRefresh();

  const report = useMemo(() => {
    return storeReports.find((r) => r.id === initialReport.id) || initialReport;
  }, [storeReports, initialReport]);

  const [activeMediaIndex, setActiveMediaIndex] = useState(() =>
    initialReport.isLikelyFixed && (initialReport.fixProofs?.length || 0) > 0
      ? initialReport.fixProofs.length
      : 0
  );
  const [isBeenHereOpen, setIsBeenHereOpen] = useState(false);
  const [isMarkFixedOpen, setIsMarkFixedOpen] = useState(false);
  // The proof photo chosen through the native picker before the fix sheet mounts.
  const [initialFixPhotoFile, setInitialFixPhotoFile] = useState<File | null>(null);
  const [isRemoveBookmarkOpen, setIsRemoveBookmarkOpen] = useState(false);
  const topContainerRef = useRef<HTMLDivElement | null>(null);

  const mediaItems = useMemo(() => buildReportMediaSlides(report), [report]);
  const historyItems = useMemo(() => buildReportHistoryTimeline(report), [report]);

  const categoryLabel = CATEGORY_LABELS[report.category]?.label || 'Civic Issue';
  const fullLocationReadout = formatFullLocationReadout(report.location);
  const formattedDate = formatReportDate(report.createdAt);
  const coordinates = getCoordinatesForReport(report);
  const proofPhotosCount = Math.max(report.fixProofs?.length || 0, report.fixPhotosCount || 0);
  const fixedCount = (report.fixVotesCount || 0) + proofPhotosCount;
  const safeMediaIndex = Math.max(0, Math.min(activeMediaIndex, mediaItems.length - 1));
  const isSaved = Boolean(report.userSaved);
  const isConfirmedBeenHere = Boolean(report.userVerified);
  // The author is never a witness to their own report, and their one "Fixed" vote is
  // single-use (`lib/reportVoting.ts`).
  const beenHereVote = resolveBeenHereVote(report);
  const fixedVote = resolveFixedVote(report);
  const distinctDescription = getDistinctDescription(report);

  const handleBookmarkClick = () => {
    if (isSaved) {
      setIsRemoveBookmarkOpen(true);
      return;
    }
    toggleSaveReport(report.id);
  };

  /**
   * Picker-first fix entry (`lib/photoPicker.ts`): native sheet first, fix sheet second. A
   * cancelled sheet still opens it empty because the proof photo is optional.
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

  return (
    <div className="min-h-screen bg-stone-100 text-stone-950 flex flex-col">
      {/* Top Bar */}
      <header className="w-full bg-stone-50 border-b border-stone-200 sticky top-0 z-30">
        <div className="max-w-3xl mx-auto px-4 sm:px-6 h-14 flex items-center justify-between gap-3">
          <Link
            href="/"
            className={buttonVariants({
              variant: 'ghost',
              size: 'sm',
              className: 'min-h-[44px] px-3 -ml-2 text-xs sm:text-sm text-stone-800',
            })}
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Back to Feed</span>
          </Link>

          <Link
            href="/"
            className="inline-flex items-center gap-2 font-black text-base tracking-tight text-stone-950"
          >
            <span className="w-7 h-7 rounded-xl bg-yellow-400 text-white flex items-center justify-center shadow-xs">
              <Megaphone className="w-3.5 h-3.5 stroke-[2.5]" />
            </span>
            <span className="whitespace-nowrap">{APP_NAME}</span>
          </Link>
        </div>
      </header>

      <main
        ref={topContainerRef}
        className="max-w-2xl w-full mx-auto px-0 sm:px-6 py-4 sm:py-6 space-y-4 flex-1"
      >
        <div className="bg-stone-50 border-y sm:border border-stone-200 sm:rounded-xl shadow-2xs overflow-hidden">
          {/* Header Metadata, Tap-to-Copy #ID & Heading */}
          <div className="p-4 sm:p-5 space-y-1.5 border-b border-stone-200">
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-1.5 text-xs text-stone-500 flex-wrap pt-0.5">
                <ReportCopyIdButton reportId={report.id} />
              </div>

              <Button
                variant="ghost"
                size="icon-md"
                active={isSaved}
                onClick={handleBookmarkClick}
                aria-label={isSaved ? 'Remove report from Saved' : 'Save report'}
                aria-pressed={isSaved}
                className={`-mr-2 -mt-2 shrink-0 ${
                  isSaved
                    ? 'text-stone-950'
                    : 'text-stone-400 '
                }`}
              >
                <Bookmark
                  className={`w-5 h-5 ${isSaved ? 'fill-stone-950 text-stone-950' : ''}`}
                  strokeWidth={2}
                />
              </Button>
            </div>

            <h1 className="text-lg sm:text-xl font-black text-stone-950 leading-snug break-words">
              {report.isLikelyFixed && <FixedStatusPill tone="muted" />}
              <span>{fullLocationReadout}</span>
            </h1>

            <div className="flex items-center gap-1.5 flex-wrap min-w-0 text-xs text-stone-500">
              <span className="font-medium" suppressHydrationWarning>
                Posted {formattedDate}
              </span>
              <span aria-hidden="true" className="text-stone-300">·</span>
              <span className="font-semibold text-stone-700">{categoryLabel}</span>
            </div>
          </div>

          {/* Body Content */}
          <div className="p-4 sm:p-5 space-y-4 bg-stone-100/60">
            <ReportMediaViewer
              reportId={report.id}
              displayTitle={report.displayTitle}
              mediaItems={mediaItems}
              activeIndex={safeMediaIndex}
              onSelectIndex={setActiveMediaIndex}
            />

            <ReportPinMap coordinates={coordinates} />

            {/* Narrative */}
            <div className="space-y-2 px-1 text-xs sm:text-[13px] text-stone-800 leading-relaxed">
              {distinctDescription && (
                <p className="text-stone-950 font-medium">{distinctDescription}</p>
              )}

              <p>
                {report.userAuthored ? 'You' : 'Someone'} posted{' '}
                <span className="tabular-nums" suppressHydrationWarning>
                  {formatActivityTimestamp(report.createdAt)}
                </span>
                .{' '}
                <span className="tabular-nums font-semibold">
                  {report.verificationsCount.toLocaleString()}
                </span>{' '}
                {report.verificationsCount === 1 ? 'person has' : 'people have'} confirmed seeing this issue so far.
              </p>
            </div>

            {/* Actions & Resolution Status */}
            <div className="p-3.5 sm:p-4 bg-stone-50 rounded-xl border border-stone-200 shadow-2xs space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="space-y-0.5">
                  <p className="text-xs sm:text-[13px] text-stone-900 font-medium">
                    {fixedCount === 0
                      ? 'Zero people have seen this fixed.'
                      : `${fixedCount} ${fixedCount === 1 ? 'person has' : 'people have'} seen this fixed.`}
                  </p>
                  {report.fixScore > 0 && (
                    <p className="text-[11px] text-positive font-semibold tabular-nums">
                      {report.fixPercentage}% fix progress
                    </p>
                  )}
                </div>

                {mediaItems.length > 1 && safeMediaIndex === 0 && (
                  <Button
                    variant="positive"
                    size="md"
                    onClick={() => {
                      setActiveMediaIndex(1);
                      topContainerRef.current?.scrollIntoView({ behavior: 'smooth' });
                    }}
                    className="px-3.5 text-xs whitespace-nowrap"
                  >
                    See proof
                  </Button>
                )}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-stone-200/70">
                {report.isLikelyFixed ? (
                  <div className="min-h-[44px] flex items-center gap-1.5 text-xs font-semibold text-stone-700">
                    <CheckCircle2 className="w-4 h-4 text-positive-600 shrink-0" strokeWidth={2.2} />
                    <span>Likely fixed. Thank you!</span>
                  </div>
                ) : (
                  <>
                    {/* Witness vote only: the author filed it, so they cannot confirm it. On the
                        author's own report the count stays visible as plain text. */}
                    {beenHereVote.allowed ? (
                      <Button
                        variant="default"
                        size="md"
                        active={isConfirmedBeenHere}
                        onClick={() => setIsBeenHereOpen(true)}
                        aria-pressed={isConfirmedBeenHere}
                        className="flex-1 px-3.5 text-xs text-stone-800"
                      >
                        {isConfirmedBeenHere ? (
                          <Check className="w-3.5 h-3.5 text-positive-600 shrink-0" strokeWidth={2.5} />
                        ) : (
                          <Eye className="w-3.5 h-3.5 shrink-0" />
                        )}
                        <span>I saw this too ({report.verificationsCount})</span>
                      </Button>
                    ) : beenHereVote.reason === 'own_report' ? (
                      <div className="min-h-[44px] flex-1 min-w-0 flex items-center gap-1.5 px-1 text-xs font-semibold text-stone-700">
                        <Eye className="w-3.5 h-3.5 shrink-0" strokeWidth={2.2} />
                        <span className="truncate">I saw this too ({report.verificationsCount})</span>
                      </div>
                    ) : null}

                    {fixedVote.allowed ? (
                      <Button
                        variant="default"
                        size="md"
                        onClick={() => void openMarkFixed()}
                        className="flex-1 px-3.5 text-xs text-stone-800"
                      >
                        <Wrench className="w-3.5 h-3.5 shrink-0" />
                        <span>Fixed</span>
                      </Button>
                    ) : (
                      <div className="min-h-[44px] flex items-center gap-1.5 text-xs font-semibold text-stone-700">
                        <Wrench className="w-4 h-4 text-positive-600 shrink-0" strokeWidth={2.2} />
                        <span>You marked this fixed.</span>
                      </div>
                    )}
                  </>
                )}

                <ShareReportButton
                  report={report}
                  imageUrl={mediaItems[safeMediaIndex]?.imageUrl || report.imageUrl}
                  size="md"
                  className="text-xs whitespace-nowrap"
                />
              </div>
            </div>

            <ReportActivityTimeline items={historyItems} />

            {!report.isLikelyFixed && <AgencyContactActions report={report} />}
          </div>
        </div>
      </main>

      {isBeenHereOpen && (
        <BeenHereModal
          isOpen={isBeenHereOpen}
          onClose={() => setIsBeenHereOpen(false)}
          report={report}
          onToggleBeenHere={(candidateUsername) => toggleUpvote(report.id, candidateUsername)}
        />
      )}

      {isMarkFixedOpen && (
        <MarkFixedModal
          isOpen={isMarkFixedOpen}
          onClose={closeMarkFixed}
          report={report}
          onVoteFixed={voteReportFixed}
          initialPhotoFile={initialFixPhotoFile}
        />
      )}

      {isRemoveBookmarkOpen && (
        <RemoveBookmarkModal
          isOpen={isRemoveBookmarkOpen}
          reportTitle={`#${report.id} ${report.displayTitle}`}
          onCancel={() => setIsRemoveBookmarkOpen(false)}
          onConfirmRemove={() => {
            setIsRemoveBookmarkOpen(false);
            toggleSaveReport(report.id);
          }}
        />
      )}
    </div>
  );
};
