'use client';

import React, { useMemo, useState } from 'react';
import {
  AppWindow,
  CheckCircle2,
  Download,
  ExternalLink,
  MoreVertical,
  PlusSquare,
  Share,
  Smartphone,
} from 'lucide-react';
import { ModalShell } from './ModalShell';
import { ModalHeader } from './ModalPrimitives';
import { Button } from './Button';
import { getPlatformInstallCopy, type DetectedPlatform } from '@/lib/installPlatform';
import { getInstallGuide, type InstallStepIcon } from '@/lib/installInstructions';
import { APP_NAME } from '@/lib/brand';

interface InstallAppModalProps {
  isOpen: boolean;
  onClose: () => void;
  detectedPlatform: DetectedPlatform;
  canTriggerNativePrompt: boolean;
  onTriggerNativeInstall: () => Promise<'accepted' | 'dismissed' | 'unavailable'>;
  onSuppressPermanently: () => void;
}

function StepIcon({ icon }: { icon: InstallStepIcon }) {
  const iconClass = 'w-4 h-4 text-yellow-600 shrink-0';
  switch (icon) {
    case 'share':
      return <Share className={iconClass} />;
    case 'menu':
      return <MoreVertical className={iconClass} />;
    case 'install':
      return <PlusSquare className={iconClass} />;
    case 'dock':
      return <AppWindow className={iconClass} />;
    case 'external':
      return <ExternalLink className={iconClass} />;
    case 'check':
      return <CheckCircle2 className={iconClass} />;
  }
}

export const InstallAppModal: React.FC<InstallAppModalProps> = ({
  isOpen,
  onClose,
  detectedPlatform,
  canTriggerNativePrompt,
  onTriggerNativeInstall,
  onSuppressPermanently,
}) => {
  const [isPrompting, setIsPrompting] = useState(false);

  const guide = useMemo(
    () => getInstallGuide(detectedPlatform.os, detectedPlatform.browser),
    [detectedPlatform.os, detectedPlatform.browser]
  );
  const copy = useMemo(
    () => getPlatformInstallCopy(detectedPlatform.os),
    [detectedPlatform.os]
  );

  const handleNativeInstall = async () => {
    setIsPrompting(true);
    try {
      await onTriggerNativeInstall();
    } finally {
      setIsPrompting(false);
    }
  };

  return (
    <ModalShell
      isOpen={isOpen}
      onClose={onClose}
      maxWidthClass="sm:max-w-lg"
      bgClass="bg-stone-100"
      ariaLabelledBy="install-app-modal-title"
    >
      <ModalHeader onClose={onClose} closeAriaLabel="Close install instructions">
        <div className="flex items-center gap-2">
          <Smartphone className="w-4 h-4 text-yellow-600 shrink-0" />
          <h2 id="install-app-modal-title" className="text-base font-bold text-stone-950">
            Install {APP_NAME} as an App
          </h2>
        </div>
      </ModalHeader>

      <div className="overflow-y-auto p-4 sm:p-5 flex-1 space-y-3">
        {canTriggerNativePrompt && (
          <div className="bg-yellow-50 border border-yellow-200 rounded-xl p-3.5 flex items-center justify-between gap-3">
            <div className="space-y-0.5 min-w-0">
              <p className="text-xs font-black text-stone-950">One-tap install</p>
              <p className="text-[11px] text-stone-700 leading-snug">
                {copy.oneTapSubtitle}
              </p>
            </div>
            <Button
              variant="accent"
              size="sm"
              isLoading={isPrompting}
              onClick={handleNativeInstall}
              leftIcon={<Download className="w-3.5 h-3.5" />}
              className="shrink-0 whitespace-nowrap"
            >
              Install now
            </Button>
          </div>
        )}

        {!guide.supportsDirectInstall && (
          <p className="text-xs sm:text-[13px] font-medium text-stone-800 px-0.5 leading-relaxed">
            {guide.summary}
          </p>
        )}

        <ol className="space-y-2.5">
          {guide.steps.map((step, index) => (
            <li
              key={step.title}
              className="bg-stone-50 border border-stone-200 rounded-xl p-3.5 flex items-start gap-3 shadow-2xs"
            >
              <span className="w-6 h-6 rounded-full bg-yellow-100 border border-yellow-300 text-yellow-800 text-xs font-black flex items-center justify-center shrink-0 mt-0.5">
                {index + 1}
              </span>
              <div className="flex-1 min-w-0 space-y-1">
                <div className="flex items-center gap-1.5">
                  <StepIcon icon={step.icon} />
                  <h3 className="text-xs sm:text-sm font-black text-stone-950 leading-snug">
                    {step.title}
                  </h3>
                </div>
                <p className="text-xs text-stone-700 leading-relaxed">{step.detail}</p>
              </div>
            </li>
          ))}
        </ol>
      </div>

      {/* Footer */}
      <div className="border-t border-stone-200 bg-stone-50 px-4 sm:px-5 py-3 flex items-center justify-between gap-3 shrink-0">
        <Button
          variant="ghost"
          size="sm"
          onClick={onSuppressPermanently}
          className="text-xs text-stone-600 hover:text-stone-950"
        >
          Don&apos;t show again
        </Button>
        <Button variant="default" size="sm" onClick={onClose} className="px-5">
          Done
        </Button>
      </div>
    </ModalShell>
  );
};
