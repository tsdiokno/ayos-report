'use client';

import React from 'react';
import { Building2 } from 'lucide-react';
import { ModalShell } from './ModalShell';
import { ModalHeader } from './ModalPrimitives';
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
      ariaLabelledBy="agency-inquiry-modal-title"
    >
      <ModalHeader onClose={onClose} closeAriaLabel="Close agency inquiry message">
        <div className="flex items-center gap-2">
          <Building2 className="w-4 h-4 text-yellow-600 shrink-0" />
          <h2
            id="agency-inquiry-modal-title"
            className="text-base font-bold text-stone-950"
          >
            Representing a Government Agency?
          </h2>
        </div>
      </ModalHeader>

      <div className="overflow-y-auto p-3 sm:p-5 flex-1">
        <div className="bg-stone-50 border border-stone-200 rounded-xl p-4 sm:p-5 space-y-3.5 shadow-2xs text-xs sm:text-[13px] text-stone-700 leading-relaxed">
          <p>
            Welcome! We&rsquo;re glad you&rsquo;ve taken notice of {APP_NAME}.
          </p>

          <p>
            {APP_NAME} is an independent, citizen-led initiative, and we&rsquo;re
            open to the possibility of it becoming an official government
            platform.
          </p>

          <p>
            We&rsquo;d love to work with agencies and local authorities interested
            in making this a{' '}
            <strong className="text-stone-900 font-semibold">
              streamlined, centralized reporting system nationwide, while
              ensuring it remains practical and useful at the local level.
            </strong>
          </p>

          <p>
            The code can be made available, and we&rsquo;re happy to discuss how it
            might be adopted and developed further. We believe its greatest
            potential lies in a shared platform that connects communities, local
            offices, and national agencies, rather than in separate, disconnected
            systems.
          </p>

          <p>
            <strong className="text-stone-900 font-semibold">
              If this is something your agency is interested in, we&rsquo;d be
              happy to hear from you.
            </strong>
          </p>
        </div>
      </div>
    </ModalShell>
  );
};
