'use client';

import React, { useState } from 'react';
import { KeyRound } from 'lucide-react';
import { ModalShell } from './ModalShell';
import {
  AlertBanner,
  ModalBody,
  ModalFooter,
  ModalHeader,
  ModalTitle,
} from './ModalPrimitives';
import { Button } from './Button';
import { normalizeRecoveryPhrase } from '@/lib/accountKey';
import { restoreAccountFromPhrase } from '@/lib/deviceAuth';

interface RestoreRecoveryPhraseModalProps {
  isOpen: boolean;
  onClose: () => void;
  onRestored?: () => void;
}

const RESTORE_ERROR_MESSAGES: Record<string, string> = {
  invalid_phrase: 'Enter your 12-word recovery phrase. Each word must match your backup.',
  restore_disabled: 'Restoring an identity is turned off right now.',
  account_not_found: 'No account matches that recovery phrase. Check the words and try again.',
  network_error: 'Could not reach the server. Check your connection and try again.',
  restore_failed: 'Could not restore your identity. Please try again.',
};

/**
 * Restores an existing identity onto this device from its recovery phrase. The phrase is
 * normalized and validated locally first (pasted line breaks, extra spaces and capitals are
 * fine), so a typo never hits the network; only the derived public key is sent.
 */
export const RestoreRecoveryPhraseModal: React.FC<RestoreRecoveryPhraseModalProps> = ({
  isOpen,
  onClose,
  onRestored,
}) => {
  const [phrase, setPhrase] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [isRestoring, setIsRestoring] = useState(false);

  const handleClose = () => {
    if (isRestoring) return;
    onClose();
  };

  const handleSubmit = async () => {
    if (isRestoring) return;
    if (normalizeRecoveryPhrase(phrase).length === 0) {
      setError(RESTORE_ERROR_MESSAGES.invalid_phrase);
      return;
    }
    setError(null);
    setIsRestoring(true);
    try {
      const result = await restoreAccountFromPhrase(phrase);
      setIsRestoring(false);
      if (!result.ok) {
        setError(
          RESTORE_ERROR_MESSAGES[result.error] || RESTORE_ERROR_MESSAGES.restore_failed
        );
        return;
      }
      onRestored?.();
      onClose();
    } catch {
      setIsRestoring(false);
      setError(RESTORE_ERROR_MESSAGES.restore_failed);
    }
  };

  return (
    <ModalShell
      isOpen={isOpen}
      onClose={handleClose}
      closeOnBackdropClick={!isRestoring}
      closeOnEscape={!isRestoring}
      maxWidthClass="sm:max-w-lg"
    >
      <ModalHeader onClose={handleClose} closeAriaLabel="Close restore identity">
        <ModalTitle icon={KeyRound}>Restore your identity</ModalTitle>
      </ModalHeader>

      <ModalBody space="md">
        <p className="text-xs sm:text-sm text-stone-700 leading-relaxed">
          Enter the 12-word recovery phrase you saved. It restores this identity, your saved
          views and your activity on this device. Spaces, line breaks and capitals do not
          matter.
        </p>

        {error && <AlertBanner message={error} />}

        <div className="space-y-1.5">
          <label
            htmlFor="restore-recovery-phrase"
            className="block text-xs font-bold text-stone-700"
          >
            Recovery phrase
          </label>
          <textarea
            id="restore-recovery-phrase"
            value={phrase}
            onChange={(e) => {
              setPhrase(e.target.value);
              if (error) setError(null);
            }}
            rows={3}
            autoComplete="off"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            disabled={isRestoring}
            placeholder="Enter your 12-word recovery phrase"
            className="w-full p-3 text-xs sm:text-sm leading-relaxed bg-stone-100 border border-stone-200 rounded-xl text-stone-950 placeholder-stone-400 focus:outline-none focus:border-yellow-400 focus:bg-stone-50 transition-colors resize-none"
          />
        </div>
      </ModalBody>

      <ModalFooter padding="compact" align="end" gap="tight">
        <Button
          variant="default"
          size="md"
          onClick={handleClose}
          disabled={isRestoring}
          className="text-xs whitespace-nowrap"
        >
          Cancel
        </Button>
        <Button
          variant="default"
          size="md"
          onClick={() => void handleSubmit()}
          isLoading={isRestoring}
          className="text-xs whitespace-nowrap"
        >
          Restore
        </Button>
      </ModalFooter>
    </ModalShell>
  );
};
