'use client';

import React from 'react';
import { ShieldCheck } from 'lucide-react';
import { TurnstileWidget, isClientTurnstileEnabled } from './TurnstileWidget';
import { AlertBanner } from './ModalPrimitives';
import { Button } from './Button';
import type { SubmissionGateApi } from '@/hooks/useSubmissionGate';

interface SubmissionGateProps {
  gate: SubmissionGateApi;
  children: React.ReactNode;
}

const STEP_LABEL_CLASS =
  'text-[10px] font-bold uppercase tracking-wider text-stone-500 flex items-center gap-1.5';

/**
 * Blocks every submission surface behind human verification only.
 *
 * Verification is a durable device property: once a device has completed it, this
 * renders nothing but the form. There is no alias step — the device's derived handle
 * (`word-nnnnnn`) is the submitter name and doubles as its recovery code.
 */
export const SubmissionGate: React.FC<SubmissionGateProps> = ({ gate, children }) => {
  if (gate.isBlocked) {
    return <AlertBanner message={gate.blockedMessage || 'Submissions are temporarily disabled.'} />;
  }

  const showVerifyStep = isClientTurnstileEnabled && !gate.isReady;

  return (
    <div className="space-y-3">
      {showVerifyStep && (
        <div className="space-y-1.5">
          <span className={STEP_LABEL_CLASS}>
            <ShieldCheck className="w-3 h-3" />
            <span>Human Verification</span>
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
              <AlertBanner message={gate.verifyError} compact />
              <Button variant="link" size="inline" onClick={gate.reverify} className="text-[11px] underline">
                Retry verification
              </Button>
            </div>
          )}
          <p className="text-[11px] text-stone-500 leading-relaxed">
            One check per device. You will not be asked again on this device.
          </p>
        </div>
      )}

      {gate.isReady ? (
        <>
          <p className="text-[11px] text-stone-500">
            Verified as <span className="font-bold text-stone-700">{gate.handle}</span>
            <button
              type="button"
              onClick={gate.reverify}
              className="ml-2 underline font-semibold text-stone-600 hover:text-stone-950"
            >
              Re-verify
            </button>
          </p>
          {children}
        </>
      ) : (
        !showVerifyStep && (
          <p className="text-[11px] text-stone-500 leading-relaxed">
            Complete human verification to continue.
          </p>
        )
      )}
    </div>
  );
};
