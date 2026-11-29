'use client';

import React, { useEffect, useState } from 'react';
import { Globe } from 'lucide-react';
import { ModalShell } from './ModalShell';
import { Button } from './Button';
import { APP_NAME } from '@/lib/brand';

const GEO_DISMISSED_STORAGE_KEY = 'civicreporter_geo_notice_dismissed_v1';
const GEO_DISMISSED_SESSION_KEY = 'civicreporter_geo_notice_dismissed_session_v1';
const LEGACY_GEO_DISMISSED_STORAGE_KEY = 'ayusin_geo_notice_dismissed_v1';
const LEGACY_GEO_DISMISSED_SESSION_KEY = 'ayusin_geo_notice_dismissed_session_v1';

interface GeoApiResponse {
  detected: boolean;
  inPhilippines: boolean | null;
  countryCode: string | null;
  countryName: string | null;
  city: string | null;
  source: string;
}

const TIMEZONE_REGION_MAP: Record<string, string> = {
  'Asia/Singapore': 'Singapore',
  'Asia/Tokyo': 'Japan',
  'Asia/Seoul': 'South Korea',
  'Asia/Hong_Kong': 'Hong Kong',
  'Asia/Taipei': 'Taiwan',
  'Asia/Bangkok': 'Thailand',
  'Asia/Jakarta': 'Indonesia',
  'Asia/Kuala_Lumpur': 'Malaysia',
  'Asia/Ho_Chi_Minh': 'Vietnam',
  'Asia/Saigon': 'Vietnam',
  'Asia/Kolkata': 'India',
  'Asia/Dubai': 'the United Arab Emirates',
  'Europe/London': 'the United Kingdom',
  'Europe/Paris': 'France',
  'Europe/Berlin': 'Germany',
  'Australia/Sydney': 'Australia',
  'Australia/Melbourne': 'Australia',
  'Pacific/Auckland': 'New Zealand',
  'America/New_York': 'the United States',
  'America/Chicago': 'the United States',
  'America/Denver': 'the United States',
  'America/Los_Angeles': 'the United States',
  'America/Phoenix': 'the United States',
  'America/Anchorage': 'the United States',
  'Pacific/Honolulu': 'the United States',
  'America/Toronto': 'Canada',
  'America/Vancouver': 'Canada',
};

const COUNTRY_ARTICLE_PREFIX = new Set([
  'United States',
  'United Kingdom',
  'United Arab Emirates',
  'Netherlands',
  'Philippines',
]);

function formatLocationLabel(name?: string | null, city?: string | null): string | null {
  if (name) {
    const formattedName = COUNTRY_ARTICLE_PREFIX.has(name) ? `the ${name}` : name;
    return city ? `${city}, ${formattedName}` : formattedName;
  }
  return city || null;
}

function inferOutsidePhLabelFromTimezone(): string | null {
  try {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (!tz || tz === 'Asia/Manila' || tz === 'UTC' || tz === 'Etc/UTC') {
      return null;
    }
    if (TIMEZONE_REGION_MAP[tz]) {
      return TIMEZONE_REGION_MAP[tz];
    }
    if (tz.startsWith('America/') || tz.startsWith('US/')) {
      const part = tz.split('/').pop()?.replace(/_/g, ' ');
      return part || 'the Americas';
    }
    if (tz.startsWith('Europe/')) {
      const part = tz.split('/').pop()?.replace(/_/g, ' ');
      return part || 'Europe';
    }
    if (tz.startsWith('Australia/')) return 'Australia';
    if (tz.startsWith('Asia/') || tz.startsWith('Pacific/') || tz.startsWith('Africa/')) {
      const part = tz.split('/').pop()?.replace(/_/g, ' ');
      return part || 'another region';
    }
    return null;
  } catch {
    return null;
  }
}

