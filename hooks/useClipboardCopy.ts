'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { copyTextToClipboard } from '@/lib/clipboard';
import { COPY_CONFIRM_RESET_MS } from '@/lib/constants';

/**
 * "Tap to copy" feedback shared by every copy control (`ReportCopyIdButton`, the failure
 * reference line): writes through `lib/clipboard.ts`, flips a `copied` flag for one bounded beat,
 * and cancels the timer on unmount so a closed modal cannot set state afterwards.
 */
export function useClipboardCopy(resetMs: number = COPY_CONFIRM_RESET_MS) {
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, []);

  const copy = useCallback(
    async (text: string): Promise<boolean> => {
      const didCopy = await copyTextToClipboard(text);
      if (!didCopy) return false;
      setCopied(true);
      if (timerRef.current) clearTimeout(timerRef.current);
      timerRef.current = setTimeout(() => setCopied(false), resetMs);
      return true;
    },
    [resetMs]
  );

  return { copied, copy };
}
