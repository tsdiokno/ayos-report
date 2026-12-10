import { NextRequest, NextResponse } from 'next/server';
import { getCsamAdminSecret } from './config';
import { verifyConstantTimeBearer } from './tokens';

/**
 * Gate for the developer-only CSAM incident console routes.
 *
 * Returns the response to short-circuit on, or `null` when the caller presented the configured
 * admin bearer. The 503-before-401 order is part of the contract: an unconfigured console must not
 * look like a wrong password, or a developer chases a credential they never deployed.
 */
export function enforceCsamAdminAccess(req: NextRequest): NextResponse | null {
  const adminSecret = getCsamAdminSecret();
  if (!adminSecret) {
    return NextResponse.json(
      { ok: false, error: 'Developer CSAM incident console is not configured.' },
      { status: 503 }
    );
  }

  if (!verifyConstantTimeBearer(req, adminSecret)) {
    return NextResponse.json(
      { ok: false, error: 'Unauthorized.' },
      { status: 401, headers: { 'Cache-Control': 'no-store, max-age=0' } }
    );
  }

  return null;
}
