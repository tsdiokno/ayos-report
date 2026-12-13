/**
 * Server-only dispatch configuration.
 *
 * Default-off: a deployment that has not set the flag, the provider key and the sender address
 * reports `disabled` / `unconfigured` and the route skips without a network call. Exactly one
 * provider value is honoured — there is no cross-provider fallback, so a typo cannot silently
 * mail from a different vendor.
 */

type DispatchProvider = 'resend';

export type DispatchConfigResult =
  | {
      status: 'ready';
      provider: DispatchProvider;
      apiKey: string;
      from: string;
      replyTo: string;
    }
  | { status: 'disabled' }
  | { status: 'unconfigured'; reason: string };

export function resolveAgencyDispatchConfig(): DispatchConfigResult {
  if (process.env.AGENCY_DISPATCH_ENABLED !== 'true') {
    return { status: 'disabled' };
  }

  const provider = (process.env.AGENCY_DISPATCH_PROVIDER || 'resend').trim().toLowerCase();
  if (provider !== 'resend') {
    return { status: 'unconfigured', reason: 'provider' };
  }

  const apiKey = (process.env.RESEND_API_KEY || '').trim();
  const from = (process.env.AGENCY_DISPATCH_FROM || '').trim();
  const replyTo = (process.env.AGENCY_DISPATCH_REPLY_TO || '').trim();
  if (!apiKey || !from) {
    return { status: 'unconfigured', reason: 'missing_env' };
  }

  return { status: 'ready', provider: 'resend', apiKey, from, replyTo };
}
