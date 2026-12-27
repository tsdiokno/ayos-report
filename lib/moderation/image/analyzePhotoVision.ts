/**
 * Gemini vision provider: single-call photo analysis (category + description +
 * spam/safety status AND anti-spam directive in ONE request) with a bounded Gemini
 * model ladder.
 *
 * The model plan and transport are Gemini-specific: the first slice on the primary vision
 * model, then the fallback vision model (`VISION_STEP_TIMEOUTS_MS`), all inside
 * `VISION_TOTAL_BUDGET_MS` — the extra slice only runs when the budget still allows it, so a
 * fast 503 streak gets another try and a slow pair never starts a doomed third attempt. The
 * attempt ladder itself (`buildVisionSteps`), the
 * prompt, the JSON contract, the finalizer, and the diagnostic grammar are shared with
 * every other selectable provider through `visionContract.ts`, so switching provider never
 * changes what counts as a valid civic photo and only one code path can drift.
 *
 * Select it with `IMAGE_VISION_PROVIDER="gemini"` (the default).
 */
import { GoogleGenAI, PartMediaResolutionLevel, ThinkingLevel, Type } from '@google/genai';
import { traceSuffix } from '@/lib/api/trace';
import {
  AnalyzePhotoSafetySpamStatuses,
  AnalyzePhotoVisualEnvironments,
} from '@/lib/moderation/schemas';
import { ISSUE_CATEGORIES, type IssueCategory, type VisualRoadEnvironment } from '@/lib/types';
import {
  GEMINI_API_VERSION,
  GEMINI_VISION_FALLBACK_MODEL,
  GEMINI_VISION_MEDIA_RESOLUTION,
  GEMINI_VISION_MODEL,
  GEMINI_VISION_THINKING_BUDGET,
  GEMINI_VISION_THINKING_LEVEL,
  VISION_ATTEMPT_BACKOFF_MS,
  VISION_HTTP_BACKSTOP_EXTRA_MS,
  VISION_MAX_OUTPUT_TOKENS,
  VISION_MIN_ATTEMPT_MS,
  VISION_OPTIONAL_CONFIG_RETRY_TTL_MS,
  VISION_STEP_TIMEOUTS_MS,
  VISION_TOTAL_BUDGET_MS,
} from '@/lib/constants';
import { UpstreamApiError, withUpstreamDeadline } from '@/lib/upstreamRetry';
import { mapStatusToRejection } from './rejectionMessages';
import {
  VISION_USER_PROMPT,
  buildGeminiSystemInstruction,
  buildVisionSteps,
  describeVisionFailure,
  describeVisionFailureDetail,
  finalizeVisionResponse,
  hasUsableVisionPayload,
  isRetryableVisionError,
  logVisionAttempt,
  logVisionUsage,
  skipFromError,
  visionConfigError,
  type VisionAnalysisOutcome,
  type VisionProvider,
  type VisionRawResponse,
} from './visionContract';

type GenerateContentResult = Awaited<ReturnType<GoogleGenAI['models']['generateContent']>>;

interface VisionModelStep {
  model: string;
  timeoutMs: number;
}

/**
 * Output-side blocks that mean "this photo is not allowed", not "try again". The finish-reason
 * enum adds image-specific variants (`IMAGE_SAFETY`, `IMAGE_PROHIBITED_CONTENT`) on top of the
 * generic ones, and the same values appear as `promptFeedback.blockReason`. Leaving them
 * unmapped turned a provider refusal into an empty reply, which the caller reports as a
 * retryable outage and the citizen then retries forever. Softer outcomes (`BLOCKLIST`, `SPII`,
 * `RECITATION`, `LANGUAGE`, `OTHER`) stay retryable on purpose: they can hit a legitimate
 * street photo (a visible face, a sign) and must not be turned into a rejection.
 */
const TERMINAL_VISION_BLOCK_REASONS = new Set([
  'SAFETY',
  'PROHIBITED_CONTENT',
  'IMAGE_SAFETY',
  'IMAGE_PROHIBITED_CONTENT',
]);

function isGeminiSafetyBlock(response: GenerateContentResult): boolean {
  const blockReason = String(response.promptFeedback?.blockReason || '').toUpperCase();
  const finishReason = String(response.candidates?.[0]?.finishReason || '').toUpperCase();
  return (
    TERMINAL_VISION_BLOCK_REASONS.has(blockReason) ||
    TERMINAL_VISION_BLOCK_REASONS.has(finishReason)
  );
}

