'use client';

import React from 'react';
import { BarChart3 } from 'lucide-react';
import { BlameAggregate } from '@/lib/types';
import { BlameDashboard } from './BlameDashboard';
import { ModalShell } from './ModalShell';
import { ModalHeader, ModalTitle } from './ModalPrimitives';

interface AgencyLeaderboardModalProps {
  isOpen: boolean;
  onClose: () => void;
  aggregates: BlameAggregate[];
  onFilterByAgency: (agencyId: string) => void;
}

export const AgencyLeaderboardModal: React.FC<AgencyLeaderboardModalProps> = ({
  isOpen,
  onClose,
  aggregates,
  onFilterByAgency,
}) => {
  return (
    <ModalShell
      isOpen={isOpen}
      onClose={onClose}
      maxWidthClass="sm:max-w-4xl"
      bgClass="bg-stone-100"
    >
        <ModalHeader onClose={onClose} closeAriaLabel="Close agency accountability">
          <ModalTitle icon={BarChart3}>Agency Accountability & Hotlines</ModalTitle>
        </ModalHeader>

        <div className="overflow-y-auto p-3 sm:p-5 flex-1">
          <BlameDashboard
            aggregates={aggregates}
            onFilterByAgency={(agencyId) => {
              onFilterByAgency(agencyId);
              onClose();
            }}
          />
        </div>
    </ModalShell>
  );
};
