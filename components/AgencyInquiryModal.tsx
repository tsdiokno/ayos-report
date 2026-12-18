'use client';

import React from 'react';
import { Building2 } from 'lucide-react';
import { ModalShell } from './ModalShell';
import { ModalHeader, ModalBody, ModalTitle } from './ModalPrimitives';
import { APP_NAME } from '@/lib/brand';

interface AgencyInquiryModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export const AgencyInquiryModal: React.FC<AgencyInquiryModalProps> = ({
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
      <ModalHeader onClose={onClose} closeAriaLabel="Close agency inquiry message">
        <ModalTitle
          icon={Building2}
          iconClassName="text-yellow-600 shrink-0"
        >
          Representing a Government Agency?
        </ModalTitle>
      </ModalHeader>

      <ModalBody padding="compact">
        <div className="bg-stone-50 border border-stone-200 rounded-modal-card squircle p-4 sm:p-5 space-y-3.5 shadow-2xs text-xs sm:text-[13px] text-stone-700 leading-relaxed">
          <p>
            Welcome. Thank you for looking at {APP_NAME}.
          </p>

          <p>
            {APP_NAME} is an independent, citizen-led project. We are open to making it an official government platform.
          </p>

          <p>
            We want to work with agencies and local authorities to build a 
              centralized, privacy-driven reporting system nationwide that remains practical for local offices.
          </p>

          <p>
            We can share the code and discuss how to adopt and expand it. One shared platform works better than separate, disconnected systems because it connects communities, local offices, and national agencies.
          </p>

          <p>
            Contact us if your agency wants to work together.
          </p>
        </div>
      </ModalBody>
    </ModalShell>
  );
};
