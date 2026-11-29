#!/usr/bin/env node
/**
 * Standalone 90-day resolved media compaction runner for GitHub Actions daily cron.
 * Downscales aged (>90d) resolved report & fix proof photos in place on Cloudflare R2
 * to 480px WebP thumbnails (quality 60) while keeping every database row and URL intact.
 *
 * Requires in CI: @supabase/supabase-js, aws4fetch, sharp (installed ephemerally in workflow or already present).
 */

import { createClient } from '@supabase/supabase-js';
import { AwsClient } from 'aws4fetch';

const AGE_DAYS = 90;
const TARGET_MAX_PX = 480;
const TARGET_QUALITY = 60;
const BATCH_LIMIT = 30;

function extractR2Key(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') return null;
  const trimmed = rawUrl.trim();
  const match = /(?:^|\/cdn\/|\/)(reports|fixes)\/([a-zA-Z0-9._-]+\.(?:webp|jpg|jpeg|png))$/i.exec(
    trimmed
  );
  return match ? `${match[1]}/${match[2]}` : null;
}

async function main() {
  const supabaseUrl = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL;
  const supabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const r2AccountId = process.env.R2_ACCOUNT_ID;
  const r2AccessKey = process.env.R2_ACCESS_KEY_ID;
  const r2SecretKey = process.env.R2_SECRET_ACCESS_KEY;
  const r2Bucket = process.env.R2_BUCKET_NAME;

  if (!supabaseUrl || !supabaseKey || !r2AccountId || !r2AccessKey || !r2SecretKey || !r2Bucket) {
    console.log('compact-media: Supabase or R2 credentials not configured; skipping safely.');
    return;
  }

  let sharp;
  try {
    const sharpMod = await import('sharp');
    sharp = sharpMod.default;
  } catch {
    console.log('compact-media: sharp is not installed; skipping Node image compaction.');
    return;
  }

  const supabase = createClient(supabaseUrl, supabaseKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  const endpoint = (process.env.R2_ENDPOINT || `https://${r2AccountId}.r2.cloudflarestorage.com`).replace(
    /\/+$/,
    ''
  );
  const r2 = new AwsClient({
    accessKeyId: r2AccessKey,
    secretAccessKey: r2SecretKey,
    service: 's3',
    region: 'auto',
  });

  const cutoffIso = new Date(Date.now() - AGE_DAYS * 24 * 60 * 60 * 1000).toISOString();
  const { data: reports, error: repErr } = await supabase
    .from('reports')
    .select('id, image_url, secondary_image_url, image_bytes')
    .eq('status', 'resolved')
    .eq('is_demo', false)
    .is('archived_at', null)
    .is('compacted_at', null)
    .lte('resolved_at', cutoffIso)
    .limit(BATCH_LIMIT);

  if (repErr) {
    throw new Error(`Query failed: ${repErr.message}`);
  }

  let compactedReports = 0;
  const nowIso = new Date().toISOString();

  for (const report of reports || []) {
    const urls = [report.image_url, report.secondary_image_url].filter(Boolean);
    let totalBytes = 0;
    let updatedAny = false;

    for (const url of urls) {
      const key = extractR2Key(url);
      if (!key) continue;

      const objUrl = `${endpoint}/${encodeURIComponent(r2Bucket)}/${key}`;
      const getRes = await r2.fetch(objUrl, { method: 'GET' });
      if (!getRes.ok) continue;

      const inputBuf = Buffer.from(await getRes.arrayBuffer());
      const compactedBuf = await sharp(inputBuf)
        .rotate()
        .resize({ width: TARGET_MAX_PX, height: TARGET_MAX_PX, fit: 'inside', withoutEnlargement: true })
        .webp({ quality: TARGET_QUALITY })
        .toBuffer();

      const finalBuf = compactedBuf.byteLength < inputBuf.byteLength ? compactedBuf : inputBuf;
      if (compactedBuf.byteLength < inputBuf.byteLength) {
        const putRes = await r2.fetch(objUrl, {
          method: 'PUT',
          headers: {
            'Content-Type': 'image/webp',
            'Cache-Control': 'public, s-maxage=86400, stale-while-revalidate=604800',
          },
          body: finalBuf,
        });
        if (!putRes.ok) {
          throw new Error(`R2 PUT failed (${putRes.status}) for ${key}`);
        }
      }

      totalBytes += finalBuf.byteLength;
      updatedAny = true;
    }

    if (updatedAny) {
      await supabase
        .from('reports')
        .update({
          compacted_at: nowIso,
          updated_at: nowIso,
          ...(totalBytes > 0
            ? {
                image_bytes: totalBytes,
                image_size_kb: Math.max(1, Math.round(totalBytes / 1024)),
              }
            : {}),
        })
        .eq('id', report.id);
      compactedReports += 1;
    }
  }

  // Also compact aged fix proofs belonging to compacted/resolved reports
  const { data: proofs } = await supabase
    .from('fix_proofs')
    .select('id, image_url')
    .eq('is_demo', false)
    .is('archived_at', null)
    .is('compacted_at', null)
    .lte('submitted_at', cutoffIso)
    .limit(BATCH_LIMIT);

  let compactedProofs = 0;
  for (const proof of proofs || []) {
    const key = extractR2Key(proof.image_url);
    if (!key) continue;

    const objUrl = `${endpoint}/${encodeURIComponent(r2Bucket)}/${key}`;
    const getRes = await r2.fetch(objUrl, { method: 'GET' });
    if (!getRes.ok) continue;

    const inputBuf = Buffer.from(await getRes.arrayBuffer());
    const compactedBuf = await sharp(inputBuf)
      .rotate()
      .resize({ width: TARGET_MAX_PX, height: TARGET_MAX_PX, fit: 'inside', withoutEnlargement: true })
      .webp({ quality: TARGET_QUALITY })
      .toBuffer();

    const finalBuf = compactedBuf.byteLength < inputBuf.byteLength ? compactedBuf : inputBuf;
    if (compactedBuf.byteLength < inputBuf.byteLength) {
      await r2.fetch(objUrl, {
        method: 'PUT',
        headers: {
          'Content-Type': 'image/webp',
          'Cache-Control': 'public, s-maxage=86400, stale-while-revalidate=604800',
        },
        body: finalBuf,
      });
    }

    await supabase
      .from('fix_proofs')
      .update({
        compacted_at: nowIso,
        image_bytes: finalBuf.byteLength,
      })
      .eq('id', proof.id);
    compactedProofs += 1;
  }

  console.log(`compact-media completed: reports=${compactedReports}, proofs=${compactedProofs}`);
}

main().catch((err) => {
  console.error('compact-media failed:', err);
  process.exit(1);
});
