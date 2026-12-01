'use client';

import React from 'react';
import { AlertCircle, AlertTriangle, X } from 'lucide-react';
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

interface AlertBannerProps {
  message: string;
  stageLabel?: string;
  /** Fine-print diagnostic for bug reports (e.g. "Gemini HTTP 503 after 3 attempts"). */
  technicalDetail?: string;
  icon?: 'circle' | 'triangle';
  compact?: boolean;
}

export const AlertBanner: React.FC<AlertBannerProps> = ({
  message,
  stageLabel,
  technicalDetail,
  icon = 'circle',
  compact = false,
}) => {
  const Icon = icon === 'triangle' ? AlertTriangle : AlertCircle;
  return (
    <div
      role="alert"
      className={`${
        compact ? 'p-2.5' : 'p-3'
      } bg-danger-50 border border-danger-200 rounded-xl flex items-start gap-2.5 text-xs text-danger-800`}
    >
      <Icon className="w-4 h-4 shrink-0 text-danger mt-0.5" />
      <div className="min-w-0 flex-1 space-y-0.5">
        {stageLabel && (
          <div className="text-[10px] font-black uppercase tracking-wider text-danger">
            Stopped at: {stageLabel}
          </div>
        )}
        <p className="font-bold leading-snug">{message}</p>
        {technicalDetail && <TechnicalDetailLine detail={technicalDetail} />}
      </div>
    </div>
  );
};

/** Fine-print technical detail for bug reports. Rendered under user-facing error copy. */
export const TechnicalDetailLine: React.FC<{ detail: string; className?: string }> = ({
  detail,
  className = '',
}) => (
  <p
    className={`text-[10px] font-mono font-normal leading-snug opacity-75 break-words ${className}`.trim()}
  >
    Technical detail: {detail}
  </p>
);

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
