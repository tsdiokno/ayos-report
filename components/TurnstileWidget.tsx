'use client';

import React, { useEffect, useRef, useState } from 'react';
import { ShieldCheck, AlertTriangle } from 'lucide-react';
import { IS_DUMMY_MODE_ENABLED } from '@/lib/demoConfig';

const TURNSTILE_SCRIPT_SRC =
  'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';

const SITE_KEY = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY?.trim() || '';

export const isClientTurnstileEnabled = Boolean(SITE_KEY);
export const isTurnstileMissingInProd = !IS_DUMMY_MODE_ENABLED && !SITE_KEY;

interface TurnstileApi {
  render: (
    container: HTMLElement,
    options: {
      sitekey: string;
      theme?: 'light' | 'dark' | 'auto';
      size?: 'normal' | 'compact' | 'flexible';
      action?: string;
      callback?: (token: string) => void;
      'expired-callback'?: () => void;
      'error-callback'?: () => void;
    }
  ) => string;
  reset: (widgetId?: string) => void;
  remove: (widgetId?: string) => void;
}

declare global {
  interface Window {
    turnstile?: TurnstileApi;
    __civicReporterTurnstileLoader?: Promise<TurnstileApi>;
  }
}

function loadTurnstileScript(): Promise<TurnstileApi> {
  if (typeof window === 'undefined') {
    return Promise.reject(new Error('Turnstile requires a browser context.'));
  }
  if (window.turnstile) {
    return Promise.resolve(window.turnstile);
  }
  if (window.__civicReporterTurnstileLoader) {
    return window.__civicReporterTurnstileLoader;
  }

  window.__civicReporterTurnstileLoader = new Promise<TurnstileApi>((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>(
      'script[data-civicreporter-turnstile="true"]'
    );
    if (existing) {
      const checkReady = () => {
        if (window.turnstile) resolve(window.turnstile);
        else reject(new Error('Turnstile script loaded without API.'));
      };
      existing.addEventListener('load', checkReady, { once: true });
      existing.addEventListener(
        'error',
        () => reject(new Error('Failed to load Turnstile script.')),
        { once: true }
      );
      return;
    }

    const script = document.createElement('script');
    script.src = TURNSTILE_SCRIPT_SRC;
    script.async = true;
    script.defer = true;
    script.setAttribute('data-civicreporter-turnstile', 'true');
    script.onload = () => {
      if (window.turnstile) {
        resolve(window.turnstile);
      } else {
        reject(new Error('Turnstile API unavailable after script load.'));
      }
    };
    script.onerror = () => {
      window.__civicReporterTurnstileLoader = undefined;
      reject(new Error('Unable to load Cloudflare Turnstile.'));
    };
    document.head.appendChild(script);
  });

  return window.__civicReporterTurnstileLoader;
}

interface TurnstileWidgetProps {
  onTokenChange: (token: string | null) => void;
  resetCounter?: number;
  action?: string;
}

export const TurnstileWidget: React.FC<TurnstileWidgetProps> = ({
  onTokenChange,
  resetCounter = 0,
  action = 'submit',
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const widgetIdRef = useRef<string | null>(null);
  const onTokenRef = useRef(onTokenChange);
  const [loadError, setLoadError] = useState('');

  useEffect(() => {
    onTokenRef.current = onTokenChange;
  }, [onTokenChange]);

  useEffect(() => {
    if (!SITE_KEY) return;
    let active = true;

    loadTurnstileScript()
      .then((api) => {
        if (!active || !containerRef.current) return;

        if (widgetIdRef.current) {
          try {
            api.remove(widgetIdRef.current);
          } catch {}
          widgetIdRef.current = null;
        }

        widgetIdRef.current = api.render(containerRef.current, {
          sitekey: SITE_KEY,
          theme: 'light',
          size: 'flexible',
          action,
          callback: (token) => {
            if (!active) return;
            setLoadError('');
            onTokenRef.current(token);
          },
          'expired-callback': () => {
            if (!active) return;
            onTokenRef.current(null);
          },
          'error-callback': () => {
            if (!active) return;
            onTokenRef.current(null);
            setLoadError('Verification widget encountered an issue. Please reload or retry.');
          },
        });
      })
      .catch(() => {
        if (!active) return;
        setLoadError('Could not load human verification widget.');
        onTokenRef.current(null);
      });

    return () => {
      active = false;
      if (widgetIdRef.current && window.turnstile) {
        try {
          window.turnstile.remove(widgetIdRef.current);
        } catch {}
        widgetIdRef.current = null;
      }
    };
  }, [action]);

  useEffect(() => {
    if (!SITE_KEY || resetCounter === 0) return;
    onTokenRef.current(null);
    if (widgetIdRef.current && window.turnstile) {
      try {
        window.turnstile.reset(widgetIdRef.current);
      } catch {}
    }
  }, [resetCounter]);

  if (!SITE_KEY) {
    if (!IS_DUMMY_MODE_ENABLED) {
      return (
        <div className="border border-danger-200 rounded-xl bg-danger-50 p-3 flex items-start gap-2 text-xs text-danger-800">
          <AlertTriangle className="w-4 h-4 text-danger shrink-0 mt-0.5" />
          <div className="space-y-0.5">
            <div className="font-bold">Human Verification Unavailable</div>
            <p className="text-[11px] leading-snug opacity-90">
              Verification is not configured on this deployment. Submissions are temporarily disabled.
            </p>
          </div>
        </div>
      );
    }
    return null;
  }

  return (
    <div className="border border-stone-200 rounded-xl bg-stone-100 p-2.5 space-y-1.5">
      <div className="flex items-center gap-1.5 text-[11px] font-bold text-stone-600">
        <ShieldCheck className="w-3.5 h-3.5 text-yellow-600 shrink-0" />
        <span>Human Verification</span>
      </div>
      <div ref={containerRef} className="min-h-[65px] flex items-center justify-center" />
      {loadError && (
        <p className="text-[11px] text-danger font-medium text-center">{loadError}</p>
      )}
    </div>
  );
};
