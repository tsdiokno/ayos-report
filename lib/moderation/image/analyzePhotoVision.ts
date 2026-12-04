/**
 * Gemini vision provider: single-call photo analysis (category + description +
 * spam/safety status AND anti-spam directive in ONE request) with a bounded Gemini
 * model ladder.
 *
 * The transport and retry depth are Gemini-specific: the primary vision model twice,
 * then the fallback vision model, every attempt abortable inside one wall-clock budget.
 * The prompt, JSON contract, response interpretation, rejection mapping, and diagnostic
 * grammar are shared with every other selectable provider through `visionContract.ts`,
 * so switching provider never changes what counts as a valid civic photo.
 *
 * Select it with `IMAGE_VISION_PROVIDER="gemini"` (the default).
 */
import { GoogleGenAI, PartMediaResolutionLevel, ThinkingLevel, Type } from '@google/genai';
import {
  AnalyzePhotoSafetySpamStatuses,
  AnalyzePhotoVisualEnvironments,
} from '@/lib/moderation/schemas';
import { ISSUE_CATEGORIES, type IssueCategory, type VisualRoadEnvironment } from '@/lib/types';
import {
  GEMINI_VISION_FALLBACK_MODEL,
  GEMINI_VISION_MEDIA_RESOLUTION,
  GEMINI_VISION_MODEL,
  VISION_ATTEMPT_BACKOFF_MS,
  VISION_HTTP_BACKSTOP_EXTRA_MS,
  VISION_STEP_TIMEOUTS_MS,
  VISION_TOTAL_BUDGET_MS,
} from '@/lib/constants';
import { withUpstreamDeadline, type UpstreamDeadlineStep } from '@/lib/upstreamRetry';
import { mapStatusToRejection } from './rejectionMessages';
import {
  VISION_USER_PROMPT,
  buildVisionSystemInstruction,
  describeVisionFailure,
  parseVisionResponse,
  visionConfigError,
  visionEmptyResponse,
  type VisionAnalysisOutcome,
  type VisionProvider,
} from './visionContract';

type GenerateContentResult = Awaited<ReturnType<GoogleGenAI['models']['generateContent']>>;

/**
 * Normalized per-attempt result. Every provider answers the same combined prompt, so the
 * post-processing only ever sees the response text plus a provider-level safety block flag.
 */
interface VisionRawResponse {
  text: string;
  blocked: boolean;
}

interface VisionModelStep {
  model: string;
  timeoutMs: number;
}

function isGeminiSafetyBlock(response: GenerateContentResult): boolean {
  const blockReason = String(response.promptFeedback?.blockReason || '').toUpperCase();
  const finishReason = String(response.candidates?.[0]?.finishReason || '').toUpperCase();
  return (
    blockReason === 'SAFETY' ||
    blockReason === 'PROHIBITED_CONTENT' ||
    finishReason === 'SAFETY' ||
    finishReason === 'PROHIBITED_CONTENT'
  );
}

/**
 * Bounded Gemini ladder: the primary vision model twice, then the fallback vision model.
 *
 * `GEMINI_VISION_FALLBACK_MODEL` defaults to the primary model, so the default ladder is
 * three attempts of the same light model; point it at a lighter `-lite` model to widen
 * coverage. It must never resolve to the heavy text model (`GEMINI_MODEL`).
 */
function buildVisionModelLadder(): VisionModelStep[] {
  const primary = GEMINI_VISION_MODEL;
  const fallback = GEMINI_VISION_FALLBACK_MODEL || primary;
  const lastIndex = VISION_STEP_TIMEOUTS_MS.length - 1;
  return VISION_STEP_TIMEOUTS_MS.map((timeoutMs, index) => ({
    model: index === lastIndex ? fallback : primary,
    timeoutMs,
  }));
}

function buildVisionDeadlineSteps(
  run: (step: VisionModelStep, signal: AbortSignal) => Promise<VisionRawResponse>
): UpstreamDeadlineStep<VisionRawResponse>[] {
  return buildVisionModelLadder().map((step) => ({
    label: step.model,
    provider: 'Gemini',
    timeoutMs: step.timeoutMs,
    run: (signal) => run(step, signal),
  }));
}

/**
 * Per-attempt HTTP options: our own deadline fires first, the SDK timeout is only a
 * backstop, and `attempts: 1` keeps the SDK from starting its own hidden retry loop.
 */
function visionHttpOptions(timeoutMs: number) {
  return {
    timeout: timeoutMs + VISION_HTTP_BACKSTOP_EXTRA_MS,
    retryOptions: { attempts: 1 },
  };
}

/**
 * Optional token cap for the input image, read from `GEMINI_VISION_MEDIA_RESOLUTION`.
 * Unset is the default so a model that rejects the field can never turn every photo check
 * into a fail-open skip; `medium` (560 tokens) and `low` (280) are the budget presets.
 * Sent per content item, so the text prompt is unaffected.
 */
function visionMediaResolution(): { level: PartMediaResolutionLevel } | undefined {
  switch (GEMINI_VISION_MEDIA_RESOLUTION) {
    case 'low':
      return { level: PartMediaResolutionLevel.MEDIA_RESOLUTION_LOW };
    case 'medium':
      return { level: PartMediaResolutionLevel.MEDIA_RESOLUTION_MEDIUM };
    case 'high':
      return { level: PartMediaResolutionLevel.MEDIA_RESOLUTION_HIGH };
    default:
      return undefined;
  }
}

