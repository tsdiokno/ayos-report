/**
 * Zero-dependency Cloudflare Email Routing Worker (Free Tier).
 * Receives Cloudflare CSAM Scanner / Trust & Safety alert emails, parses flagged URLs/R2 keys,
 * signs the payload with HMAC-SHA256, and triggers POST /api/internal/csam-alert.
 */
const MAX_RAW_EMAIL_BYTES = 256 * 1024;
const MEDIA_KEY_REGEX = /(reports|fixes)\/[a-zA-Z0-9._-]{4,160}\.(?:webp|jpg|jpeg|png)/gi;
const URL_REGEX = /https?:\/\/[^\s"'<>()]+/gi;

async function readStreamCapped(stream, maxBytes) {
  const reader = stream.getReader();
  const chunks = [];
  let total = 0;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value && value.byteLength > 0) {
      const remaining = maxBytes - total;
      if (remaining <= 0) break;
      const slice = value.byteLength > remaining ? value.slice(0, remaining) : value;
      chunks.push(slice);
      total += slice.byteLength;
    }
  }

  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder('utf-8', { fatal: false }).decode(out);
}

async function signHmacSha256Hex(secret, message) {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sigBuf = await crypto.subtle.sign('HMAC', key, enc.encode(message));
  return Array.from(new Uint8Array(sigBuf))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function extractHeader(headers, name) {
  try {
    return headers.get(name) || '';
  } catch {
    return '';
  }
}

const csamEmailWorker = {
  async email(message, env) {
    const appUrl = String(env.APP_URL || '').trim().replace(/\/+$/, '');
    const webhookSecret = String(env.CSAM_WEBHOOK_SECRET || '').trim();
    if (!appUrl || !webhookSecret) {
      throw new Error('Missing APP_URL or CSAM_WEBHOOK_SECRET worker bindings.');
    }

    const rawText = await readStreamCapped(message.raw, MAX_RAW_EMAIL_BYTES);
    const subject = extractHeader(message.headers, 'subject');
    const messageId = extractHeader(message.headers, 'message-id');
    const cfRayMatch = /cf-ray[:\s]+([a-z0-9-]+)/i.exec(rawText);

    const urlSet = new Set();
    const keySet = new Set();

    for (const match of rawText.match(URL_REGEX) || []) {
      urlSet.add(match.replace(/[.,;)]+$/, ''));
    }
    for (const match of `${subject}\n${rawText}`.match(MEDIA_KEY_REGEX) || []) {
      keySet.add(match);
    }

    const payload = {
      subject: subject.slice(0, 500),
      sender: String(message.from || '').slice(0, 320),
      messageId: messageId.slice(0, 320),
      receivedAt: new Date().toISOString(),
      cfRay: cfRayMatch ? cfRayMatch[1] : undefined,
      flaggedUrls: Array.from(urlSet).slice(0, 50),
      flaggedKeys: Array.from(keySet).slice(0, 50),
      emailBodyText: rawText.slice(0, 32_000),
    };

    const rawBody = JSON.stringify(payload);
    const timestamp = String(Math.floor(Date.now() / 1000));
    const signature = await signHmacSha256Hex(webhookSecret, `${timestamp}.${rawBody}`);

    const response = await fetch(`${appUrl}/api/internal/csam-alert`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Csam-Timestamp': timestamp,
        'X-Csam-Signature': `sha256=${signature}`,
      },
      body: rawBody,
    });

    if (!response.ok) {
      const errBody = await response.text().catch(() => '');
      throw new Error(`Webhook delivery failed (${response.status}): ${errBody.slice(0, 200)}`);
    }

    if (env.FORWARD_ALERT_EMAIL) {
      try {
        await message.forward(String(env.FORWARD_ALERT_EMAIL).trim());
      } catch {
        // Non-fatal if optional human backup forward fails
      }
    }
  },
};

export default csamEmailWorker;
