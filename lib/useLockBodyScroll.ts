'use client';

import { useEffect } from 'react';

/**
 * Disables main viewport/body scrolling when a modal is open,
 * ensuring only local scrolling within the modal is active.
 * Restores original overflow and padding upon modal close or unmount.
 */
export function useLockBodyScroll(isLocked: boolean) {
  useEffect(() => {
    if (!isLocked) return;

    const originalOverflow = document.body.style.overflow;
    const originalPaddingRight = document.body.style.paddingRight;

    // Compensate only if hiding body overflow actually changed viewport clientWidth
    const prevClientWidth = document.documentElement.clientWidth;
    document.body.style.overflow = 'hidden';
    const widthDelta = document.documentElement.clientWidth - prevClientWidth;
    if (widthDelta > 0) {
      document.body.style.paddingRight = `${widthDelta}px`;
    }

    return () => {
      document.body.style.overflow = originalOverflow;
      document.body.style.paddingRight = originalPaddingRight;
    };
  }, [isLocked]);
}
