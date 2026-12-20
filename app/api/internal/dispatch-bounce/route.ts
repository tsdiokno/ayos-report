import { NextRequest, NextResponse } from 'next/server';
import {
  API_RATE_LIMITS,
  DISPATCH_BOUNCE_WEBHOOK_MAX_BYTES,
  DISPATCH_BOUNCE_WEBHOOK_MAX_SKEW_SECONDS,
} from '@/lib/constants';
import { enforceWriteRateLimit } from '@/lib/api/writeGuard';
import { getClientIp } from '@/lib/serverSecurity';
import { recordBounce, type BounceEventType } from '@/lib/reportDispatch/bounceLedger';
import { resolveResendWebhookSecret } from '@/lib/reportDispatch/config';
import { ResendBounceWebhookSchema } from '@/lib/reportDispatch/schema';
import { verifySvixSignature } from '@/lib/reportDispatch/webhook';

export const dynamic = 'force-dynamic';

const NO_STORE_HEADERS = { 'Cache-Control': 'no-store, max-age=0' } as const;
const CONSUMED_EVENTS: readonly string[] = ['email.bounced', 'email.complained'];

function logWebhook(fields: {
  type: string;
  bounce?: string;
  stored: number;
  skipped: number;
  error?: string;
}): void {
  console.info(
    `[dispatch] webhook type=${fields.type} bounce=${fields.bounce || '-'} stored=${fields.stored} skipped=${fields.skipped}${
      fields.error ? ` error=${fields.error}` : ''
    }`
  );
}

/**
 * Resend webhook receiver for bounce/complaint events (`email.bounced`, `email.complained`).
 *
 * The Svix HMAC signature is the entry gate; the raw body is verified before it is parsed, and
 * any other event type is acknowledged with `200 { ignored: true }` so Resend does not retry it.
 * Every consumed event is recorded in `dispatch_bounces` (idempotent on the Svix message id) for
 * the weekly agency-contact refresh to read. A storage failure answers 500 so Resend's own retry
 * re-delivers the event; a missing `RESEND_WEBHOOK_SECRET` answers 503 and records nothing.
 */
export async function POST(req: NextRequest) {
  try {
    const ip = getClientIp(req);
    const rateLimited = enforceWriteRateLimit(
      `dispatch-bounce:${ip}`,
      API_RATE_LIMITS.DISPATCH_BOUNCE_WEBHOOK.max,
      API_RATE_LIMITS.DISPATCH_BOUNCE_WEBHOOK.windowMs
    );
    if (rateLimited) return rateLimited;

    const secret = resolveResendWebhookSecret();
    if (!secret) {
      return NextResponse.json(
        { ok: false, error: 'Bounce webhook is not configured.' },
        { status: 503, headers: NO_STORE_HEADERS }
      );
    }

    const rawBody = await req.text();
    if (!rawBody || Buffer.byteLength(rawBody, 'utf-8') > DISPATCH_BOUNCE_WEBHOOK_MAX_BYTES) {
      return NextResponse.json(
        { ok: false, error: 'Invalid webhook payload size.' },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }

    const svixId = (req.headers.get('svix-id') || '').trim();
    const validSignature = verifySvixSignature({
      rawBody,
      id: svixId,
      timestamp: req.headers.get('svix-timestamp'),
      signature: req.headers.get('svix-signature'),
      secret,
      maxSkewSeconds: DISPATCH_BOUNCE_WEBHOOK_MAX_SKEW_SECONDS,
    });
    if (!validSignature) {
      return NextResponse.json(
        { ok: false, error: 'Unauthorized webhook signature.' },
        { status: 401, headers: NO_STORE_HEADERS }
      );
    }

    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(rawBody);
    } catch {
      return NextResponse.json(
        { ok: false, error: 'Malformed JSON body.' },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }

    const schemaCheck = ResendBounceWebhookSchema.safeParse(parsedJson);
    if (!schemaCheck.success) {
      return NextResponse.json(
        { ok: false, error: schemaCheck.error.issues[0]?.message || 'Invalid webhook payload.' },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }

    const event = schemaCheck.data;
    if (!CONSUMED_EVENTS.includes(event.type)) {
      return NextResponse.json({ ok: true, ignored: true }, { headers: NO_STORE_HEADERS });
    }

    const messageId = svixId || event.data.email_id || '';
    const recipients = Array.from(
      new Set(
        (event.data.to ?? []).map((value) => value.trim().toLowerCase()).filter(Boolean)
      )
    );

    let stored = 0;
    let skipped = 0;
    for (const agencyEmail of recipients) {
      const outcome = await recordBounce({
        messageId,
        agencyEmail,
        eventType: event.type as BounceEventType,
        bounceType: event.data.bounce?.type,
        bounceSubtype: event.data.bounce?.subType,
      });
      if (outcome.ok) {
        stored += 1;
        continue;
      }
      if (outcome.reason === 'invalid') {
        skipped += 1;
        continue;
      }
      logWebhook({
        type: event.type,
        bounce: event.data.bounce?.type,
        stored,
        skipped,
        error: outcome.detail,
      });
      return NextResponse.json(
        { ok: false, error: 'Bounce storage is unavailable.' },
        { status: 500, headers: NO_STORE_HEADERS }
      );
    }

    logWebhook({
      type: event.type,
      bounce: event.data.bounce?.type,
      stored,
      skipped,
    });
    return NextResponse.json({ ok: true, stored, skipped }, { headers: NO_STORE_HEADERS });
  } catch (err) {
    console.error('POST /api/internal/dispatch-bounce error:', err);
    return NextResponse.json(
      { ok: false, error: 'Failed to record bounce event.' },
      { status: 500 }
    );
  }
}
