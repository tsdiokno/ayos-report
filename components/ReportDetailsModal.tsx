'use client';

import React, { useMemo, useRef, useState } from 'react';
import { Share2, Check, CheckCircle2 } from 'lucide-react';
import { ActivityEventRecord, UrbanReport } from '@/lib/types';
import { CATEGORY_LABELS } from '@/lib/agencies';
import { ReportPinMap } from './ReportPinMap';
import { getCoordinatesForReport } from '@/lib/photoMetadata';
import { AgencyContactActions } from './AgencyContactActions';
import { formatActivityTimestamp } from '@/lib/activityFormat';
import { formatFullLocationReadout, formatReportDate } from '@/lib/reportTitle';
import {
  buildReportHistoryTimeline,
  buildReportMediaSlides,
  buildReportShareText,
  getDistinctDescription,
} from '@/lib/reportDetailUtils';
import { ReportMediaViewer } from './report-detail/ReportMediaViewer';
import { ReportCopyIdButton } from './report-detail/ReportCopyIdButton';
import { ReportActivityTimeline } from './report-detail/ReportActivityTimeline';
import { ModalShell } from './ModalShell';
import { ModalHeader } from './ModalPrimitives';
import { FixedStatusPill } from './FixedStatusPill';
import { Button } from './Button';
import { APP_NAME } from '@/lib/brand';

interface ReportDetailsModalProps {
  isOpen: boolean;
  onClose: () => void;
  report: UrbanReport;
  rankIndex?: number;
  initialMediaIndex?: number;
  activityEvents?: ActivityEventRecord[];
  onSelectAgency?: (agencyId: string) => void;
  onOpenProofGallery?: () => void;
  onOpenMarkFixed?: () => void;
}

