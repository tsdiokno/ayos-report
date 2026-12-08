/**
 * Connection-quality probe shared by the redaction warmup and the redaction step.
 *
 * Redaction downloads a face model (and, once enabled, a plate model) before it can blur
 * anything, so a Save-Data or 2G client is asked to confirm the result by eye instead of
 * paying for weights it did not ask for.
 */
interface NetworkInformationLike {
  saveData?: boolean;
  effectiveType?: string;
}

export function isSlowOrOfflineConnection(): boolean {
  if (typeof navigator === 'undefined') return false;
  if (navigator.onLine === false) return true;
  const connection = (navigator as Navigator & { connection?: NetworkInformationLike }).connection;
  if (!connection) return false;
  if (connection.saveData) return true;
  return connection.effectiveType === 'slow-2g' || connection.effectiveType === '2g';
}
