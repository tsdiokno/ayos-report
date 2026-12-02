/**
 * Single source of truth for mapping a vision safety/spam status to a user-facing
 * rejection. Shared by every selectable vision provider (Gemini, OpenRouter,
 * Workers AI) so the taxonomy, codes, and copy can never drift between them.
 */
import type { AnalyzePhotoSafetySpamStatus } from '@/lib/moderation/schemas';
import type { GatekeeperResult } from '@/lib/moderation/types';
import { sanitizeText } from '@/lib/security';

export type VisionRejection = Extract<GatekeeperResult, { ok: false }>;

export function mapStatusToRejection(
  status: AnalyzePhotoSafetySpamStatus,
  reason?: string
): VisionRejection {
  const cleanReason = reason ? sanitizeText(reason, 160) : '';
  switch (status) {
    case 'unsafe_or_explicit':
      return {
        ok: false,
        field: 'photo',
        code: 'NSFW_OR_EXPLICIT',
        message:
          'This photo appears explicit or unsafe. Please upload a clear photo of the street or infrastructure issue.',
      };
    case 'selfie_or_portrait':
      return {
        ok: false,
        field: 'photo',
        code: 'OFF_TOPIC_SELFIE_OR_MEME',
        message:
          'This looks like a selfie or close-up portrait. Please upload a clear photo of the street or infrastructure issue.',
      };
    case 'meme_or_screenshot':
      return {
        ok: false,
        field: 'photo',
        code: 'OFF_TOPIC_SELFIE_OR_MEME',
        message:
          'Text screenshots, memes, or social graphics are not accepted. Please upload an on-site photo of the problem.',
      };
    case 'spam_ad_or_promo':
      return {
        ok: false,
        field: 'photo',
        code: 'SPAM_OR_OFF_TOPIC',
        message:
          'Promotional flyers, ads, or QR spam photos are not accepted. Please upload an on-site photo of the street or civic issue.',
      };
    case 'blank_or_unusable':
      return {
        ok: false,
        field: 'photo',
        code: 'BLANK_OR_DUMMY_IMAGE',
        message:
          'This photo appears blank, covered, or unreadable. Please take a clear photo of the issue.',
      };
    default:
      return {
        ok: false,
        field: 'photo',
        code: 'SPAM_OR_OFF_TOPIC',
        message:
          cleanReason ||
          'This photo does not appear to show a public street or civic infrastructure issue. Please upload an on-site photo of the problem.',
      };
  }
}
