'use client';

import React, { useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { ArrowRight, Download, Smartphone, X } from 'lucide-react';
import { Button } from './Button';
import { getPlatformInstallCopy, type DeviceOS } from '@/lib/installPlatform';
import { APP_NAME } from '@/lib/brand';

interface InstallAppBannerProps {
  isVisible: boolean;
  os?: DeviceOS;
  canTriggerNativePrompt?: boolean;
  onTriggerNativeInstall?: () => Promise<'accepted' | 'dismissed' | 'unavailable'>;
  onOpenInstructions: () => void;
  onDismiss: () => void;
  onSuppressPermanently: () => void;
}

export const InstallAppBanner: React.FC<InstallAppBannerProps> = ({
  isVisible,
  os = 'unknown',
  canTriggerNativePrompt = false,
  onTriggerNativeInstall,
  onOpenInstructions,
  onDismiss,
  onSuppressPermanently,
}) => {
  const prefersReducedMotion = useReducedMotion();
  const [isPrompting, setIsPrompting] = useState(false);
  const copy = getPlatformInstallCopy(os);

  const handlePrimaryAction = async () => {
    if (canTriggerNativePrompt && onTriggerNativeInstall) {
      setIsPrompting(true);
      try {
        const outcome = await onTriggerNativeInstall();
        if (outcome === 'unavailable') {
          onOpenInstructions();
        }
      } finally {
        setIsPrompting(false);
      }
      return;
    }
    onOpenInstructions();
  };

  return (
    <AnimatePresence initial={false}>
      {isVisible && (
        <motion.section
          role="region"
          aria-label={`Install ${APP_NAME} as an app`}
          initial={prefersReducedMotion ? { opacity: 1 } : { opacity: 0, y: -8 }}
          animate={{ opacity: 1, y: 0 }}
          exit={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, y: -6 }}
          transition={{ duration: 0.18, ease: 'easeOut' }}
          className="relative mb-3 sm:mb-4 bg-stone-50 border border-stone-200 rounded-xl shadow-2xs p-3.5 sm:p-4"
        >
          <div className="flex items-start gap-3 pr-7">
            <div className="w-10 h-10 rounded-xl bg-yellow-400 text-white flex items-center justify-center shrink-0 shadow-xs">
              <Smartphone className="w-5 h-5 stroke-[2.2]" />
            </div>

            <div className="flex-1 min-w-0 space-y-2">
              <div className="space-y-0.5">
                <h2 className="text-sm font-black text-stone-950 leading-snug">
                  Install {APP_NAME} as an app
                </h2>
                <p className="text-xs text-stone-700 leading-relaxed">
                  {copy.bannerSubtitle}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2.5 pt-0.5">
                <Button
                  variant={canTriggerNativePrompt ? 'accent' : 'default'}
                  size="xs"
                  isLoading={isPrompting}
                  onClick={handlePrimaryAction}
                  leftIcon={
                    canTriggerNativePrompt ? <Download className="w-3.5 h-3.5" /> : undefined
                  }
                  rightIcon={
                    !canTriggerNativePrompt ? <ArrowRight className="w-3.5 h-3.5" /> : undefined
                  }
                  className="text-stone-950 whitespace-nowrap"
                >
                  {canTriggerNativePrompt ? 'Install app' : 'How to install'}
                </Button>

                <Button
                  variant="link"
                  size="inline"
                  onClick={onSuppressPermanently}
                  className="text-[11px] font-semibold text-stone-500 hover:text-stone-900 underline underline-offset-2 px-1 py-1"
                >
                  Don&apos;t show again
                </Button>
              </div>
            </div>
          </div>

          <Button
            variant="ghost"
            size="icon-xs"
            shape="pill"
            onClick={onDismiss}
            aria-label="Dismiss install banner"
            title="Dismiss"
            className="absolute top-2.5 right-2.5 text-stone-500 hover:text-stone-950"
          >
            <X className="w-4 h-4" />
          </Button>
        </motion.section>
      )}
    </AnimatePresence>
  );
};
