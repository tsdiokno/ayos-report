export const runtime = 'edge';

import { NextResponse } from 'next/server';
import { DB_SCHEMA_VERSION } from '@/lib/types';
import { isSupabaseConfigured } from '@/lib/db/supabaseStore';
import { isHostedVercelRuntime } from '@/lib/db/supabaseMappers';
import { isTurnstileEnabled } from '@/lib/serverSecurity';
import { IS_DUMMY_MODE_ENABLED, isProductionModeRuntime } from '@/lib/demoConfig';
import { isR2Configured } from '@/lib/r2Storage';

export const dynamic = 'force-dynamic';

export async function GET() {
  const headers = {
    'Cache-Control': 'no-store, max-age=0',
  };

  const supabaseReady = isSupabaseConfigured();
  const turnstileReady = isTurnstileEnabled();
  const dummyOffloaded = !IS_DUMMY_MODE_ENABLED && isProductionModeRuntime();
  const hostedProd =
    isHostedVercelRuntime() &&
    (process.env.VERCEL_ENV === 'production' || process.env.CF_PAGES === '1');

  const ok = hostedProd ? supabaseReady && turnstileReady && dummyOffloaded : true;

  return NextResponse.json(
    {
      ok,
      database: supabaseReady ? 'supabase' : isHostedVercelRuntime() ? 'unconfigured' : 'local',
      storage: isR2Configured() ? 'r2' : 'inline',
      runtime: process.env.CF_PAGES === '1' ? 'cloudflare' : 'node',
      turnstile: turnstileReady ? 'enabled' : 'disabled',
      dummyData: IS_DUMMY_MODE_ENABLED ? 'enabled' : 'offloaded',
      schemaVersion: DB_SCHEMA_VERSION,
    },
    { status: ok ? 200 : 503, headers }
  );
}
