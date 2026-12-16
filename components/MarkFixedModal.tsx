'use client';

import React from 'react';
import { CheckCircle2 } from 'lucide-react';
import { UrbanReport } from '@/lib/types';
import { formatCoordPair } from '@/lib/phBounds';
import { LocationMapPicker } from './LocationMapPicker';
import { isTurnstileMissingInProd } from './TurnstileWidget';
import { FixLikelihoodBanner } from './fix/FixLikelihoodBanner';
import { MarkFixedSuccessView } from './fix/MarkFixedSuccessView';
import { PhotoUploadSection } from './upload/PhotoUploadSection';
import { LocationPermissionModal } from './upload/LocationPermissionModal';
import { ModalShell } from './ModalShell';
import { AlertBanner, ModalHeader, ModalActions, ModalBody, TerminalBlockCard } from './ModalPrimitives';
import { FailureReferenceLine } from './FailureReferenceLine';
import { useMarkFixedForm, VoteFixedPayload, VoteFixedResult } from '@/hooks/useMarkFixedForm';
import { useSubmissionGate } from '@/hooks/useSubmissionGate';
import { SubmissionGate } from './SubmissionGate';
import { Button } from './Button';
import { ToneStatusCard } from './ToneStatusCard';

interface MarkFixedModalProps {
  isOpen: boolean;
  onClose: () => void;
  report: UrbanReport;
  onVoteFixed: (params: VoteFixedPayload) => Promise<VoteFixedResult> | VoteFixedResult;
}

export const MarkFixedModal: React.FC<MarkFixedModalProps> = ({
  isOpen,
  onClose,
  report,
  onVoteFixed,
}) => {
  const form = useMarkFixedForm({ report, onClose, onVoteFixed });
  const gate = useSubmissionGate({ action: 'submit_fix' });
  /** The photo-step error already renders inside the preview overlay, so skip the banner. */
  const isPhotoErrorShownInOverlay = form.photoOverlay?.kind === 'error';

  return (
    <ModalShell
      isOpen={isOpen}
      onClose={form.handleResetAndClose}
      backdropClassName="bg-stone-950/60 animate-fadeIn"
      panelClassName="overflow-hidden"
      ariaLabelledBy="mark-fixed-modal-title"
    >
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

      <ModalBody space="md">
        {form.terminalBlockMessage ? (
          <TerminalBlockCard
            message={form.terminalBlockMessage}
            onClose={form.handleResetAndClose}
            compact
          />
        ) : form.submissionResult?.submitted ? (
          <MarkFixedSuccessView onDone={form.handleResetAndClose} />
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
              <PhotoUploadSection
                previewUrl={form.previewUrl}
                overlay={form.photoOverlay}
                onRetryStep={form.handleRetryPhotoStep}
                imageSizeKb={form.imageSizeKb}
                failureReport={form.photoReferenceReport}
                onFileChange={form.handleFileChange}
                onPresetSelect={() => {}}
                showSamples={false}
                onRemove={form.photoDataUrl ? form.handleRemovePhoto : undefined}
                labelHint="(optional)"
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

              <FixLikelihoodBanner isInferringGeo={form.isInferringGeo} />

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
