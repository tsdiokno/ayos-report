'use client';

import React, { useRef } from 'react';
import { CheckCircle2, Upload, Camera } from 'lucide-react';
import { UrbanReport } from '@/lib/types';
import { formatCoordPair } from '@/lib/phBounds';
import { LocationMapPicker } from './LocationMapPicker';
import { isTurnstileMissingInProd } from './TurnstileWidget';
import { FixLikelihoodBanner } from './fix/FixLikelihoodBanner';
import { MarkFixedSuccessView } from './fix/MarkFixedSuccessView';
import { PhotoPreviewFrame } from './upload/PhotoPreviewFrame';
import { LocationPermissionModal } from './upload/LocationPermissionModal';
import { ModalShell } from './ModalShell';
import { AlertBanner, ModalHeader, ModalActions, ModalBody, TerminalBlockCard } from './ModalPrimitives';
import { FailureReferenceLine } from './FailureReferenceLine';
import {
  useMarkFixedForm,
  VoteFixedPayload,
  VoteFixedResult,
} from '@/hooks/useMarkFixedForm';
import { useSubmissionGate } from '@/hooks/useSubmissionGate';
import { SubmissionGate } from './SubmissionGate';
import { Button } from './Button';
import { ToneStatusCard } from './ToneStatusCard';

interface MarkFixedModalProps {
  isOpen: boolean;
  onClose: () => void;
  report: UrbanReport;
  onVoteFixed: (params: VoteFixedPayload) => Promise<VoteFixedResult> | VoteFixedResult;
  /**
   * Proof photo chosen through the native picker before this sheet opened (`lib/photoPicker.ts`).
   * Staged once, after the submission gate is ready; reset by the caller on close. `null` keeps
   * the optional-photo state the sheet opens with when the picker was cancelled.
   */
  initialPhotoFile?: File | null;
}

