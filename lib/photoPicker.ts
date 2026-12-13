import { PHOTO_PICKER_CANCEL_SETTLE_MS, PHOTO_PICKER_MAX_WAIT_MS } from './constants';

/**
 * The native photo entry: one `<input type="file">` without `capture`, so a phone shows the OS
 * sheet ("Take Photo / Photo Library") and a desktop shows the file dialog. It runs BEFORE any
 * sheet is mounted — the composer/fix sheet opens only once a file comes back (or, for a
 * cancelled fix pick, empty).
 *
 * Deliberately no `capture` attribute: a single input cannot know whether the file came from the
 * camera or the gallery, so the caller treats every pick as `captureSource: 'upload'`. A photo
 * with no EXIF GPS therefore lands on the manual pin, which the map's "Use my location" shortcut
 * already covers without guessing a jurisdiction (`lib/photoLocationSource.ts`).
 *
 * The input is rendered but invisible (off-screen, not `display: none`): iOS Safari has refused
 * a programmatic click on an input that is hidden or detached. There is one input and one
 * in-flight pick for the whole page, so a second tap while the sheet is open cannot stack two.
 */
interface PickSession {
  promise: Promise<File | null>;
  resolve: (file: File | null) => void;
}

let pickerInput: HTMLInputElement | null = null;
let activePick: PickSession | null = null;

function ensurePickerInput(): HTMLInputElement | null {
  if (typeof document === 'undefined') return null;
  if (pickerInput && pickerInput.isConnected) return pickerInput;

  const input = document.createElement('input');
  input.type = 'file';
  input.accept = 'image/*';
  input.tabIndex = -1;
  input.setAttribute('aria-hidden', 'true');
  input.style.position = 'fixed';
  input.style.left = '-9999px';
  input.style.top = '0';
  input.style.width = '1px';
  input.style.height = '1px';
  input.style.opacity = '0';
  input.style.pointerEvents = 'none';
  document.body.appendChild(input);
  pickerInput = input;
  return input;
}

/**
 * Opens the native photo picker. Must be called synchronously inside the tap handler (browsers
 * only honour a file chooser from a user gesture). Resolves with the selected file, or `null`
 * when the citizen dismissed the sheet — never rejects, never hangs.
 */
export function pickNativePhoto(): Promise<File | null> {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return Promise.resolve(null);
  }
  // A second tap while the sheet is still open joins the pick already running.
  if (activePick) return activePick.promise;

  const input = ensurePickerInput();
  if (!input) return Promise.resolve(null);

  let resolveSession!: (file: File | null) => void;
  const promise = new Promise<File | null>((resolve) => {
    resolveSession = resolve;
  });
  const session: PickSession = { promise, resolve: resolveSession };
  activePick = session;

  let settled = false;
  let settleTimer: ReturnType<typeof setTimeout> | undefined;
  let absoluteTimer: ReturnType<typeof setTimeout> | undefined;

  const removeListeners = () => {
    input.removeEventListener('change', handleChange);
    input.removeEventListener('cancel', handleCancel);
    window.removeEventListener('focus', handleFocus, true);
    document.removeEventListener('visibilitychange', handleVisibility);
  };

  const settle = (file: File | null) => {
    if (settled) return;
    settled = true;
    if (settleTimer) clearTimeout(settleTimer);
    if (absoluteTimer) clearTimeout(absoluteTimer);
    removeListeners();
    input.value = '';
    if (activePick === session) activePick = null;
    session.resolve(file);
  };

  const handleChange = () => settle(input.files?.[0] ?? null);
  const handleCancel = () => settle(null);

  // A dismissed sheet fires no `change`. The page is focused/visible again once the sheet is
  // gone, so settle empty after a grace window; a `change` that arrives late still settles
  // first and wins.
  const scheduleCancelSettle = () => {
    if (settled || settleTimer) return;
    settleTimer = setTimeout(() => settle(input.files?.[0] ?? null), PHOTO_PICKER_CANCEL_SETTLE_MS);
  };
  const handleFocus = () => scheduleCancelSettle();
  const handleVisibility = () => {
    if (document.visibilityState === 'visible') scheduleCancelSettle();
  };

  input.addEventListener('change', handleChange);
  // `cancel` is not supported everywhere; the focus/visibility fallback above covers those.
  input.addEventListener('cancel', handleCancel);
  window.addEventListener('focus', handleFocus, true);
  document.addEventListener('visibilitychange', handleVisibility);
  absoluteTimer = setTimeout(() => settle(null), PHOTO_PICKER_MAX_WAIT_MS);

  // Clear first so picking the same file twice still fires `change`.
  input.value = '';
  input.click();

  return promise;
}
