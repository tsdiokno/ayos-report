import { PICKER_DISMISS_MAX_WAIT_MS, PICKER_PAINT_MAX_WAIT_MS } from './constants';

/**
 * The hand-off between the OS picker and the upload pipeline.
 *
 * On iOS a selection is not a local file: WebKit copies the asset out of the Photos daemon
 * before the page sees it, and everything the page does in the `<input type="file">` `change`
 * task competes with the sheet's dismissal. Reading the file and binding it to an `<img>` right
 * there is what citizens experience as "the gallery hangs", so the pipeline waits for the
 * dismissal here instead, once, before it touches the selection.
 *
 * Both waits are bounded on purpose: `requestAnimationFrame` does not fire while the page is
 * occluded (iOS keeps it hidden for a camera capture), so an unbounded frame wait would stall
 * the whole waterfall.
 */

/** Resolves once the page is visible again, or after `maxWaitMs`. */
function waitForVisiblePage(maxWaitMs: number): Promise<void> {
  if (typeof document === 'undefined' || document.visibilityState === 'visible') {
    return Promise.resolve();
  }
  return new Promise<void>((resolve) => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const finish = () => {
      if (timer) clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVisibility);
      resolve();
    };
    const onVisibility = () => {
      if (document.visibilityState === 'visible') finish();
    };
    timer = setTimeout(finish, maxWaitMs);
    document.addEventListener('visibilitychange', onVisibility);
  });
}

/**
 * Ends the current task, then gives the browser one frame to present it. The rAF is raced
 * against a short timer so an occluded page resolves instead of hanging.
 */
function yieldOneFrame(maxWaitMs: number): Promise<void> {
  return new Promise<void>((resolve) => {
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const finish = () => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      resolve();
    };
    timer = setTimeout(finish, maxWaitMs);
    setTimeout(() => {
      if (typeof requestAnimationFrame !== 'function') {
        finish();
        return;
      }
      requestAnimationFrame(() => setTimeout(finish, 0));
    }, 0);
  });
}

/**
 * Awaits the picker's dismissal. Called once per fresh selection, *before* stage 0 reads the
 * file, so no file read, decode, or re-render competes with the sheet animating away.
 * Never throws, never rejects, and always settles.
 */
export async function awaitPickerDismissal(): Promise<void> {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;
  await waitForVisiblePage(PICKER_DISMISS_MAX_WAIT_MS);
  await yieldOneFrame(PICKER_PAINT_MAX_WAIT_MS);
}
