'use client';

import React from 'react';
import { AlertCircle, AlertTriangle, X, type LucideIcon } from 'lucide-react';
import { Button } from './Button';

interface ModalCloseButtonProps {
  onClick: () => void;
  ariaLabel?: string;
  className?: string;
}

const ModalCloseButton: React.FC<ModalCloseButtonProps> = ({
  onClick,
  ariaLabel = 'Close',
  className = '',
}) => {
  return (
    <Button
      variant="subtle"
      size="icon-sm"
      shape="pill"
      onClick={onClick}
      className={`text-stone-700 shrink-0 ${className}`.trim()}
      aria-label={ariaLabel}
    >
      <X className="w-4 h-4" />
    </Button>
  );
};

interface ModalHeaderProps {
  children: React.ReactNode;
  onClose: () => void;
  closeAriaLabel?: string;
  className?: string;
}

export const ModalHeader: React.FC<ModalHeaderProps> = ({
  children,
  onClose,
  closeAriaLabel = 'Close',
  className = 'px-5 py-3.5',
}) => {
  return (
    <div
      className={`${className} border-b border-stone-200 flex items-center justify-between gap-3 shrink-0 bg-stone-50`}
    >
      {children}
      <ModalCloseButton onClick={onClose} ariaLabel={closeAriaLabel} />
    </div>
  );
};

/**
 * How a `ModalTitle` hands its generated id to the `ModalShell` that labels the dialog.
 * `null` means "no title is mounted", so the panel drops `aria-labelledby` instead of
 * pointing at an id nothing renders.
 */
type ModalTitleIdRegistrar = (id: string | null) => void;

export const ModalTitleIdContext = React.createContext<ModalTitleIdRegistrar | null>(null);

interface ModalTitleProps {
  /** Icon shown before the title. The tone (and any shrink behaviour) lives in `iconClassName`. */
  icon?: LucideIcon;
  iconClassName?: string;
  children: React.ReactNode;
}

/**
 * The icon + `h2` header row every self-naming modal renders inside `ModalHeader`.
 *
 * The title owns its id: it is generated here and registered with `ModalShell`, so a call
 * site can neither forget the `ariaLabelledBy` prop nor let it drift from the `<h2>`.
 * Unmounting clears the registration, so a sheet that swaps its title never leaves the
 * panel labelled by a dead id.
 */
export const ModalTitle: React.FC<ModalTitleProps> = ({
  icon: Icon,
  iconClassName = 'text-yellow-600',
  children,
}) => {
  const titleId = React.useId();
  const registerTitleId = React.useContext(ModalTitleIdContext);

  React.useEffect(() => {
    if (!registerTitleId) return;
    registerTitleId(titleId);
    return () => registerTitleId(null);
  }, [registerTitleId, titleId]);

  return (
    <div className="flex items-center gap-2">
      {Icon && <Icon className={`w-4 h-4 ${iconClassName}`} />}
      <h2 id={titleId} className="text-base font-bold text-stone-950">
        {children}
      </h2>
    </div>
  );
};

interface AlertBannerProps {
  /** User-facing cause copy. Technical diagnostics never render here: see
   * `components/FailureReferenceLine.tsx` for the one copyable reference row. */
  message: string;
  compact?: boolean;
}

export const AlertBanner: React.FC<AlertBannerProps> = ({ message, compact = false }) => {
  return (
    <div
      role="alert"
      className={`${
        compact ? 'p-2.5' : 'p-3'
      } bg-stone-100 border border-stone-200 rounded-xl text-xs text-stone-800`}
    >
      <p className="font-bold leading-snug">{message}</p>
    </div>
  );
};


interface TerminalBlockCardProps {
  message: string;
  onClose: () => void;
  icon?: 'circle' | 'triangle';
  compact?: boolean;
}

export const TerminalBlockCard: React.FC<TerminalBlockCardProps> = ({
  message,
  onClose,
  icon = 'circle',
  compact = false,
}) => {
  const Icon = icon === 'triangle' ? AlertTriangle : AlertCircle;
  return (
    <div
      className={
        compact
          ? 'py-6 text-center space-y-4'
          : 'p-6 flex-1 flex flex-col items-center justify-center text-center space-y-4'
      }
    >
      <div className="w-12 h-12 mx-auto rounded-full bg-danger-100 border border-danger-200 flex items-center justify-center text-danger">
        <Icon className="w-6 h-6" />
      </div>
      <div className="space-y-1 max-w-sm mx-auto">
        <h3 className="text-sm font-black text-stone-950">Submission Blocked</h3>
        <p className="text-xs text-stone-700 leading-relaxed">{message}</p>
      </div>
      <Button
        variant="default"
        size="md"
        onClick={onClose}
        className="px-5 text-xs"
      >
        Close
      </Button>
    </div>
  );
};
