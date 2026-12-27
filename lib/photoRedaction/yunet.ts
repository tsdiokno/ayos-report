import type { RedactionBox } from './types';

/**
 * Pure decoder for the OpenCV Zoo YuNet face detector (dynamic-input export).
 *
 * Kept DOM-free and ORT-free so the prior/anchor arithmetic is unit-tested directly: a
 * sign or stride error here silently blurs street corners instead of faces.
 *
 * Model contract (`face_detection_yunet_2023mar.onnx`, input 1x3xHxW float32, RGB, 0-255,
 * H/W multiple of 32, no normalisation):
 *   - `cls_<stride>`  [1, N, 1]  face/background **logit** per prior
 *   - `obj_<stride>`  [1, N, 1]  objectness **logit** per prior
 *   - `bbox_<stride>` [1, N, 4]  dx, dy, dw, dh relative to the prior centre
 *   - `kps_<stride>`  [1, N, 10] five landmarks (unused: the padded box covers them)
 * where N = (H / stride) * (W / stride) and score = sqrt(sigmoid(cls) * sigmoid(obj)).
 *
 * Measured against the shipped export (`public/models/redaction/yunet-faces-fp32.onnx` and
 * `-int8.onnx`): the graph's last ops are Sigmoid on every `cls_*`/`obj_*` head, so the tensors
 * arrive as probabilities (on a zero input `cls_8` sits in 0.44-0.91 and `obj_*` is 0.0000),
 * NOT as logits. Feeding them to `sigmoid` a second time maps every probability into 0.5-0.73,
 * i.e. above every redaction floor: on a photo with no faces the 0.45 threshold let all 8,400
 * priors through and the run reported the 64-box cap and fell back to flat covers. `toYuNetLogits`
 * below is the boundary adaptation that restores the logit contract this decoder is specified
 * on — do not feed raw model tensors to `decodeYuNetOutputs`.
 */
export interface YuNetTensor {
  name: string;
  dims: readonly number[];
  data: Float32Array;
}

export interface YuNetDecodeOptions {
  scoreThreshold: number;
  /**
   * Priors whose box lands (almost) entirely in the letterbox padding are dropped: they are
   * an artefact of the padding, not something in the photo.
   */
  dropPadded?: boolean;
  /**
   * Plausible width/height window for a face box.
   *
   * YuNet's box is `exp(dw) * stride` by `exp(dh) * stride`, so the two axes are independent and a
   * long thin or very tall prior can score above a redaction-grade threshold. Since redaction runs
   * a lower score floor than tracking (a missed face leaks, a spurious blur costs one floored
   * patch), this is the zero-cost geometric guard that keeps the floor safe. Omitted = no filter,
   * which is the pre-filter behaviour for any caller that does not want it.
   */
  minAspect?: number;
  maxAspect?: number;
}

const HEAD_NAMES = ['bbox', 'kps', 'obj', 'cls'] as const;

function parseOutputName(name: string): { head: string; stride: number } | null {
  const lower = name.toLowerCase();
  const head = HEAD_NAMES.find((candidate) => lower.includes(candidate));
  const strideMatch = lower.match(/(\d+)$/);
  if (!head || !strideMatch) return null;
  const stride = Number(strideMatch[1]);
  if (!Number.isFinite(stride) || stride <= 0) return null;
  return { head, stride };
}

/** Numerically stable sigmoid. */
export function sigmoid(value: number): number {
  if (!Number.isFinite(value)) return 0;
  if (value >= 0) return 1 / (1 + Math.exp(-value));
  const exp = Math.exp(value);
  return exp / (1 + exp);
}

/**
 * Inverse of `sigmoid` for the probability the export emits. `sigmoid(logit(p)) === p`, so the
 * decoder keeps its logit contract (and its unit tests) while the score the model intended —
 * `sqrt(cls * obj)` on the probabilities — is what actually reaches the threshold. `0` maps to
 * `-Infinity` and `1` to `Infinity`, both of which `sigmoid` maps back exactly; a non-finite
 * input stays `NaN` and `sigmoid` rejects it.
 */
