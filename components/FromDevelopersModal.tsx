'use client';

import React from 'react';
import { Heart } from 'lucide-react';
import { ModalShell } from './ModalShell';
import { ModalHeader, ModalBody, ModalTitle } from './ModalPrimitives';
import { APP_NAME } from '@/lib/brand';

interface FromDevelopersModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export const FromDevelopersModal: React.FC<FromDevelopersModalProps> = ({
  isOpen,
  onClose,
}) => {
  return (
    <ModalShell
      isOpen={isOpen}
      onClose={onClose}
      maxWidthClass="sm:max-w-lg"
      bgClass="bg-stone-100"
    >
      <ModalHeader onClose={onClose} closeAriaLabel="Close message from the developers">
        <ModalTitle
          icon={Heart}
          iconClassName="text-yellow-600 shrink-0"
        >
          From The Developer/s
        </ModalTitle>
      </ModalHeader>

      <ModalBody padding="compact">
        <div className="bg-stone-50 border border-stone-200 rounded-modal-card squircle p-4 sm:p-5 space-y-3.5 shadow-2xs text-xs sm:text-[13px] text-stone-700 leading-relaxed">
          <p>
            Reporting public maintenance issues must be simple, accessible, and privacy-driven. Government teams work hard every day to keep communities safe and functional.
          </p>

          <p>
            {APP_NAME} does not replace this work. It supports it.
          </p>

          <p>
            We provide one centralized, easy-to-use platform that connects citizens with the correct public agencies. Residents report issues quickly, and offices receive clear data to take action.
          </p>

          <p>
            In the future, public institutions may build systems that make {APP_NAME} unnecessary. When these workflows become the standard for public service, our goal is complete.
          </p>

          <p>We welcome that future.</p>

          <p>
            Until then, {APP_NAME} shows what happens when accessible technology, privacy, and civic action work together.
          </p>
        </div>
      </ModalBody>
    </ModalShell>
  );
};