/**
 * Bug-report hint for an unusable reply: finish reason, prompt block reason, candidate count,
 * and token counts only. Never echoes the prompt, the image bytes, or any model text, so this
 * can ride along in the banner and the `wrangler tail` line safely.
 */
function describeReplyDetail(response: GenerateContentResult): string {
  const parts: string[] = [];
  const finishReason = String(response.candidates?.[0]?.finishReason || '');
  if (finishReason) parts.push(`finish=${finishReason}`);
  const blockReason = String(response.promptFeedback?.blockReason || '');
  if (blockReason) parts.push(`block=${blockReason}`);
  parts.push(`candidates=${response.candidates?.length ?? 0}`);
  const usage = response.usageMetadata;
  if (typeof usage?.thoughtsTokenCount === 'number') {
    parts.push(`thoughts=${usage.thoughtsTokenCount}`);
  }
  if (typeof usage?.candidatesTokenCount === 'number') {
    parts.push(`out=${usage.candidatesTokenCount}`);
  }
  return parts.join('; ');
}

/**
 * Bounded Gemini ladder: the first slice on the primary vision model, then every later
 * slice on the fallback vision model, all under the shared wall-clock budget. The ladder
 * length and the budget gate (`VISION_MIN_ATTEMPT_MS`) are what give a fast 503 an extra
 * try without ever launching a doomed third attempt after two slow slices.
 *
 * A 503 or a slice timeout moves to the NEXT step, which is the other model: only a failed
 * fallback is retried as itself.
 * `GEMINI_VISION_FALLBACK_MODEL` defaults to the primary model, so an unconfigured ladder is
 * repeated attempts of the same light model; point it at a lighter `-lite` model to widen
 * coverage (the deployed Worker pins `gemini-3.8-flash` then `gemini-3.5-flash-lite`). It must
 * never resolve to the heavy text model (`GEMINI_MODEL`).
 */
function buildVisionModelLadder(): VisionModelStep[] {
  const primary = GEMINI_VISION_MODEL;
  const fallback = GEMINI_VISION_FALLBACK_MODEL || primary;
  return VISION_STEP_TIMEOUTS_MS.map((timeoutMs, index) => ({
    model: index === 0 ? primary : fallback,
    timeoutMs,
  }));
}

/**
 * Thinking level, read from `GEMINI_VISION_THINKING_LEVEL` at module load
 * (`minimal|low|medium|high`; the constant defaults to `low`). Unrecognized means "no level
 * override" — the request then falls back to thinking off, see `visionThinkingConfig`.
 */
function visionThinkingLevel(): ThinkingLevel | undefined {
  switch (GEMINI_VISION_THINKING_LEVEL) {
    case 'minimal':
      return ThinkingLevel.MINIMAL;
    case 'low':
      return ThinkingLevel.LOW;
    case 'medium':
      return ThinkingLevel.MEDIUM;
    case 'high':
      return ThinkingLevel.HIGH;
    default:
      return undefined;
  }
}

/**
 * The one thinking control a request carries: `GEMINI_VISION_THINKING_BUDGET` if set,
 * else `GEMINI_VISION_THINKING_LEVEL` (default `low`), else thinking off. `thinkingLevel`
 * and `thinkingBudget` are mutually exclusive on the wire and Gemini rejects a config that
 * carries both, so exactly one is emitted.
 *
 * Measured against `gemini-3.8-flash` on `v1beta` (the default vision model): `MINIMAL` is
 * rejected outright with 400 INVALID_ARGUMENT ("Thinking level MINIMAL is not supported for
 * this model"), which cost every fresh isolate a wasted round-trip and then ran with no
 * thinking config at all (the model's own deeper default). `low` keeps a short deliberation;
 * a production check whose attempts all timed out at the slice boundary is what raised the
 * default from thinking-off to `low` while also widening the slice.
 *
 * Measured against the lighter fallback model (`gemini-3.5-flash-lite`) on `v1beta` with the
 * production request shape (image part + `mediaResolution` low + `responseSchema`):
 * `thinkingLevel: LOW` is accepted and the reply arrives in ~2 s with no thought tokens
 * reported, but `thinkingBudget: 0` is rejected with 400 INVALID_ARGUMENT. The level is
 * therefore the only thinking control valid on BOTH models of the ladder, and that is why the
 * default stays a level — setting `GEMINI_VISION_THINKING_BUDGET=0` costs the fallback slice
 * one rejected round-trip (recovered by `requestVisionAnalysis`) and suppresses the optional
 * config for the isolate.
 */
