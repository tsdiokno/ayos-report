'use client';

import React, { useState } from 'react';
import { KeyRound } from 'lucide-react';
import { ModalShell } from './ModalShell';
import { AlertBanner, ModalHeader } from './ModalPrimitives';
import { SubmissionGate } from './SubmissionGate';
import { useSubmissionGate } from '@/hooks/useSubmissionGate';
import { Button } from './Button';
import { adoptRestoredAccount, getSignedDeviceHeaders } from '@/lib/deviceAuth';
import { getVerifySessionHeaders } from '@/lib/verifySession';
import {
  computeLegacyAliasHash,
  isLegacyMigrationOpenClient,
  legacyMigrationSunsetDateLabel,
  normalizeLegacyAlias,
} from '@/lib/legacyAlias';

const MIGRATION_PATH = '/api/device/migrate-identity';

const ERROR_COPY: Record<string, string> = {
  legacy_handle_not_found:
    "We couldn't find that handle. Check it for typos, or it may already be migrated.",
  ambiguous_handle: 'That handle is shared by more than one device and cannot be restored.',
  migration_closed: 'Legacy handles are no longer accepted. Start fresh with a new recovery phrase.',
  key_already_attached: 'That recovery phrase is already attached to another account.',
  already_migrated: 'This handle has already been migrated to another recovery phrase.',
  invalid_handle: 'Enter your old handle (for example bayani-482913).',
};

/**
 * Temporary entry point for citizens who saved a pre-migration `word-nnnnnn` handle on a
 * device that no longer holds its original keypair. Disappears once the sunset date passes
 * (`LEGACY_MIGRATION_SUNSET_AT`).
 */
export const LegacyHandleMigration: React.FC = () => {
  const [isOpen, setIsOpen] = useState(false);
  const [handleInput, setHandleInput] = useState('');
  const [errorMessage, setErrorMessage] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [recoveredPhrase, setRecoveredPhrase] = useState('');
  const gate = useSubmissionGate({ action: 'legacy_handle_migrate' });
  const sunsetLabel = legacyMigrationSunsetDateLabel();

  if (!isLegacyMigrationOpenClient()) return null;

  const closeModal = () => {
    setIsOpen(false);
    setErrorMessage('');
    setHandleInput('');
    setRecoveredPhrase('');
    setIsSubmitting(false);
  };

  const submit = async () => {
    if (isSubmitting || !gate.isReady) return;
    const canonical = normalizeLegacyAlias(handleInput);
    if (!canonical) {
      setErrorMessage(ERROR_COPY.invalid_handle);
      return;
    }
    setErrorMessage('');
    setIsSubmitting(true);
    try {
      const legacyAliasHash = await computeLegacyAliasHash(canonical);
      if (!legacyAliasHash) {
        setErrorMessage(ERROR_COPY.invalid_handle);
        return;
      }
      const accountKey = await import('@/lib/accountKey');
      const recoveryPhrase = accountKey.generateRecoveryPhrase();
      const derived = await accountKey.deriveAccountKeyFromPhrase(recoveryPhrase);

      const signed = await getSignedDeviceHeaders('POST', MIGRATION_PATH);
      const res = await fetch(MIGRATION_PATH, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...signed,
          ...getVerifySessionHeaders(),
        },
        credentials: 'same-origin',
        cache: 'no-store',
        body: JSON.stringify({
          legacyAliasHash,
          recoveryPublicKeyJwk: derived.publicKeyJwk,
        }),
      });
      const data = (await res.json().catch(() => null)) as
        | { ok?: boolean; accountId?: string; error?: string; turnstileRequired?: boolean }
        | null;

      if (!res.ok || !data?.accountId) {
        if (data?.turnstileRequired) gate.reverify();
        setErrorMessage(
          ERROR_COPY[data?.error || ''] || 'Could not restore that handle. Please try again.'
        );
        return;
      }

      await adoptRestoredAccount(data.accountId, recoveryPhrase);
      setRecoveredPhrase(recoveryPhrase);
      setHandleInput('');
    } catch {
      setErrorMessage('Could not restore that handle. Please check your connection and try again.');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="px-4 sm:px-0">
      <div className="flex items-center justify-between gap-3 rounded-2xl border border-stone-200 bg-stone-50 px-3.5 py-2.5">
        <p className="text-[11px] text-stone-600 leading-relaxed">
          Saved an old handle? Restore it before {sunsetLabel}.
        </p>
        <Button
          variant="default"
          size="sm"
          className="shrink-0 whitespace-nowrap"
          onClick={() => setIsOpen(true)}
        >
          <KeyRound className="w-3.5 h-3.5" />
          Restore handle
        </Button>
      </div>

      <ModalShell
        isOpen={isOpen}
        onClose={closeModal}
        maxWidthClass="sm:max-w-md"
        ariaLabelledBy="legacy-handle-migration-title"
      >
        <ModalHeader onClose={closeModal}>
          <div className="flex items-center gap-1.5 text-xs font-bold text-stone-700">
            <KeyRound className="w-4 h-4 text-yellow-600" />
            <span>Legacy handle</span>
          </div>
        </ModalHeader>

        <div className="p-5 space-y-4">
          <div className="space-y-1.5">
            <h2
              id="legacy-handle-migration-title"
              className="text-lg font-black text-stone-950 leading-snug"
            >
              Restore an old handle
            </h2>
            <p className="text-xs text-stone-700 leading-relaxed">
              Enter your old handle once to carry it over. After {sunsetLabel}, legacy handles
              stop working — you will save a new recovery phrase to use from then on.
            </p>
          </div>

          {recoveredPhrase ? (
            <div className="space-y-3">
              <AlertBanner message="Handle restored. Save this recovery phrase — it is the only way back into this account." />
              <p className="text-sm font-bold text-stone-900 break-words">{recoveredPhrase}</p>
              <Button variant="default" size="md" className="w-full" onClick={closeModal}>
                Done
              </Button>
            </div>
          ) : (
            <>
              <div className="space-y-1.5">
                <label
                  htmlFor="legacy-handle-input"
                  className="text-[11px] font-bold text-stone-700"
                >
                  Old handle
                </label>
                <input
                  id="legacy-handle-input"
                  type="text"
                  value={handleInput}
                  autoComplete="off"
                  autoCapitalize="none"
                  spellCheck={false}
                  placeholder="bayani-482913"
                  onChange={(e) => setHandleInput(e.target.value)}
                  className="w-full h-11 px-3 filter-control-text bg-stone-100 border border-stone-200 rounded-xl text-stone-950 focus:outline-none focus:border-yellow-400 focus:bg-stone-50 transition-colors font-medium"
                />
              </div>

              {errorMessage && <AlertBanner message={errorMessage} />}

              <SubmissionGate gate={gate}>
                <Button
                  variant="positive"
                  size="md"
                  className="w-full"
                  disabled={isSubmitting || !gate.isReady}
                  onClick={submit}
                >
                  {isSubmitting ? 'Restoring…' : 'Restore handle'}
                </Button>
              </SubmissionGate>
            </>
          )}
        </div>
      </ModalShell>
    </div>
  );
};
