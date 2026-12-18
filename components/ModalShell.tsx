'use client';

import React, { useEffect, useState } from 'react';
import { ModalPortal } from './ModalPortal';
import { ModalTitleIdContext } from './ModalPrimitives';
import { useLockBodyScroll } from '@/lib/useLockBodyScroll';

interface ModalShellProps {
  isOpen: boolean;
  onClose?: () => void;
  children: React.ReactNode;
  /** Optional sibling modal (e.g., a confirmation sheet) rendered outside the backdrop click zone */
  extraOverlay?: React.ReactNode;
  zIndexClass?: string;
  backdropClassName?: string;
  panelClassName?: string;
  maxWidthClass?: string;
  maxHeightClass?: string;
  bgClass?: string;
  /** Explicit label target. Omit it when the sheet renders a `ModalTitle`, which names the dialog itself. */
  ariaLabelledBy?: string;
  closeOnBackdropClick?: boolean;
  closeOnEscape?: boolean;
  captureEscape?: boolean;
  lockBodyScroll?: boolean;
}

/**
 * Shared mobile-flush bottom sheet + desktop centered dialog shell.
 * Handles body portaling, dvh sizing, safe-area padding, scroll lock, and Escape handling.
 */
export const ModalShell: React.FC<ModalShellProps> = ({
  isOpen,
  onClose,
  children,
  extraOverlay,
  zIndexClass = 'z-50',
  backdropClassName = 'bg-stone-950/60 animate-in fade-in duration-150',
  panelClassName = 'animate-in zoom-in-95 duration-150 overflow-hidden',
  maxWidthClass = 'sm:max-w-lg',
  maxHeightClass = 'max-h-[92dvh]',
  bgClass = 'bg-stone-50',
  ariaLabelledBy,
  closeOnBackdropClick = true,
  closeOnEscape = true,
  captureEscape = false,
  lockBodyScroll = true,
}) => {
  useLockBodyScroll(lockBodyScroll && isOpen);

  // `aria-labelledby` is derived, never restated: a `ModalTitle` registers the id it
  // rendered, and the panel is labelled by it until that title unmounts.
  const [titleId, setTitleId] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen || !closeOnEscape || !onClose) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (captureEscape) e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown, captureEscape);
    return () => window.removeEventListener('keydown', handleKeyDown, captureEscape);
  }, [isOpen, closeOnEscape, captureEscape, onClose]);

  if (!isOpen) return null;

  return (
    <ModalPortal>
      <div
        className={`fixed inset-0 ${zIndexClass} h-[100dvh] w-full m-0 overflow-hidden backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4 ${backdropClassName}`}
        onClick={(e) => {
          if (captureEscape) e.stopPropagation();
          if (closeOnBackdropClick && onClose) onClose();
        }}
      >
        <div
          className={`${bgClass} border-t border-x-0 border-b-0 sm:border border-stone-200 w-full ${maxWidthClass} rounded-t-modal squircle sm:rounded-modal ${maxHeightClass} flex flex-col shadow-2xl pb-[env(safe-area-inset-bottom)] sm:pb-0 ${panelClassName}`}
          onClick={(e) => e.stopPropagation()}
          role="dialog"
          aria-modal="true"
          aria-labelledby={ariaLabelledBy ?? titleId ?? undefined}
        >
          <ModalTitleIdContext.Provider value={setTitleId}>
            {children}
          </ModalTitleIdContext.Provider>
        </div>
      </div>
      {extraOverlay}
    </ModalPortal>
  );
};
