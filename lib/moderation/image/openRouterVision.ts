/**
 * OpenRouter free-model fallback for the single combined photo-analysis call.
 *
 * This is NOT a second spam check. It answers the exact same prompt as the Gemini vision
 * call — safety/spam status, category, objective description, and visible road setting in
 * one structured JSON response — so a photo is only ever analysed once per verification
 * attempt. It exists purely so a Gemini outage does not block uploads.
 *
 * Server-only: the API key must never reach the browser, so never import this from client
 * code and never read the key through a NEXT_PUBLIC_* variable.
 */
import { APP_NAME } from '@/lib/brand';
import {
  OPENROUTER_CHAT_COMPLETIONS_URL,
  OPENROUTER_VISION_MAX_TOKENS,
  OPENROUTER_VISION_MODEL,
} from '@/lib/constants';
import {
  AnalyzePhotoSafetySpamStatuses,
  AnalyzePhotoVisualEnvironments,
} from '@/lib/moderation/schemas';
import { ISSUE_CATEGORIES } from '@/lib/types';
import { UpstreamApiError } from '@/lib/upstreamRetry';

const MAX_ERROR_MESSAGE_LENGTH = 160;
const USER_PROMPT =
  'Evaluate anti-spam/safety status, issue category, objective visual description, and visible road setting strictly as JSON.';

/** Normalized shape the shared vision interpreter consumes, identical for both providers. */
export interface OpenRouterVisionRawResponse {
  text: string;
  blocked: boolean;
}

interface OpenRouterContentPart {
  type?: string;
  text?: string;
}

interface OpenRouterChatCompletion {
  choices?: Array<{
    finish_reason?: string | null;
    message?: {
      content?: string | OpenRouterContentPart[] | null;
    };
  }>;
  error?: { code?: number | string; message?: string };
}

// Strict structured outputs require every property to be listed in `required` and
// `additionalProperties: false`. The enums come from the shared constants so this schema,
// the Gemini responseSchema, and the zod validator cannot drift apart.
const VISION_JSON_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    safetyAndSpamStatus: { type: 'string', enum: [...AnalyzePhotoSafetySpamStatuses] },
    spamConfidence: { type: 'number' },
    rejectionReason: { type: 'string' },
    category: { type: 'string', enum: [...ISSUE_CATEGORIES] },
    description: { type: 'string' },
    visualEnvironment: { type: 'string', enum: [...AnalyzePhotoVisualEnvironments] },
    visualContextEvidence: { type: 'string' },
  },
  required: [
    'safetyAndSpamStatus',
    'spamConfidence',
    'rejectionReason',
    'category',
    'description',
    'visualEnvironment',
    'visualContextEvidence',
  ],
} as const;

const STRUCTURED_OUTPUT_HINTS = ['response_format', 'json_schema', 'structured'];

// Structured-output support is per endpoint, not per model. When one rejects the schema we
// retry the same attempt once without `response_format` (the prompt already demands JSON)
// and remember the downgrade for the rest of the isolate so we never pay it twice.
let structuredOutputsUnsupported = false;

export function isOpenRouterVisionConfigured(): boolean {
  return Boolean(process.env.OPENROUTER_API_KEY?.trim());
}

export function resetOpenRouterVisionStateForTests() {
  structuredOutputsUnsupported = false;
}

