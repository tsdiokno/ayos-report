'use client';

import React from 'react';
import type { HistoryTimelineItem } from '@/lib/reportDetailUtils';
import { formatActivityTimestamp } from '@/lib/activityFormat';

interface ReportActivityTimelineProps {
  items: HistoryTimelineItem[];
}

export const ReportActivityTimeline: React.FC<ReportActivityTimelineProps> = ({ items }) => {
  if (items.length === 0) return null;

  return (
    <section className="bg-stone-50 rounded-modal-card squircle border border-stone-200 shadow-2xs overflow-hidden">
      <div className="px-4 py-2.5 border-b border-stone-200 text-xs font-bold text-stone-900">
        Activity History
      </div>
      <ul className="divide-y divide-stone-200/80">
        {items.map((item) => (
          <li key={item.id} className="px-4 py-2.5 space-y-0.5">
            <div className="text-xs font-medium text-stone-900 leading-snug">
              {item.label}
            </div>
            <div
              className="text-[11px] text-stone-500 tabular-nums"
              suppressHydrationWarning
            >
              {formatActivityTimestamp(item.occurredAt)}
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
};
