'use client';

import React from 'react';
import { Navigation } from 'lucide-react';
import { ModalShell } from './ModalShell';
import { ModalHeader } from './ModalPrimitives';
import { NEAR_ME_RADIUS_KM } from '@/lib/constants';
import { APP_NAME } from '@/lib/brand';
import { Button } from './Button';

interface NearMeConsentModalProps {
  isOpen: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

export const NearMeConsentModal: React.FC<NearMeConsentModalProps> = ({
  isOpen,
  onConfirm,
  onCancel,
}) => {
  return (
    <ModalShell
      isOpen={isOpen}
      onClose={onCancel}
      maxWidthClass="sm:max-w-md"
      ariaLabelledBy="near-me-consent-title"
    >
        <ModalHeader onClose={onCancel}>
          <div className="flex items-center gap-2 text-xs font-bold text-stone-700">
            <Navigation className="w-4 h-4 text-yellow-600" />
            <span>Nearby Reports</span>
          </div>
        </ModalHeader>

        <div className="p-5 space-y-4">
          <div className="space-y-2">
            <h2
              id="near-me-consent-title"
              className="text-lg sm:text-xl font-black text-stone-950 leading-snug"
            >
              Use your location to find nearby reports?
            </h2>
            <p className="text-xs sm:text-sm text-stone-700 leading-relaxed">
              {APP_NAME} checks your coordinates only on this device to show civic issues within an {NEAR_ME_RADIUS_KM} km radius. Your location is never tracked or stored on our servers.
            </p>
          </div>

          <div className="flex items-center gap-2.5 pt-1">
            <Button
              variant="default"
              size="md"
              onClick={onCancel}
              className="flex-1 text-stone-800 whitespace-nowrap"
            >
              Cancel
            </Button>
            <Button
              variant="default"
              size="md"
              onClick={onConfirm}
              className="flex-1 whitespace-nowrap"
            >
              Sure, I understand
            </Button>
          </div>
        </div>
    </ModalShell>
  );
};