export const MarkFixedModal: React.FC<MarkFixedModalProps> = ({
  isOpen,
  onClose,
  report,
  onVoteFixed,
  initialPhotoFile = null,
}) => {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const cameraInputRef = useRef<HTMLInputElement>(null);
  const gate = useSubmissionGate({ action: 'submit_fix' });
  const form = useMarkFixedForm({
    report,
    onClose,
    onVoteFixed,
    // Stage 2 is verify-gated, so the auto-staged proof waits for the device to be verified.
    initialPhotoFile: gate.isReady ? initialPhotoFile : null,
  });
  /** The photo-step error already renders inside the preview overlay, so skip the banner. */
  const isPhotoErrorShownInOverlay = form.photoOverlay?.kind === 'error';

  /** Overlay CTA: re-pick here (the inputs live here), retry the step in the form hook. */
  const handleOverlayAction = () => {
    if (
      form.photoOverlay &&
      form.photoOverlay.kind !== 'busy' &&
      form.photoOverlay.action?.kind === 'choose_another'
    ) {
      fileInputRef.current?.click();
      return;
    }
    form.handleRetryPhotoStep();
  };

  return (
    <ModalShell
      isOpen={isOpen}
      onClose={form.handleResetAndClose}
      backdropClassName="bg-stone-950/60 animate-fadeIn"
      panelClassName="overflow-hidden"
      ariaLabelledBy="mark-fixed-modal-title"
    >
      {/* Header */}
      <ModalHeader
        onClose={form.handleResetAndClose}
        className="p-4 sm:p-5 sticky top-0 bg-stone-50/95 backdrop-blur-xs z-10"
      >
        <div className="flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-full bg-positive text-white flex items-center justify-center font-bold border border-positive-600/30">
            ✓
          </div>
          <h2
            id="mark-fixed-modal-title"
            className="text-base sm:text-lg font-black text-stone-950 leading-tight"
          >
            Is this issue fixed?
          </h2>
        </div>
      </ModalHeader>

      {/* Body */}
      <ModalBody space="md">
        {form.terminalBlockMessage ? (
          <TerminalBlockCard
            message={form.terminalBlockMessage}
            onClose={form.handleResetAndClose}
            compact
          />
        ) : form.submissionResult?.submitted ? (
          <MarkFixedSuccessView
            isLikelyFixed={form.submissionResult.isLikelyFixed}
            onDone={form.handleResetAndClose}
          />
        ) : (
          <form onSubmit={form.handleSubmit} className="space-y-4">
            {!form.systemStatus.canSubmit && (
              <AlertBanner
                message={
                  form.systemStatus.reason ||
                  'Read-only mode active: fix submissions are temporarily paused while traffic cools down. Public map browsing remains online.'
                }
              />
            )}
            <SubmissionGate gate={gate}>
            {/* Step 1: Snap the Fix (Optional) */}
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <label className="text-xs font-bold text-stone-950">
                  1. Snap the Fix <span className="text-stone-500 font-semibold">(Optional)</span>
                </label>
              </div>

              {form.previewUrl || form.photoOverlay ? (
                <div className="relative">
                  <PhotoPreviewFrame
                    previewUrl={form.previewUrl || ''}
                    overlay={form.photoOverlay}
                    onOverlayAction={handleOverlayAction}
                    hasError={isPhotoErrorShownInOverlay}
                    alt="Fix proof"
                  />
                  {form.photoOverlay?.kind !== 'busy' && (
                    <div className="absolute top-2 right-2 flex items-center gap-1.5">
                      <Button
                        variant="overlay"
                        size="xs"
                        shape="square"
                        onClick={() => fileInputRef.current?.click()}
                      >
                        Change
                      </Button>
                      {form.previewUrl && (
                        <Button
                          variant="overlay"
                          size="xs"
                          shape="square"
                          onClick={() => {
                            form.handleRemovePhoto();
                            if (fileInputRef.current) fileInputRef.current.value = '';
                            if (cameraInputRef.current) cameraInputRef.current.value = '';
                          }}
                        >
                          Remove
                        </Button>
                      )}
                    </div>
                  )}
                </div>
              ) : (
                <div
                  className={`border-2 border-dashed rounded-xl p-4 text-center transition-colors bg-stone-100 space-y-2.5 ${
                    form.fieldErrors.photo ? 'border-stone-200' : 'border-stone-300'
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-center gap-2.5">
                    <Button
                      variant="surface"
                      size="sm"
                      onClick={() => cameraInputRef.current?.click()}
                      className="flex-1 min-w-[130px] min-h-[40px]"
                    >
                      <Camera className="w-4 h-4 text-stone-800" />
                      <span>Take Photo</span>
                    </Button>
                    <Button
                      variant="surface"
                      size="sm"
                      onClick={() => fileInputRef.current?.click()}
                      className="flex-1 min-w-[130px] min-h-[40px] text-stone-900"
                    >
                      <Upload className="w-4 h-4" />
                      <span>Choose Photo</span>
                    </Button>
                  </div>
                </div>
              )}

              {/* Support reference: under the preview, never inside or over it. */}
              <FailureReferenceLine facts={form.photoReferenceReport} className="px-0.5" />

              <input
                ref={cameraInputRef}
                type="file"
                accept="image/*"
                capture="environment"
                onChange={(e) => form.handleFileChange(e, 'camera')}
                className="hidden"
              />
              <input
                ref={fileInputRef}
                type="file"
                accept="image/*"
                onChange={(e) => form.handleFileChange(e, 'upload')}
                className="hidden"
              />

              {form.requiresExplicitFixPin && (
                <div className="space-y-2.5 pt-1">
                  <ToneStatusCard
                    toneClassName={
                      form.hasUserPinnedFixInPh && form.isFixPinInPh
                        ? 'bg-positive-50 border-positive-300 text-positive-900'
                        : form.flaggedFixMetaStatus === 'outside_ph'
                        ? 'bg-danger-50 border-danger-200 text-danger-900'
                        : 'bg-yellow-50 border-yellow-300 text-yellow-950'
                    }
                    space="tight"
                    title={
                      form.flaggedFixMetaStatus === 'outside_ph'
                        ? `Photo metadata is outside the Philippines${
                            form.flaggedFixCoords
                              ? ` (${formatCoordPair(
                                  form.flaggedFixCoords.lat,
                                  form.flaggedFixCoords.lng
                                )})`
                              : ''
                          }`
                        : 'No location metadata found in this photo'
                    }
                  >
                    <p className="text-[11px] opacity-90 leading-snug">
                      {form.hasUserPinnedFixInPh && form.isFixPinInPh
                        ? 'Location confirmed inside the Philippines.'
                        : 'If this is a legitimate photo of the fix, pin its Philippine location on the map below.'}
                    </p>
                  </ToneStatusCard>

                  <LocationMapPicker
                    initialCoordinates={form.reportAnchorCoords}
                    originalPhotoCoordinates={form.reportAnchorCoords}
                    requiresExplicitPin={true}
                    hasUserPinned={form.hasUserPinnedFixInPh}
                    onLocationChange={form.handleFixPinChange}
                  />
                </div>
              )}
            </div>

            {/* Step 2: Short Note */}
            <div>
              <label className="block text-xs font-bold text-stone-950 mb-1">
                2. Short Note <span className="text-stone-400 font-normal">(optional)</span>
              </label>
              <input
                type="text"
                value={form.notes}
                onChange={(e) => {
                  form.setNotes(e.target.value);
                  if (form.fieldErrors.comment) {
                    form.setFieldErrors((prev) => ({ ...prev, comment: undefined }));
                  }
                  if (form.errorMessage) form.setErrorMessage('');
                }}
                placeholder="e.g., Repaved with fresh asphalt this morning"
                aria-invalid={Boolean(form.fieldErrors.comment)}
                className={`w-full h-10 px-3 text-xs rounded-xl text-stone-950 placeholder-stone-400 focus:outline-none transition-colors border ${
                  form.fieldErrors.comment
                    ? 'bg-danger-50/60 border-danger focus:border-danger'
                    : 'bg-stone-100 border-stone-200 focus:border-positive focus:bg-stone-50'
                }`}
              />
              {form.fieldErrors.comment && (
                <p className="mt-1 text-[11px] font-semibold text-danger leading-snug">
                  {form.fieldErrors.comment}
                </p>
              )}
            </div>

            {form.showLikelihoodCard && (
              <FixLikelihoodBanner
                isInferringGeo={form.isInferringGeo}
                assessment={form.assessment}
              />
            )}

            {form.errorMessage && !isPhotoErrorShownInOverlay && (
              <div className="space-y-1.5">
                <AlertBanner message={form.errorMessage} />
                <FailureReferenceLine facts={form.bannerFailureReport} className="px-1" />
              </div>
            )}

            <ModalActions>
              <Button
                variant="default"
                size="md"
                onClick={form.handleResetAndClose}
                className="text-stone-800"
              >
                Cancel
              </Button>

              <Button
                type="submit"
                variant="default"
                size="md"
                disabled={
                  !form.systemStatus.canSubmit ||
                  form.isCompressing ||
                  form.photoCheckPhase === 'verifying' ||
                  form.photoCheckPhase === 'upload_failed' ||
                  form.isSubmitting ||
                  isTurnstileMissingInProd
                }
                className="flex-1 font-black gap-2"
              >
                <CheckCircle2 className="w-4 h-4 text-stone-800" />
                <span>
                  {!form.systemStatus.canSubmit
                    ? 'Submissions Paused'
                    : form.isSubmitting
                    ? 'Submitting...'
                    : 'Submit as Fixed'}
                </span>
              </Button>
            </ModalActions>
            </SubmissionGate>
          </form>
        )}
      </ModalBody>

      <LocationPermissionModal
        isOpen={form.isLocationPermissionOpen}
        onAllow={form.handleLocationPermissionAllow}
        onDismiss={form.handleLocationPermissionDismiss}
      />
    </ModalShell>
  );
};
