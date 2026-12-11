'use client';

import { Button } from '@/components/Button';

/**
 * The last resort: an error thrown by the root layout itself.
 *
 * This file replaces the root layout, so it renders its own `<html>`/`<body>` and cannot assume the
 * app's stylesheet was applied — the only styling that is guaranteed to arrive is inline. It still
 * composes the shared `Button` so the two error surfaces never drift, with an inline style carrying
 * the appearance the classes would have provided.
 *
 * The message is shown as-is on purpose: it is the only thing that tells a recurrence of this bug
 * apart from a new one, and it carries nothing about the citizen.
 */
export default function GlobalError({
  error,
}: {
  error: Error & { digest?: string };
}) {
  const message = (error?.message || 'Unknown view error').trim();

  return (
    <html lang="en">
      <body>
        <div
          role="alert"
          style={{
            minHeight: '100vh',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 12,
            padding: 24,
            textAlign: 'center',
            background: '#F0EDE5',
            color: '#1A1A18',
            fontFamily: 'system-ui, "Segoe UI", Roboto, Helvetica, Arial, sans-serif',
          }}
        >
          <p style={{ fontSize: 13, lineHeight: 1.6, margin: 0, overflowWrap: 'anywhere' }}>
            {message}
          </p>
          <Button
            variant="default"
            size="md"
            onClick={() => window.location.reload()}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              minHeight: 44,
              padding: '8px 16px',
              border: 'none',
              borderRadius: 12,
              background: '#1A1A18',
              color: '#F0EDE5',
              fontSize: 13,
              fontWeight: 700,
              cursor: 'pointer',
            }}
          >
            Reload app
          </Button>
        </div>
      </body>
    </html>
  );
}