function buildHeaders(apiKey: string): Record<string, string> {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${apiKey}`,
    'Content-Type': 'application/json',
    'X-Title': APP_NAME,
  };
  const appUrl = (process.env.APP_URL || '').trim();
  if (appUrl) headers['HTTP-Referer'] = appUrl;
  return headers;
}

function truncate(value: string): string {
  return value.trim().slice(0, MAX_ERROR_MESSAGE_LENGTH);
}

function describeOpenRouterError(rawBody: string, status: number): string {
  try {
    const parsed = JSON.parse(rawBody) as OpenRouterChatCompletion;
    const message = parsed.error?.message;
    if (typeof message === 'string' && message.trim()) return truncate(message);
  } catch {
    // Fall through to the raw body.
  }
  return truncate(rawBody) || `OpenRouter HTTP ${status}`;
}

function mentionsStructuredOutputs(rawBody: string): boolean {
  const lower = rawBody.toLowerCase();
  return STRUCTURED_OUTPUT_HINTS.some((hint) => lower.includes(hint));
}

function extractContentText(payload: OpenRouterChatCompletion): string {
  const content = payload.choices?.[0]?.message?.content;
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content
      .map((part) => (part && typeof part.text === 'string' ? part.text : ''))
      .join('');
  }
  return '';
}

/**
 * Runs one bounded OpenRouter attempt. Throws `UpstreamApiError` carrying the HTTP status so
 * the shared ladder can decide whether the failure is worth another attempt (429/5xx) or is
 * terminal (400/402/403/404).
 */
export async function runOpenRouterVision(params: {
  mimeType: string;
  base64: string;
  systemInstruction: string;
  signal: AbortSignal;
}): Promise<OpenRouterVisionRawResponse> {
  const apiKey = process.env.OPENROUTER_API_KEY?.trim();
  if (!apiKey) {
    throw new UpstreamApiError({
      provider: 'OpenRouter',
      attempts: 1,
      message: 'OpenRouter API key not configured',
    });
  }

  const dataCollection = (process.env.OPENROUTER_VISION_DATA_COLLECTION || '').trim().toLowerCase();
  const requestBody: Record<string, unknown> = {
    model: OPENROUTER_VISION_MODEL,
    messages: [
      { role: 'system', content: params.systemInstruction },
      {
        role: 'user',
        content: [
          { type: 'text', text: USER_PROMPT },
          {
            type: 'image_url',
            image_url: { url: `data:${params.mimeType};base64,${params.base64}` },
          },
        ],
      },
    ],
    max_tokens: OPENROUTER_VISION_MAX_TOKENS,
    temperature: 0,
    stream: false,
  };
  if (!structuredOutputsUnsupported) {
    requestBody.response_format = {
      type: 'json_schema',
      json_schema: { name: 'civic_photo_analysis', strict: true, schema: VISION_JSON_SCHEMA },
    };
  }
  // Free endpoints are usually subsidised by data collection, so `deny` is opt-in and will
  // normally leave no eligible endpoint. Operators who cannot accept training use set it.
  if (dataCollection === 'deny') {
    requestBody.provider = { data_collection: 'deny' };
  }

  const send = (body: Record<string, unknown>) =>
    fetch(OPENROUTER_CHAT_COMPLETIONS_URL, {
      method: 'POST',
      headers: buildHeaders(apiKey),
      body: JSON.stringify(body),
      signal: params.signal,
      cache: 'no-store',
    });

  let res = await send(requestBody);
  let rawBody = await res.text();

  if (res.status === 400 && !structuredOutputsUnsupported && mentionsStructuredOutputs(rawBody)) {
    structuredOutputsUnsupported = true;
    const downgraded = { ...requestBody };
    delete downgraded.response_format;
    res = await send(downgraded);
    rawBody = await res.text();
  }

  if (!res.ok) {
    throw new UpstreamApiError({
      provider: 'OpenRouter',
      status: res.status,
      attempts: 1,
      message: describeOpenRouterError(rawBody, res.status),
    });
  }

  let payload: OpenRouterChatCompletion;
  try {
    payload = JSON.parse(rawBody) as OpenRouterChatCompletion;
  } catch {
    throw new UpstreamApiError({
      provider: 'OpenRouter',
      attempts: 1,
      message: 'OpenRouter returned a non-JSON response',
    });
  }

  if (payload.error) {
    const code = typeof payload.error.code === 'number' ? payload.error.code : undefined;
    throw new UpstreamApiError({
      provider: 'OpenRouter',
      status: code,
      attempts: 1,
      message: truncate(payload.error.message || 'OpenRouter returned an error payload'),
    });
  }

  const finishReason = String(payload.choices?.[0]?.finish_reason || '').toLowerCase();
  return {
    text: extractContentText(payload),
    blocked: finishReason === 'content_filter',
  };
}