export const GeoFenceModal: React.FC = () => {
  const [isOpen, setIsOpen] = useState(false);
  const [locationLabel, setLocationLabel] = useState<string | null>(null);
  const [dontShowAgain, setDontShowAgain] = useState(true);

  useEffect(() => {
    if (typeof window === 'undefined') return;

    try {
      const legacyLocalDismissed =
        localStorage.getItem(LEGACY_GEO_DISMISSED_STORAGE_KEY) === '1';
      if (legacyLocalDismissed) {
        localStorage.setItem(GEO_DISMISSED_STORAGE_KEY, '1');
        localStorage.removeItem(LEGACY_GEO_DISMISSED_STORAGE_KEY);
      }
      const legacySessionDismissed =
        sessionStorage.getItem(LEGACY_GEO_DISMISSED_SESSION_KEY) === '1';
      if (legacySessionDismissed) {
        sessionStorage.setItem(GEO_DISMISSED_SESSION_KEY, '1');
        sessionStorage.removeItem(LEGACY_GEO_DISMISSED_SESSION_KEY);
      }

      if (
        localStorage.getItem(GEO_DISMISSED_STORAGE_KEY) === '1' ||
        sessionStorage.getItem(GEO_DISMISSED_SESSION_KEY) === '1'
      ) {
        return;
      }
    } catch {
      // Storage unavailable; proceed carefully
    }

    let cancelled = false;

    async function checkVisitorRegion() {
      try {
        const res = await fetch('/api/geo', { cache: 'no-store' });
        if (res.ok) {
          const data = (await res.json()) as GeoApiResponse;
          if (cancelled) return;

          if (data.detected) {
            if (data.inPhilippines === false) {
              setLocationLabel(formatLocationLabel(data.countryName, data.city));
              setIsOpen(true);
            }
            return;
          }
        }
      } catch {
        // Fallback to timezone signal below
      }

      if (cancelled) return;
      const tzLocation = inferOutsidePhLabelFromTimezone();
      if (tzLocation) {
        setLocationLabel(tzLocation);
        setIsOpen(true);
      }
    }

    void checkVisitorRegion();

    return () => {
      cancelled = true;
    };
  }, []);

  const handleContinue = () => {
    try {
      if (dontShowAgain) {
        localStorage.setItem(GEO_DISMISSED_STORAGE_KEY, '1');
      } else {
        sessionStorage.setItem(GEO_DISMISSED_SESSION_KEY, '1');
      }
    } catch {
      // Ignore storage quota / privacy mode errors
    }
    setIsOpen(false);
  };

  return (
    <ModalShell
      isOpen={isOpen}
      zIndexClass="z-[70]"
      backdropClassName="bg-stone-950/75 animate-fadeIn"
      panelClassName="overflow-y-auto"
      maxWidthClass="sm:max-w-md"
      ariaLabelledBy="geo-fence-title"
      closeOnBackdropClick={false}
      closeOnEscape={false}
      lockBodyScroll={false}
    >
        <div className="p-5 sm:p-6 space-y-4">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-full bg-yellow-400 text-white flex items-center justify-center border border-yellow-500/40 shrink-0">
              <Globe className="w-5 h-5 text-white" />
            </div>
            <h2
              id="geo-fence-title"
              className="text-base sm:text-lg font-black text-stone-950 tracking-tight leading-snug"
            >
              {APP_NAME} is built for the Philippines
            </h2>
          </div>

          <div className="space-y-2.5 text-xs sm:text-sm text-stone-700 leading-relaxed">
            <p>
              {APP_NAME} is a civic accountability and public-works reporting platform focused on Philippine streets, utilities, and local government agencies.
            </p>
            <p>
              {locationLabel
                ? `It seems like you are in ${locationLabel}. Reports and hotlines listed here only cover the Philippines—for issues where you live, please check your country's local 311 or public-works reporting portal.`
                : "It seems like you are visiting from outside the Philippines. Reports and hotlines listed here only cover the Philippines—for issues where you live, please check your country's local 311 or public-works reporting portal."}
            </p>
          </div>

          <label className="flex items-center gap-2.5 pt-1 text-xs text-stone-600 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={dontShowAgain}
              onChange={(e) => setDontShowAgain(e.target.checked)}
              className="w-4 h-4 rounded border-stone-300 accent-[#ed8008] cursor-pointer"
            />
            <span>Don&apos;t show this again</span>
          </label>

          <Button
            variant="default"
            size="md"
            fullWidth
            onClick={handleContinue}
            className="font-black"
          >
            Continue to app
          </Button>
        </div>
    </ModalShell>
  );
};
