'use client';

import React from 'react';
import { ShieldCheck, User } from 'lucide-react';
import { TurnstileWidget, isClientTurnstileEnabled } from './TurnstileWidget';
import { DeviceNameField } from './DeviceNameField';
import { AlertBanner } from './ModalPrimitives';
import { Button } from './Button';
import { ALIAS_PLACEHOLDER } from '@/lib/constants';
import type { SubmissionGateApi } from '@/hooks/useSubmissionGate';

interface SubmissionGateProps {
  gate: SubmissionGateApi;
  children: React.ReactNode;
  /** Copy shown above the alias step for first-time users. */
  intro?: string;
}

const STEP_LABEL_CLASS =
  'text-[10px] font-bold uppercase tracking-wider text-stone-500 flex items-center gap-1.5';

/**
 * Blocks every submission surface behind alias + human verification.
 * Nothing that spends a posting resource (photo upload, photo analysis, posting) is
 * rendered until the gate is `ready`, and the verified session is what the write uses.
 */
export const SubmissionGate: React.FC<SubmissionGateProps> = ({ gate, children, intro }) => {
  if (gate.isBlocked) {
    return <AlertBanner message={gate.blockedMessage || 'Submissions are temporarily disabled.'} icon="triangle" />;
  }

  const showAliasStep = !gate.isUsernameLocked;
  const showTurnstileStep = isClientTurnstileEnabled && gate.state !== 'alias';

  return (
    <div className="space-y-3">
      {showAliasStep && (
        <div className="rounded-xl border border-stone-200 bg-stone-100 p-3 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className={STEP_LABEL_CLASS}>
              <User className="w-3 h-3" />
              <span>1 · Your Alias</span>
            </span>
            {gate.aliasConfirmed && (
              <span className="text-[11px] font-bold text-positive">Saved</span>
            )}
          </div>

          {gate.aliasConfirmed ? (
            <p className="text-xs font-bold text-stone-950">{gate.effectiveAlias}</p>
          ) : (
            <>
              <p className="text-[11px] text-stone-600 leading-relaxed">
                {intro ||
                  'Choose the alias that will be tied to this device. It cannot be changed later.'}
              </p>
              <DeviceNameField
                value={gate.alias}
                onChange={gate.setAlias}
                placeholder={ALIAS_PLACEHOLDER}
                focusBorderClass="focus:border-yellow-400"
                error={gate.aliasError}
                id="submission-gate-alias"
              />
              <Button
                variant="default"
                size="sm"
                fullWidth
                onClick={gate.confirmAlias}
                disabled={!gate.alias.trim() || gate.aliasError !== ''}
              >
                Continue
              </Button>
            </>
          )}
        </div>
      )}

      {showTurnstileStep && (
        <div className="space-y-1.5">
          <span className={STEP_LABEL_CLASS}>
            <ShieldCheck className="w-3 h-3" />
            <span>{showAliasStep ? '2 · Human Verification' : 'Human Verification'}</span>
          </span>
          <TurnstileWidget
            action={gate.action}
            resetCounter={gate.resetCounter}
            onTokenChange={gate.onTurnstileToken}
          />
          {gate.isMinting && (
            <p className="text-[11px] font-semibold text-stone-500">Verifying…</p>
          )}
          {gate.verifyError && (
            <div className="space-y-1.5">
              <AlertBanner message={gate.verifyError} icon="triangle" compact />
              <Button variant="link" size="inline" onClick={gate.reverify} className="text-[11px] underline">
                Retry verification
              </Button>
            </div>
          )}
        </div>
      )}

      {gate.isReady ? (
        <>
          {gate.isUsernameLocked && (
            <p className="text-[11px] text-stone-500">
              Verified as <span className="font-bold text-stone-700">{gate.effectiveAlias}</span>
              <button
                type="button"
                onClick={gate.reverify}
                className="ml-2 underline font-semibold text-stone-600 hover:text-stone-950"
              >
                Re-verify
              </button>
            </p>
          )}
          {children}
        </>
      ) : (
        <p className="text-[11px] text-stone-500 leading-relaxed">
          {showAliasStep && !gate.aliasConfirmed
            ? 'Enter your alias to continue.'
            : 'Complete human verification to continue.'}
        </p>
      )}
    </div>
  );
};
