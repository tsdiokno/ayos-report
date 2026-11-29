'use client';

import React, { useEffect, useRef, useState } from 'react';
import { User, Check } from 'lucide-react';
import { ModalShell } from './ModalShell';
import { AlertBanner, ModalHeader } from './ModalPrimitives';
import { validateSubmitterAlias } from '@/lib/aliasGate';
import { ALIAS_NON_ANON_INVALID_MESSAGE, ALIAS_PLACEHOLDER } from '@/lib/constants';
import { Button } from './Button';

interface UsernamePromptDialogProps {
  isOpen: boolean;
  actionLabel?: string;
  initialValue?: string;
  onConfirm: (username: string) => void;
  onCancel: () => void;
}

/**
 * First-time silent registration dialog triggered at the final stage of submission
 * when no username/alias has been bound to this device yet.
 */
export const UsernamePromptDialog: React.FC<UsernamePromptDialogProps> = (props) => {
  if (!props.isOpen) return null;
  return <UsernamePromptDialogContent {...props} />;
};

const UsernamePromptDialogContent: React.FC<UsernamePromptDialogProps> = ({
  actionLabel = 'Continue',
  initialValue = '',
  onConfirm,
  onCancel,
}) => {
  const [alias, setAlias] = useState(initialValue);
  const [error, setError] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      inputRef.current?.focus();
    }, 30);
    return () => window.clearTimeout(timer);
  }, []);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const check = validateSubmitterAlias({
      isUsernameLocked: false,
      rawAlias: alias,
      requireNonEmptyPrompt: false,
      enforceNonAnonymous: true,
    });
    if (!check.ok) {
      setError(check.message || ALIAS_NON_ANON_INVALID_MESSAGE);
      inputRef.current?.focus();
      return;
    }
    setError('');
    onConfirm(check.alias);
  };

  return (
    <ModalShell
      isOpen={true}
      onClose={onCancel}
      zIndexClass="z-[60]"
      backdropClassName="bg-stone-950/65 animate-fadeIn"
      panelClassName="overflow-hidden"
      maxWidthClass="sm:max-w-sm"
      ariaLabelledBy="username-prompt-title"
      captureEscape={true}
      lockBodyScroll={false}
    >
        <ModalHeader onClose={onCancel} closeAriaLabel="Cancel" className="px-4 py-3.5">
          <div className="flex items-center gap-2">
            <div className="w-7 h-7 rounded-full bg-yellow-400 text-white flex items-center justify-center border border-yellow-500/40 shrink-0">
              <User className="w-4 h-4 text-white" />
            </div>
            <h3
              id="username-prompt-title"
              className="text-sm sm:text-base font-black text-stone-950"
            >
              Choose Your Alias
            </h3>
          </div>
        </ModalHeader>

        <form onSubmit={handleSubmit} className="p-4 sm:p-5 space-y-3.5">
          <p className="text-xs text-stone-600 leading-relaxed">
            A username or alias is required before submitting. Once saved, it stays tied to this device and cannot be edited later.
          </p>

          <div>
            <label
              htmlFor="device-alias-prompt-input"
              className="block text-xs font-bold text-stone-950 mb-1"
            >
              Your Alias <span className="text-danger">*</span>
            </label>
            <input
              ref={inputRef}
              id="device-alias-prompt-input"
              type="text"
              required
              minLength={2}
              maxLength={32}
              value={alias}
              onChange={(e) => {
                setAlias(e.target.value);
                if (error) setError('');
              }}
              placeholder={ALIAS_PLACEHOLDER}
              autoComplete="off"
              className="w-full h-10 px-3 text-xs sm:text-sm bg-stone-100 border border-stone-200 rounded-xl text-stone-950 placeholder-stone-400 focus:outline-none focus:border-yellow-400 focus:bg-stone-50 transition-colors font-medium"
            />
          </div>

          {error && <AlertBanner message={error} compact />}

          <div className="pt-1 flex items-center gap-2.5">
            <Button
              variant="default"
              size="sm"
              onClick={onCancel}
              className="h-10 px-4 text-stone-800"
            >
              Cancel
            </Button>
            <Button
              type="submit"
              variant="default"
              size="sm"
              className="flex-1 h-10 px-4 font-black"
            >
              <Check className="w-4 h-4 stroke-[2.5] text-stone-950" />
              <span>Save &amp; {actionLabel}</span>
            </Button>
          </div>
        </form>
    </ModalShell>
  );
};