export async function runSingleCallVisionAnalysis(params: {
  mimeType: string;
  base64: string;
}): Promise<VisionAnalysisOutcome> {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    return visionConfigError('Gemini', 'GEMINI_API_KEY is not configured');
  }

  try {
    const ai = new GoogleGenAI({ apiKey });
    const systemInstruction = buildVisionSystemInstruction();
    // Optional token cap for the image part (see `visionMediaResolution`). Unset keeps the
    // model default; the 384 px analysis frame already bounds the image content.
    const mediaResolution = visionMediaResolution();

    let raw: VisionRawResponse;
    try {
      const steps = buildVisionDeadlineSteps(async (step, signal) => {
        const response = await ai.models.generateContent({
          model: step.model,
          contents: {
            parts: [
              {
                inlineData: { mimeType: params.mimeType, data: params.base64 },
                // Same image token budget as the frame the client already bounded.
                ...(mediaResolution ? { mediaResolution } : {}),
              },
              { text: VISION_USER_PROMPT },
            ],
          },
          config: {
            systemInstruction,
            thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
            responseMimeType: 'application/json',
            maxOutputTokens: 250,
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                safetyAndSpamStatus: { type: Type.STRING, enum: [...AnalyzePhotoSafetySpamStatuses] },
                spamConfidence: { type: Type.NUMBER },
                rejectionReason: { type: Type.STRING },
                category: { type: Type.STRING, enum: [...ISSUE_CATEGORIES] },
                description: { type: Type.STRING },
                visualEnvironment: {
                  type: Type.STRING,
                  enum: [...AnalyzePhotoVisualEnvironments],
                },
                visualContextEvidence: { type: Type.STRING },
              },
              required: ['safetyAndSpamStatus', 'category', 'description'],
            },
            abortSignal: signal,
            httpOptions: visionHttpOptions(step.timeoutMs),
          },
        });
        return { text: response.text ?? '', blocked: isGeminiSafetyBlock(response) };
      });

      const outcome = await withUpstreamDeadline('Gemini', steps, {
        totalBudgetMs: VISION_TOTAL_BUDGET_MS,
        backoffMs: VISION_ATTEMPT_BACKOFF_MS,
        jitter: true,
      });
      raw = outcome.result;
    } catch (err) {
      // Every attempt inside the budget failed (503/504/timeout/network). The client keeps
      // the photo and its R2 draft, so "Check photo again" can re-run the ladder; nothing
      // fails open and no clearance token is issued.
      console.warn('Photo analysis upstream unavailable:', describeVisionFailure(err));
      return { status: 'skipped', diagnostic: describeVisionFailure(err) };
    }

    if (raw.blocked) {
      return {
        status: 'rejected',
        rejection: mapStatusToRejection('unsafe_or_explicit'),
      };
    }

    const rawText = raw.text || '';
    if (!rawText.trim()) return visionEmptyResponse('Gemini');
    return parseVisionResponse(rawText);
  } catch (err) {
    console.warn('Photo analysis failed open:', err);
    return { status: 'skipped', diagnostic: describeVisionFailure(err) };
  }
}

/**
 * Registry entry for the Gemini vision provider. The ladder above is Gemini-specific;
 * prompt, contract, interpretation, and rejection mapping come from `visionContract`.
 */
export const geminiVisionProvider: VisionProvider = {
  id: 'gemini',
  isConfigured(): boolean {
    return Boolean(process.env.GEMINI_API_KEY?.trim());
  },
  analyze(input) {
    return runSingleCallVisionAnalysis({ mimeType: input.mimeType, base64: input.base64 });
  },
};

const CACHE_MAX_ENTRIES = 250;
const CACHE_TTL_MS = 30 * 60_000;

export interface CachedAnalyzePhotoResult {
  category: IssueCategory;
  description: string;
  visualEnvironment: VisualRoadEnvironment;
  visualContextEvidence: string;
  expiresAt: number;
}

const analyzePhotoCache = new Map<string, CachedAnalyzePhotoResult>();

export function getCachedAnalyzePhotoResult(hash: string): CachedAnalyzePhotoResult | null {
  const entry = analyzePhotoCache.get(hash);
  if (!entry) return null;
  if (entry.expiresAt <= Date.now()) {
    analyzePhotoCache.delete(hash);
    return null;
  }
  return entry;
}

export function setCachedAnalyzePhotoResult(
  hash: string,
  entry: Omit<CachedAnalyzePhotoResult, 'expiresAt'>
) {
  if (analyzePhotoCache.size >= CACHE_MAX_ENTRIES) {
    const oldestKey = analyzePhotoCache.keys().next().value;
    if (oldestKey) analyzePhotoCache.delete(oldestKey);
  }
  analyzePhotoCache.set(hash, { ...entry, expiresAt: Date.now() + CACHE_TTL_MS });
}

export function clearAnalyzePhotoCacheForTests() {
  analyzePhotoCache.clear();
}


