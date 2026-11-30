export const runtime = 'edge';

import { NextRequest, NextResponse } from 'next/server';
import { extractR2MediaKey, isValidStaticR2Key } from '@/lib/assetUrl';
import { getCsamWebhookSecret } from '@/lib/csam/config';
import { executeCsam451Takedown } from '@/lib/csam/takedown';
import { verifyWebhookHmacSignature } from '@/lib/csam/tokens';
import { CsamEmailWebhookSchema } from '@/lib/moderation/schemas';

export const dynamic = 'force-dynamic';

const MAX_WEBHOOK_BYTES = 128 * 1024;
const KEY_PATTERN = /(reports|fixes)\/[a-zA-Z0-9._-]{4,160}\.(webp|jpg|jpeg|png)/gi;

function extractKeysFromWebhook(payload: {
  flaggedKeys?: string[];
  flaggedUrls?: string[];
  emailBodyText?: string;
  subject?: string;
}): string[] {
  const keys = new Set<string>();

  for (const k of payload.flaggedKeys || []) {
    if (isValidStaticR2Key(k)) keys.add(k);
  }
  for (const u of payload.flaggedUrls || []) {
    const direct = extractR2MediaKey(u);
    if (direct) keys.add(direct);
    const matches = u.match(KEY_PATTERN) || [];
    for (const m of matches) {
      if (isValidStaticR2Key(m)) keys.add(m);
    }
  }
  for (const text of [payload.subject, payload.emailBodyText]) {
    if (!text) continue;
    const matches = text.match(KEY_PATTERN) || [];
    for (const m of matches) {
      if (isValidStaticR2Key(m)) keys.add(m);
    }
  }

  return Array.from(keys);
}

export async function POST(req: NextRequest) {
  try {
    const secret = getCsamWebhookSecret();
    if (!secret) {
      return NextResponse.json(
        { ok: false, error: 'CSAM webhook endpoint is not configured.' },
        { status: 503 }
      );
    }

    const rawBody = await req.text();
    if (!rawBody || Buffer.byteLength(rawBody, 'utf-8') > MAX_WEBHOOK_BYTES) {
      return NextResponse.json({ ok: false, error: 'Invalid webhook payload size.' }, { status: 400 });
    }

    const validSig = verifyWebhookHmacSignature({
      rawBody,
      timestampHeader: req.headers.get('x-csam-timestamp'),
      signatureHeader: req.headers.get('x-csam-signature'),
      secret,
    });
    if (!validSig) {
      return NextResponse.json({ ok: false, error: 'Unauthorized webhook signature.' }, { status: 401 });
    }

    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(rawBody);
    } catch {
      return NextResponse.json({ ok: false, error: 'Malformed JSON body.' }, { status: 400 });
    }

    const schemaCheck = CsamEmailWebhookSchema.safeParse(parsedJson);
    if (!schemaCheck.success) {
      return NextResponse.json(
        { ok: false, error: schemaCheck.error.issues[0]?.message || 'Invalid webhook payload.' },
        { status: 400 }
      );
    }

    const data = schemaCheck.data;
    const targetKeys = extractKeysFromWebhook(data);
    const baseMetadata = {
      cfRay: data.cfRay,
      emailSubject: data.subject,
      emailMessageId: data.messageId,
      emailSender: data.sender,
      probeUrl: data.flaggedUrls?.[0],
      probeHttpStatus: 451,
    };

    const incidents = [];
    if (targetKeys.length > 0) {
      for (const key of targetKeys) {
        const inc = await executeCsam451Takedown({
          triggerSource: 'email_worker_alert',
          r2PublicKey: key,
          networkMetadata: baseMetadata,
        });
        incidents.push(inc.incidentId);
      }
    } else {
      const inc = await executeCsam451Takedown({
        triggerSource: 'email_worker_alert',
        networkMetadata: baseMetadata,
      });
      incidents.push(inc.incidentId);
    }

    return NextResponse.json(
      {
        ok: true,
        processed: incidents.length,
        incidentIds: incidents,
      },
      { headers: { 'Cache-Control': 'no-store, max-age=0' } }
    );
  } catch (err) {
    console.error('POST /api/internal/csam-alert error:', err);
    return NextResponse.json(
      { ok: false, error: 'Failed to process CSAM alert webhook.' },
      { status: 500 }
    );
  }
}
