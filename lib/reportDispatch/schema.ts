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


