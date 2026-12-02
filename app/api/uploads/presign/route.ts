import { NextRequest, NextResponse } from 'next/server';
import { API_BODY_LIMITS, API_RATE_LIMITS, MAX_PRESIGN_IMAGE_BYTES } from '@/lib/constants';
import { enforceWriteRateLimit } from '@/lib/api/writeGuard';
import { parseVerifiedPostingBody } from '@/lib/api/verifySessionGate';
import { PresignUploadsRequestSchema } from '@/lib/moderation/schemas';
import { zodErrorTo422Response } from '@/lib/moderation/serverResponse';
import { createPresignedPutUrl, isR2Configured, mintMediaObjectKey } from '@/lib/r2Storage';
import { isCloudflareCsamScanEnabled } from '@/lib/csam/config';
import { createDraftDeleteToken } from '@/lib/csam/tokens';
import { getClientIp } from '@/lib/serverSecurity';
import { enforceSubmissionQuotaAndIp } from '@/lib/systemConfig';

export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  try {
    const ip = getClientIp(req);
    const rateLimited = enforceWriteRateLimit(
      `uploads-presign:${ip}`,
      API_RATE_LIMITS.CREATE_REPORT.max * 2,
      API_RATE_LIMITS.CREATE_REPORT.windowMs,
      'Too many upload requests. Please wait a moment.'
    );
    if (rateLimited) return rateLimited;

    const parsed = await parseVerifiedPostingBody({
      req,
      ip,
      maxBytes: API_BODY_LIMITS.PRESIGN_BYTES,
    });
    if (!parsed.ok) return parsed.response;

    const schemaCheck = PresignUploadsRequestSchema.safeParse(parsed.data);
    if (!schemaCheck.success) {
      return zodErrorTo422Response(schemaCheck.error, 'photo');
    }

    const validated = schemaCheck.data;
    const totalBytes = validated.files.reduce((acc, f) => acc + f.bytes, 0);
    if (validated.files.some((f) => f.bytes > MAX_PRESIGN_IMAGE_BYTES)) {
      return NextResponse.json(
        { error: 'Image exceeds maximum 200 KB limit after compression.' },
        { status: 400 }
      );
    }

    const quota = await enforceSubmissionQuotaAndIp({
      ip,
      incomingBytes: totalBytes,
      checkIpLimit: validated.folder === 'reports',
    });
    if (!quota.ok) {
      return NextResponse.json(quota.body, { status: quota.status });
    }

    const csamScanEnabled = isCloudflareCsamScanEnabled();

    if (!isR2Configured()) {
      return NextResponse.json({
        mode: 'inline',
        csamScanEnabled: false,
        uploads: [],
      });
    }

    const uploads = await Promise.all(
      validated.files.map(async () => {
        const key = mintMediaObjectKey(validated.folder);
        const target = await createPresignedPutUrl({
          key,
          contentType: 'image/webp',
          expiresSeconds: 120,
        });
        return {
          ...target,
          draftDeleteToken: createDraftDeleteToken({
            key: target.key,
            ipHash: quota.ipHash,
          }),
        };
      })
    );

    return NextResponse.json({
      mode: 'r2',
      csamScanEnabled,
      uploads,
    });
  } catch (err) {
    console.error('POST /api/uploads/presign error:', err);
    return NextResponse.json(
      { error: 'Unable to prepare image upload right now.' },
      { status: 500 }
    );
  }
}
