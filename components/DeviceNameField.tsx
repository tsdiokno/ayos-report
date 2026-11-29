'use client';

import React from 'react';
import { useDeviceIdentity } from '@/lib/useDeviceIdentity';
import { ALIAS_PLACEHOLDER } from '@/lib/constants';

interface DeviceNameFieldProps {
  label?: React.ReactNode;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  focusBorderClass?: string;
  id?: string;
  required?: boolean;
  error?: string;
}

/**
 * Silent-registration username input.
 * Requires a valid username/alias on first submission when the device is not yet bound.
 * Once bound to the device on any submission, it populates with the locked username,
 * grays out, and remains permanently uneditable on this device.
 */
export const DeviceNameField: React.FC<DeviceNameFieldProps> = ({
  label,
  value,
  onChange,
  placeholder = ALIAS_PLACEHOLDER,
  focusBorderClass = 'focus:border-yellow-400',
  id,
  required = false,
  error,
}) => {
  const { username, isLocked } = useDeviceIdentity();
  const isBound = Boolean(isLocked && username);

  return (
    <div>
      {label && (
        <label htmlFor={id} className="block text-xs font-bold text-stone-950 mb-1">
          {label}
        </label>
      )}
      <input
        id={id}
        type="text"
        maxLength={32}
        required={required && !isBound}
        value={isBound ? username || '' : value}
        onChange={(e) => {
          if (!isBound) {
            onChange(e.target.value);
          }
        }}
        placeholder={placeholder}
        disabled={isBound}
        readOnly={isBound}
        aria-readonly={isBound}
        aria-invalid={Boolean(error && !isBound)}
        tabIndex={isBound ? -1 : undefined}
        autoComplete="off"
        className={`w-full h-10 px-3 text-xs rounded-xl border transition-colors ${
          isBound
            ? 'bg-stone-200/80 border-stone-300/70 text-stone-500 cursor-not-allowed select-none opacity-85'
            : error
            ? 'bg-danger-50/60 border-danger text-stone-950 placeholder-stone-400 focus:outline-none focus:border-danger'
            : `bg-stone-100 border-stone-200 text-stone-950 placeholder-stone-400 focus:outline-none ${focusBorderClass} focus:bg-stone-50`
        }`}
      />
      {error && !isBound && (
        <p className="mt-1 text-[11px] font-semibold text-danger leading-snug">{error}</p>
      )}
    </div>
  );
};
