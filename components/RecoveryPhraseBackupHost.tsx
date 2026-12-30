'use client';

import { useState } from 'react';
import { useDeviceIdentity } from '@/lib/useDeviceIdentity';
import { acknowledgeRecoveryBackup } from '@/lib/deviceAuth';
import { RecoveryPhraseBackupModal } from './RecoveryPhraseBackupModal';

/**
 * App-root watcher that opens the backup sheet once per newly generated recovery phrase.
 * Lives beside `RedactionWarmup` in the root layout so any first page load (Explore or a
 * permalink) surfaces the phrase before the citizen navigates away.
 */
export function RecoveryPhraseBackupHost() {
  const { recoveryPhrase, recoveryBackupPending } = useDeviceIdentity();
  const [dismissedPhrase, setDismissedPhrase] = useState<string | null>(null);

  if (!recoveryPhrase) return null;

  const isOpen = recoveryBackupPending && dismissedPhrase !== recoveryPhrase;
  // Mount only while open so the checkbox and copy feedback start fresh on every open.
  if (!isOpen) return null;

  return (
    <RecoveryPhraseBackupModal
      isOpen
      phrase={recoveryPhrase}
      onDismiss={() => {
        setDismissedPhrase(recoveryPhrase);
        void acknowledgeRecoveryBackup().catch(() => {
          // A storage failure leaves the pending flag; the sheet stays closed this session.
        });
      }}
    />
  );
}
