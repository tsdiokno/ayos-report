'use client';

import React, { useEffect, useState } from 'react';
import {
  APP_SPLASH_FAILSAFE_MS,
  APP_SPLASH_FADE_MS,
  APP_SPLASH_MAX_VISIBLE_MS,
  APP_SPLASH_MIN_VISIBLE_MS,
} from '@/lib/constants';

/**
 * The boot splash: the icon on the app's own surface, with an indeterminate bar.
 *
 * Why it is a server-rendered overlay and not a route: the thing it covers is the *first* frame.
 * The feed is a client component whose server snapshot is empty on purpose (`getReportsSnapshot`
 * vs `getReportsServerSnapshot`), so the HTML that arrives before hydration paints an empty feed.
 * On a phone waking up on a mobile network that window is seconds, and an empty feed reads as a
 * broken app. This overlay is in that same HTML, so it is already on screen when the document
 * paints, and it stays until React has hydrated and painted the stored feed.
 *
 * **Ownership.** It creates nothing and owns one DOM node. It is mounted once by the root layout,
 * which survives client-side navigation, so it can only ever appear on a real document load — a
 * cold start, a PWA relaunch after the OS dropped the webview, a hard refresh. It deliberately does
 * *not* come back on a `visibilitychange` resume or a bfcache restore: the app is already on screen
 * there, and re-covering it is the "splash that flashes for no reason" failure.
 *
 * **Three exits, because a splash must never be the reason the app is unreachable.**
 * 1. Hydration + two frames (below) — the normal path.
 * 2. `APP_SPLASH_MAX_VISIBLE_MS` — arms immediately, so a stalled chunk cannot hold the citizen.
 * 3. `app-splash-failsafe` in `app/globals.css` — a CSS-only timer that hides the overlay even if
 *    this bundle never executes. That one also covers the case where the browser paints the HTML
 *    and then dies: the painted overlay would otherwise sit there forever.
 *
 * The bar is indeterminate because the boot sequence has no byte count; a percentage would be a
 * fabricated number. There is no text on it for the same class of reason: Inter arrives through
 * `next/font` with `display: swap`, so any run of text would visibly repaint mid-splash.
 *
 * `aria-hidden`: the real, fully server-rendered app is underneath and already in the accessibility
 * tree, so this overlay announces nothing and is skipped by screen readers.
 */
export function AppSplash() {
  const [state, setState] = useState<'visible' | 'done' | 'removed'>('visible');

  useEffect(() => {
    // `performance.now()` is milliseconds since navigation start, so both bounds are measured from
    // the document's own clock: a slow bundle shortens the splash instead of restarting its wait.
    const elapsed = performance.now();

    let firstFrame = 0;
    let secondFrame = 0;
    let fadeTimer = 0;

    // Declared before it is used, and hoisted, so the max timer below can reach it.
    function finish(): void {
      window.clearTimeout(maxTimer);
      setState('done');
      fadeTimer = window.setTimeout(() => setState('removed'), APP_SPLASH_FADE_MS);
    }

    const maxTimer = window.setTimeout(
      finish,
      Math.max(0, APP_SPLASH_MAX_VISIBLE_MS - elapsed)
    );

    // Two frames, not one: the first is the hydration commit, and React schedules the
    // `useSyncExternalStore` re-render onto the frame after it. Dismissing on the first would lift
    // the overlay on the empty server snapshot — the exact frame this exists to hide.
    firstFrame = window.requestAnimationFrame(() => {
      secondFrame = window.requestAnimationFrame(() => {
        window.setTimeout(finish, Math.max(0, APP_SPLASH_MIN_VISIBLE_MS - elapsed));
      });
    });

    return () => {
      window.clearTimeout(maxTimer);
      window.clearTimeout(fadeTimer);
      window.cancelAnimationFrame(firstFrame);
      window.cancelAnimationFrame(secondFrame);
    };
  }, []);

  if (state === 'removed') return null;

  return (
    <div
      className="app-splash"
      data-state={state}
      aria-hidden="true"
      // The two CSS-side bounds live in `lib/constants.ts` and are handed over here, so the
      // stylesheet cannot drift from the timers above.
      style={{
        animationDelay: `${APP_SPLASH_FAILSAFE_MS}ms`,
        transitionDuration: `${APP_SPLASH_FADE_MS}ms`,
      }}
    >
      {/* eslint-disable-next-line @next/next/no-img-element -- must paint before any client JS runs */}
      <img className="app-splash__mark" src="/icon.svg" alt="" width={112} height={112} />
      <span className="app-splash__bar" />
    </div>
  );
}
