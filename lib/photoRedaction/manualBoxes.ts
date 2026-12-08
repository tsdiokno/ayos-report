import { REDACTION_MANUAL_MIN_DISPLAY_PX } from '@/lib/constants';
import { padAndClampBox } from './geometry';
import type { BoxFrame, NormalizedBox, RedactionBox } from './types';

/**
 * Pure geometry for citizen-drawn redactions ("Blur it myself").
 *
 * The editor and the pipeline never share a pixel frame: the editor drags over a preview that
 * is letterboxed inside a container, while the pipeline draws on the working canvas. Boxes
 * therefore travel as fractions of the photo (0..1), and everything that converts between a
 * screen rectangle and those fractions lives here — DOM-free, unit-tested, and shared by the
 * editor overlay and the redaction step so the two cannot disagree about what was covered.
 */

export interface Size {
  width: number;
  height: number;
}

/** Where an `object-contain` image actually lands inside its container, plus its scale. */
export interface ContainedRect {
  x: number;
  y: number;
  w: number;
  h: number;
  scale: number;
}

export interface DisplayRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

function positive(value: number, fallback: number): number {
  return Number.isFinite(value) && value > 0 ? value : fallback;
}

/** `object-contain`: fit the image inside the container, centred, never upscaled past it. */
export function containImageRect(image: Size, container: Size): ContainedRect {
  const imageWidth = positive(image.width, 1);
  const imageHeight = positive(image.height, 1);
  const boxWidth = positive(container.width, 1);
  const boxHeight = positive(container.height, 1);
  const scale = Math.min(boxWidth / imageWidth, boxHeight / imageHeight);
  const w = imageWidth * scale;
  const h = imageHeight * scale;
  return { x: (boxWidth - w) / 2, y: (boxHeight - h) / 2, w, h, scale };
}

/** Normalized box → screen rectangle, for drawing the editor's own overlay. */
export function toDisplayRect(box: NormalizedBox, rect: ContainedRect): DisplayRect {
  return {
    x: rect.x + box.x * rect.w,
    y: rect.y + box.y * rect.h,
    w: box.w * rect.w,
    h: box.h * rect.h,
  };
}

/**
 * A drag inside the container → a normalized box on the photo. The intersection with the
 * image is used (a drag that starts on the letterbox padding still lands on real pixels), and
 * a drag shorter than `minDisplayPx` on either axis is rejected as a mis-tap.
 */
export function toNormalizedBox(
  drag: DisplayRect,
  rect: ContainedRect,
  minDisplayPx: number = REDACTION_MANUAL_MIN_DISPLAY_PX
): NormalizedBox | null {
  // Accept a drag in any direction.
  const left = Math.min(drag.x, drag.x + drag.w);
  const top = Math.min(drag.y, drag.y + drag.h);
  const right = Math.max(drag.x, drag.x + drag.w);
  const bottom = Math.max(drag.y, drag.y + drag.h);

  const x1 = Math.max(left, rect.x);
  const y1 = Math.max(top, rect.y);
  const x2 = Math.min(right, rect.x + rect.w);
  const y2 = Math.min(bottom, rect.y + rect.h);
  const minIn = Math.max(1, positive(minDisplayPx, 1));
  if (x2 - x1 < minIn || y2 - y1 < minIn) return null;

  return {
    x: (x1 - rect.x) / rect.w,
    y: (y1 - rect.y) / rect.h,
    w: (x2 - x1) / rect.w,
    h: (y2 - y1) / rect.h,
  };
}

/**
 * Normalized boxes → source-pixel redaction boxes.
 *
 * The padding/minimum/clamp arithmetic is `padAndClampBox` from the detector geometry, with a
 * zero pad ratio: a citizen's box is exact, but a hairline selection is still grown so the
 * upload downscale cannot leave it legible.
 */
export function toSourceBoxes(
  boxes: readonly NormalizedBox[],
  frame: BoxFrame,
  minPx: number
): RedactionBox[] {
  const frameWidth = Math.max(1, Number.isFinite(frame.w) ? frame.w : 1);
  const frameHeight = Math.max(1, Number.isFinite(frame.h) ? frame.h : 1);
  const out: RedactionBox[] = [];

  for (const box of boxes) {
    const candidate: RedactionBox = {
      kind: 'manual',
      score: 1,
      x: box.x * frameWidth,
      y: box.y * frameHeight,
      w: box.w * frameWidth,
      h: box.h * frameHeight,
    };
    if (![candidate.x, candidate.y, candidate.w, candidate.h].every(Number.isFinite)) continue;

    const clamped = padAndClampBox(candidate, 0, minPx, { w: frameWidth, h: frameHeight });
    if (clamped) out.push(clamped);
  }

  return out;
}
