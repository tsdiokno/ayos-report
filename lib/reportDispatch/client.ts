import {
  DISPATCH_CARD_MAX_BYTES,
  DISPATCH_CARD_MAX_PX,
  DISPATCH_CARD_RETRY_PX,
  DISPATCH_CLIENT_TIMEOUT_MS,
} from '@/lib/constants';
import { getSignedDeviceHeaders } from '@/lib/deviceAuth';
import { rasterizeShareCard } from '@/lib/reportShareCardRaster';
import type { UrbanReport } from '@/lib/types';
import { getVerifySessionHeaders } from '@/lib/verifySession';

/**
 * The client half of the agency dispatch: rasterise the share card from the report's own
 * compressed bytes, then hand it to the server, which decides the recipient and sends once.
 *
 * Runs after the report is already stored, so it never throws into the submit flow. The card is
 * bounded twice — the raster cap and the dispatch size cap — and a too-large card is re-rendered
 * smaller instead of being uploaded.
 */

export interface ClientDispatchOutcome {
  status: 'sent' | 'skipped' | 'failed';
  reason?: string;
}

async function rasterizeWithinBudget(params: {
  report: UrbanReport;
  imageBlob?: Blob | null;
  origin: string;
  signal: AbortSignal;
}): Promise<File | null> {
  const base = {
    report: params.report,
    imageBlob: params.imageBlob,
    imageUrl: params.report.imageUrl,
    origin: params.origin,
    signal: params.signal,
  };

  const card = await rasterizeShareCard({ ...base, maxPx: DISPATCH_CARD_MAX_PX });
  if (card.size <= DISPATCH_CARD_MAX_BYTES) return card;

  const smaller = await rasterizeShareCard({ ...base, maxPx: DISPATCH_CARD_RETRY_PX });
  return smaller.size <= DISPATCH_CARD_MAX_BYTES ? smaller : null;
}

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Could not read the evidence card.'));
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const comma = result.indexOf(',');
      resolve(comma >= 0 ? result.slice(comma + 1) : '');
    };
    reader.readAsDataURL(file);
  });
}

export async function dispatchAgencyEmailForReport(params: {
  report: UrbanReport;
  imageBlob?: Blob | null;
}): Promise<ClientDispatchOutcome> {
  if (typeof window === 'undefined') return { status: 'skipped', reason: 'no_window' };

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), DISPATCH_CLIENT_TIMEOUT_MS);

  try {
    const card = await rasterizeWithinBudget({
      report: params.report,
      imageBlob: params.imageBlob,
      origin: window.location.origin,
      signal: controller.signal,
    });
    if (!card) return { status: 'skipped', reason: 'card_too_large' };

    const content = await fileToBase64(card);
    if (!content) return { status: 'failed', reason: 'card_encode' };

    const path = `/api/reports/${encodeURIComponent(params.report.id)}/dispatch`;
    const signedHeaders = await getSignedDeviceHeaders('POST', path);
    const response = await fetch(path, {
      method: 'POST',
      credentials: 'same-origin',
      headers: {
        'Content-Type': 'application/json',
        ...signedHeaders,
        ...getVerifySessionHeaders(),
      },
      body: JSON.stringify({ cardDataUrl: `data:${card.type};base64,${content}` }),
      signal: controller.signal,
    });

    if (!response.ok) return { status: 'failed', reason: `http_${response.status}` };

    const data = (await response.json().catch(() => null)) as {
      dispatch?: { status?: unknown; reason?: unknown };
    } | null;
    const status = data?.dispatch?.status;
    if (status === 'sent' || status === 'skipped' || status === 'failed') {
      return {
        status,
        reason: typeof data?.dispatch?.reason === 'string' ? data.dispatch.reason : undefined,
      };
    }
    return { status: 'skipped', reason: 'unknown_response' };
  } catch (err) {
    const name = (err as { name?: unknown } | null)?.name;
    return { status: 'failed', reason: name === 'AbortError' ? 'timeout' : 'network' };
  } finally {
    clearTimeout(timer);
  }
}
