'use client';

import React, { useState } from 'react';
import { Camera, CheckCircle2 } from 'lucide-react';
import type { MediaSlide } from '@/lib/reportDetailUtils';
import { formatActivityTimestamp } from '@/lib/activityFormat';
import { purgeCachedMediaIf451 } from '@/lib/r2ClientUpload';
import { Button } from '../Button';

interface ReportMediaViewerProps {
  reportId: string;
  displayTitle: string;
  mediaItems: MediaSlide[];
  activeIndex: number;
  onSelectIndex: (index: number) => void;
}

export const ReportMediaViewer: React.FC<ReportMediaViewerProps> = ({
  reportId,
  displayTitle,
  mediaItems,
  activeIndex,
  onSelectIndex,
}) => {
  const [failedImages, setFailedImages] = useState<Record<string, boolean>>({});
  const safeMediaIndex = Math.max(0, Math.min(activeIndex, mediaItems.length - 1));
  const activeMedia = mediaItems[safeMediaIndex];
  const isImageBroken = !activeMedia?.imageUrl || Boolean(failedImages[activeMedia.id]);

  return (
    <div className="rounded-xl overflow-hidden border border-stone-200 bg-stone-50 shadow-2xs">
      <div className="relative w-full aspect-[16/10] bg-stone-200/70 flex items-center justify-center overflow-hidden">
        {!isImageBroken ? (
          /* eslint-disable-next-line @next/next/no-img-element */
          <img
            key={activeMedia.id}
            src={activeMedia.imageUrl}
            alt={
              activeMedia.kind === 'proof'
                ? `${activeMedia.label} for #${reportId} ${displayTitle}`
                : `#${reportId} ${displayTitle}`
            }
            className="w-full h-full object-cover"
            referrerPolicy="no-referrer"
            onError={() => {
              setFailedImages((prev) => ({ ...prev, [activeMedia.id]: true }));
              void purgeCachedMediaIf451({
                url: activeMedia.imageUrl,
                reportId,
                proofId: activeMedia.kind === 'proof' ? activeMedia.id : undefined,
              });
            }}
          />
        ) : (
          <div className="flex flex-col items-center justify-center text-stone-400 text-xs gap-1.5">
            <Camera className="w-7 h-7" />
            <span>Photo unavailable</span>
          </div>
        )}
      </div>

      {mediaItems.length > 1 && (
        <div
          role="tablist"
          aria-label="Switch between issue and fix proof photos"
          className="flex items-center gap-1.5 p-1.5 neu-well overflow-x-auto"
        >
          {mediaItems.map((slide, idx) => {
            const isActive = idx === safeMediaIndex;
            return (
              <Button
                key={slide.id}
                variant="segment"
                size="sm"
                shape="square"
                role="tab"
                aria-selected={isActive}
                active={isActive}
                onClick={() => onSelectIndex(idx)}
                className="flex-1 min-w-fit min-h-[40px] px-3.5 py-1.5 whitespace-nowrap shrink-0"
              >
                <span>{slide.label}</span>
              </Button>
            );
          })}
        </div>
      )}

      {activeMedia?.kind === 'proof' && (
        <div className="px-3.5 py-2.5 bg-stone-100/80 border-t border-stone-200 space-y-1">
          <p className="text-xs font-medium text-stone-900 leading-relaxed">
            &ldquo;{activeMedia.notes || 'Citizen photo verifying the repair.'}&rdquo;
          </p>
          <div className="flex items-center gap-1.5 text-[11px] text-stone-500 flex-wrap">
            <CheckCircle2 className="w-3.5 h-3.5 text-positive shrink-0" />
            <span className="font-semibold text-stone-700">
              {activeMedia.isAuthored ? 'You' : 'Someone'}
            </span>
            <span aria-hidden="true">·</span>
            <span className="tabular-nums" suppressHydrationWarning>
              {formatActivityTimestamp(activeMedia.submittedAt)}
            </span>
          </div>
        </div>
      )}
    </div>
  );
};
