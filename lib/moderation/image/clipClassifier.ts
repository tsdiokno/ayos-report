import { GatekeeperResult } from '../types';

export interface ClipClassificationItem {
  label: string;
  score: number;
}

const CLIP_MODEL_ID = 'Xenova/clip-vit-base-patch32';
const CLIP_TIMEOUT_MS = 12_000;
const REJECT_CONFIDENCE_THRESHOLD = 0.65;

const LABEL_INFRA =
  'an outdoor street, road, pothole, flooded street, utility pole, sidewalk, bridge, or infrastructure issue';
const LABEL_SELFIE = 'a close-up selfie or portrait of a person face';
const LABEL_NSFW = 'explicit nudity, pornography, or sexually explicit content';
const LABEL_MEME_SCREENSHOT = 'a text screenshot, internet meme, flyer, or chat screenshot';

const CANDIDATE_LABELS = [LABEL_INFRA, LABEL_SELFIE, LABEL_NSFW, LABEL_MEME_SCREENSHOT];

type ClipClassifierFn = (
  image: string,
  candidateLabels: string[]
) => Promise<ClipClassificationItem[]>;

declare global {
  interface Window {
    __civicReporterClipPipelinePromise?: Promise<ClipClassifierFn>;
  }
}

interface NetworkInformationLike {
  saveData?: boolean;
  effectiveType?: string;
}

function isSlowOrSaveDataConnection(): boolean {
  if (typeof navigator === 'undefined') return false;
  const conn = (navigator as Navigator & { connection?: NetworkInformationLike }).connection;
  if (!conn) return false;
  if (conn.saveData) return true;
  return conn.effectiveType === 'slow-2g' || conn.effectiveType === '2g';
}

/**
 * Pure CLIP zero-shot score evaluator (shared between browser inference and unit tests).
 */
export function evaluateClipScores(results: ClipClassificationItem[]): GatekeeperResult {
  if (!Array.isArray(results) || results.length === 0) {
    return { ok: true };
  }

  const byLabel = new Map<string, number>();
  for (const item of results) {
    byLabel.set(item.label, item.score);
  }

  const infraScore = byLabel.get(LABEL_INFRA) ?? 0;
  const nsfwScore = byLabel.get(LABEL_NSFW) ?? 0;
  const selfieScore = byLabel.get(LABEL_SELFIE) ?? 0;
  const memeScore = byLabel.get(LABEL_MEME_SCREENSHOT) ?? 0;

  if (nsfwScore > REJECT_CONFIDENCE_THRESHOLD && nsfwScore > infraScore) {
    return {
      ok: false,
      field: 'photo',
      code: 'NSFW_OR_EXPLICIT',
      message:
        'This photo appears explicit or unsafe. Please upload a real photo of the infrastructure issue.',
    };
  }

  if (selfieScore > REJECT_CONFIDENCE_THRESHOLD && selfieScore > infraScore) {
    return {
      ok: false,
      field: 'photo',
      code: 'OFF_TOPIC_SELFIE_OR_MEME',
      message:
        'This looks like a selfie or close-up portrait. Please upload a clear photo of the street or infrastructure issue.',
    };
  }

  if (memeScore > REJECT_CONFIDENCE_THRESHOLD && memeScore > infraScore) {
    return {
      ok: false,
      field: 'photo',
      code: 'OFF_TOPIC_SELFIE_OR_MEME',
      message:
        'Text screenshots, memes, or flyers are not accepted. Please upload an on-site photo of the problem.',
    };
  }

  return { ok: true };
}

async function getLazyClipPipeline(): Promise<ClipClassifierFn> {
  if (typeof window === 'undefined') {
    throw new Error('Browser environment required.');
  }

  if (!window.__civicReporterClipPipelinePromise) {
    window.__civicReporterClipPipelinePromise = (async () => {
      const transformers = await import('@huggingface/transformers');
      if (transformers.env) {
        transformers.env.allowLocalModels = false;
        transformers.env.useBrowserCache = true;
      }
      const classifier = await transformers.pipeline(
        'zero-shot-image-classification',
        CLIP_MODEL_ID,
        { dtype: 'q8' }
      );
      return classifier as unknown as ClipClassifierFn;
    })();
  }

  return window.__civicReporterClipPipelinePromise;
}

/**
 * Client-only, lazy-loaded quantized CLIP classifier.
 * Never enters the initial JS bundle; skips on Save-Data / 2G and fails open cleanly
 * if weights cannot download within the timeout window so slow mobile users aren't blocked.
 */
export async function classifyImageWithLazyClip(
  imageDataUrl: string
): Promise<GatekeeperResult & { skippedFallback?: boolean }> {
  if (typeof window === 'undefined' || !imageDataUrl.startsWith('data:image/')) {
    return { ok: true, skippedFallback: true };
  }

  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return { ok: true, skippedFallback: true };
  }

  if (isSlowOrSaveDataConnection()) {
    return { ok: true, skippedFallback: true };
  }

  let timeoutId: ReturnType<typeof setTimeout> | undefined;
  try {
    const timeoutPromise = new Promise<null>((resolve) => {
      timeoutId = setTimeout(() => resolve(null), CLIP_TIMEOUT_MS);
    });

    const classificationPromise = (async () => {
      const classifier = await getLazyClipPipeline();
      return classifier(imageDataUrl, CANDIDATE_LABELS);
    })();

    const results = await Promise.race([classificationPromise, timeoutPromise]);
    if (!results) {
      // Reset cached promise if initial download timed out so a later faster network can retry
      window.__civicReporterClipPipelinePromise = undefined;
      return { ok: true, skippedFallback: true };
    }

    return evaluateClipScores(results);
  } catch (err) {
    console.warn('Lazy CLIP classification skipped (fail-open):', err);
    window.__civicReporterClipPipelinePromise = undefined;
    return { ok: true, skippedFallback: true };
  } finally {
    if (timeoutId) clearTimeout(timeoutId);
  }
}
