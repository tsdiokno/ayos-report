'use client';

import React, { useState } from 'react';
import { MapPin, CheckCircle2 } from 'lucide-react';
import { UrbanReport } from '@/lib/types';
import { useDeviceIdentity } from '@/lib/useDeviceIdentity';
import { sanitizeUsername } from '@/lib/security';
import { DeviceNameField } from './DeviceNameField';
import { UsernamePromptDialog } from './UsernamePromptDialog';
import type { ModerationErrorCode, ModerationField } from '@/lib/moderation/types';
import { ModalShell } from './ModalShell';
import { AlertBanner, ModalHeader } from './ModalPrimitives';
import { resolveEffectiveAlias, validateSubmitterAlias } from '@/lib/aliasGate';
import { ALIAS_PLACEHOLDER } from '@/lib/constants';
import { Button } from './Button';

interface BeenHereModalProps {
  isOpen: boolean;
  onClose: () => void;
  report: UrbanReport;
  onToggleBeenHere: (
    candidateUsername?: string
  ) => Promise<{
    ok: boolean;
    error?: string;
    field?: ModerationField;
    code?: ModerationErrorCode;
    terminal?: boolean;
  }> | void;
}

export const BeenHereModal: React.FC<BeenHereModalProps> = ({
  isOpen,
  onClose,
  report,
  onToggleBeenHere,
}) => {
  const { username: lockedUsername, isLocked: isUsernameLocked } = useDeviceIdentity();
  const [nameInput, setNameInput] = useState('');
  const [errorMessage, setErrorMessage] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isAliasPromptOpen, setIsAliasPromptOpen] = useState(false);

  const handleClose = () => {
    setErrorMessage('');
    setIsSubmitting(false);
    setIsAliasPromptOpen(false);
    onClose();
  };

  if (!isOpen) return null;

  const isConfirmed = !!report.userVerified;

  const executeYesConfirmation = async (aliasOverride?: string) => {
    if (isConfirmed || isSubmitting) return;
    const chosen = resolveEffectiveAlias({
      isUsernameLocked,
      lockedUsername,
      aliasOverride,
      inputAlias: nameInput,
    });
    const aliasCheck = validateSubmitterAlias({
      isUsernameLocked,
      rawAlias: chosen,
      requireNonEmptyPrompt: false,
    });
    if (!aliasCheck.ok) {
      setErrorMessage(aliasCheck.message || 'Please enter a valid name or alias (at least 2 characters).');
      return;
    }
    if (typeof window !== 'undefined' && 'vibrate' in navigator) {
      try {
        navigator.vibrate(25);
      } catch {}
    }
    setErrorMessage('');
    setIsSubmitting(true);
    try {
      const result = await onToggleBeenHere(chosen);
      if (result && !result.ok) {
        setErrorMessage(result.error || 'Could not confirm right now. Please try again.');
        return;
      }
      setNameInput('');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleYes = async () => {
    if (isConfirmed || isSubmitting) return;
    if (!isUsernameLocked && !sanitizeUsername(nameInput)) {
      setIsAliasPromptOpen(true);
      return;
    }
    await executeYesConfirmation();
  };

  const handleNo = async () => {
    if (isConfirmed && !isSubmitting) {
      if (typeof window !== 'undefined' && 'vibrate' in navigator) {
        try {
          navigator.vibrate(25);
        } catch {}
      }
      setErrorMessage('');
      setIsSubmitting(true);
      try {
        const result = await onToggleBeenHere();
        if (result && !result.ok) {
          setErrorMessage(result.error || 'Could not update confirmation right now.');
        }
      } finally {
        setIsSubmitting(false);
      }
    }
  };

  return (
    <ModalShell
      isOpen={isOpen}
      onClose={handleClose}
      maxWidthClass="sm:max-w-md"
      ariaLabelledBy="been-here-title"
      closeOnEscape={!isAliasPromptOpen}
      extraOverlay={
        <UsernamePromptDialog
          isOpen={isAliasPromptOpen}
          actionLabel="Confirm"
          initialValue={nameInput}
          onConfirm={async (confirmedUsername) => {
            setIsAliasPromptOpen(false);
            setNameInput(confirmedUsername);
            await executeYesConfirmation(confirmedUsername);
          }}
          onCancel={() => setIsAliasPromptOpen(false)}
        />
      }
    >
        {/* Header */}
        <ModalHeader onClose={handleClose}>
          <div className="flex items-center gap-1.5 text-xs text-stone-500 font-medium">
            <MapPin className="w-3.5 h-3.5 text-stone-400" />
            <span className="truncate max-w-[240px] sm:max-w-xs">{report.location.city}</span>
          </div>
        </ModalHeader>

        {/* Modal Body */}
        <div className="p-5 space-y-4">
          <div className="space-y-1.5">
            <h2 id="been-here-title" className="text-lg sm:text-xl font-black text-stone-950 leading-snug flex items-center gap-2">
              {isConfirmed ? (
                <>
                  <CheckCircle2 className="w-5 h-5 text-positive shrink-0" />
                  <span>Thank you for confirming</span>
                </>
              ) : (
                <span>Have you seen this in person?</span>
              )}
            </h2>

            <p className="text-xs font-semibold text-stone-700 line-clamp-2 leading-relaxed">
              <span className="text-stone-400 font-semibold tabular-nums mr-1.5">
                #{report.id}
              </span>
              <span>{report.displayTitle}</span>
            </p>

            <p className="text-xs text-stone-700 pt-1 leading-relaxed">
              {isConfirmed
                ? "Your confirmation helps verify this report is still active. Tap \"No, I haven't\" to undo this, or Cancel to close."
                : "Please only tap Yes if you've seen this yourself. Your confirmation helps verify this report is still active."}
            </p>
          </div>

          {(isUsernameLocked || Boolean(sanitizeUsername(nameInput))) && (
            <DeviceNameField
              value={nameInput}
              onChange={setNameInput}
              placeholder={ALIAS_PLACEHOLDER}
              focusBorderClass="focus:border-yellow-400"
              label="Your Alias"
            />
          )}

          {errorMessage && <AlertBanner message={errorMessage} />}

          {/* Buttons depending on confirmation state */}
          {isConfirmed ? (
            <div className="flex items-center gap-2.5 pt-2">
              <Button
                variant="default"
                size="md"
                onClick={handleNo}
                disabled={isSubmitting}
                className="flex-1 text-stone-800"
              >
                {isSubmitting ? 'Removing...' : "No, I haven't"}
              </Button>
              <Button
                variant="default"
                size="md"
                onClick={handleClose}
                className="flex-1"
              >
                Cancel
              </Button>
            </div>
          ) : (
            <div className="flex items-center gap-2.5 pt-2">
              <Button
                variant="default"
                size="md"
                onClick={handleYes}
                disabled={isSubmitting}
                className="flex-1"
              >
                {isSubmitting ? 'Saving...' : 'Yes'}
              </Button>
              <Button
                variant="default"
                size="md"
                onClick={handleClose}
                className="flex-1 text-stone-800"
              >
                Cancel
              </Button>
            </div>
          )}
        </div>
    </ModalShell>
  );
};