export const ReportDetailsModal: React.FC<ReportDetailsModalProps> = ({
  isOpen,
  onClose,
  report,
  initialMediaIndex = 0,
  activityEvents,
  onOpenMarkFixed,
}) => {
  const [copied, setCopied] = useState(false);
  const selectionKey = `${report.id}:${initialMediaIndex}:${isOpen ? 'open' : 'closed'}`;
  const [mediaSelection, setMediaSelection] = useState<{ key: string; index: number }>({
    key: selectionKey,
    index: initialMediaIndex,
  });
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);

  const activeMediaIndex =
    mediaSelection.key === selectionKey ? mediaSelection.index : initialMediaIndex;

  const mediaItems = useMemo(() => buildReportMediaSlides(report), [report]);
  const historyItems = useMemo(
    () => buildReportHistoryTimeline(report, activityEvents),
    [activityEvents, report]
  );

  if (!isOpen) return null;

  const categoryLabel = CATEGORY_LABELS[report.category]?.label || 'Civic Issue';
  const fullLocationReadout = formatFullLocationReadout(report.location);
  const formattedDate = formatReportDate(report.createdAt);
  const coordinates = getCoordinatesForReport(report);
  const proofPhotosCount = Math.max(report.fixProofs?.length || 0, report.fixPhotosCount || 0);
  const fixedCount = (report.fixVotesCount || 0) + proofPhotosCount;
  const safeMediaIndex = Math.max(0, Math.min(activeMediaIndex, mediaItems.length - 1));
  const distinctDescription = getDistinctDescription(report);

  const handleShare = async () => {
    const origin = typeof window !== 'undefined' ? window.location.origin : undefined;
    const textToCopy = buildReportShareText(report, origin);
    if (navigator.clipboard) {
      await navigator.clipboard.writeText(textToCopy);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    }
  };

  const handleJumpToProof = () => {
    if (mediaItems.length > 1) {
      setMediaSelection({ key: selectionKey, index: 1 });
      scrollContainerRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  return (
    <ModalShell
      isOpen={isOpen}
      onClose={onClose}
      ariaLabelledBy="details-modal-title"
    >
        {/* Modal Header */}
        <ModalHeader onClose={onClose} closeAriaLabel="Close details">
          <h2 id="details-modal-title" className="text-base font-bold text-stone-950 tracking-tight">
            Report Details
          </h2>
        </ModalHeader>

        {/* Modal Scrollable Body */}
        <div
          ref={scrollContainerRef}
          className="overflow-y-auto p-4 sm:p-5 space-y-4 flex-1 bg-stone-100/70"
        >
          <ReportMediaViewer
            reportId={report.id}
            displayTitle={report.displayTitle}
            mediaItems={mediaItems}
            activeIndex={safeMediaIndex}
            onSelectIndex={(idx) => setMediaSelection({ key: selectionKey, index: idx })}
          />

          {/* Unboxed Tap-to-Copy Canonical ID, Inline [Fixed] Pill + Full Location Readout & Subtitle */}
          <div className="px-1 space-y-1.5">
            <div className="flex items-center gap-1.5 text-xs text-stone-500 flex-wrap">
              <ReportCopyIdButton reportId={report.id} />
            </div>

            <h3 className="text-stone-950 font-black text-base sm:text-lg leading-snug break-words">
              {report.isLikelyFixed && <FixedStatusPill tone="surface" />}
              <span>{fullLocationReadout}</span>
            </h3>

            <div className="flex items-center gap-1.5 flex-wrap min-w-0 text-xs text-stone-500">
              <span className="font-medium" suppressHydrationWarning>
                Posted {formattedDate}
              </span>
              <span aria-hidden="true" className="text-stone-300">·</span>
              <span className="font-semibold text-stone-700">{categoryLabel}</span>
            </div>
          </div>

          <ReportPinMap coordinates={coordinates} />

          {/* Incident Report Narrative */}
          <div className="space-y-2 px-1 text-xs sm:text-[13px] text-stone-800 leading-relaxed">
            {distinctDescription && (
              <p className="text-stone-950 font-medium">{distinctDescription}</p>
            )}

            <p>
              Submitted by {report.anonymousAlias || 'a verified citizen'}{' '}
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

          {/* Resolution Status Card */}
          <div className="p-3.5 sm:p-4 bg-stone-50 rounded-xl border border-stone-200 shadow-2xs flex flex-wrap items-center justify-between gap-3">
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

            <div className="flex items-center gap-2 shrink-0 flex-wrap">
              {mediaItems.length > 1 && safeMediaIndex === 0 && (
                <Button
                  variant="positive"
                  size="md"
                  onClick={handleJumpToProof}
                  className="px-3.5 text-xs whitespace-nowrap"
                >
                  See proof
                </Button>
              )}

              {report.isLikelyFixed ? (
                <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-stone-700">
                  <CheckCircle2 className="w-3.5 h-3.5 text-positive-600 shrink-0" strokeWidth={2.2} />
                  <span>Likely fixed. Thank you!</span>
                </span>
              ) : (
                onOpenMarkFixed && (
                  <Button
                    variant="default"
                    size="md"
                    onClick={() => {
                      onClose();
                      onOpenMarkFixed();
                    }}
                    className="px-3.5 text-xs whitespace-nowrap"
                  >
                    Has it been fixed?
                  </Button>
                )
              )}
            </div>
          </div>

          <ReportActivityTimeline items={historyItems} />

          {!report.isLikelyFixed && <AgencyContactActions report={report} />}
        </div>

        {/* Modal Footer */}
        <div className="px-5 py-3 bg-stone-50 border-t border-stone-200 flex items-center justify-between gap-2 shrink-0">
          <span className="text-[11px] text-stone-500">
            Public Notice · {APP_NAME}
          </span>
          <div className="flex items-center gap-2.5 shrink-0">
            <Button
              variant={copied ? 'positive' : 'default'}
              size="md"
              onClick={handleShare}
              className="px-3.5 text-xs whitespace-nowrap"
              aria-label="Share report"
            >
              {copied ? (
                <>
                  <Check className="w-3.5 h-3.5 stroke-[2.5]" />
                  <span>Copied!</span>
                </>
              ) : (
                <>
                  <Share2 className="w-3.5 h-3.5" />
                  <span>Share</span>
                </>
              )}
            </Button>
            <Button
              variant="default"
              size="md"
              onClick={onClose}
              className="text-xs whitespace-nowrap"
            >
              Close
            </Button>
          </div>
        </div>
    </ModalShell>
  );
};
