'use client';

import React from 'react';

interface EmptyStateCardProps {
  icon: React.ReactNode;
  title: string;
  description: string;
  action?: React.ReactNode;
  paddingClass?: string;
  descriptionWidthClass?: string;
  spaceClass?: string;
}

export const EmptyStateCard: React.FC<EmptyStateCardProps> = ({
  icon,
  title,
  description,
  action,
  paddingClass = 'p-10',
  descriptionWidthClass = 'max-w-xs',
  spaceClass = 'space-y-3',
}) => {
  return (
    <div
      className={`w-full bg-stone-50 rounded-none sm:rounded-xl squircle ${paddingClass} text-center ${spaceClass} shadow-2xs border-y sm:border border-stone-200`}
    >
      {icon}
      <div className="space-y-1">
        <h3 className="text-base font-bold text-stone-950">{title}</h3>
        <p className={`text-xs text-stone-600 ${descriptionWidthClass} mx-auto leading-relaxed`}>
          {description}
        </p>
      </div>
      {action}
    </div>
  );
};
