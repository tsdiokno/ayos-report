import { isMediaKeyReferencedActive } from '@/lib/csam/archiveMedia';
import { verifyDraftDeleteToken } from '@/lib/csam/tokens';
import { deleteR2Object } from '@/lib/r2Storage';

export function estimateDataUrlBytes(url?: string): number {
  if (!url || !url.startsWith('data:')) return 0;
  const commaIdx = url.indexOf(',');
  if (commaIdx === -1) return 0;
  return Math.floor(((url.length - commaIdx - 1) * 3) / 4);
}

export async function cleanupRejectedDraftIfOwned(r2Key?: string, draftDeleteToken?: string) {
  if (!r2Key || !draftDeleteToken) return;
  if (!verifyDraftDeleteToken(draftDeleteToken, r2Key)) return;
  const active = await isMediaKeyReferencedActive(r2Key).catch(() => true);
  if (!active) await deleteR2Object(r2Key).catch(() => {});
}
