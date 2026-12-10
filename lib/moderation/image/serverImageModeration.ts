/**
 * Server-side image moderation for report/fix writes.
 *
 * Two independent axes:
 * 1. Safety — OpenAI `/v1/moderations` (fixed; the only provider exposing a
 *    `sexual/minors` category) plus the local CSAM hash blocklist.
 * 2. Relevance/category/description — delegated to the selectable vision
 *    provider in `visionProvider.ts` (`IMAGE_VISION_PROVIDER`).
 *
 * Every remote check fails open; only CSAM matches are terminal.
 */
import { createHash } from 'node:crypto';
import { executeCsam451Takedown } from '@/lib/csam/takedown';
import { verifyPhotoClearanceToken } from '@/lib/csam/tokens';
import { getR2Object } from '@/lib/r2Storage';
import { validateSafeUploadedImage } from '@/lib/security';
import { GatekeeperResult } from '../types';
import { resolveVisionProvider } from './visionProvider';

const OPENAI_MODERATION_ENDPOINT = 'https://api.openai.com/v1/moderations';
const OPENAI_TIMEOUT_MS = 4500;

interface OpenAiModerationResponse {
  results?: Array<{ flagged?: boolean; categories?: Record<string, boolean> }>;
}


function getLocalCsamHashBlocklist(): Set<string> {
  const raw =
    process.env.CIVICREPORTER_CSAM_HASH_BLOCKLIST?.trim() ||
    process.env.AYUSIN_CSAM_HASH_BLOCKLIST?.trim();
  if (!raw) return new Set();
  return new Set(raw.split(',').map((s) => s.trim().toLowerCase()).filter(Boolean));
}

/** True when a local hash blocklist is configured (optional env). */
export function hasLocalCsamHashBlocklist(): boolean {
  return getLocalCsamHashBlocklist().size > 0;
}

/** Decodes a supported `data:` image URL. Shared by the analyze route and the moderation gate so
 * the accepted MIME set and whitespace handling have exactly one definition. */
export function parseDataUrlParts(dataUrl: string): { mimeType: string; base64: string; bytes: Buffer } | null {
  const match = /^data:(image\/(?:jpeg|jpg|png|webp));base64,([A-Za-z0-9+/=\s]+)$/i.exec(
    dataUrl.trim()
  );
  if (!match) return null;
  const mimeType = match[1].toLowerCase() === 'image/jpg' ? 'image/jpeg' : match[1].toLowerCase();
  const base64 = match[2].replace(/\s+/g, '');
  if (!base64) return null;
  return { mimeType, base64, bytes: Buffer.from(base64, 'base64') };
}

export function isLocalCsamHashMatch(rawBytes: Uint8Array | Buffer): boolean {
  const blocklist = getLocalCsamHashBlocklist();
  if (blocklist.size === 0) return false;
  const digest = createHash('sha256').update(rawBytes).digest('hex').toLowerCase();
  return blocklist.has(digest);
}

async function resolveImagePartsFromParams(params: {
  imageDataUrl?: string;
  moderationImageDataUrl?: string;
  r2Key?: string;
}): Promise<{
  targetDataUrl: string | null;
  parsedParts: { mimeType: string; base64: string; bytes: Buffer } | null;
  /**
   * Bounded analysis frame only. The relevance/category/description call must never see the
   * display image (up to 1200 px): Gemini tiles anything above 384 px on either axis, which
   * bills 4-40x per photo. Absent means "skip the vision call", never "use the big image".
   */
  visionParts: { mimeType: string; base64: string; bytes: Buffer } | null;
  candidateBuffers: Array<{ bytes: Buffer; mimeType: string }>;
}> {
  const safeDisplay = validateSafeUploadedImage(params.imageDataUrl);
  const safeMod = validateSafeUploadedImage(params.moderationImageDataUrl);
  const dataUrls = [safeMod, safeDisplay].filter((u): u is string => Boolean(u && u.startsWith('data:image/')));
  const visionParts = safeMod?.startsWith('data:image/') ? parseDataUrlParts(safeMod) : null;

  const candidateBuffers: Array<{ bytes: Buffer; mimeType: string }> = [];
  let parsedParts: { mimeType: string; base64: string; bytes: Buffer } | null = null;
  for (const url of dataUrls) {
    const p = parseDataUrlParts(url);
    if (p) {
      if (!parsedParts) parsedParts = p;
      candidateBuffers.push({ bytes: p.bytes, mimeType: p.mimeType });
    }
  }

  let targetDataUrl: string | null = safeMod || safeDisplay || null;
  if ((!targetDataUrl || !targetDataUrl.startsWith('data:image/')) && params.r2Key) {
    const r2Res = await getR2Object(params.r2Key).catch(() => null);
    if (r2Res && r2Res.ok) {
      const buf = Buffer.from(await r2Res.arrayBuffer());
      const mimeType = r2Res.headers.get('content-type') || 'image/webp';
      if (buf.byteLength > 0) {
        const base64 = buf.toString('base64');
        targetDataUrl = `data:${mimeType};base64,${base64}`;
        parsedParts = { mimeType, base64, bytes: buf };
        candidateBuffers.push({ bytes: buf, mimeType });
      }
    }
  }

  return { targetDataUrl, parsedParts, visionParts, candidateBuffers };
}

