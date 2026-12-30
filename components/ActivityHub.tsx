'use client';

import React, { useMemo, useState } from 'react';
import dynamic from 'next/dynamic';
import {
  Bookmark,
  ClipboardList,
  Compass,
  Eye,
  KeyRound,
  Plus,
  ChevronDown,
  ChevronRight,
  RotateCcw,
  UserCheck,
} from 'lucide-react';
import { ActivityEventRecord, UrbanReport } from '@/lib/types';
import { useDeviceIdentity } from '@/lib/useDeviceIdentity';
import { acknowledgeRecoveryBackup } from '@/lib/deviceAuth';
import {
  activityTitleIncludesLocation,
  buildActivityTimelineEntries,
  formatActivityTimestamp,
  getActivityActionPhrase,
} from '@/lib/activityFormat';
import { ReportCard } from './ReportCard';
import { EmptyStateCard } from './EmptyStateCard';
import { Button } from './Button';
import { SurfaceCard } from './SurfaceCard';
import { resolveFixedVote } from '@/lib/reportVoting';

const ReportDetailsModal = dynamic(
  () => import('./ReportDetailsModal').then((m) => m.ReportDetailsModal),
  { ssr: false }
);
const MarkFixedModal = dynamic(
  () => import('./MarkFixedModal').then((m) => m.MarkFixedModal),
  { ssr: false }
);
const RecoveryPhraseBackupModal = dynamic(
  () => import('./RecoveryPhraseBackupModal').then((m) => m.RecoveryPhraseBackupModal),
  { ssr: false }
);
const RestoreRecoveryPhraseModal = dynamic(
  () => import('./RestoreRecoveryPhraseModal').then((m) => m.RestoreRecoveryPhraseModal),
  { ssr: false }
);

type ActivityFilter = 'all' | 'submitted' | 'saved' | 'updates';

interface ActivityHubProps {
  reports: UrbanReport[];
  authoredReportIds: string[];
  activityEvents: ActivityEventRecord[];
  onExploreAll: () => void;
  onOpenReportModal: () => void;
  onUpvote: (
    id: string,
    candidateUsername?: string
  ) => Promise<{
    ok: boolean;
    error?: string;
    field?: import('@/lib/moderation/types').ModerationField;
    code?: import('@/lib/moderation/types').ModerationErrorCode;
    terminal?: boolean;
  }> | void;
  onToggleSave: (id: string) => void;
  onVoteFixed: (
    params: import('@/hooks/useMarkFixedForm').VoteFixedPayload
  ) =>
    | Promise<import('@/hooks/useMarkFixedForm').VoteFixedResult>
    | import('@/hooks/useMarkFixedForm').VoteFixedResult;
}

