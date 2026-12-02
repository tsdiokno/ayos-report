'use client';

import React from 'react';
import { RefreshCw, Check, ArrowLeftRight } from 'lucide-react';
import { IssueCategory, AgencyId, UrbanReport } from '@/lib/types';
import { AGENCIES, CATEGORY_LABELS } from '@/lib/agencies';
import { resolveRegionalAgencyInfo } from '@/lib/phProvincialAgencies';
import { LocationMapPicker } from './LocationMapPicker';
import { sanitizeUsername } from '@/lib/security';
import { DeviceNameField } from './DeviceNameField';
import { UsernamePromptDialog } from './UsernamePromptDialog';
import { TurnstileWidget, isTurnstileMissingInProd } from './TurnstileWidget';
import { PhotoUploadSection } from './upload/PhotoUploadSection';
import { DuplicateMatchBanner } from './upload/DuplicateMatchBanner';
import { UploadSuccessView } from './upload/UploadSuccessView';
import { LocationPermissionModal } from './upload/LocationPermissionModal';
import { ModalShell } from './ModalShell';
import { AlertBanner, ModalHeader, TerminalBlockCard } from './ModalPrimitives';
import { ALIAS_PLACEHOLDER, REPORT_DESCRIPTION_MAX_LENGTH } from '@/lib/constants';
import { useUploadReportForm, UploadModerationActionResult } from '@/hooks/useUploadReportForm';
import { Button } from './Button';

interface UploadModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSubmitReport: (
    report: UrbanReport,
    turnstileToken?: string,
    candidateUsername?: string,
    moderationImageDataUrl?: string,
    clientClipChecked?: boolean,
    moderationMeta?: {
      r2Key?: string;
      csamProbeToken?: string;
      photoClearanceToken?: string;
      draftDeleteToken?: string;
    }
  ) => Promise<UploadModerationActionResult> | void;
  existingReports?: UrbanReport[];
  onUpvoteExistingReport?: (
    reportId: string,
    candidateUsername?: string
  ) => Promise<UploadModerationActionResult> | void;
}