export async function moderateServerImage(params: {
  imageDataUrl?: string;
  moderationImageDataUrl?: string;
  r2Key?: string;
  photoClearanceToken?: string;
  ipHash?: string | null;
  uploaderDeviceId?: string | null;
  uploaderAlias?: string | null;
}): Promise<GatekeeperResult> {
  const { targetDataUrl, parsedParts, visionParts, candidateBuffers } =
    await resolveImagePartsFromParams(params);
  if (!parsedParts && candidateBuffers.length === 0) {
    return { ok: true };
  }

  for (const item of candidateBuffers) {
    if (isLocalCsamHashMatch(item.bytes)) {
      await executeCsam451Takedown({
        triggerSource: 'local_hash_blocklist',
        r2PublicKey: params.r2Key || null,
        rawBytes: item.bytes,
        mimeType: item.mimeType,
        ipHash: params.ipHash || null,
        uploaderDeviceId: params.uploaderDeviceId || null,
        uploaderAlias: params.uploaderAlias || null,
      }).catch(() => {});
      return {
        ok: false,
        field: 'photo',
        code: 'SAFETY_POLICY_VIOLATION',
        message: 'This submission cannot be accepted due to safety policy restrictions.',
        terminal: true,
      };
    }
  }

  const primarySha256 = parsedParts
    ? createHash('sha256').update(parsedParts.bytes).digest('hex').toLowerCase()
    : undefined;
  const hasPhotoClearance = Boolean(
    params.photoClearanceToken &&
      verifyPhotoClearanceToken(params.photoClearanceToken, {
        imageSha256: primarySha256,
        r2Key: params.r2Key,
      })
  );
  if (hasPhotoClearance) {
    return { ok: true };
  }

  const openaiKey = process.env.OPENAI_API_KEY?.trim();
  if (openaiKey && targetDataUrl && targetDataUrl.startsWith('data:image/')) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), OPENAI_TIMEOUT_MS);
    try {
      const res = await fetch(OPENAI_MODERATION_ENDPOINT, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${openaiKey}` },
        body: JSON.stringify({
          model: 'omni-moderation-latest',
          input: [{ type: 'image_url', image_url: { url: targetDataUrl } }],
        }),
        signal: controller.signal,
        cache: 'no-store',
      });
      if (res.ok) {
        const data = (await res.json()) as OpenAiModerationResponse;
        const categories = data.results?.[0]?.categories;
        if (categories?.['sexual/minors']) {
          await executeCsam451Takedown({
            triggerSource: 'upstream_minors_flag',
            r2PublicKey: params.r2Key || null,
            rawBytes: parsedParts?.bytes,
            mimeType: parsedParts?.mimeType,
            ipHash: params.ipHash || null,
            uploaderDeviceId: params.uploaderDeviceId || null,
            uploaderAlias: params.uploaderAlias || null,
          }).catch(() => {});
          return {
            ok: false,
            field: 'photo',
            code: 'SAFETY_POLICY_VIOLATION',
            message: 'This submission cannot be accepted due to safety policy restrictions.',
            terminal: true,
          };
        }
        if (
          categories &&
          (categories.sexual ||
            categories['violence/graphic'] ||
            categories['self-harm'] ||
            categories['self-harm/intent'] ||
            categories['self-harm/instructions'])
        ) {
          return {
            ok: false,
            field: 'photo',
            code: 'NSFW_OR_EXPLICIT',
            message: 'This photo was flagged as explicit or unsafe. Please upload a clear photo of the street or infrastructure issue.',
          };
        }
      }
    } catch (err) {
      console.warn('OpenAI image moderation skipped (fail-open):', err);
    } finally {
      clearTimeout(timeout);
    }
  }

  // Relevance/category/description: delegated to the manually selected provider, on the
  // bounded analysis frame only. A missing frame skips the call (fail-open) instead of
  // silently analysing the full-size display photo.
  // Any non-rejection outcome (including `skipped`) fails open.
  //
  // This is the only content check. The client used to run CLIP first and report
  // `clientClipChecked`, which let a client claim skip this call entirely; that step is gone, so
  // the server never accepts a client attestation in place of a verdict.
  if (visionParts) {
    const outcome = await resolveVisionProvider().analyze(visionParts);
    if (outcome.status === 'rejected') return outcome.rejection;
  }

  return { ok: true };
}