function visionThinkingConfig(): Pick<VisionOptionalConfig, 'thinkingLevel' | 'thinkingBudget'> {
  if (GEMINI_VISION_THINKING_BUDGET !== undefined) {
    return { thinkingBudget: GEMINI_VISION_THINKING_BUDGET };
  }
  const level = visionThinkingLevel();
  if (level !== undefined) return { thinkingLevel: level };
  return { thinkingBudget: 0 };
}

/** Marker for an attempt whose request carried no thinking control at all. */
const THINKING_OMITTED = 'omitted';

/**
 * The thinking control a request is configured to carry, in the one vocabulary the `[vision]`
 * attempt line prints: `low` / `minimal` / …, `budget:<n>` for a hard budget, or `omitted`
 * when the optional config is absent (the isolate remembers a 400 rejection, or the request
 * is retried without it). Never throws.
 */
function describeThinking(optionalConfig: VisionOptionalConfig | null): string {
  if (!optionalConfig) return THINKING_OMITTED;
  if (optionalConfig.thinkingBudget !== undefined) return `budget:${optionalConfig.thinkingBudget}`;
  if (optionalConfig.thinkingLevel !== undefined) {
    return String(optionalConfig.thinkingLevel).toLowerCase();
  }
  return THINKING_OMITTED;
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

/**
 * The capability-dependent fields of the request. Everything else (image, prompt, JSON
 * schema) is what the analysis actually means; these only tune cost and latency, so they are
 * the only fields that may be dropped to rescue a rejected request. `thinkingLevel` and
 * `thinkingBudget` are mutually exclusive on the wire: `buildThinkingConfig` emits exactly one.
 */
interface VisionOptionalConfig {
  thinkingLevel?: ThinkingLevel;
  thinkingBudget?: number;
  mediaResolution?: { level: PartMediaResolutionLevel };
}

/**
 * One thinking control per request. `visionThinkingConfig` emits exactly one of the two,
 * because Gemini rejects a `thinkingConfig` that carries both.
 */
function buildThinkingConfig(optionalConfig: VisionOptionalConfig) {
  if (optionalConfig.thinkingBudget !== undefined) {
    return { thinkingBudget: optionalConfig.thinkingBudget };
  }
  if (optionalConfig.thinkingLevel !== undefined) {
    return { thinkingLevel: optionalConfig.thinkingLevel };
  }
  return undefined;
}

interface VisionRequestParams {
  ai: GoogleGenAI;
  model: string;
  mimeType: string;
  base64: string;
  systemInstruction: string;
  timeoutMs: number;
  signal: AbortSignal;
  /** `null` omits `thinkingConfig` and the per-part `mediaResolution` entirely. */
  optionalConfig: VisionOptionalConfig | null;
}

function buildVisionRequest(params: VisionRequestParams) {
  const { optionalConfig } = params;
  const thinkingConfig = optionalConfig ? buildThinkingConfig(optionalConfig) : undefined;
  return params.ai.models.generateContent({
    model: params.model,
    contents: {
      parts: [
        {
          inlineData: { mimeType: params.mimeType, data: params.base64 },
          // Same image token budget as the frame the client already bounded.
          ...(optionalConfig?.mediaResolution
            ? { mediaResolution: optionalConfig.mediaResolution }
            : {}),
        },
        { text: VISION_USER_PROMPT },
      ],
    },
    config: {
      systemInstruction: params.systemInstruction,
      ...(thinkingConfig ? { thinkingConfig } : {}),
      responseMimeType: 'application/json',
      // Thoughts share this cap, so it must clear a thinking burst before the JSON object is
      // written; a cap sized for the JSON alone truncates the reply mid-object.
      maxOutputTokens: VISION_MAX_OUTPUT_TOKENS,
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
      abortSignal: params.signal,
      httpOptions: visionHttpOptions(params.timeoutMs),
    },
  });
}

/**
 * Normalized token counts from a Gemini reply. Gemini does not break the image out of the
 * prompt total, so `promptTokens` is image + text + schema.
 */
function readUsage(response: GenerateContentResult) {
  const usage = response.usageMetadata;
  return {
    promptTokens: usage?.promptTokenCount,
    outputTokens: usage?.candidatesTokenCount,
    thoughtTokens: usage?.thoughtsTokenCount,
    totalTokens: usage?.totalTokenCount,
  };
}

function toVisionRawResponse(response: GenerateContentResult, model: string): VisionRawResponse {
  const text = response.text ?? '';
  const terminalRejection = isGeminiSafetyBlock(response)
    ? mapStatusToRejection('unsafe_or_explicit')
    : undefined;
  const raw: VisionRawResponse = { text, terminalRejection };
  if (!terminalRejection && hasUsableVisionPayload(text)) {
    // Per-check cost ledger: the number Phase B is tuned from, read back with `wrangler tail`.
    logVisionUsage('Gemini', { model, ...readUsage(response) });
  } else if (!terminalRejection) {
    // Built only for an unusable reply: that is the only path that reads it (the finalizer
    // appends it to "no JSON object" / "empty response").
    raw.replyDetail = describeReplyDetail(response);
  }
  return raw;
}

/** When this isolate last saw the optional config rejected (0 = never). */
let optionalConfigRejectedAt = 0;

function optionalConfigSuppressed(): boolean {
  return (
    optionalConfigRejectedAt !== 0 &&
    Date.now() - optionalConfigRejectedAt < VISION_OPTIONAL_CONFIG_RETRY_TTL_MS
  );
}

function isRequestRejection(err: unknown): boolean {
  return (err as { status?: unknown } | null)?.status === 400;
}

/**
 * One bounded attempt: the request as configured, or — when Gemini answers 400
 * INVALID_ARGUMENT — the identical request with the optional fields dropped.
 *
 * A 400 on this call means the request body was rejected, and the only capability-dependent
 * fields in it are `thinkingConfig.thinkingLevel` and the per-part `mediaResolution`. A model
 * that does not accept one of them must not block the citizen's photo, so the retry removes
 * exactly those two and keeps the image, prompt, schema, and grammar intact: the ladder still
 * sees one attempt, and the outcome still flows through the shared finalizer. The verdict is
 * remembered for the isolate only when dropping them actually fixed the request, so a 400 that
 * is really about the image or the schema never poisons the tuning for later checks.
 */
async function requestVisionAnalysis(
  params: VisionRequestParams,
  /** Set to the thinking control the request that last ran actually carried. */
  thinking: { value: string }
): Promise<VisionRawResponse> {
  if (optionalConfigSuppressed()) {
    thinking.value = THINKING_OMITTED;
    return toVisionRawResponse(
      await buildVisionRequest({ ...params, optionalConfig: null }),
      params.model
    );
  }
  try {
    return toVisionRawResponse(await buildVisionRequest(params), params.model);
  } catch (err) {
    if (!isRequestRejection(err)) throw err;
    // A second rejection propagates untouched: the payload itself is wrong, and the ladder's
    // diagnostic now carries Gemini's own message.
    thinking.value = THINKING_OMITTED;
    const degraded = await buildVisionRequest({ ...params, optionalConfig: null });
    optionalConfigRejectedAt = Date.now();
    console.warn(
      '[vision] provider=Gemini rejected the optional request config; omitting thinkingConfig/mediaResolution for this isolate:',
      describeVisionFailure(err)
    );
    return toVisionRawResponse(degraded, params.model);
  }
}

export async function runSingleCallVisionAnalysis(params: {
  mimeType: string;
  base64: string;
  /** Caller cancellation forwarded to the ladder so a paid generation is actually aborted. */
  callerSignal?: AbortSignal;
  /** Request trace id, joined onto this call's ledger lines (`lib/api/trace.ts`). */
  traceId?: string;
  /** Cloudflare colo that served the request (`resolveColo`), joined onto attempt lines. */
  colo?: string;
}): Promise<VisionAnalysisOutcome> {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    return visionConfigError('Gemini', 'GEMINI_API_KEY is not configured');
  }

  try {
    const ai = new GoogleGenAI({ apiKey, apiVersion: GEMINI_API_VERSION });
    // Gemini enforces the category/environment taxonomy via `responseSchema`, so its system
    // instruction omits the duplicated enum prose that prompt-only providers still need.
    const systemInstruction = buildGeminiSystemInstruction();
    // Optional token cap for the image part (see `visionMediaResolution`). Unset keeps the
    // model default; the 384 px analysis frame already bounds the image content. Thinking
    // defaults to `low` (see `visionThinkingConfig`).
    const optionalConfig: VisionOptionalConfig = {
      ...visionThinkingConfig(),
      mediaResolution: visionMediaResolution(),
    };
    // What the request that just finished actually carried, for the `[vision]` attempt line:
    // `requestVisionAnalysis` overwrites it when it drops the optional config (isolate memory
    // or a 400 recovery), so the log never claims a thinking level the call did not send.
    const attemptThinking = { value: describeThinking(optionalConfig) };

    let raw: VisionRawResponse;
    // Last reply the shared parser could not use (truncated or empty JSON object). Kept so an
    // exhausted ladder reports the finish reason instead of a bare transport error.
    let unusableReply: VisionRawResponse | undefined;
    try {
      const steps = buildVisionSteps('Gemini', buildVisionModelLadder(), async (step, signal) => {
        // Only the last attempt decides the diagnostic, so the marker never outlives its slice:
        // a transport failure on the retry must be reported as one, not as the earlier reply.
        unusableReply = undefined;
        attemptThinking.value = describeThinking(optionalConfig);
        const attempt = await requestVisionAnalysis(
          {
            ai,
            model: step.model,
            mimeType: params.mimeType,
            base64: params.base64,
            systemInstruction,
            timeoutMs: step.timeoutMs,
            signal,
            optionalConfig,
          },
          attemptThinking
        );
        if (attempt.terminalRejection || hasUsableVisionPayload(attempt.text)) return attempt;
        // A truncated or empty completion is what a starved output budget looks like, and the
        // next slice (the fallback model) is a real second chance. Thrown with no status so the
        // shared ladder classifies it as transient instead of ending the check on attempt one.
        unusableReply = attempt;
        console.warn(
          `[vision] provider=Gemini returned an unusable reply; retrying on the next ladder step${traceSuffix(
            params.traceId
          )}:`,
          attempt.replyDetail
        );
        throw new UpstreamApiError({
          provider: 'Gemini',
          attempts: 1,
          message: 'unusable reply',
        });
      });

      const outcome = await withUpstreamDeadline('Gemini', steps, {
        totalBudgetMs: VISION_TOTAL_BUDGET_MS,
        minAttemptMs: VISION_MIN_ATTEMPT_MS,
        backoffMs: VISION_ATTEMPT_BACKOFF_MS,
        jitter: true,
        // A 429 is key-wide, so it is never retried; every other transient failure is.
        isRetryable: isRetryableVisionError,
        // A closed modal / new photo aborts the in-flight generation instead of letting the
        // paid request run to completion for a response nobody will read.
        callerSignal: params.callerSignal,
        onAttempt: (report) =>
          logVisionAttempt('Gemini', report, params.traceId, {
            thinking: attemptThinking.value,
            colo: params.colo,
          }),
      });
      raw = outcome.result;
    } catch (err) {
      // An unusable reply every attempt answers through the shared finalizer, so the banner and
      // the bug report keep the "no JSON object"/"empty response" wording plus the finish
      // reason, and the client still gets a retryable outcome ("Check photo again").
      if (unusableReply) return finalizeVisionResponse('Gemini', unusableReply);
      // Every attempt inside the budget failed (503/504/timeout/network), or the provider
      // refused the call outright (a 429 is never retried — `isRetryableVisionError`). The
      // client keeps the photo and its R2 draft, so "Check photo again" can re-run the ladder;
      // nothing fails open and no clearance token is issued. `skipFromError` carries the
      // rate-limit reason so the client does not burn its automatic second pass on a quota.
      // The client diagnostic keeps the terse shared grammar; the upstream's own message
      // (a 429 body names the quota metric and retry delay) rides on the same `[vision]` line
      // so the real failure is diagnosable from production Workers logs.
      const detail = describeVisionFailureDetail(err);
      console.warn(
        `[vision] Gemini photo analysis upstream unavailable${traceSuffix(params.traceId)}: ${describeVisionFailure(err)}${
          detail ? ` detail=${detail}` : ''
        }`
      );
      return skipFromError(err);
    }

    return finalizeVisionResponse('Gemini', raw);
  } catch (err) {
    console.warn('Photo analysis failed open:', err);
    return skipFromError(err);
  }
}

/**
 * Registry entry for the Gemini vision provider. The model plan above is Gemini-specific;
 * the ladder runner, prompt, contract, finalizer, and rejection mapping come from
 * `visionContract`.
 */
export const geminiVisionProvider: VisionProvider = {
  id: 'gemini',
  isConfigured(): boolean {
    return Boolean(process.env.GEMINI_API_KEY?.trim());
  },
  analyze(input) {
    return runSingleCallVisionAnalysis({
      mimeType: input.mimeType,
      base64: input.base64,
      callerSignal: input.callerSignal,
      traceId: input.traceId,
      colo: input.colo,
    });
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

/**
 * Test hook: forget the sticky optional-config rejection. The flag lives for the isolate, so
 * a suite that exercises a 400 must clear it or later cases inherit the suppression.
 */
export function resetVisionOptionalConfigForTests() {
  optionalConfigRejectedAt = 0;
}