export const UploadModal: React.FC<UploadModalProps> = ({
  isOpen,
  onClose,
  onSubmitReport,
  existingReports = [],
  onUpvoteExistingReport,
}) => {
  const form = useUploadReportForm({
    onClose,
    onSubmitReport,
    existingReports,
    onUpvoteExistingReport,
  });

  // Nothing is shown or pre-filled until a photo is staged AND validated (isPhotoVerified).
  // Gates the map/detected-address readout and all AI-derived description cards.
  const hasStagedPhoto = form.isPhotoVerified;
  const canResetDescription =
    hasStagedPhoto &&
    Boolean(form.aiSuggestedDescription) &&
    form.description.trim() !== form.aiSuggestedDescription.trim();
  const canResetCategory =
    hasStagedPhoto &&
    Boolean(form.aiSuggestedCategory) &&
    form.category !== form.aiSuggestedCategory;

  const agencyLocationContext = {
    city: form.selectedCityName,
    province: form.selectedProvince,
    regionId: form.selectedRegionId,
    coordinates: form.mapCoordinates,
  };
  const baseAssignedAgency = AGENCIES[form.assignedAgency] || AGENCIES.LGU_BARANGAY;
  const resolvedAgency = resolveRegionalAgencyInfo(baseAssignedAgency, agencyLocationContext);
  // The hook sets submitError and fieldErrors[field] to the same message for field-tagged
  // failures. When that message already renders inline, skip the bottom banner to avoid a duplicate alert.
  const isSubmitErrorShownInline =
    Boolean(form.submitError) &&
    Object.values(form.fieldErrors).some((message) => message === form.submitError);
  const showAgencyAdjustmentControls =
    hasStagedPhoto && !form.isManualOverride && Boolean(form.agencyAdjustment);

  return (
    <ModalShell
      isOpen={isOpen}
      onClose={form.handleModalClose}
      maxWidthClass="sm:max-w-xl"
      backdropClassName="bg-stone-950/60"
      panelClassName="overflow-hidden"
      closeOnEscape={!form.aliasPromptMode}
      extraOverlay={
        <UsernamePromptDialog
          isOpen={Boolean(form.aliasPromptMode)}
          actionLabel={
            form.aliasPromptMode?.type === 'upvote_existing' ? 'Confirm Same Issue' : 'Post Report'
          }
          initialValue={form.reporterName}
          onConfirm={form.handleAliasPromptConfirm}
          onCancel={() => form.setAliasPromptMode(null)}
        />
      }
    >
      {/* Header */}
      <ModalHeader onClose={form.handleModalClose} className="px-5 py-4">
        <h2 className="text-base sm:text-lg font-black text-stone-950 tracking-tight">
          {form.submittedReport
            ? form.submittedAsExisting
              ? 'Thank you!'
              : 'Report Posted'
            : 'Report an Issue'}
        </h2>
      </ModalHeader>

      {form.submittedReport ? (
        <UploadSuccessView
          report={form.submittedReport}
          mode={form.submittedAsExisting ? 'confirmed_existing' : 'submitted'}
          onDone={form.handleModalClose}
        />
      ) : form.terminalBlockMessage ? (
        <TerminalBlockCard
          message={form.terminalBlockMessage}
          onClose={form.handleModalClose}
          icon="triangle"
        />
      ) : (
        <form onSubmit={form.handleSubmit} className="overflow-y-auto p-5 space-y-4 flex-1">
          {!form.systemStatus.canSubmit && (
            <AlertBanner
              message={
                form.systemStatus.reason ||
                'New reports are paused for now because of high traffic. You can still browse the map.'
              }
              icon="triangle"
            />
          )}

          <PhotoUploadSection
            previewUrl={form.previewUrl}
            phase={form.photoCheckPhase}
            verifyStageLabel={
              form.isCompressing
                ? 'Compressing photo…'
                : form.isModeratingPhoto
                  ? 'Checking photo…'
                  : form.isAnalyzingPhoto
                    ? 'Checking photo with AI…'
                    : undefined
            }
            imageSizeKb={form.imageSizeKb}
            isExtractingLocation={form.isExtractingLocation}
            requiresExplicitPhPin={hasStagedPhoto && form.requiresExplicitPhPin}
            hasUserPinnedInPh={form.hasUserPinnedInPh}
            isMapPinInPh={form.isMapPinInPh}
            detectedLocationMeta={form.detectedLocationMeta}
            photoError={form.fieldErrors.photo}
            photoErrorStage={
              form.fieldErrors.photo ? form.validationFailure?.stageLabel : undefined
            }
            photoErrorDetail={
              form.fieldErrors.photo ? form.validationFailure?.technicalDetail : undefined
            }
            onRetryPhoto={() => {
              if (form.photoCheckPhase === 'upload_failed') {
                void form.handleRetryPhotoUpload();
              } else {
                void form.handleRetryPhotoCheck();
              }
            }}
            onFileChange={form.handleFileChange}
            onPresetSelect={form.handlePresetSelect}
          />

          {hasStagedPhoto && Boolean(form.imageDataUrl) && (
          <LocationMapPicker
            initialCoordinates={form.mapCoordinates}
            initialAddress={form.presetLocationAddress}
            originalPhotoCoordinates={form.photoOriginalCoords}
            onLocationChange={form.handleMapLocationChange}
            requiresExplicitPin={form.requiresExplicitPhPin}
            hasUserPinned={form.hasUserPinnedInPh}
          />
          )}

          {/* 1. Description Summary Card (pre-filled by AI, unlocked only via Change) */}
          {hasStagedPhoto && (
          <div
            className={`rounded-xl p-3 space-y-1.5 shadow-2xs border ${
              form.fieldErrors.description
                ? 'bg-danger-50/50 border-danger'
                : 'bg-stone-100 border-stone-200'
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-[10px] font-bold uppercase tracking-wider text-stone-500 flex items-center gap-1.5">
                <span>Description</span>
                {form.isAnalyzingPhoto && (
                  <RefreshCw className="w-2.5 h-2.5 animate-spin text-stone-600" />
                )}
              </span>

              <div className="flex items-center gap-3 shrink-0">
                {canResetDescription && (
                  <Button
                    variant="link"
                    size="inline"
                    onClick={form.handleResetDescriptionToAi}
                    className="text-[11px] text-stone-500 hover:text-stone-950 underline font-medium"
                  >
                    Auto
                  </Button>
                )}
                <Button
                  variant="link"
                  size="inline"
                  onClick={form.handleToggleDescriptionEdit}
                  className="text-[11px] text-stone-500 hover:text-stone-950 underline font-medium"
                >
                  {form.isEditingDescription ? 'Done' : 'Change'}
                </Button>
              </div>
            </div>

            {form.isEditingDescription ? (
              <div className="space-y-1 pt-0.5">
                <div className="flex justify-end">
                  <span
                    className={`text-[10px] font-mono font-bold tabular-nums transition-colors ${
                      form.description.length >= REPORT_DESCRIPTION_MAX_LENGTH
                        ? 'text-danger font-black'
                        : form.description.length >= REPORT_DESCRIPTION_MAX_LENGTH - 40
                        ? 'text-yellow-600'
                        : 'text-stone-500'
                    }`}
                  >
                    {REPORT_DESCRIPTION_MAX_LENGTH - form.description.length} left
                  </span>
                </div>
                <textarea
                  rows={2}
                  maxLength={REPORT_DESCRIPTION_MAX_LENGTH}
                  value={form.description}
                  onChange={(e) => form.handleDescriptionChange(e.target.value)}
                  placeholder="Describe what is physically visible in the photo..."
                  aria-label="Issue description"
                  aria-invalid={Boolean(form.fieldErrors.description)}
                  className="w-full p-2.5 text-xs sm:text-sm rounded-lg bg-stone-50 border border-stone-200 focus:border-yellow-400 focus:outline-none text-stone-950 placeholder-stone-400 font-medium resize-none"
                  required
                />
              </div>
            ) : (
              <p
                className={`text-xs font-bold leading-snug ${
                  form.description ? 'text-stone-950' : 'text-stone-400 font-medium'
                }`}
              >
                {form.isAnalyzingPhoto
                  ? 'Detecting visible issue from photo...'
                  : form.description ||
                    (form.imageDataUrl
                      ? 'Tap Change to describe what is visible in the photo'
                      : 'Upload a photo above to auto-fill description')}
              </p>
            )}

            {form.fieldErrors.description && (
              <p className="text-[11px] font-semibold text-danger leading-snug">
                {form.fieldErrors.description}
              </p>
            )}
          </div>
          )}

          {hasStagedPhoto && form.hasSimilarMatches && !form.dismissedSimilar && (
            <DuplicateMatchBanner
              similarReports={form.similarReports}
              onDismiss={() => form.setDismissedSimilar(true)}
              onConfirmSameIssue={onUpvoteExistingReport ? form.handleUpvoteExisting : undefined}
              isConfirming={form.isConfirmingExisting}
            />
          )}

          {/* 2. Category Summary Card (pre-filled by AI, unlocked only via Change) */}
          {hasStagedPhoto && (
          <div className="bg-stone-100 border border-stone-200 rounded-xl p-3 space-y-1.5 shadow-2xs">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[10px] font-bold uppercase tracking-wider text-stone-500 flex items-center gap-1.5">
                <span>Category</span>
                {form.isAnalyzingPhoto && (
                  <RefreshCw className="w-2.5 h-2.5 animate-spin text-stone-600" />
                )}
              </span>

              <div className="flex items-center gap-3 shrink-0">
                {canResetCategory && (
                  <Button
                    variant="link"
                    size="inline"
                    onClick={form.handleResetCategoryToAi}
                    className="text-[11px] text-stone-500 hover:text-stone-950 underline font-medium"
                  >
                    Auto
                  </Button>
                )}
                {hasStagedPhoto && (
                  <Button
                    variant="link"
                    size="inline"
                    onClick={form.handleToggleCategoryEdit}
                    className="text-[11px] text-stone-500 hover:text-stone-950 underline font-medium"
                  >
                    {form.isEditingCategory ? 'Done' : 'Change'}
                  </Button>
                )}
              </div>
            </div>

            <div
              className={`text-xs font-bold leading-snug ${
                hasStagedPhoto ? 'text-stone-950' : 'text-stone-400 font-medium'
              }`}
            >
              {hasStagedPhoto
                ? CATEGORY_LABELS[form.category]?.label
                : 'Upload a photo above to auto-fill category'}
            </div>

            {hasStagedPhoto && form.isEditingCategory && (
              <select
                value={form.category}
                onChange={(e) => form.handleCategoryChange(e.target.value as IssueCategory)}
                aria-label="Select category"
                className="w-full h-9 px-2 text-xs bg-stone-50 border border-stone-200 rounded-lg text-stone-950 font-medium mt-1"
              >
                {Object.entries(CATEGORY_LABELS).map(([catKey, val]) => (
                  <option key={catKey} value={catKey}>
                    {val.label}
                  </option>
                ))}
              </select>
            )}
          </div>
          )}

          {/* 3. Responsible Agency Summary Card (deterministic Category + Map Jurisdiction + Photo Contradiction Auto-Switch) */}
          {hasStagedPhoto && (
          <div className="bg-stone-100 border border-stone-200 rounded-xl p-3 space-y-1.5 shadow-2xs">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div className="flex items-center gap-2 min-w-0 flex-wrap">
                <span className="text-[10px] font-bold uppercase tracking-wider text-stone-500">
                  Responsible Agency
                </span>
                {showAgencyAdjustmentControls && form.agencyAdjustment && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-bold bg-yellow-100 text-yellow-900 border border-yellow-300">
                    <ArrowLeftRight className="w-3 h-3 shrink-0" />
                    <span>{form.agencyAdjustment.badgeLabel}</span>
                  </span>
                )}
              </div>

              <div className="flex items-center gap-3 shrink-0">
                {showAgencyAdjustmentControls && form.agencyAdjustment && (
                  <Button
                    variant="link"
                    size="inline"
                    onClick={form.handleUseMapAgency}
                    className="text-[11px] text-stone-500 hover:text-stone-950 underline font-medium whitespace-nowrap"
                  >
                    Use{' '}
                    {
                      resolveRegionalAgencyInfo(
                        AGENCIES[form.mapBaseAgency],
                        agencyLocationContext
                      ).code
                    }
                  </Button>
                )}
                {hasStagedPhoto && (
                  <Button
                    variant="link"
                    size="inline"
                    onClick={form.handleToggleManualAgency}
                    className="text-[11px] text-stone-500 hover:text-stone-950 underline font-medium shrink-0"
                  >
                    {form.isManualOverride ? 'Auto' : 'Change'}
                  </Button>
                )}
              </div>
            </div>

            <div
              className={`text-xs font-bold leading-snug ${
                hasStagedPhoto ? 'text-stone-950' : 'text-stone-400 font-medium'
              }`}
            >
              {hasStagedPhoto
                ? `${resolvedAgency.code} · ${resolvedAgency.fullName}`
                : 'Upload a photo above to determine responsible agency'}
            </div>

            {hasStagedPhoto && form.isManualOverride && (
              <select
                value={form.assignedAgency}
                onChange={(e) => {
                  form.setAssignedAgency(e.target.value as AgencyId);
                }}
                aria-label="Select responsible agency"
                className="w-full h-9 px-2 text-xs bg-stone-50 border border-stone-200 rounded-lg text-stone-950 font-medium mt-1"
              >
                {Object.entries(AGENCIES).map(([key, ag]) => {
                  const localized = resolveRegionalAgencyInfo(ag, agencyLocationContext);
                  return (
                    <option key={key} value={key}>
                      {localized.code} - {localized.fullName}
                    </option>
                  );
                })}
              </select>
            )}
          </div>
          )}

          {hasStagedPhoto && (
          <div
            onClick={() => form.setIsSevere(!form.isSevere)}
            className="flex items-center justify-between p-3 bg-stone-100 rounded-xl cursor-pointer hover:bg-stone-200/45 transition-colors shadow-[inset_2px_2px_5px_rgba(138,131,118,0.22),inset_-2px_-2px_5px_rgba(255,253,248,0.75)] select-none"
          >
            <div>
              <span className="text-xs font-bold text-stone-950 block">Severe or dangerous</span>
              <span className="text-[11px] text-stone-500 block">
                Flag immediate safety hazard or critical risk
              </span>
            </div>

            <Button
              variant={form.isSevere ? 'danger' : 'ghost'}
              size="inline"
              shape="pill"
              role="switch"
              aria-checked={form.isSevere}
              aria-label="Severe or dangerous"
              onClick={(e) => {
                e.stopPropagation();
                form.setIsSevere(!form.isSevere);
              }}
              className={`relative inline-flex h-6 w-11 p-0.5 shrink-0 justify-start transition-colors duration-200 ease-in-out ${
                form.isSevere ? 'neu-danger' : 'neu-well hover:bg-stone-200/70'
              }`}
            >
              <span
                className={`pointer-events-none inline-block h-5 w-5 transform rounded-full neu-raised-surface transition duration-200 ease-in-out ${
                  form.isSevere ? 'translate-x-5' : 'translate-x-0'
                }`}
              />
            </Button>
          </div>
          )}

          {hasStagedPhoto && (form.isUsernameLocked ||
            Boolean(sanitizeUsername(form.reporterName)) ||
            Boolean(form.fieldErrors.username)) && (
            <DeviceNameField
              value={form.reporterName}
              onChange={(val) => {
                form.setReporterName(val);
                if (form.fieldErrors.username) {
                  form.setFieldErrors((prev) => ({ ...prev, username: undefined }));
                }
                if (form.submitError || form.validationFailure) form.clearValidationErrors();
              }}
              placeholder={ALIAS_PLACEHOLDER}
              focusBorderClass="focus:border-yellow-400"
              label="Your Alias"
              error={form.fieldErrors.username}
            />
          )}

          {hasStagedPhoto && (
          <TurnstileWidget
            action="create_report"
            resetCounter={form.turnstileResetCounter}
            onTokenChange={(token) => {
              form.setTurnstileToken(token);
              if (token && (form.submitError || form.validationFailure)) {
                form.clearValidationErrors();
              }
            }}
          />
          )}

          {form.submitError && !isSubmitErrorShownInline && (
            <AlertBanner
              message={form.validationFailure?.message || form.submitError}
              stageLabel={form.validationFailure?.stageLabel}
              technicalDetail={form.validationFailure?.technicalDetail}
              icon="triangle"
            />
          )}

          <div className="pt-2">
            <Button
              type="submit"
              variant="default"
              size="lg"
              fullWidth
              disabled={
                !form.systemStatus.canSubmit ||
                form.isSubmitting ||
                form.isCompressing ||
                form.isAnalyzingPhoto ||
                !form.isPhotoVerified ||
                isTurnstileMissingInProd
              }
            >
              <Check className="w-5 h-5 stroke-[3]" />
              <span>
                {!form.systemStatus.canSubmit
                  ? 'Submissions Paused'
                  : form.isAnalyzingPhoto
                  ? 'Analyzing Photo...'
                  : form.isSubmitting
                  ? 'Posting Report...'
                  : 'Post Report'}
              </span>
            </Button>
          </div>
        </form>
      )}

      <LocationPermissionModal
        isOpen={form.isLocationPermissionOpen}
        onAllow={form.handleLocationPermissionAllow}
        onDismiss={form.handleLocationPermissionDismiss}
      />
    </ModalShell>
  );
};
