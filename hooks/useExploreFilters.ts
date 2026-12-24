'use client';

import { useState, useMemo, useCallback, useEffect, useRef } from 'react';
import { calculateBlameAggregates } from '@/lib/storage';
import {
  DateRangePreset,
  ExplorePreset,
  NormalizedGeoFilter,
  SortMode,
  StatusFilter,
  UrbanReport,
} from '@/lib/types';
import {
  cityNameMatchKey,
  findCatalogCityByName,
  getLoadedPsgcCatalog,
  normalizePlaceName,
  provinceNameFromKey,
  type PsgcCatalog,
  type PsgcCatalogCity,
} from '@/lib/geo/psgcCatalog';
import {
  NEAR_ME_POSITION_MAX_AGE_MS,
  NEAR_ME_POSITION_TIMEOUT_MS,
  NEAR_ME_RADIUS_KM,
} from '@/lib/constants';
import {
  getCoordinatesForReport,
  getDistanceKm,
  getGeolocationPermissionState,
  requestDevicePosition,
  watchGeolocationPermission,
  type DevicePositionOutcome,
} from '@/lib/photoMetadata';
import {
  hasLocationConsent,
  hydrateLocationConsent,
  recordLocationConsent,
} from '@/lib/locationConsent';
import {
  LAST_KNOWN_LOCATION_LABEL,
  readLastKnownLocation,
  saveLastKnownLocation,
} from '@/lib/lastKnownLocation';
import { decideNearMeStartup } from '@/lib/nearMeStartup';
import { formatReportIdForSearch } from '@/lib/reportId';
import { reconcileAgencyForCategory } from '@/lib/agencies';
import { useAreaBoundaryMatcher } from '@/hooks/useAreaBoundaryMatcher';
import type { FilterPresetFilters } from '@/lib/filterPresets';

/**
 * `loading` is the tri-state's third value: the cold-start consent decision (permission query +
 * consent hydration) is still pending, so the surface must neither show the explanation sheet nor
 * claim the location is needed. Only the decision itself may leave `loading`.
 */
export type NearMeStatus =
  | 'loading'
  | 'idle'
  | 'prompting'
  | 'locating'
  | 'blocked'
  | 'denied'
  | 'ready';

/**
 * The answer a gesture-driven fresh fix (`refreshNearMeLocation`) gives its caller: every
 * `requestDevicePosition` outcome, plus the three states that end before a fix is attempted
 * (`blocked` browser, explanation `sheet` opened, or `busy` while another fix is in flight).
 */
export type NearMeRefreshOutcome =
  | DevicePositionOutcome
  | { kind: 'blocked' }
  | { kind: 'sheet' }
  | { kind: 'busy' };

/** The feed opens on Near Me; other presets are explicit opt-ins. */
const DEFAULT_EXPLORE_PRESET: ExplorePreset = 'near_me';

/**
 * One ledger line per cold start: the permission state, the consent record, whether the
 * explanation sheet opened, and the status the feed ended on. It is the only way to tell a lost
 * consent record from a browser that is blocking location on a citizen's device.
 */
function logNearMeStartup(params: {
  permission: string;
  consent: 'yes' | 'no' | 'unknown';
  sheetOpened: boolean;
  status: NearMeStatus;
  healedConsent?: boolean;
  cached?: boolean;
}): void {
  const parts = [
    `permission=${params.permission}`,
    `consent=${params.consent}`,
    ...(params.healedConsent ? ['healed=yes'] : []),
    ...(params.cached ? ['cached=yes'] : []),
    `sheet=${params.sheetOpened ? 'yes' : 'no'}`,
    `status=${params.status}`,
  ];
  console.info(`[near-me] ${parts.join(' ')}`);
}

/**
 * The catalog entry a report belongs to, resolving by PSGC city code first and by name for
 * legacy/demo reports that never stored a code. `null` before the filter catalog has loaded.
 */
