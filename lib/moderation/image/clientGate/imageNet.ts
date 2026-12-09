/**
 * Pure decode for the client gate's ImageNet classifier: softmax, top-K, and the two frozen
 * class families the gate is allowed to reason about.
 *
 * DOM-free and ORT-free on purpose, mirroring `lib/photoRedaction/yunet.ts`: a wrong class index
 * here silently rejects real street photos, so the decision is unit-tested instead of observed
 * in production.
 *
 * **Why a class list and not CLIP prompts.** The retired stage shipped a 64.5 MB text encoder to
 * turn four constant prompt strings into vectors on every phone. Those strings never changed per
 * citizen, so the taxonomy is frozen here as indices: the "is this a document or a screen?" family
 * the vision call rejects most expensively, plus the street/infrastructure classes that must be
 * able to veto it. Everything else passes — an allow-list would reject a road because ImageNet
 * has no `pothole` class at all.
 *
 * Every index below is the 0-based line number of the class in the authoritative
 * `validated/vision/classification/synset.txt` (onnx/models, 1,000 lines). Do not add an index
 * from memory: the unit test asserts the decision, and `public/models/classifier/README.md`
 * records the provenance.
 */
import {
  CLIENT_GATE_CONTEXT_MARGIN,
  CLIENT_GATE_REJECT_MIN_CONFIDENCE,
  CLIENT_GATE_TOP_K,
} from '@/lib/constants';

export interface ClassScore {
  /** ImageNet class index (0-999). */
  index: number;
  probability: number;
}

/**
 * Document, screen and device classes: a screenshot, meme, flyer or photo-of-a-screen frame.
 * This is the one family the gate may reject, because it is the case high-confidence ImageNet
 * evidence actually separates and the case a vision call bills for.
 */
const DOCUMENT_OR_SCREEN_CLASSES: readonly number[] = [
  446, // binder, ring-binder
  508, // computer keyboard
  527, // desktop computer
  531, // digital watch
  549, // envelope
  590, // hand-held computer
  605, // iPod
  620, // laptop, laptop computer
  662, // modem
  664, // monitor
  673, // mouse, computer mouse
  681, // notebook, notebook computer
  713, // photocopier
  742, // printer
  745, // projector
  761, // remote control
  782, // screen, CRT screen
  851, // television, television system
  916, // web site, website, internet site
  917, // comic book
  918, // crossword puzzle, crossword
  921, // book jacket, dust cover, dust jacket
  922, // menu
];

/**
 * Outdoor/public-realm classes a real report photo lands on. Not an allow-list: any of these in
 * the top-K at the margin vetoes a rejection, so a street photo that also contains a screen in
 * shot is never punished for it.
 */
const STREET_CONTEXT_CLASSES: readonly number[] = [
  412, // ashcan, trash can, garbage can, wastebin
  489, // chainlink fence
  557, // flagpole, flagstaff
  569, // garbage truck, dustcart
  640, // manhole cover
  654, // minibus
  717, // pickup, pickup truck
  733, // pole
  867, // trailer truck, articulated lorry
  919, // street sign
  920, // traffic light, traffic signal, stoplight
];

const DOCUMENT_OR_SCREEN = new Set(DOCUMENT_OR_SCREEN_CLASSES);
const STREET_CONTEXT = new Set(STREET_CONTEXT_CLASSES);

/** Numerically stable softmax over the model's raw 1,000 class scores. */
export function softmax(scores: ArrayLike<number>): Float32Array {
  const length = scores.length;
  const out = new Float32Array(length);
  if (length === 0) return out;

  let max = Number.NEGATIVE_INFINITY;
  for (let i = 0; i < length; i += 1) {
    const value = scores[i];
    if (Number.isFinite(value) && value > max) max = value;
  }
  if (!Number.isFinite(max)) return out;

  let total = 0;
  for (let i = 0; i < length; i += 1) {
    const value = scores[i];
    const exp = Number.isFinite(value) ? Math.exp(value - max) : 0;
    out[i] = exp;
    total += exp;
  }
  if (total <= 0) return out;
  for (let i = 0; i < length; i += 1) out[i] /= total;
  return out;
}

