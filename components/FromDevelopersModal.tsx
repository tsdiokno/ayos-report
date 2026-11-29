'use client';

import React from 'react';
import { Heart } from 'lucide-react';
import { ModalShell } from './ModalShell';
import { ModalHeader } from './ModalPrimitives';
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
      ariaLabelledBy="from-developers-modal-title"
    >
      <ModalHeader onClose={onClose} closeAriaLabel="Close message from the developers">
        <div className="flex items-center gap-2">
          <Heart className="w-4 h-4 text-yellow-600 shrink-0" />
          <h2
            id="from-developers-modal-title"
            className="text-base font-bold text-stone-950"
          >
            From The Developer/s
          </h2>
        </div>
      </ModalHeader>

      <div className="overflow-y-auto p-3 sm:p-5 flex-1">
        <div className="bg-stone-50 border border-stone-200 rounded-xl p-4 sm:p-5 space-y-3.5 shadow-2xs text-xs sm:text-[13px] text-stone-700 leading-relaxed">
          <p>
            Ideally, reporting everyday public maintenance concerns would be
            simple, accessible, and seamlessly connected to the people and
            agencies responsible for addressing them. We recognize that public
            service is complex, and that many people in government work hard
            every day to keep our communities safe, functional, and
            well-maintained.
          </p>

          <p>
            {APP_NAME} was not built to replace these efforts, but to
            complement them.
          </p>

          <p>
            Our hope is to create a bridge between citizens and public
            agencies&mdash;making it easier for people to raise concerns, for
            relevant offices to receive them, and for everyone to work toward
            the same goal: better, more responsive communities.
          </p>

          <p>
            And perhaps, one day, {APP_NAME} will no longer be needed. Maybe
            public institutions will have developed systems that go even further
            than what we&rsquo;ve built. Maybe the processes we&rsquo;ve helped
            demonstrate will simply become part of how public service works.
          </p>

          <p>We would welcome that future wholeheartedly.</p>

          <p className="text-stone-900 font-medium">
            Until then, {APP_NAME} is our small contribution and our proof of
            concept. A demonstration of what can happen when technology, civic
            participation, and public service come together.
          </p>
        </div>
      </div>
    </ModalShell>
  );
};
