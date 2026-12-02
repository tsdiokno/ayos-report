/**
 * Vision provider registry for the image relevance/category/description step.
 *
 * Exactly one provider is active at a time, chosen manually with
 * `IMAGE_VISION_PROVIDER` (`gemini` | `openrouter` | `workers-ai`). There is
 * deliberately no cross-provider fallback: a misconfigured switch must fail
 * loudly so production A/B comparisons cannot be silently masked.
 *
 * Moderation (OpenAI `/v1/moderations`) is a separate, non-switchable axis and
 * is not part of this registry.
 */
import { geminiVisionProvider } from './analyzePhotoVision';
import { openRouterVisionProvider } from './providers/openRouterVision';
import { workersAiVisionProvider } from './providers/workersAiVision';
import {
  VISION_PROVIDER_IDS,
  type VisionProvider,
  type VisionProviderId,
} from './visionContract';

const DEFAULT_VISION_PROVIDER_ID: VisionProviderId = 'gemini';

const PROVIDERS: Record<VisionProviderId, VisionProvider> = {
  gemini: geminiVisionProvider,
  openrouter: openRouterVisionProvider,
  'workers-ai': workersAiVisionProvider,
};

export function getConfiguredVisionProviderId(): VisionProviderId {
  const raw = (process.env.IMAGE_VISION_PROVIDER || '').trim().toLowerCase();
  if (!raw) return DEFAULT_VISION_PROVIDER_ID;

  const match = VISION_PROVIDER_IDS.find((id) => id === raw);
  if (!match) {
    console.warn(
      `Unknown IMAGE_VISION_PROVIDER "${raw}"; falling back to ${DEFAULT_VISION_PROVIDER_ID}.`
    );
    return DEFAULT_VISION_PROVIDER_ID;
  }
  return match;
}

export function resolveVisionProvider(): VisionProvider {
  return PROVIDERS[getConfiguredVisionProviderId()];
}