function resolveReportCity(
  report: UrbanReport,
  catalog: PsgcCatalog | null
): PsgcCatalogCity | undefined {
  if (!catalog) return undefined;
  if (report.location.cityCode) {
    const byCode = catalog.cityByCode[report.location.cityCode];
    if (byCode) return byCode;
  }
  return findCatalogCityByName(catalog, report.location.city);
}

export function useExploreFilters(reports: UrbanReport[]) {
  const [isNearMeConsentOpen, setIsNearMeConsentOpen] = useState(false);

  const [activePreset, setActivePreset] = useState<ExplorePreset>(DEFAULT_EXPLORE_PRESET);
  const [geoFilter, setGeoFilter] = useState<NormalizedGeoFilter | null>(null);
  const [nearMeStatus, setNearMeStatus] = useState<NearMeStatus>('loading');
  const [lastGeoCenter, setLastGeoCenter] = useState<{ lat: number; lng: number } | null>(null);
  // One in-flight device fix at a time: a second tap or pull must not stack geolocation requests,
  // and the permission watcher must not answer our own request's prompt with a second one. The
  // other two refs let those effect-scoped listeners read the latest state without re-subscribing.
  const nearMeRequestRef = useRef(false);
  const nearMeStatusRef = useRef<NearMeStatus>('loading');
  const isNearMeConsentOpenRef = useRef(false);
  useEffect(() => {
    nearMeStatusRef.current = nearMeStatus;
  }, [nearMeStatus]);
  useEffect(() => {
    isNearMeConsentOpenRef.current = isNearMeConsentOpen;
  }, [isNearMeConsentOpen]);

  const [searchQuery, setSearchQuery] = useState('');
  const [selectedRegion, setSelectedRegion] = useState('all');
  const [selectedProvince, setSelectedProvince] = useState('all');
  const [selectedCity, setSelectedCity] = useState('all');
  const [selectedBarangay, setSelectedBarangay] = useState('all');
  const [selectedCategory, setSelectedCategory] = useState('all');
  const [selectedAgency, setSelectedAgency] = useState('all');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [datePreset, setDatePreset] = useState<DateRangePreset>('all');
  const [dateReferenceNowMs, setDateReferenceNowMs] = useState<number>(0);
  const [customDateFrom, setCustomDateFrom] = useState('');
  const [customDateTo, setCustomDateTo] = useState('');
  // Reverse chronological is the default feed order; other sorts are explicit opt-ins.
  const [sortMode, setSortMode] = useState<SortMode>('recent');

  // Area filters decide membership from the report's stored coordinates against the PSGC
  // boundary polygons (never the stored readout string) once this matcher has loaded; `null`
  // (no area filter, still loading, or a boundary asset missing) keeps the stored-readout
  // fallback in `filteredItems`.
  const areaBoundaryMatcher = useAreaBoundaryMatcher({
    selectedRegion,
    selectedProvince,
    selectedCity,
    selectedBarangay,
  });

  const handleSetDatePreset = useCallback((nextPreset: DateRangePreset) => {
    setDateReferenceNowMs(Date.now());
    setDatePreset(nextPreset);
  }, []);

  const clearAdministrativeGeography = useCallback(() => {
    setSelectedRegion('all');
    setSelectedProvince('all');
    setSelectedCity('all');
    setSelectedBarangay('all');
  }, []);

  const applyGeoFilter = useCallback(
    (nextGeo: NormalizedGeoFilter) => {
      setLastGeoCenter({ lat: nextGeo.lat, lng: nextGeo.lng });
      clearAdministrativeGeography();
      setGeoFilter(nextGeo);
      setNearMeStatus('ready');
      setActivePreset('near_me');
      // Near Me opens nearest-to-furthest while the order is still the feed default.
      setSortMode((prev) => (prev === 'recent' ? 'nearest' : prev));
    },
    [clearAdministrativeGeography]
  );

  const clearGeoAndSwitchFromNearMe = useCallback(() => {
    setGeoFilter(null);
    setNearMeStatus('idle');
    setActivePreset((prev) => (prev === 'near_me' ? 'all' : prev));
    setSortMode((prev) => (prev === 'nearest' ? 'recent' : prev));
  }, []);

  const handleSelectRegion = useCallback(
    (newRegion: string) => {
      setSelectedRegion(newRegion);
      setSelectedProvince('all');
      setSelectedCity('all');
      setSelectedBarangay('all');
      if (newRegion !== 'all') {
        clearGeoAndSwitchFromNearMe();
      }
    },
    [clearGeoAndSwitchFromNearMe]
  );

  const handleSelectProvince = useCallback(
    (newProvince: string) => {
      setSelectedProvince(newProvince);
      setSelectedCity('all');
      setSelectedBarangay('all');
      if (newProvince !== 'all') {
        clearGeoAndSwitchFromNearMe();
      }
    },
    [clearGeoAndSwitchFromNearMe]
  );

  const handleSelectCity = useCallback(
    (newCity: string) => {
      setSelectedCity(newCity);
      setSelectedBarangay('all');
      if (newCity !== 'all') {
        clearGeoAndSwitchFromNearMe();
      }
    },
    [clearGeoAndSwitchFromNearMe]
  );

  const handleSelectBarangay = useCallback(
    (newBarangay: string) => {
      setSelectedBarangay(newBarangay);
      if (newBarangay !== 'all') {
        clearGeoAndSwitchFromNearMe();
      }
    },
    [clearGeoAndSwitchFromNearMe]
  );

  // Cascade Category → Concerned Agency: the agency select stays disabled until a category is
  // chosen, and an agency not concerned with the chosen category is reset to `'all'`. Clearing
  // the category also clears a stale agency filter, since the control is disabled without one.
  const handleSelectCategory = useCallback((newCategory: string) => {
    setSelectedCategory(newCategory);
    setSelectedAgency((prev) =>
      newCategory === 'all' ? 'all' : reconcileAgencyForCategory(newCategory, prev)
    );
  }, []);

  // The agency picker's single write path: a pick that contradicts the active category (a stale
  // map tap or a legacy row) is rejected to `'all'` instead of hiding every report.
  const handleSelectAgency = useCallback(
    (newAgency: string) => {
      setSelectedAgency(reconcileAgencyForCategory(selectedCategory, newAgency));
    },
    [selectedCategory]
  );

  /**
   * The one place Near Me asks the browser for a device fix. It goes through the shared seam
   * (`requestDevicePosition`, `lib/photoMetadata.ts`) with the feed's cheaper options, saves the
   * fix for the next cold start, and names the failure kind (`denied` / `unavailable` / `timeout`)
   * on the `[near-me]` line instead of collapsing every rejection into one state. `fresh` asks for
   * a brand-new position (`maximumAge: 0`) for the pull-to-refresh gesture, in the same document —
   * never a reload, which on iOS Safari would drop the geolocation grant. One request at a time.
   */
  const runNativeGeolocation = useCallback(
    async (
      options: { fresh?: boolean; failureStatus?: NearMeStatus } = {}
    ): Promise<DevicePositionOutcome | { kind: 'busy' }> => {
      if (nearMeRequestRef.current) return { kind: 'busy' };
      nearMeRequestRef.current = true;
      setNearMeStatus('locating');
      try {
        const outcome = await requestDevicePosition({
          enableHighAccuracy: false,
          timeoutMs: NEAR_ME_POSITION_TIMEOUT_MS,
          maxAgeMs: NEAR_ME_POSITION_MAX_AGE_MS,
          fresh: options.fresh,
        });
        if (outcome.kind === 'fix') {
          const { lat, lng, accuracyMeters } = outcome.fix;
          // One clock read for both the cache and the geo filter, so the freshness chip and the
          // stored `savedAt` can never disagree. Consent is live whenever this fix runs (the flow
          // records it first), so the cache stays consent-tied; a consent record that goes stale
          // hides it again (`readLastKnownLocation`).
          const capturedAt = Date.now();
          saveLastKnownLocation({ lat, lng, capturedAt, accuracyMeters });
          applyGeoFilter({
            lat,
            lng,
            radiusKm: NEAR_ME_RADIUS_KM,
            source: 'gps',
            capturedAt,
            accuracyMeters,
          });
          return outcome;
        }
        console.info(
          `[near-me] locate fresh=${options.fresh ? 'yes' : 'no'} err=${outcome.kind}`
        );
        setNearMeStatus(options.failureStatus ?? 'denied');
        return outcome;
      } finally {
        nearMeRequestRef.current = false;
      }
    },
    [applyGeoFilter]
  );

  const triggerNativeGeolocation = useCallback(
    (options?: { fresh?: boolean; failureStatus?: NearMeStatus }) => {
      void runNativeGeolocation(options);
    },
    [runNativeGeolocation]
  );

  /**
   * The one entry into Near Me geolocation: hydration restores an IndexedDB-mirrored consent
   * when localStorage was lost (`lib/locationConsent.ts`), then the in-app explanation sheet
   * opens only while neither a stored consent nor an already-granted browser permission exists.
   * A browser permission that is blocked (or a missing Geolocation API) cannot be prompted for
   * at all, so it reports `blocked` without reopening the explanation sheet — the same terminal
   * branch `useDeviceLocationFallback` takes, and the reason a blocked browser stops asking on
   * every launch. Used by the preset select, the empty-state "Share my location" button and the
   * first-load effect below.
   */
  const requestNearMeLocation = useCallback(async () => {
    setNearMeStatus('loading');
    const permission = await getGeolocationPermissionState();
    if (permission !== 'denied' && permission !== 'unsupported') {
      await hydrateLocationConsent();
    }
    const decision = decideNearMeStartup({ permission, hasConsent: hasLocationConsent() });
    if (decision.kind === 'blocked') {
      setNearMeStatus('blocked');
      return;
    }
    if (decision.kind === 'sheet') {
      setNearMeStatus('prompting');
      setIsNearMeConsentOpen(true);
      return;
    }
    // This is already a user gesture, so `locate` and `idle` both go straight to the browser flow.
    if (decision.kind === 'locate' && decision.healConsent) recordLocationConsent();
    triggerNativeGeolocation();
  }, [triggerNativeGeolocation]);

  /**
   * The gesture-driven fresh fix (`maximumAge: 0`) in the same document, shared by pull-to-refresh
   * and the floating "Locate me" control (`components/LocateMeButton.tsx`). It runs the same permission
   * × consent decision as `requestNearMeLocation`, so a blocked browser is reported without a
   * prompt, an unconsented one opens the explanation sheet from a real gesture, and an
   * already-`granted` permission heals a lost consent record. A failed fix keeps the geo filter
   * the feed is already showing, and the caller receives the named outcome so it can say so.
   */
  const refreshNearMeLocation = useCallback(async (): Promise<NearMeRefreshOutcome> => {
    const permission = await getGeolocationPermissionState();
    if (permission !== 'denied' && permission !== 'unsupported') {
      await hydrateLocationConsent();
    }
    const decision = decideNearMeStartup({ permission, hasConsent: hasLocationConsent() });
    if (decision.kind === 'blocked') {
      setNearMeStatus('blocked');
      return { kind: 'blocked' };
    }
    if (decision.kind === 'sheet') {
      setNearMeStatus('prompting');
      setIsNearMeConsentOpen(true);
      return { kind: 'sheet' };
    }
    if (decision.kind === 'locate' && decision.healConsent) recordLocationConsent();
    return runNativeGeolocation({
      fresh: true,
      failureStatus: geoFilter ? 'ready' : 'denied',
    });
  }, [geoFilter, runNativeGeolocation]);

  // The feed opens on Near Me: restore the list automatically when this browser already
  // granted geolocation and the citizen has consented (or the native grant heals a lost
  // stored consent), otherwise open the explanation sheet. A browser permission already
  // blocked reports `blocked` instead: the sheet could never succeed, and reopening it on
  // every cold start is what read as lost consent. Opening the sheet yields out of the
  // mount task: a synchronous setState from an effect body is forbidden (and would block the
  // first paint), and the cleanup makes StrictMode's double mount schedule exactly one open.
  useEffect(() => {
    let cancelled = false;
    let timer: number | undefined;

    const resolveInitialConsent = async () => {
      const permission = await getGeolocationPermissionState();
      if (cancelled) return;
      if (permission !== 'denied' && permission !== 'unsupported') {
        await hydrateLocationConsent();
        if (cancelled) return;
      }
      const decision = decideNearMeStartup({ permission, hasConsent: hasLocationConsent() });

      if (decision.kind === 'blocked') {
        setNearMeStatus('blocked');
        logNearMeStartup({ permission, consent: 'unknown', sheetOpened: false, status: 'blocked' });
        return;
      }
      if (decision.kind === 'locate') {
        if (decision.healConsent) recordLocationConsent();
        // Render the consent-tied cached fix immediately so the feed is never blank while a slow
        // GPS fix resolves; the fresh fix replaces it when it arrives (the `locate` line below
        // records `cached=yes`). A failed fix keeps the cached filter in place.
        const cached = readLastKnownLocation();
        if (cached) {
          applyGeoFilter({
            lat: cached.lat,
            lng: cached.lng,
            radiusKm: NEAR_ME_RADIUS_KM,
            source: 'pin',
            label: LAST_KNOWN_LOCATION_LABEL,
            // The real retrieval time, never "now": the chip must not pass a cache off as live.
            capturedAt: cached.savedAt,
            accuracyMeters: cached.accuracyMeters,
          });
        }
        triggerNativeGeolocation({ failureStatus: cached ? 'ready' : 'denied' });
        logNearMeStartup({
          permission,
          consent: decision.healConsent ? 'no' : 'yes',
          healedConsent: decision.healConsent,
          cached: Boolean(cached),
          sheetOpened: false,
          status: 'locating',
        });
        return;
      }
      if (decision.kind === 'idle') {
        // Consented, but the browser would still prompt: never open the sheet for that. A recent
        // cached fix keeps Near Me usable without the permission; otherwise leave `loading` for
        // the neutral card whose one-tap "Share my location" makes the native prompt reliable.
        const cached = readLastKnownLocation();
        if (cached) {
          applyGeoFilter({
            lat: cached.lat,
            lng: cached.lng,
            radiusKm: NEAR_ME_RADIUS_KM,
            source: 'pin',
            label: LAST_KNOWN_LOCATION_LABEL,
            capturedAt: cached.savedAt,
            accuracyMeters: cached.accuracyMeters,
          });
          logNearMeStartup({
            permission,
            consent: 'yes',
            cached: true,
            sheetOpened: false,
            status: 'ready',
          });
          return;
        }
        setNearMeStatus('idle');
        logNearMeStartup({ permission, consent: 'yes', sheetOpened: false, status: 'idle' });
        return;
      }

      timer = window.setTimeout(() => {
        if (cancelled) return;
        setNearMeStatus('prompting');
        setIsNearMeConsentOpen(true);
        logNearMeStartup({ permission, consent: 'no', sheetOpened: true, status: 'prompting' });
      }, 0);
    };

    void resolveInitialConsent();
    return () => {
      cancelled = true;
      if (timer !== undefined) window.clearTimeout(timer);
    };
  }, [applyGeoFilter, triggerNativeGeolocation]);

  // Recover from a browser permission change without a reload: the Permissions API reports
  // `granted` the moment the citizen allows location in browser settings (or answers our own
  // native prompt — guarded by the in-flight ref, so it never stacks a second request), and
  // `denied` as soon as they turn it off. A live fix (`ready`), an in-flight one (`locating`) or
  // an open explanation sheet (which owns its own Allow/Dismiss flow) is never overridden.
  useEffect(() => {
    return watchGeolocationPermission((state) => {
      if (nearMeRequestRef.current || isNearMeConsentOpenRef.current) return;
      const status = nearMeStatusRef.current;
      if (status === 'locating' || status === 'ready') return;
      if (state === 'granted') {
        const hadConsent = hasLocationConsent();
        if (!hadConsent) recordLocationConsent();
        triggerNativeGeolocation();
        logNearMeStartup({
          permission: state,
          consent: hadConsent ? 'yes' : 'no',
          healedConsent: !hadConsent,
          sheetOpened: false,
          status: 'locating',
        });
        return;
      }
      if (state === 'denied') {
        setNearMeStatus('blocked');
      }
    });
  }, [triggerNativeGeolocation]);

  // Preset-controlled filters that must not carry over when switching feed views.
  const resetFeedFilters = useCallback(() => {
    clearAdministrativeGeography();
    setSelectedCategory('all');
    setSelectedAgency('all');
    setStatusFilter('all');
    setDatePreset('all');
    setCustomDateFrom('');
    setCustomDateTo('');
    setSortMode('recent');
  }, [clearAdministrativeGeography]);

  const handleSelectPreset = useCallback(
    (nextPreset: ExplorePreset) => {
      if (nextPreset === 'near_me') {
        resetFeedFilters();
        setActivePreset('near_me');
        if (geoFilter) {
          // Distance order is the Near Me default once a location is already known.
          setSortMode('nearest');
          setNearMeStatus('ready');
        } else {
          void requestNearMeLocation();
        }
        return;
      }

      if (nextPreset === 'saved') {
        clearGeoAndSwitchFromNearMe();
        resetFeedFilters();
        setSearchQuery('');
        setActivePreset('saved');
        return;
      }

      clearGeoAndSwitchFromNearMe();
      resetFeedFilters();
      setActivePreset('all');
    },
    [geoFilter, resetFeedFilters, clearGeoAndSwitchFromNearMe, requestNearMeLocation]
  );

  const handleClearGeoFilter = useCallback(() => {
    clearGeoAndSwitchFromNearMe();
  }, [clearGeoAndSwitchFromNearMe]);

  const handleClearAllFilters = useCallback(() => {
    setSearchQuery('');
    setSelectedRegion('all');
    setSelectedProvince('all');
    setSelectedCity('all');
    setSelectedBarangay('all');
    setSelectedCategory('all');
    setSelectedAgency('all');
    setStatusFilter('all');
    setDatePreset('all');
    setCustomDateFrom('');
    setCustomDateTo('');
    setSortMode('recent');
    setGeoFilter(null);
    setNearMeStatus('idle');
    if (activePreset === 'near_me') {
      setActivePreset('all');
    }
  }, [activePreset]);

  const applyFilterPreset = useCallback((filters: FilterPresetFilters) => {
    setSearchQuery('');
    setSelectedRegion(filters.selectedRegion);
    setSelectedProvince(filters.selectedProvince || 'all');
    setSelectedCity(filters.selectedCity);
    setSelectedBarangay(filters.selectedBarangay);
    setSelectedCategory(filters.selectedCategory);
    setSelectedAgency(reconcileAgencyForCategory(filters.selectedCategory, filters.selectedAgency));
    setStatusFilter(filters.statusFilter);
    setDateReferenceNowMs(Date.now());
    setDatePreset(filters.datePreset);
    setCustomDateFrom(filters.customDateFrom);
    setCustomDateTo(filters.customDateTo);
    setSortMode(filters.sortMode);
    setGeoFilter(null);
    setNearMeStatus('idle');
    setActivePreset('all');
  }, []);

  const handleConfirmNearMeConsent = useCallback(() => {
    recordLocationConsent();
    setIsNearMeConsentOpen(false);
    triggerNativeGeolocation();
  }, [triggerNativeGeolocation]);

  const handleCancelNearMeConsent = useCallback(() => {
    setIsNearMeConsentOpen(false);
    setNearMeStatus('denied');
  }, []);

  const currentFilters = useMemo<FilterPresetFilters>(
    () => ({
      selectedRegion,
      selectedProvince,
      selectedCity,
      selectedBarangay,
      selectedCategory,
      selectedAgency,
      statusFilter,
      datePreset,
      customDateFrom,
      customDateTo,
      sortMode,
    }),
    [
      selectedRegion,
      selectedProvince,
      selectedCity,
      selectedBarangay,
      selectedCategory,
      selectedAgency,
      statusFilter,
      datePreset,
      customDateFrom,
      customDateTo,
      sortMode,
    ]
  );

  const savedCount = useMemo(
    () => reports.filter((r) => Boolean(r.userSaved)).length,
    [reports]
  );

  const filteredItems = useMemo(() => {
    if (activePreset === 'near_me' && !geoFilter) {
      return [];
    }

    const nowMs = dateReferenceNowMs;
    const weekAgoMs = nowMs > 0 ? nowMs - 7 * 24 * 60 * 60 * 1000 : 0;
    const monthAgoMs = nowMs > 0 ? nowMs - 30 * 24 * 60 * 60 * 1000 : 0;
    const fromMs = customDateFrom ? new Date(`${customDateFrom}T00:00:00`).getTime() : null;
    const toMs = customDateTo ? new Date(`${customDateTo}T23:59:59.999`).getTime() : null;

    const results: Array<{ report: UrbanReport; distanceKm?: number }> = [];

    for (const item of reports) {
      if (activePreset === 'saved' && !item.userSaved) continue;
      if (statusFilter === 'active' && item.isLikelyFixed) continue;
      if (statusFilter === 'resolved' && !item.isLikelyFixed) continue;

      if (datePreset !== 'all') {
        const createdMs = new Date(item.createdAt).getTime();
        if (Number.isFinite(createdMs)) {
          if (datePreset === 'week' && createdMs < weekAgoMs) continue;
          if (datePreset === 'month' && createdMs < monthAgoMs) continue;
          if (datePreset === 'custom') {
            if (fromMs !== null && Number.isFinite(fromMs) && createdMs < fromMs) continue;
            if (toMs !== null && Number.isFinite(toMs) && createdMs > toMs) continue;
          }
        }
      }

      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        const idQuery = formatReportIdForSearch(searchQuery);
        const matchCanonicalId = Boolean(idQuery) && item.id.includes(idQuery);
        const matchDisplayTitle = item.displayTitle.toLowerCase().includes(q);
        const matchDescription = item.description.toLowerCase().includes(q);
        const matchStreet = item.location.street.toLowerCase().includes(q);
        const matchBarangay = item.location.barangay.toLowerCase().includes(q);
        const matchCity = item.location.city.toLowerCase().includes(q);
        const matchAgency = item.primaryAgency.toLowerCase().includes(q);
        if (
          !matchCanonicalId &&
          !matchDisplayTitle &&
          !matchDescription &&
          !matchStreet &&
          !matchBarangay &&
          !matchCity &&
          !matchAgency
        ) {
          continue;
        }
      }

      let distanceKm: number | undefined;
      if (geoFilter) {
        const coords = getCoordinatesForReport(item);
        distanceKm = getDistanceKm(geoFilter.lat, geoFilter.lng, coords.lat, coords.lng);
        if (distanceKm > geoFilter.radiusKm) continue;
      } else {
        // The area filter's authoritative answer is the PSGC boundary polygon that contains the
        // report's own stored coordinates — a mislabeled readout string is scoped to where the
        // pin actually is. The stored readout is only the fallback while the boundary matcher
        // loads, when its asset is unavailable, or for an older row without coordinates.
        const coordinates = item.location.coordinates;
        if (
          areaBoundaryMatcher &&
          coordinates &&
          Number.isFinite(coordinates.lat) &&
          Number.isFinite(coordinates.lng)
        ) {
          if (!areaBoundaryMatcher.matches(coordinates.lat, coordinates.lng)) continue;
        } else {
          const catalog = getLoadedPsgcCatalog();
          if (selectedRegion !== 'all') {
            const reportCity = resolveReportCity(item, catalog);
            const matchesRegion =
              item.location.regionId === selectedRegion ||
              (reportCity !== undefined && reportCity.regionId === selectedRegion) ||
              // Legacy/demo reports with neither a region id nor a catalogued city could only have
              // stored the region short name (NCR), so that stays the last fallback.
              item.location.region === selectedRegion;
            if (!matchesRegion) continue;
          }
          if (selectedProvince !== 'all') {
            const provinceName = provinceNameFromKey(selectedProvince);
            const reportProvince =
              item.location.province ||
              resolveReportCity(item, catalog)?.province ||
              '';
            if (normalizePlaceName(reportProvince) !== normalizePlaceName(provinceName)) continue;
          }
          if (selectedCity !== 'all') {
            const selectedCityName = catalog?.cityByCode[selectedCity]?.name || '';
            const matchesCity =
              item.location.cityCode === selectedCity ||
              (selectedCityName !== '' &&
                cityNameMatchKey(item.location.city) === cityNameMatchKey(selectedCityName));
            if (!matchesCity) continue;
          }
          if (selectedBarangay !== 'all' && item.location.barangay !== selectedBarangay) continue;
        }
      }

      if (selectedCategory !== 'all' && item.category !== selectedCategory) continue;
      if (selectedAgency !== 'all' && item.primaryAgency !== selectedAgency) continue;

      results.push({ report: item, distanceKm });
    }

    results.sort((a, b) => {
      if (sortMode === 'nearest') {
        const aDistance = typeof a.distanceKm === 'number' ? a.distanceKm : Infinity;
        const bDistance = typeof b.distanceKm === 'number' ? b.distanceKm : Infinity;
        return aDistance - bDistance;
      }
      if (sortMode === 'most_upvotes') {
        return (b.report.verificationsCount || 0) - (a.report.verificationsCount || 0);
      }
      if (sortMode === 'recent') {
        return new Date(b.report.createdAt).getTime() - new Date(a.report.createdAt).getTime();
      }
      if (sortMode === 'critical') {
        const sevMap = { critical: 3, high: 2, moderate: 1 };
        return (
          sevMap[b.report.severity] - sevMap[a.report.severity] ||
          (b.report.verificationsCount || 0) - (a.report.verificationsCount || 0)
        );
      }
      return 0;
    });

    return results;
  }, [
    reports,
    activePreset,
    geoFilter,
    searchQuery,
    areaBoundaryMatcher,
    selectedRegion,
    selectedProvince,
    selectedCity,
    selectedBarangay,
    selectedCategory,
    selectedAgency,
    statusFilter,
    datePreset,
    dateReferenceNowMs,
    customDateFrom,
    customDateTo,
    sortMode,
  ]);

  const blameAggregates = useMemo(() => calculateBlameAggregates(reports), [reports]);

  return {
    activePreset,
    setActivePreset,
    geoFilter,
    nearMeStatus,
    lastGeoCenter,
    isNearMeConsentOpen,
    isNearMeAwaitingLocation: activePreset === 'near_me' && !geoFilter,
    searchQuery,
    setSearchQuery,
    selectedRegion,
    selectedProvince,
    selectedCity,
    selectedBarangay,
    selectedCategory,
    setSelectedCategory,
    handleSelectCategory,
    selectedAgency,
    setSelectedAgency: handleSelectAgency,
    statusFilter,
    setStatusFilter,
    datePreset,
    handleSetDatePreset,
    customDateFrom,
    setCustomDateFrom,
    customDateTo,
    setCustomDateTo,
    sortMode,
    setSortMode,
    savedCount,
    filteredItems,
    blameAggregates,
    applyGeoFilter,
    triggerNativeGeolocation,
    requestNearMeLocation,
    refreshNearMeLocation,
    handleSelectPreset,
    handleSelectRegion,
    handleSelectProvince,
    handleSelectCity,
    handleSelectBarangay,
    handleClearGeoFilter,
    handleClearAllFilters,
    currentFilters,
    applyFilterPreset,
    handleConfirmNearMeConsent,
    handleCancelNearMeConsent,
  };
}
