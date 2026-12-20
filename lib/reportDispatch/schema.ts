import { z } from 'zod';
import { DISPATCH_CARD_MAX_DATA_URL_CHARS } from '@/lib/constants';

/**
 * The dispatch body: only the rasterised evidence card. Every routing fact is read from the
 * stored report, so a client cannot choose the recipient.
 */
export const DispatchAgencyEmailRequestSchema = z.object({
  cardDataUrl: z
    .string()
    .trim()
    .max(DISPATCH_CARD_MAX_DATA_URL_CHARS, 'Evidence card exceeds the dispatch limit.')
    .regex(/^data:image\/(?:jpeg|png);base64,/, 'Invalid evidence card format.'),
});

/**
 * Resend webhook envelope (Svix-signed, verified in `lib/reportDispatch/webhook.ts`). Only
 * `data.to` and the bounce classification are read; every other event type in the envelope is
 * acknowledged and ignored so Resend never retries an event this app does not consume.
 */
export const ResendBounceWebhookSchema = z.object({
  type: z.string().trim().min(1),
  data: z.object({
    email_id: z.string().optional(),
    to: z.array(z.string()).max(50).optional(),
    bounce: z
      .object({
        type: z.string().optional(),
        subType: z.string().optional(),
        message: z.string().optional(),
      })
      .optional(),
  }),
});