export const ActivityHub: React.FC<ActivityHubProps> = ({
  reports,
  authoredReportIds,
  activityEvents,
  onExploreAll,
  onOpenReportModal,
  onUpvote,
  onToggleSave,
  onVoteFixed,
}) => {
  const { username, recoveryPhrase } = useDeviceIdentity();
  const [activeFilter, setActiveFilter] = useState<ActivityFilter>('all');
  const [selectedReport, setSelectedReport] = useState<UrbanReport | null>(null);
  const [markFixedReport, setMarkFixedReport] = useState<UrbanReport | null>(null);
  const [isBackupOpen, setIsBackupOpen] = useState(false);
  const [isRestoreOpen, setIsRestoreOpen] = useState(false);

  const normalizedDeviceAlias = username ? username.trim().toLowerCase() : '';

  const timelineEntries = useMemo(
    () =>
      buildActivityTimelineEntries({
        reports,
        authoredReportIds,
        activityEvents,
        normalizedDeviceAlias,
      }),
    [reports, authoredReportIds, activityEvents, normalizedDeviceAlias]
  );

  const counts = useMemo(() => {
    const submittedCount = timelineEntries.filter((e) => e.action === 'reported').length;
    const updatesCount = timelineEntries.filter(
      (e) => e.action === 'verified' || e.action === 'fixed'
    ).length;
    const savedCount = reports.filter((r) => Boolean(r.userSaved)).length;
    return {
      all: timelineEntries.length,
      submitted: submittedCount,
      updates: updatesCount,
      saved: savedCount,
    };
  }, [timelineEntries, reports]);

  const savedReports = useMemo(() => {
    const savedOrder = new Map<string, number>();
    for (const entry of timelineEntries) {
      if (entry.action === 'saved' && !savedOrder.has(entry.reportId)) {
        savedOrder.set(entry.reportId, new Date(entry.occurredAt).getTime());
      }
    }

    return reports
      .filter((r) => Boolean(r.userSaved))
      .sort((a, b) => {
        const tsA = savedOrder.get(a.id) ?? new Date(a.updatedAt || a.createdAt).getTime();
        const tsB = savedOrder.get(b.id) ?? new Date(b.updatedAt || b.createdAt).getTime();
        return tsB - tsA;
      });
  }, [reports, timelineEntries]);

  const filteredEvents = useMemo(() => {
    if (activeFilter === 'submitted') {
      return timelineEntries.filter((e) => e.action === 'reported');
    }
    if (activeFilter === 'updates') {
      return timelineEntries.filter(
        (e) => e.action === 'verified' || e.action === 'fixed'
      );
    }
    return timelineEntries;
  }, [activeFilter, timelineEntries]);

  // Both sheets open from state that can lag the store: resolve the live record first so the
  // author's single-use "Fixed" vote is honoured even if the report updates while we render.
  const liveSelectedReport = selectedReport
    ? reports.find((r) => r.id === selectedReport.id) || selectedReport
    : null;
  const liveMarkFixedReport = markFixedReport
    ? reports.find((r) => r.id === markFixedReport.id) || markFixedReport
    : null;

  return (
    <div className="max-w-2xl mx-auto w-full space-y-3 sm:space-y-4">
      {/* Minimal Header: Sole Section Title + Styled Activity Select */}
      <div className="px-4 sm:px-0 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div className="space-y-1.5">
          <h1 className="text-xl sm:text-2xl font-black text-stone-950 tracking-tight">
            Your Activity
          </h1>
          {recoveryPhrase ? (
            <p className="text-[11px] text-stone-500 leading-relaxed">
              Your recovery phrase is{' '}
              <span className="font-bold text-stone-700 break-words">{recoveryPhrase}</span>. Keep
              it — it restores this identity, your saved views and your activity on another device.
            </p>
          ) : (
            username && (
              <p className="text-[11px] text-stone-500 leading-relaxed">
                Your handle is <span className="font-bold text-stone-700">{username}</span>. Keep
                it — it restores this identity, your saved views and your activity on another
                device.
              </p>
            )
          )}
          <div className="flex flex-wrap items-center gap-2">
            {recoveryPhrase && (
              <Button
                variant="default"
                size="sm"
                onClick={() => setIsBackupOpen(true)}
                className="text-[11px] whitespace-nowrap"
              >
                <KeyRound className="w-3.5 h-3.5" />
                <span>Back up phrase</span>
              </Button>
            )}
            <Button
              variant="default"
              size="sm"
              onClick={() => setIsRestoreOpen(true)}
              className="text-[11px] whitespace-nowrap"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Restore identity</span>
            </Button>
          </div>
        </div>

        <div className="relative w-full sm:w-56 min-w-0">
          {activeFilter === 'submitted' ? (
            <UserCheck
              aria-hidden="true"
              className="w-4 h-4 text-yellow-600 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
            />
          ) : activeFilter === 'saved' ? (
            <Bookmark
              aria-hidden="true"
              className="w-4 h-4 text-yellow-600 fill-yellow-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
            />
          ) : activeFilter === 'updates' ? (
            <Eye
              aria-hidden="true"
              className="w-4 h-4 text-yellow-600 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
            />
          ) : (
            <ClipboardList
              aria-hidden="true"
              className="w-4 h-4 text-stone-500 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
            />
          )}

          <select
            aria-label="Filter your activity"
            value={activeFilter}
            onChange={(e) => setActiveFilter(e.target.value as ActivityFilter)}
            className="w-full h-11 pl-10 pr-9 text-xs font-bold bg-stone-50 border border-stone-200 rounded-xl text-stone-950 focus:outline-none focus:border-yellow-400 transition-colors appearance-none cursor-pointer truncate shadow-2xs"
          >
            <option value="all">All Activity ({counts.all})</option>
            <option value="submitted">My Reports ({counts.submitted})</option>
            <option value="saved">Saved ({counts.saved})</option>
            <option value="updates">Updates ({counts.updates})</option>
          </select>

          <ChevronDown
            aria-hidden="true"
            className="w-4 h-4 text-stone-500 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none"
          />
        </div>
      </div>

      {/* Inline Full Report Cards for Saved, or Two-Line Event Log for Activity/Reports/Updates */}
      {activeFilter === 'saved' ? (
        savedReports.length > 0 ? (
          <div className="space-y-2.5 sm:space-y-4">
            {savedReports.map((report, index) => (
              <ReportCard
                key={report.id}
                report={report}
                rankIndex={index}
                onUpvote={onUpvote}
                onVoteFixed={onVoteFixed}
                onToggleSave={onToggleSave}
              />
            ))}
          </div>
        ) : (
          <EmptyStateCard
            icon={<Bookmark className="w-9 h-9 text-stone-400 mx-auto" />}
            title="No saved reports yet"
            description="Tap the bookmark icon in the upper-right corner of any report card to keep track of its progress."
            action={
              <Button
                variant="default"
                size="md"
                onClick={onExploreAll}
                className="text-xs whitespace-nowrap"
              >
                <Compass className="w-3.5 h-3.5" />
                <span>Explore Feed</span>
              </Button>
            }
          />
        )
      ) : filteredEvents.length > 0 ? (
        <SurfaceCard className="divide-y divide-stone-200/80">
          {filteredEvents.map((entry) => (
            <Button
              key={entry.id}
              variant="ghost"
              size="inline"
              onClick={() => setSelectedReport(entry.report)}
              className="w-full min-h-[60px] text-left px-4 py-3.5 sm:px-5 sm:py-4 rounded-none justify-between gap-3 font-normal"
            >
              <div className="min-w-0 flex-1 space-y-1">
                <p className="text-xs sm:text-sm text-stone-900 leading-snug line-clamp-2">
                  You {getActivityActionPhrase(entry.action)} on{' '}
                  <span className="text-stone-400 font-semibold tabular-nums tracking-wide mr-1">
                    #{entry.reportId}
                  </span>
                  <strong className="font-bold text-stone-950">{entry.title}</strong>
                  {!activityTitleIncludesLocation(entry.title, entry.location) && entry.location
                    ? ` at ${entry.location}`
                    : ''}
                </p>
                <p
                  className="text-xs text-stone-500 tabular-nums"
                  suppressHydrationWarning
                >
                  {formatActivityTimestamp(entry.occurredAt)}
                </p>
              </div>

              <ChevronRight className="w-4 h-4 text-stone-400 shrink-0" />
            </Button>
          ))}
        </SurfaceCard>
      ) : (
        <EmptyStateCard
          icon={<ClipboardList className="w-9 h-9 text-stone-400 mx-auto" />}
          title={
            activeFilter === 'submitted'
              ? 'No submitted reports from this device yet'
              : activeFilter === 'updates'
              ? 'No community confirmations yet'
              : 'No personal activity yet'
          }
          description="File a neighborhood issue with +, bookmark reports to follow, or verify issues you have seen in person."
          action={
            <div className="flex items-center justify-center gap-2.5 pt-1">
              <Button
                variant="default"
                size="md"
                onClick={onExploreAll}
                className="text-xs whitespace-nowrap"
              >
                <Compass className="w-3.5 h-3.5" />
                <span>Explore Feed</span>
              </Button>
              <Button
                variant="default"
                size="md"
                onClick={onOpenReportModal}
                className="text-xs whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5 stroke-[2.5]" />
                <span>Report Issue</span>
              </Button>
            </div>
          }
        />
      )}

      {liveSelectedReport && (
        <ReportDetailsModal
          isOpen={Boolean(liveSelectedReport)}
          onClose={() => setSelectedReport(null)}
          report={liveSelectedReport}
          activityEvents={activityEvents}
          onOpenMarkFixed={
            resolveFixedVote(liveSelectedReport).allowed
              ? () => setMarkFixedReport(liveSelectedReport)
              : undefined
          }
        />
      )}

      {liveMarkFixedReport && resolveFixedVote(liveMarkFixedReport).allowed && (
        <MarkFixedModal
          isOpen={Boolean(liveMarkFixedReport)}
          onClose={() => setMarkFixedReport(null)}
          report={liveMarkFixedReport}
          onVoteFixed={onVoteFixed}
        />
      )}

      {isBackupOpen && recoveryPhrase && (
        <RecoveryPhraseBackupModal
          isOpen
          phrase={recoveryPhrase}
          onDismiss={() => {
            setIsBackupOpen(false);
            void acknowledgeRecoveryBackup().catch(() => {
              // Storage failure: the sheet is closed for this session; the phrase stays visible here.
            });
          }}
        />
      )}

      {isRestoreOpen && (
        <RestoreRecoveryPhraseModal
          isOpen
          onClose={() => setIsRestoreOpen(false)}
        />
      )}
    </div>
  );
};
