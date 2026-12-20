'use client';

import React from 'react';
import { MapPin } from 'lucide-react';
import { ModalShell } from '../ModalShell';
import { ModalHeader } from '../ModalPrimitives';
import { Button } from '../Button';

interface LocationPermissionModalProps {
  isOpen: boolean;
  onAllow: () => void;
  onDismiss: () => void;
}

/**
 * Explains why the device location is requested for a photo taken on the spot, and asks for it.
 *
 * Shown for a camera capture that carries no EXIF GPS (`lib/photoLocationSource.ts`
 * → `device_consent`) only until the citizen accepts it once: the consent is stored on the
 * device (`lib/locationConsent.ts`, localStorage with an IndexedDB mirror because iOS
 * standalone PWAs can lose script-writable storage) and shared with Explore's Near Me flow, so
 * later captures go straight to the browser's own permission flow. An already-granted browser
 * permission also skips this sheet. The browser's prompt only appears while geolocation is
 * still ungranted, so this sheet is the one consistent in-app explanation.
 */
export const LocationPermissionModal: React.FC<LocationPermissionModalProps> = ({
  isOpen,
  onAllow,
  onDismiss,
}) => {
  if (!isOpen) return null;
  return (
    <ModalShell
      isOpen={true}
      onClose={onDismiss}
      zIndexClass="z-[60]"
      backdropClassName="bg-stone-950/65 animate-fadeIn"
      panelClassName="overflow-hidden"
      maxWidthClass="sm:max-w-sm"
      ariaLabelledBy="location-permission-title"
      captureEscape={true}
      lockBodyScroll={false}
    >
      <ModalHeader onClose={onDismiss} closeAriaLabel="Not now" className="px-4 py-3.5">
        <div className="flex items-center gap-2">
          <div className="w-7 h-7 rounded-full bg-yellow-400 flex items-center justify-center border border-yellow-500/40 shrink-0">
            <MapPin className="w-4 h-4 text-stone-950" />
          </div>
          <h3
            id="location-permission-title"
            className="text-sm sm:text-base font-black text-stone-950"
          >
            Use Your Current Location?
          </h3>
        </div>
      </ModalHeader>

      <div className="p-4 sm:p-5 space-y-3.5">
        <p className="text-xs text-stone-600 leading-relaxed">
          This photo has no location data embedded in it. Allow location access so we can
          record where you are standing right now. Your location is only read when you post
          this report.
        </p>

        <div className="pt-1 flex items-center gap-2.5">
          <Button variant="default" size="sm" onClick={onDismiss} className="h-10 px-4 text-stone-800">
            Not now
          </Button>
          <Button
            variant="default"
            size="sm"
            onClick={onAllow}
            className="flex-1 h-10 px-4 font-black"
          >
            <MapPin className="w-4 h-4 text-stone-950" />
            <span>Allow Location</span>
          </Button>
        </div>
      </div>
    </ModalShell>
  );
};