export function logitFromProbability(value: number): number {
  if (!Number.isFinite(value)) return Number.NaN;
  const clamped = Math.min(1, Math.max(0, value));
  return Math.log(clamped / (1 - clamped));
}

/**
 * The boundary between the shipped export and `decodeYuNetOutputs`: `cls`/`obj` are already
 * sigmoid-activated by the graph, so they are converted back to logits here. `bbox`/`kps` are
 * regression outputs and pass through untouched.
 */
export function toYuNetLogits(tensors: readonly YuNetTensor[]): YuNetTensor[] {
  return tensors.map((tensor) => {
    const name = tensor.name.toLowerCase();
    const isScoreHead = name.includes('cls') || name.includes('obj');
    if (!isScoreHead) return tensor;
    const data = new Float32Array(tensor.data.length);
    for (let index = 0; index < data.length; index += 1) {
      data[index] = logitFromProbability(tensor.data[index]);
    }
    return { ...tensor, data };
  });
}

export function decodeYuNetOutputs(
  tensors: YuNetTensor[],
  frame: { width: number; height: number },
  options: YuNetDecodeOptions
): RedactionBox[] {
  const threshold = Number.isFinite(options.scoreThreshold) ? options.scoreThreshold : 0.5;
  const minAspect =
    typeof options.minAspect === 'number' && Number.isFinite(options.minAspect) && options.minAspect > 0
      ? options.minAspect
      : 0;
  const maxAspect =
    typeof options.maxAspect === 'number' && Number.isFinite(options.maxAspect)
      ? options.maxAspect
      : Number.POSITIVE_INFINITY;
  const byStride = new Map<number, { cls?: Float32Array; obj?: Float32Array; bbox?: Float32Array }>();

  for (const tensor of tensors) {
    const parsed = parseOutputName(tensor.name);
    if (!parsed || parsed.head === 'kps') continue;
    const entry = byStride.get(parsed.stride) ?? {};
    if (parsed.head === 'cls') entry.cls = tensor.data;
    if (parsed.head === 'obj') entry.obj = tensor.data;
    if (parsed.head === 'bbox') entry.bbox = tensor.data;
    byStride.set(parsed.stride, entry);
  }

  const boxes: RedactionBox[] = [];

  for (const [stride, heads] of byStride) {
    const { cls, obj, bbox } = heads;
    if (!cls || !obj || !bbox) continue;

    const cols = Math.floor(frame.width / stride);
    const rows = Math.floor(frame.height / stride);
    const priorCount = rows * cols;
    if (priorCount <= 0) continue;
    // A truncated/odd export must not read past the buffer.
    if (bbox.length < priorCount * 4 || cls.length < priorCount || obj.length < priorCount) continue;

    for (let index = 0; index < priorCount; index += 1) {
      const score = Math.sqrt(
        sigmoid(cls[index]) * sigmoid(obj[index])
      );
      if (score < threshold) continue;

      const row = Math.floor(index / cols);
      const col = index % cols;
      const offset = index * 4;
      const centerX = (col + bbox[offset]) * stride;
      const centerY = (row + bbox[offset + 1]) * stride;
      const width = Math.exp(bbox[offset + 2]) * stride;
      const height = Math.exp(bbox[offset + 3]) * stride;
      if (!Number.isFinite(width) || !Number.isFinite(height) || width < 1 || height < 1) continue;
      // Geometric guard, before the (more expensive) clamp below.
      const aspect = width / height;
      if (aspect < minAspect || aspect > maxAspect) continue;

      const x = centerX - width / 2;
      const y = centerY - height / 2;
      const x1 = Math.max(0, x);
      const y1 = Math.max(0, y);
      const x2 = Math.min(frame.width, x + width);
      const y2 = Math.min(frame.height, y + height);
      if (x2 - x1 < 1 || y2 - y1 < 1) continue;
      if (options.dropPadded !== false && x2 - x1 < width * 0.5) continue;

      boxes.push({ kind: 'face', score, x: x1, y: y1, w: x2 - x1, h: y2 - y1 });
    }
  }

  return boxes;
}
