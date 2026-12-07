'use client';

import React from 'react';
import { X } from 'lucide-react';
import { Button } from '../Button';

interface FilterChipProps {
  label: string;
  onRemove: () => void;
  removeAriaLabel: string;
  icon?: React.ReactNode;
  tone?: 'yellow' | 'positive' | 'danger';
}

const TONE_CLASSES: Record<NonNullable<FilterChipProps['tone']>, string> = {
  yellow: 'bg-yellow-100 text-yellow-900 border-yellow-300',
  positive: 'bg-positive-100 text-positive-800 border-positive-300',
  danger: 'bg-danger-100 text-danger-800 border-danger-300',
};

export const FilterChip: React.FC<FilterChipProps> = ({
  label,
  onRemove,
  removeAriaLabel,
  icon,
  tone = 'yellow',
}) => {
  return (
    <span
      className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-xl filter-control-text font-medium border ${TONE_CLASSES[tone]}`}
    >
      {icon}
      <span>{label}</span>
      <Button
        variant="ghost"
        size="inline"
        shape="pill"
        onClick={onRemove}
        className="w-4 h-4 hover:text-stone-950 ml-0.5"
        aria-label={removeAriaLabel}
      >
        <X className="w-3 h-3" />
      </Button>
    </span>
  );
};
