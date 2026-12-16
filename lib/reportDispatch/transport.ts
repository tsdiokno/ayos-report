import { DISPATCH_SEND_TIMEOUT_MS } from '../constants';

/**
 * The single outbound sender. Plain `fetch` to Resend's HTTP API — no SDK, no SMTP (Workers do
 * not offer a usable outbound SMTP path), so the bundle and cold start stay untouched.
 *
 * `Idempotency-Key` is what makes a retried dispatch safe: the provider answers with the first
 * result for 24 h and never sends the mail twice.
 */

export interface DispatchAttachment {
  filename: string;
  content: string;
  contentType: string;
}

export type SendDispatchOutcome =
  | { status: 'sent'; providerId?: string }
  | { status: 'failed'; reason: string; detail?: string };

const RESEND_ENDPOINT = 'https://api.resend.com/emails';
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function normalizeEmails(values: readonly string[]): string[] {
  const seen = new Set<string>();
  const emails: string[] = [];
  for (const value of values) {
    const email = (value || '').trim();
    if (!EMAIL_PATTERN.test(email)) continue;
    const key = email.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    emails.push(email);
  }
  return emails;
}

export async function sendAgencyDispatchEmail(params: {
  apiKey: string;
  from: string;
  replyTo: string;
  to: string[];
  cc: string[];
  subject: string;
  text: string;
  attachment?: DispatchAttachment | null;
  idempotencyKey: string;
}): Promise<SendDispatchOutcome> {
  const to = normalizeEmails(params.to);
  const toKeys = new Set(to.map((email) => email.toLowerCase()));
  const cc = normalizeEmails(params.cc).filter((email) => !toKeys.has(email.toLowerCase()));

  if (to.length === 0) return { status: 'failed', reason: 'no_recipient' };
  // `from` may carry a display name ("AyosReport <dispatch@...>"); validate the address inside.
  const senderAddress = (/<([^>]+)>/.exec(params.from)?.[1] || params.from).trim();
  if (!EMAIL_PATTERN.test(senderAddress)) return { status: 'failed', reason: 'bad_sender' };

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), DISPATCH_SEND_TIMEOUT_MS);

  try {
    const response = await fetch(RESEND_ENDPOINT, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${params.apiKey}`,
        'Content-Type': 'application/json',
        'Idempotency-Key': params.idempotencyKey,
      },
      body: JSON.stringify({
        from: params.from,
        to,
        ...(cc.length > 0 ? { cc } : {}),
        ...(params.replyTo ? { reply_to: params.replyTo } : {}),
        subject: params.subject,
        text: params.text,
        ...(params.attachment
          ? {
              attachments: [
                {
                  filename: params.attachment.filename,
                  content: params.attachment.content,
                  content_type: params.attachment.contentType,
                },
              ],
            }
          : {}),
      }),
      signal: controller.signal,
    });

    if (!response.ok) {
      // The provider's message can echo recipient addresses; keep it bounded and server-side.
      const detail = (await response.text().catch(() => '')).slice(0, 240);
      return { status: 'failed', reason: `http_${response.status}`, detail };
    }

    const data = (await response.json().catch(() => null)) as { id?: string } | null;
    return { status: 'sent', providerId: data?.id };
  } catch (err) {
    const name = (err as { name?: unknown } | null)?.name;
    return { status: 'failed', reason: name === 'AbortError' ? 'timeout' : 'network' };
  } finally {
    clearTimeout(timer);
  }
}
