/**
 * The one encoder for the citizen-facing `mailto:` complaint link.
 *
 * The `To` address stays literal in the address path (a mailto URL requires it); the subject,
 * Cc list and body are percent-encoded so commas, `&`, `?`, `#` and non-ASCII copy survive.
 */
export interface MailtoParams {
  to: string;
  cc?: readonly string[];
  subject: string;
  body: string;
}

export function buildMailtoUrl(params: MailtoParams): string {
  const to = (params.to || '').trim();
  if (!to) return '';

  const query = [`subject=${encodeURIComponent(params.subject)}`];
  const cc = (params.cc || []).map((email) => (email || '').trim()).filter(Boolean);
  if (cc.length > 0) query.push(`cc=${encodeURIComponent(cc.join(','))}`);
  query.push(`body=${encodeURIComponent(params.body)}`);

  return `mailto:${to}?${query.join('&')}`;
}