/** Highest-probability classes, descending. Ties keep the lower index for determinism. */
export function topKProbabilities(probabilities: ArrayLike<number>, k: number): ClassScore[] {
  const limit = Math.max(0, Math.min(Math.trunc(k), probabilities.length));
  const top: ClassScore[] = [];
  for (let index = 0; index < probabilities.length; index += 1) {
    const probability = probabilities[index];
    if (!Number.isFinite(probability)) continue;
    if (top.length < limit) {
      top.push({ index, probability });
      top.sort((a, b) => b.probability - a.probability || a.index - b.index);
      continue;
    }
    const last = top[top.length - 1];
    if (!last) break;
    if (probability > last.probability) {
      top[top.length - 1] = { index, probability };
      top.sort((a, b) => b.probability - a.probability || a.index - b.index);
    }
  }
  return top;
}

export interface ClassifierDecision {
  /**
   * The rejection family this frame matched, or `null` to pass. A status (not a rejection) so the
   * caller converts it through `mapStatusToRejection`, keeping codes and copy in one home.
   */
  status: 'meme_or_screenshot' | null;
  /** Top-1 class, for the `[gate]` ledger line. */
  top: ClassScore | null;
  /** The document/screen class that decided the rejection, when there was one. */
  blocked: ClassScore | null;
  /** Best street/infrastructure class in the top-K, when one cleared the margin. */
  context: ClassScore | null;
}

/**
 * Precision-first decision. A rejection needs ALL of: the top-1 class in the document/screen
 * family, at or above `CLIENT_GATE_REJECT_MIN_CONFIDENCE`, with no street class in the top-K at
 * `CLIENT_GATE_CONTEXT_MARGIN`. Anything else passes — the gate exists to save a paid call, not
 * to be the last word on relevance.
 */
export function evaluateClassifierScores(
  top: readonly ClassScore[],
  options: { minConfidence?: number; contextMargin?: number } = {}
): ClassifierDecision {
  const minConfidence = options.minConfidence ?? CLIENT_GATE_REJECT_MIN_CONFIDENCE;
  const contextMargin = options.contextMargin ?? CLIENT_GATE_CONTEXT_MARGIN;

  const winner = top[0] ?? null;
  let context: ClassScore | null = null;
  for (const hit of top) {
    if (!STREET_CONTEXT.has(hit.index)) continue;
    if (!context || hit.probability > context.probability) context = hit;
  }
  const contextPresent = Boolean(context && context.probability >= contextMargin);

  const blocked = winner && DOCUMENT_OR_SCREEN.has(winner.index) ? winner : null;
  const status =
    blocked && !contextPresent && blocked.probability >= minConfidence
      ? 'meme_or_screenshot'
      : null;

  return { status, top: winner, blocked, context };
}

/**
 * RGBA → planar NCHW float32 with the model card's normalization (RGB in [0,1], then
 * `(value - mean) / std`). Pure so the preprocessing is asserted in a test rather than trusted:
 * a swapped mean/std degrades every prediction silently.
 */
export function toNormalizedNchw(
  rgba: ArrayLike<number>,
  size: number,
  mean: readonly number[],
  std: readonly number[]
): Float32Array {
  const plane = Math.max(0, Math.trunc(size));
  const out = new Float32Array(plane * plane * 3);
  if (plane === 0) return out;

  const m0 = mean[0] ?? 0;
  const m1 = mean[1] ?? 0;
  const m2 = mean[2] ?? 0;
  const s0 = std[0] ?? 1;
  const s1 = std[1] ?? 1;
  const s2 = std[2] ?? 1;
  const pixels = plane * plane;

  for (let i = 0; i < pixels; i += 1) {
    const source = i * 4;
    out[i] = ((rgba[source] ?? 0) / 255 - m0) / s0;
    out[pixels + i] = ((rgba[source + 1] ?? 0) / 255 - m1) / s1;
    out[pixels * 2 + i] = ((rgba[source + 2] ?? 0) / 255 - m2) / s2;
  }
  return out;
}

/** True when `index` belongs to the document/screen family (probe and test helper). */
export function isDocumentOrScreenClass(index: number): boolean {
  return DOCUMENT_OR_SCREEN.has(index);
}

/** The frozen families and top-K width, so a test can assert their exact contents. */
export const CLIENT_GATE_CLASS_FAMILIES = {
  documentOrScreen: DOCUMENT_OR_SCREEN_CLASSES,
  streetContext: STREET_CONTEXT_CLASSES,
  topK: CLIENT_GATE_TOP_K,
} as const;
