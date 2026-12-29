'use client';

import React, { useState, useMemo, useEffect, useCallback, useSyncExternalStore } from 'react';
import dynamic from 'next/dynamic';
import { Header } from '@/components/Header';
import { FloatingDock, PrimaryNavTab } from '@/components/MobileTabBar';
import { ReportCard } from '@/components/ReportCard';
import { FilterBar } from '@/components/FilterBar';
import { LocateMeButton } from '@/components/LocateMeButton';
import { MapAttribution } from '@/components/map/MapAttribution';
import { ExploreEmptyState } from '@/components/ExploreEmptyState';
import { InstallAppBanner } from '@/components/InstallAppBanner';
import { FeedTipNote } from '@/components/FeedTipNote';
import { PullToRefreshIndicator } from '@/components/PullToRefreshIndicator';
import { AlertBanner } from '@/components/ModalPrimitives';
import { AsyncView } from '@/components/AsyncView';
import { ViewErrorBoundary } from '@/components/ViewErrorBoundary';

const NearMeConsentModal = dynamic(
  () => import('@/components/NearMeConsentModal').then((m) => m.NearMeConsentModal),
  { ssr: false }
);

// One loader for the composer chunk, shared by `next/dynamic` and the prefetch below so webpack
// resolves a single module (and therefore a single chunk) instead of one id per import form.
const loadUploadModal = () => import('@/components/UploadModal');

const UploadModal = dynamic(
  () => loadUploadModal().then((m) => m.UploadModal),
  { ssr: false }
);
// The two views the tab switch swaps between, loaded lazily but retryably: `AsyncView` owns the
// lazy so a retry is a real re-import, and `ViewErrorBoundary` keeps a failed view from taking the
// rest of the app down (see components/AsyncView.tsx).
const ActivityHubLoader = () =>
  import('@/components/ActivityHub').then((m) => ({ default: m.ActivityHub }));
const ExploreMapViewLoader = () =>
  import('@/components/ExploreMapView').then((m) => ({ default: m.ExploreMapView }));
const DropPinFilterModal = dynamic(
  () => import('@/components/DropPinFilterModal').then((m) => m.DropPinFilterModal),
  { ssr: false }
);
const AgencyLeaderboardModal = dynamic(
  () => import('@/components/AgencyLeaderboardModal').then((m) => m.AgencyLeaderboardModal),
  { ssr: false }
);
const FaqModal = dynamic(
  () => import('@/components/FaqModal').then((m) => m.FaqModal),
  { ssr: false }
);
const FromDevelopersModal = dynamic(
  () => import('@/components/FromDevelopersModal').then((m) => m.FromDevelopersModal),
  { ssr: false }
);
const AgencyInquiryModal = dynamic(
  () => import('@/components/AgencyInquiryModal').then((m) => m.AgencyInquiryModal),
  { ssr: false }
);
const TermsOfServiceModal = dynamic(
  () => import('@/components/TermsOfServiceModal').then((m) => m.TermsOfServiceModal),
  { ssr: false }
);
const PrivacyPolicyModal = dynamic(
  () => import('@/components/PrivacyPolicyModal').then((m) => m.PrivacyPolicyModal),
  { ssr: false }
);
const InstallAppModal = dynamic(
  () => import('@/components/InstallAppModal').then((m) => m.InstallAppModal),
  { ssr: false }
);
import { useExploreFilters } from '@/hooks/useExploreFilters';
import { usePullToRefresh } from '@/hooks/usePullToRefresh';
import { PULL_TO_REFRESH_SETTLE_TIMEOUT_MS } from '@/lib/constants';
import { isDeviceLocationAnchor } from '@/lib/nearMeAnchor';
import { withTimeoutOutcome } from '@/lib/asyncTimeout';
import { useFeedRefresh } from '@/hooks/useFeedRefresh';
import { useFilterPresets } from '@/hooks/useFilterPresets';
import { useHandleStateSync } from '@/hooks/useHandleStateSync';
import { useFeedTipNote } from '@/hooks/useFeedTipNote';
import { useInstallBanner } from '@/hooks/useInstallBanner';
import { useSystemStatus } from '@/hooks/useSystemStatus';
import type { VoteFixedPayload } from '@/hooks/useMarkFixedForm';
import {
  subscribeStorage,
  getReportsSnapshot,
  getReportsServerSnapshot,
  syncReportsFromServer,
  toggleUpvote,
  toggleSaveReport,
  voteReportFixed,
  addReport,
  getStoredActivityEvents,
  getStoredAuthoredReportIds,
} from '@/lib/storage';
import { initDeviceAuth } from '@/lib/deviceAuth';
import { pickNativePhoto } from '@/lib/photoPicker';
import { UrbanReport } from '@/lib/types';

