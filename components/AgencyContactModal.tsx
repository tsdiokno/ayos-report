'use client';

import React from 'react';
import { Building2 } from 'lucide-react';
import { AgencyInfo, UrbanReport } from '@/lib/types';
import { AgencyContactActions } from './AgencyContactActions';
import { ModalShell } from './ModalShell';
import { ModalHeader } from './ModalPrimitives';
import { APP_NAME } from '@/lib/brand';
import { Button } from './Button';

interface AgencyContactModalProps {
  isOpen: boolean;
  onClose: () => void;
  agency: AgencyInfo | null;
  report?: UrbanReport;
}

export const AgencyContactModal: React.FC<AgencyContactModalProps> = ({
  isOpen,
  onClose,
  agency,
  report,
}) => {
  if (!isOpen || !agency) return null;

  return (
    <ModalShell
      isOpen={isOpen}
      onClose={onClose}
      ariaLabelledBy="agency-contact-modal-title"
    >
        {/* Modal Header */}
        <ModalHeader onClose={onClose} className="px-5 py-4">
          <div className="min-w-0 pr-2">
            <div className="flex items-center gap-1.5">
              <Building2 className="w-4 h-4 text-stone-950 shrink-0" />
              <h2
                id="agency-contact-modal-title"
                className="text-base font-black text-stone-950 tracking-tight truncate"
              >
                Contact {agency.code}
              </h2>
            </div>
            <p className="text-xs text-stone-500 truncate mt-0.5">
              {agency.fullName}
            </p>
          </div>
        </ModalHeader>

        {/* Modal Scrollable Body */}
        <div className="overflow-y-auto p-4 sm:p-5 space-y-3.5 flex-1 bg-stone-100/70">
          {/* Agency Brief Banner */}
          <div className="p-3 bg-stone-50 rounded-modal-card squircle border border-stone-200 shadow-2xs">
            <span className="text-[10px] font-bold uppercase tracking-wider text-stone-500 block mb-0.5">
              Jurisdiction & Scope
            </span>
            <p className="text-xs text-stone-700 leading-relaxed font-medium">
              {agency.jurisdiction}
            </p>
          </div>

          {/* Contact Buttons & Options */}
          <AgencyContactActions
            agency={agency}
            report={report}
            heading="Contact Now"
          />
        </div>

        {/* Modal Footer */}
        <div className="px-5 py-3.5 bg-stone-50 border-t border-stone-200 flex items-center justify-between gap-2 shrink-0">
          <span className="text-[11px] text-stone-500 font-medium">
            {APP_NAME} · Official Public Directory
          </span>
          <Button
            variant="default"
            size="sm"
            onClick={onClose}
            className="px-4"
          >
            Close
          </Button>
        </div>
    </ModalShell>
  );
};
