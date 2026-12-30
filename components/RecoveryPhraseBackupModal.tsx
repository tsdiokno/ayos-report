'use client';

import React, { useMemo, useState } from 'react';
import { Check, Copy, Download, KeyRound } from 'lucide-react';
import { ModalShell } from './ModalShell';
import { ModalBody, ModalFooter, ModalHeader, ModalTitle } from './ModalPrimitives';
import { Button } from './Button';
import { SurfaceCard } from './SurfaceCard';
import { useClipboardCopy } from '@/hooks/useClipboardCopy';
import { APP_NAME } from '@/lib/brand';

interface RecoveryPhraseBackupModalProps {
  isOpen: boolean;
  phrase: string;
  onDismiss: () => void;
}

const RECOVERY_BACKUP_FILENAME = 'civic-reporter-recovery-phrase.txt';

/**
 * One-time (and re-openable) backup sheet for a newly generated recovery phrase: shows the
 * 12 numbered words, offers copy + `.txt` download, and refuses to dismiss until the citizen
 * confirms they saved it. There is no password reset, so the checkbox is the gate.
 */
export const RecoveryPhraseBackupModal: React.FC<RecoveryPhraseBackupModalProps> = ({
  isOpen,
  phrase,
  onDismiss,
}) => {
  const [acknowledged, setAcknowledged] = useState(false);
  const { copied, copy } = useClipboardCopy();

  const words = useMemo(
    () => phrase.trim().split(/\s+/).filter(Boolean),
    [phrase]
  );
  const canonicalPhrase = useMemo(() => words.join(' '), [words]);

  const handleDownload = () => {
    const lines = [
      `${APP_NAME} recovery phrase`,
      '',
      'Keep this private. Anyone with this phrase can restore your identity and activity.',
      'There is no password reset. Never share it or store it in email or chat.',
      '',
      ...words.map((word, index) => `${index + 1}. ${word}`),
      '',
    ];
    const blob = new Blob([lines.join('\n')], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = RECOVERY_BACKUP_FILENAME;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 0);
  };

  const handleClose = () => {
    if (acknowledged) onDismiss();
  };

  return (
    <ModalShell
      isOpen={isOpen}
      onClose={handleClose}
      closeOnBackdropClick={acknowledged}
      closeOnEscape={acknowledged}
      maxWidthClass="sm:max-w-lg"
    >
      <ModalHeader onClose={handleClose} closeAriaLabel="Close recovery phrase backup">
        <ModalTitle icon={KeyRound}>Save your recovery phrase</ModalTitle>
      </ModalHeader>

      <ModalBody space="md">
        <div className="space-y-1.5">
          <p className="text-xs sm:text-sm text-stone-700 leading-relaxed">
            This 12-word phrase is the only way to restore your identity, saved views and
            activity on another device. Write it down or save the file somewhere private.
          </p>
          <p className="text-[11px] font-bold text-stone-600">
            There is no password reset.
          </p>
        </div>

        <SurfaceCard padding="md" className="rounded-xl border border-stone-200">
          <ol className="grid grid-cols-2 sm:grid-cols-3 gap-2">
            {words.map((word, index) => (
              <li
                key={`${index}-${word}`}
                className="flex items-baseline gap-1.5 text-xs sm:text-sm"
              >
                <span className="w-5 shrink-0 text-right font-semibold text-stone-400 tabular-nums">
                  {index + 1}.
                </span>
                <span className="font-bold text-stone-950 break-words">{word}</span>
              </li>
            ))}
          </ol>
        </SurfaceCard>

        <div className="flex items-center gap-2.5">
          <Button
            variant="default"
            size="md"
            onClick={() => void copy(canonicalPhrase)}
            className="flex-1 text-xs whitespace-nowrap"
          >
            {copied ? (
              <Check className="w-3.5 h-3.5" />
            ) : (
              <Copy className="w-3.5 h-3.5" />
            )}
            <span>{copied ? 'Copied' : 'Copy'}</span>
          </Button>
          <Button
            variant="default"
            size="md"
            onClick={handleDownload}
            className="flex-1 text-xs whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Download .txt</span>
          </Button>
        </div>

        <label className="flex items-start gap-2.5 p-3 bg-stone-100 border border-stone-200 rounded-modal-card squircle text-xs text-stone-800 cursor-pointer select-none">
          <input
            type="checkbox"
            checked={acknowledged}
            onChange={(e) => setAcknowledged(e.target.checked)}
            className="mt-0.5 w-4 h-4 rounded border-stone-300 accent-[#ed8008] cursor-pointer shrink-0"
          />
          <span className="font-semibold leading-snug">
            I saved this phrase — I understand there is no password reset.
          </span>
        </label>
      </ModalBody>

      <ModalFooter padding="compact" align="end">
        <Button
          variant="default"
          size="md"
          onClick={handleClose}
          disabled={!acknowledged}
          className="text-xs whitespace-nowrap"
        >
          I saved it
        </Button>
      </ModalFooter>
    </ModalShell>
  );
};
