import type { RedactionBox } from './types';

/**
 * Pure decoder for the plate detector slot.
 *
 * No plate model ships yet (`REDACTION_PLATE_ENABLED` is `false`, see
 * `public/models/redaction/README.md`), so the contract is documented here instead of inside a
 * model-specific file: a single-stage, anchor-free detector exported **with** its post-processing,
 * taking the same `1x3xSxS` float32 RGB 0-255 square letterbox frame the face pass builds and
 * emitting ONE tensor of detections in frame pixels:
 *
 *   `[1, N, 6]`  x1, y1, x2, y2, score, class   (row-major, one row per detection)
 *   `[1, 6, N]`  the same transposed
 *   `[1, N, 5]` / `[1, 5, N]`  single-class exports without the class column
 *
 * Exports that emit raw per-stride heads (anchors, `cls_*`/`bbox_*`) are deliberately not
 * accepted: supporting them belongs with the weights that need it, exactly like `yunet.ts`.
 *
 * Kept DOM-free and ORT-free so the row/column arithmetic is unit-tested directly — a
 * transposed read here silently blurs the wrong part of a street.
 */
export interface PlateTensor {
  name: string;
  dims: readonly number[];
  data: Float32Array;
}

export interface PlateDecodeOptions {
  scoreThreshold: number;
  /** Smallest usable side in detect-frame pixels; below this a box is unreadable noise. */
  minPx: number;
  minAspect: number;
  maxAspect: number;
}

interface Layout {
  rows: number;
  cols: number;
  transposed: boolean;
}

const COLUMN_COUNTS = [6, 5] as const;

function planLayout(dims: readonly number[]): Layout | null {
  if (dims.length < 2) return null;
  const last = dims[dims.length - 1];
  const penultimate = dims.length >= 3 ? dims[dims.length - 2] : undefined;

  if (COLUMN_COUNTS.includes(last as 5 | 6)) {
    return { rows: penultimate ?? 1, cols: last, transposed: false };
  }
  if (penultimate && COLUMN_COUNTS.includes(penultimate as 5 | 6)) {
    return { rows: last, cols: penultimate, transposed: true };
  }
  return null;
}

function read(tensor: PlateTensor, layout: Layout, row: number, column: number): number {
  const index = layout.transposed
    ? column * layout.rows + row
    : row * layout.cols + column;
  const value = tensor.data[index];
  return Number.isFinite(value) ? value : Number.NaN;
}

/**
 * Widest-by-row layout that also fits the buffer wins, so an export carrying extra heads
 * (a score tensor, an NMS artifact) still decodes from the detections tensor.
 */
function pickDetectionTensor(tensors: readonly PlateTensor[]): {
  tensor: PlateTensor;
  layout: Layout;
} | null {
  let best: { tensor: PlateTensor; layout: Layout } | null = null;
  for (const tensor of tensors) {
    if (!tensor.data || tensor.data.length === 0) continue;
    const layout = planLayout(tensor.dims);
    if (!layout) continue;
    if (!Number.isFinite(layout.rows) || layout.rows <= 0) continue;
    if (tensor.data.length < layout.rows * layout.cols) continue;
    if (!best || layout.rows > best.layout.rows) best = { tensor, layout };
  }
  return best;
}

export function decodePlateOutputs(
  tensors: readonly PlateTensor[],
  frame: { width: number; height: number },
  options: PlateDecodeOptions
): RedactionBox[] {
  const picked = pickDetectionTensor(tensors);
  if (!picked) return [];

  const { tensor, layout } = picked;
  const threshold = Number.isFinite(options.scoreThreshold) ? options.scoreThreshold : 0.4;
  const minimum = Number.isFinite(options.minPx) && options.minPx > 0 ? options.minPx : 1;
  const minAspect = Number.isFinite(options.minAspect) && options.minAspect > 0 ? options.minAspect : 1;
  const maxAspect =
    Number.isFinite(options.maxAspect) && options.maxAspect >= minAspect
      ? options.maxAspect
      : Number.POSITIVE_INFINITY;

  const boxes: RedactionBox[] = [];

  for (let row = 0; row < layout.rows; row += 1) {
    const score = read(tensor, layout, row, 4);
    if (!Number.isFinite(score) || score < threshold) continue;

    const rawX1 = read(tensor, layout, row, 0);
    const rawY1 = read(tensor, layout, row, 1);
    const rawX2 = read(tensor, layout, row, 2);
    const rawY2 = read(tensor, layout, row, 3);
    if (![rawX1, rawY1, rawX2, rawY2].every(Number.isFinite)) continue;

    const x1 = Math.max(0, Math.min(rawX1, rawX2));
    const y1 = Math.max(0, Math.min(rawY1, rawY2));
    const x2 = Math.min(frame.width, Math.max(rawX1, rawX2));
    const y2 = Math.min(frame.height, Math.max(rawY1, rawY2));
    const w = x2 - x1;
    const h = y2 - y1;
    if (w < minimum || h < minimum) continue;

    const aspect = w / h;
    if (aspect < minAspect || aspect > maxAspect) continue;

    boxes.push({ kind: 'plate', score, x: x1, y: y1, w, h });
  }

  return boxes;
}
