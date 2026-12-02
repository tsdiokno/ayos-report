/**
 * Gemini vision provider: single-call photo analysis that evaluates civic
 * category/description AND spam/off-topic/safety directives in one request.
 *
 * The prompt, JSON contract, and response parsing are shared with every other
 * provider in `visionContract.ts`; only the transport is Gemini-specific here.
 * Select it with `IMAGE_VISION_PROVIDER="gemini"` (the default).
 */
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import { GEMINI_FALLBACK_MODEL, GEMINI_MODEL } from '@/lib/constants';
import { AnalyzePhotoSafetySpamStatuses } from '@/lib/moderation/schemas';
import { ISSUE_CATEGORIES, type IssueCategory, type VisualRoadEnvironment } from '@/lib/types';
import { describeUpstreamError, withModelFallback } from '@/lib/upstreamRetry';
import { mapStatusToRejection } from './rejectionMessages';
import {
  VISION_USER_PROMPT,
  buildVisionSystemInstruction,
  parseVisionResponse,
  type VisionAnalysisOutcome,
  type VisionProvider,
} from './visionContract';

const GEMINI_HTTP_TIMEOUT_MS = 18_000;
const GEMINI_RACE_TIMEOUT_MS = 12_000;


export async function runSingleCallVisionAnalysis(params: {
  mimeType: string;
  base64: string;
}): Promise<VisionAnalysisOutcome> {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) return { status: 'skipped', diagnostic: 'Gemini API key not configured' };

  let timeoutId: ReturnType<typeof setTimeout> | undefined;
  try {
    const ai = new GoogleGenAI({
      apiKey,
      httpOptions: { timeout: GEMINI_HTTP_TIMEOUT_MS },
    });

    const systemInstruction = buildVisionSystemInstruction();

    const apiPromise = withModelFallback(
      'Gemini',
      GEMINI_MODEL,
      GEMINI_FALLBACK_MODEL,
      (model) => ai.models.generateContent({
      model,
      contents: {
        parts: [
          { inlineData: { mimeType: params.mimeType, data: params.base64 } },
          {
            text: VISION_USER_PROMPT,
          },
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
              enum: [
                'narrow_alley_eskinita',
                'residential_side_street',
                'major_highway_arterial',
                'transit_station_facility',
                'unknown',
              ],
            },
            visualContextEvidence: { type: Type.STRING },
          },
          required: ['safetyAndSpamStatus', 'category', 'description'],
        },
      },
    }),
    {
      primary: { attempts: 3, baseDelayMs: 1000, jitter: true },
      fallback: { attempts: 2, baseDelayMs: 1000, jitter: true },
    });

    const timeoutPromise = new Promise<null>((resolve) => {
      timeoutId = setTimeout(() => resolve(null), GEMINI_RACE_TIMEOUT_MS);
    });

    const upstream: { error?: unknown } = {};
    const response = await Promise.race([
      apiPromise.catch((err) => {
        upstream.error = err;
        console.warn('Photo analysis upstream fallback triggered:', describeUpstreamError(err));
        return null;
      }),
      timeoutPromise,
    ]);
    if (!response) {
      return {
        status: 'skipped',
        diagnostic: upstream.error
          ? describeUpstreamError(upstream.error)
          : `Gemini vision timed out after ${GEMINI_RACE_TIMEOUT_MS}ms`,
      };
    }

    const blockReason = String(response.promptFeedback?.blockReason || '').toUpperCase();
    const finishReason = String(response.candidates?.[0]?.finishReason || '').toUpperCase();
    if (
      blockReason === 'SAFETY' ||
      blockReason === 'PROHIBITED_CONTENT' ||
      finishReason === 'SAFETY' ||
      finishReason === 'PROHIBITED_CONTENT'
    ) {
      return {
        status: 'rejected',
        rejection: mapStatusToRejection('unsafe_or_explicit'),
      };
    }

    const rawText = response.text || '';
    if (!rawText.trim()) {
      return { status: 'skipped', diagnostic: 'Gemini returned an empty response' };
    }

    return parseVisionResponse(rawText);
  } catch (err) {
    console.warn('Photo analysis failed open:', err);
    return {
      status: 'skipped',
      diagnostic: `analyze-photo error: ${describeUpstreamError(err)}`,
    };
  } finally {
    if (timeoutId) clearTimeout(timeoutId);
  }
}

const CACHE_MAX_ENTRIES = 250;
const CACHE_TTL_MS = 30 * 60_000;

/**
 * Registry entry for the Gemini vision provider. The transport above is
 * Gemini-specific; prompt, contract, and parsing come from `visionContract`.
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