export default function HomePage() {
  const reports = useSyncExternalStore(
    subscribeStorage,
    getReportsSnapshot,
    getReportsServerSnapshot
  );

  useEffect(() => {
    void initDeviceAuth().then(() => syncReportsFromServer());
  }, []);

  const [currentTab, setCurrentTab] = useState<PrimaryNavTab>('explore');
  const [viewMode, setViewMode] = useState<'list' | 'map'>('map');
  const [isUploadOpen, setIsUploadOpen] = useState(false);
  // The photo chosen through the native picker before the composer mounts (`lib/photoPicker.ts`).
  const [initialPhotoFile, setInitialPhotoFile] = useState<File | null>(null);
  const [isDropPinModalOpen, setIsDropPinModalOpen] = useState(false);
  const [isAgencyLeaderboardOpen, setIsAgencyLeaderboardOpen] = useState(false);
  const [isFaqOpen, setIsFaqOpen] = useState(false);
  const [isFromDevelopersOpen, setIsFromDevelopersOpen] = useState(false);
  const [isAgencyInquiryOpen, setIsAgencyInquiryOpen] = useState(false);
  const [isTermsOfServiceOpen, setIsTermsOfServiceOpen] = useState(false);
  const [isPrivacyPolicyOpen, setIsPrivacyPolicyOpen] = useState(false);
  // Bumped by a `ViewErrorBoundary` retry: the new key rebuilds the lazy view, which re-runs the
  // import that failed (React.lazy would otherwise rethrow the cached rejection forever).
  const [viewAttempt, setViewAttempt] = useState(0);
  // The explore map's basemap attribution, shown as the (i) under the dock's Locate me button.
  const [mapAttribution, setMapAttribution] = useState<string | null>(null);
  const handleRetryView = () => setViewAttempt((attempt) => attempt + 1);

  const systemStatus = useSystemStatus();
  const explore = useExploreFilters(reports);
  // The default map view fills the viewport (`ExploreMapView` is a `fixed inset-0` layer behind
  // the chrome). While it is on screen the flow content stops hit-testing so the map receives
  // drags/taps, while the header, filter bar and dock stay above it and interactive.
  const isMapView =
    currentTab === 'explore' &&
    viewMode === 'map' &&
    !explore.isNearMeAwaitingLocation &&
    explore.filteredItems.length > 0;
  const filterPresets = useFilterPresets();
  const installBanner = useInstallBanner();
  const feedTip = useFeedTipNote();
  // Mirrors this handle's presets/activity/bookmarks to the server so a restored handle
  // can carry them to another device (see lib/pseudonymHandle.ts).
  useHandleStateSync();
  // Re-reads the authoritative report snapshot on focus/resume: the local database is a
  // cache and the CDN feed can be minutes behind, so a long-lived tab or an installed app
  // would otherwise never show a report posted elsewhere.
  const feedRefresh = useFeedRefresh();
  const { refreshFeedNow } = feedRefresh;

  /**
   * Pull-to-refresh's work under the filters: one authoritative feed re-sync plus — on Near Me,
   * unless the filter is a hand-placed pin — a brand-new device fix (`maximumAge: 0`) in the same
   * document, never a page reload (which on iOS Safari would drop the geolocation grant). Both run
   * concurrently and are bounded by `PULL_TO_REFRESH_SETTLE_TIMEOUT_MS` so the indicator can never
   * hang; the outcome is named in the `[pull-refresh]` line instead of collapsed into a boolean.
   */
  const handlePullRefresh = useCallback(async (): Promise<boolean> => {
    const shouldRefreshLocation =
      explore.activePreset === 'near_me' &&
      (!explore.geoFilter || isDeviceLocationAnchor(explore.geoFilter));
    const locationPromise: Promise<
      Awaited<ReturnType<typeof explore.refreshNearMeLocation>> | { kind: 'skipped' }
    > = shouldRefreshLocation
      ? explore.refreshNearMeLocation()
      : Promise.resolve({ kind: 'skipped' } as const);
    const [feedOutcome, locationOutcome] = await Promise.all([
      withTimeoutOutcome(refreshFeedNow(), PULL_TO_REFRESH_SETTLE_TIMEOUT_MS),
      withTimeoutOutcome(locationPromise, PULL_TO_REFRESH_SETTLE_TIMEOUT_MS),
    ]);
    const feedResult = feedOutcome.kind === 'settled' ? 'ok' : feedOutcome.kind;
    const locationResult =
      locationOutcome.kind === 'settled' ? locationOutcome.value.kind : locationOutcome.kind;
    console.info(`[pull-refresh] feed=${feedResult} location=${locationResult}`);
    const feedOk = feedResult === 'ok';
    // A blocked browser or an opened consent sheet did its job; a lost fix did not.
    const locationOk =
      !shouldRefreshLocation ||
      (locationResult !== 'denied' &&
        locationResult !== 'unavailable' &&
        locationResult !== 'timeout' &&
        locationResult !== 'unsupported');
    return feedOk && locationOk;
  }, [explore, refreshFeedNow]);

  // The refresh gesture lives on the content UNDER the filters (`FilterBar` stays untouched), and
  // only in list view — the map surface owns touch there via Leaflet's cooperative gestures.
  const {
    hostRef: pullRefreshHostRef,
    phase: pullRefreshPhase,
    pullOffsetPx: pullRefreshOffsetPx,
  } = usePullToRefresh({
    enabled: currentTab === 'explore' && viewMode === 'list',
    onRefresh: handlePullRefresh,
  });

  const handleUpvote = (
    reportId: string,
    candidateUsername?: string,
    options?: { forceVerify?: boolean }
  ) => toggleUpvote(reportId, candidateUsername, options);

  const handleToggleSave = (reportId: string) => {
    toggleSaveReport(reportId);
  };

  const handleVoteFixed = async (params: VoteFixedPayload) => voteReportFixed(params);

  // Warm the composer chunk on idle: the picker-first flow mounts `UploadModal` only after a photo
  // comes back, so a cold chunk fetch there would sit between the selection and the sheet.
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const start = () => {
      void loadUploadModal();
    };
    if (typeof window.requestIdleCallback === 'function') {
      const handle = window.requestIdleCallback(start, { timeout: 2_000 });
      return () => window.cancelIdleCallback(handle);
    }
    const timer = window.setTimeout(start, 500);
    return () => window.clearTimeout(timer);
  }, []);

  /**
   * Picker-first entry for the composer (`lib/photoPicker.ts`): the OS sheet opens before any
   * modal exists, and the composer mounts only once a photo comes back. Read-only mode opens
   * the sheet directly so the paused notice stays reachable without a pointless pick.
   *
   * The modal chunk prefetch starts (never awaited) before the sheet opens, so the download
   * overlaps the time the citizen spends picking instead of following the selection. The
   * `input.click()` still runs synchronously inside the tap task.
   */
  const openReportComposer = async () => {
    void loadUploadModal();
    if (!systemStatus.canSubmit) {
      setIsUploadOpen(true);
      return;
    }
    const file = await pickNativePhoto();
    if (!file) return;
    setInitialPhotoFile(file);
    setIsUploadOpen(true);
  };

  /**
   * Direct-open entry for the dock's main "+" button: the composer mounts first and the citizen
   * picks from its own "Take Photo" / "Choose Photo" inputs, instead of the native picker opening
   * ahead of any sheet.
   */
  const openReportModal = () => {
    void loadUploadModal();
    setIsUploadOpen(true);
  };

  const closeReportComposer = () => {
    setIsUploadOpen(false);
    setInitialPhotoFile(null);
  };

  const handleAddReport = async (
    newReport: UrbanReport,
    candidateUsername?: string,
    moderationImageDataUrl?: string,
    moderationMeta?: {
      r2Key?: string;
      csamProbeToken?: string;
      photoClearanceToken?: string;
      draftDeleteToken?: string;
    }
  ) => {
    const result = await addReport(
      newReport,
      candidateUsername,
      moderationImageDataUrl,
      moderationMeta
    );
    if (result.ok) {
      setCurrentTab('explore');
      // Back to the default view: Near Me (its consent-gated location flow included).
      explore.handleSelectPreset('near_me');
    }
    return result;
  };

  const handleFilterByAgencyFromLeaderboard = (agencyId: string) => {
    explore.setSelectedAgency(agencyId);
    setCurrentTab('explore');
    if (explore.activePreset === 'saved') {
      explore.setActivePreset('all');
    }
  };

  const authoredReportIds = useMemo(() => {
    void reports;
    return typeof window !== 'undefined' ? getStoredAuthoredReportIds() : [];
  }, [reports]);

  const activityEvents = useMemo(() => {
    void reports;
    return typeof window !== 'undefined' ? getStoredActivityEvents() : [];
  }, [reports]);

  return (
    <div className="min-h-screen bg-stone-100 text-stone-950 flex flex-col pb-24 sm:pb-28">
      <Header
        currentTab={currentTab}
        setCurrentTab={setCurrentTab}
        onOpenAgencyLeaderboard={() => setIsAgencyLeaderboardOpen(true)}
        onOpenFaq={() => setIsFaqOpen(true)}
        onOpenFromDevelopers={() => setIsFromDevelopersOpen(true)}
        onOpenAgencyInquiry={() => setIsAgencyInquiryOpen(true)}
        onOpenTermsOfService={() => setIsTermsOfServiceOpen(true)}
        onOpenPrivacyPolicy={() => setIsPrivacyPolicyOpen(true)}
        onOpenInstallGuide={
          installBanner.shouldShowInstallIcon ? installBanner.openModal : undefined
        }
      />

      <main
        className={`max-w-5xl w-full mx-auto px-0 sm:px-6 py-4 sm:py-6 flex-1 ${
          isMapView ? 'relative z-10 pointer-events-none' : ''
        }`}
      >
        <div
          className={`max-w-2xl mx-auto w-full px-3 sm:px-0 ${
            isMapView ? 'relative z-30 pointer-events-auto' : ''
          }`}
        >
          <InstallAppBanner
            isVisible={installBanner.shouldShowBanner}
            os={installBanner.detectedPlatform.os}
            canTriggerNativePrompt={installBanner.canTriggerNativePrompt}
            onTriggerNativeInstall={installBanner.triggerNativeInstall}
            onOpenInstructions={installBanner.openModal}
            onDismiss={installBanner.dismissForSession}
            onSuppressPermanently={installBanner.suppressPermanently}
          />
        </div>
        {currentTab === 'explore' ? (
          <div
            className={`max-w-2xl mx-auto w-full space-y-3 sm:space-y-4 ${
              isMapView ? 'relative z-20 pointer-events-auto' : ''
            }`}
          >
            {!systemStatus.canSubmit && (
              <div className="px-3 sm:px-0">
                <AlertBanner
                  message={
                    systemStatus.reason ||
                    'Read-only mode active: new submissions and fixes are paused while traffic cools down. Public map browsing, upvotes, and agency hotlines remain online.'
                  }
                />
              </div>
            )}

            <div className="px-3 sm:px-0">
              <FilterBar
                activePreset={explore.activePreset}
                onSelectPreset={explore.handleSelectPreset}
                geoFilter={explore.geoFilter}
                onClearGeoFilter={explore.handleClearGeoFilter}
                onOpenPinModal={() => setIsDropPinModalOpen(true)}
                savedCount={explore.savedCount}
                searchQuery={explore.searchQuery}
                setSearchQuery={explore.setSearchQuery}
                selectedRegion={explore.selectedRegion}
                onSelectRegion={explore.handleSelectRegion}
                selectedProvince={explore.selectedProvince}
                onSelectProvince={explore.handleSelectProvince}
                selectedCity={explore.selectedCity}
                onSelectCity={explore.handleSelectCity}
                selectedBarangay={explore.selectedBarangay}
                onSelectBarangay={explore.handleSelectBarangay}
                selectedCategory={explore.selectedCategory}
                setSelectedCategory={explore.handleSelectCategory}
                selectedAgency={explore.selectedAgency}
                setSelectedAgency={explore.setSelectedAgency}
                statusFilter={explore.statusFilter}
                setStatusFilter={explore.setStatusFilter}
                datePreset={explore.datePreset}
                setDatePreset={explore.handleSetDatePreset}
                customDateFrom={explore.customDateFrom}
                setCustomDateFrom={explore.setCustomDateFrom}
                customDateTo={explore.customDateTo}
                setCustomDateTo={explore.setCustomDateTo}
                sortMode={explore.sortMode}
                setSortMode={explore.setSortMode}
                onClearAllFilters={explore.handleClearAllFilters}
                totalFilteredCount={explore.filteredItems.length}
                viewMode={viewMode}
                onChangeViewMode={setViewMode}
                currentFilters={explore.currentFilters}
                savedPresets={filterPresets.presets}
                onApplyPreset={(preset) => explore.applyFilterPreset(preset.filters)}
                onSavePreset={(label) =>
                  filterPresets.savePreset(explore.currentFilters, label)
                }
                onDeletePreset={filterPresets.removePreset}
              />
            </div>

            {/* The pull-to-refresh host: everything UNDER the filters, so FilterBar touches never
                arm the gesture. In list view it re-syncs the feed and, on Near Me, requests a fresh
                device fix without a reload (`hooks/usePullToRefresh.ts`). */}
            <div ref={pullRefreshHostRef} className="space-y-3 sm:space-y-4">
              <PullToRefreshIndicator
                phase={pullRefreshPhase}
                pullOffsetPx={pullRefreshOffsetPx}
              />

              <FeedTipNote
                isVisible={feedTip.shouldShowNote}
                onDismiss={feedTip.dismissNote}
                variant={isMapView ? 'card' : 'note'}
              />

              <ViewErrorBoundary
                key={`explore-${viewAttempt}`}
                label="explore"
                attempt={viewAttempt}
                onRetry={handleRetryView}
              >
                {!explore.isNearMeAwaitingLocation && explore.filteredItems.length > 0 ? (
                  viewMode === 'map' ? (
                    <AsyncView
                      load={ExploreMapViewLoader}
                      componentProps={{
                        items: explore.filteredItems,
                        geoFilter: explore.geoFilter,
                        onSelectAgency: (agencyId: string) => {
                          explore.setSelectedAgency(agencyId);
                          setViewMode('list');
                        },
                        onAttributionChange: setMapAttribution,
                      }}
                    />
                  ) : (
                    <div className="space-y-2.5 sm:space-y-4">
                      {explore.filteredItems.map(({ report, distanceKm }, index) => (
                        <ReportCard
                          key={report.id}
                          report={report}
                          rankIndex={index}
                          onUpvote={handleUpvote}
                          onVoteFixed={handleVoteFixed}
                          onToggleSave={handleToggleSave}
                          distanceKm={distanceKm}
                          onSelectAgency={(agencyId) => explore.setSelectedAgency(agencyId)}
                        />
                      ))}
                    </div>
                  )
                ) : (
                  <ExploreEmptyState
                    isNearMeAwaitingLocation={explore.isNearMeAwaitingLocation}
                    nearMeStatus={explore.nearMeStatus}
                    activePreset={explore.activePreset}
                    savedCount={explore.savedCount}
                    geoFilter={explore.geoFilter}
                    totalReportsCount={reports.length}
                    onRequestNearMeLocation={explore.requestNearMeLocation}
                    onOpenDropPinModal={() => setIsDropPinModalOpen(true)}
                    onSelectPreset={explore.handleSelectPreset}
                    onClearAllFilters={explore.handleClearAllFilters}
                    onOpenUploadModal={() => void openReportComposer()}
                  />
                )}
              </ViewErrorBoundary>
            </div>
          </div>
        ) : (
          <ViewErrorBoundary
            key={`activity-${viewAttempt}`}
            label="activity"
            attempt={viewAttempt}
            onRetry={handleRetryView}
          >
            <AsyncView
              load={ActivityHubLoader}
              componentProps={{
                reports,
                authoredReportIds,
                activityEvents,
                onExploreAll: () => {
                  setCurrentTab('explore');
                  explore.handleSelectPreset('all');
                },
                onOpenReportModal: () => void openReportComposer(),
                onUpvote: handleUpvote,
                onToggleSave: handleToggleSave,
                onVoteFixed: handleVoteFixed,
              }}
            />
          </ViewErrorBoundary>
        )}
      </main>

      <FloatingDock
        currentTab={currentTab}
        setCurrentTab={setCurrentTab}
        onOpenReportModal={openReportModal}
        isReadOnly={!systemStatus.canSubmit}
        overlay={
          <div className="flex flex-col items-end gap-1.5">
            <LocateMeButton
              nearMeStatus={explore.nearMeStatus}
              onLocateMe={explore.refreshNearMeLocation}
              geoFilter={explore.geoFilter}
            />
            {mapAttribution && (
              <MapAttribution attribution={mapAttribution} position="inline" size="md" />
            )}
          </div>
        }
      />

      {explore.isNearMeConsentOpen && (
        <NearMeConsentModal
          isOpen={explore.isNearMeConsentOpen}
          onConfirm={explore.handleConfirmNearMeConsent}
          onCancel={explore.handleCancelNearMeConsent}
        />
      )}

      {isDropPinModalOpen && (
        <DropPinFilterModal
          isOpen={isDropPinModalOpen}
          initialCoordinates={
            explore.geoFilter
              ? { lat: explore.geoFilter.lat, lng: explore.geoFilter.lng }
              : explore.lastGeoCenter
          }
          onConfirm={(nextGeo) => {
            setIsDropPinModalOpen(false);
            explore.applyGeoFilter(nextGeo);
          }}
          onClose={() => setIsDropPinModalOpen(false)}
        />
      )}

      {isAgencyLeaderboardOpen && (
        <AgencyLeaderboardModal
          isOpen={isAgencyLeaderboardOpen}
          onClose={() => setIsAgencyLeaderboardOpen(false)}
          aggregates={explore.blameAggregates}
          onFilterByAgency={handleFilterByAgencyFromLeaderboard}
        />
      )}

      {isFaqOpen && (
        <FaqModal
          isOpen={isFaqOpen}
          onClose={() => setIsFaqOpen(false)}
        />
      )}

      {isFromDevelopersOpen && (
        <FromDevelopersModal
          isOpen={isFromDevelopersOpen}
          onClose={() => setIsFromDevelopersOpen(false)}
        />
      )}

      {isAgencyInquiryOpen && (
        <AgencyInquiryModal
          isOpen={isAgencyInquiryOpen}
          onClose={() => setIsAgencyInquiryOpen(false)}
        />
      )}

      {isTermsOfServiceOpen && (
        <TermsOfServiceModal
          isOpen={isTermsOfServiceOpen}
          onClose={() => setIsTermsOfServiceOpen(false)}
        />
      )}

      {isPrivacyPolicyOpen && (
        <PrivacyPolicyModal
          isOpen={isPrivacyPolicyOpen}
          onClose={() => setIsPrivacyPolicyOpen(false)}
        />
      )}

      {installBanner.isModalOpen && (
        <InstallAppModal
          isOpen={installBanner.isModalOpen}
          onClose={installBanner.closeModal}
          detectedPlatform={installBanner.detectedPlatform}
          canTriggerNativePrompt={installBanner.canTriggerNativePrompt}
          onTriggerNativeInstall={installBanner.triggerNativeInstall}
          onSuppressPermanently={installBanner.suppressPermanently}
        />
      )}

      {isUploadOpen && (
        <UploadModal
          isOpen={isUploadOpen}
          onClose={closeReportComposer}
          onSubmitReport={handleAddReport}
          existingReports={reports}
          initialPhotoFile={initialPhotoFile}
          onUpvoteExistingReport={async (id, candidateUsername) => {
            const result = await handleUpvote(id, candidateUsername, { forceVerify: true });
            if (result.ok) {
              setCurrentTab('explore');
            }
            return result;
          }}
        />
      )}
    </div>
  );
}
