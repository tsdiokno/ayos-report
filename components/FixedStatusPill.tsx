import React from 'react';

interface FixedStatusPillProps {
  tone?: 'muted' | 'surface';
}

export const FixedStatusPill: React.FC<FixedStatusPillProps> = ({ tone = 'muted' }) => {
  const bgClass = tone === 'surface' ? 'bg-stone-50' : 'bg-stone-100';

  return (
    <span
      className={`inline-flex items-center align-middle relative -top-px px-2 py-0.5 mr-2 rounded-full ${bgClass} border border-stone-200 text-positive-600 font-bold text-xs leading-none`}
    >
      Fixed
    </span>
  );
};
