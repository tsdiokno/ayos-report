'use client';

import React, { useCallback, useEffect, useRef } from 'react';
import { Check, Download, Loader2, RotateCw, Share2 } from 'lucide-react';
import type { UrbanReport } from '@/lib/types';
import { useReportShare, type ReportShareStatus } from '@/hooks/useReportShare';
import { Button, type ButtonSize } from './Button';

interface ShareReportButtonProps {
  report: UrbanReport;
  /** Photo to rasterize; defaults to the report's primary photo. */
  imageUrl?: string;
  size?: ButtonSize;
  className?: string;
}

interface ShareStatusPresentation {
  label: string;
  /** Secondary text shown beside the label on wider viewports. */
  hint?: string;
  ariaLabel: string;
  icon: React.ReactNode;
  positive: boolean;
}

function describeShareStatus(status: ReportShareStatus): ShareStatusPresentation {
  switch (status) {
    case 'preparing':
      return {
        label: 'Preparing',
        ariaLabel: 'Preparing the share image',
        icon: <Loader2 className="w-3.5 h-3.5 animate-spin" />,
        positive: false,
      };
    case 'sharing':
      return {
        label: 'Sharing',
        ariaLabel: 'Opening the share sheet',
        icon: <Loader2 className="w-3.5 h-3.5 animate-spin" />,
        positive: false,
      };
    case 'shared':
      return {
        label: 'Shared!',
        ariaLabel: 'Report shared',
        icon: <Check className="w-3.5 h-3.5 stroke-[2.5]" />,
        positive: true,
      };
    case 'caption_copied':
      return {
        label: 'Caption copied',
        hint: ' — paste in your post',
        ariaLabel: 'Share image sent. Caption and link copied — paste them into your post.',
        icon: <Check className="w-3.5 h-3.5 stroke-[2.5]" />,
        positive: true,
      };
    case 'downloaded':
      return {
        label: 'Image saved',
        ariaLabel: 'Share image downloaded and link copied',
        icon: <Download className="w-3.5 h-3.5 stroke-[2.5]" />,
        positive: true,
      };
    case 'copied':
      return {
        label: 'Link copied',
        ariaLabel: 'Report link copied to the clipboard',
        icon: <Check className="w-3.5 h-3.5 stroke-[2.5]" />,
        positive: true,
      };
    case 'retry':
      return {
        label: 'Tap again',
        ariaLabel: 'Tap Share again to open the share sheet',
        icon: <RotateCw className="w-3.5 h-3.5" />,
        positive: false,
      };
    case 'error':
      return {
        label: 'Try again',
        ariaLabel: 'Sharing failed. Try again',
        icon: <RotateCw className="w-3.5 h-3.5" />,
        positive: false,
      };
    default:
      return {
        label: 'Share',
        ariaLabel: 'Share report',
        icon: <Share2 className="w-3.5 h-3.5" />,
        positive: false,
      };
  }
}

/**
 * The single Share entry point for a report: native sheet with the rendered card, or a
 * download + copy-link fallback. The card is warmed on pointer/focus intent so the sheet can
 * open inside the tap gesture.
 */
export const ShareReportButton: React.FC<ShareReportButtonProps> = ({
  report,
  imageUrl,
  size = 'md',
  className,
}) => {
  const { status, isBusy, warm, share } = useReportShare(report, imageUrl);
  const presentation = describeShareStatus(status);
  const buttonRef = useRef<HTMLButtonElement | null>(null);

  const handleClick = useCallback(() => {
    void share();
  }, [share]);

  // A sheet that needs a second tap leaves focus on the button, so warm it again right away.
  useEffect(() => {
    if (status === 'retry') buttonRef.current?.focus({ preventScroll: true });
  }, [status]);

  return (
    <Button
      ref={buttonRef}
      variant={presentation.positive ? 'positive' : 'default'}
      size={size}
      onClick={handleClick}
      onPointerDown={warm}
      onMouseEnter={warm}
      onFocus={warm}
      disabled={isBusy}
      aria-label={presentation.ariaLabel}
      aria-busy={isBusy}
      className={className}
    >
      {presentation.icon}
      <span aria-live="polite">
        {presentation.label}
        {presentation.hint ? (
          <span className="hidden sm:inline font-medium opacity-80">{presentation.hint}</span>
        ) : null}
      </span>
    </Button>
  );
};
