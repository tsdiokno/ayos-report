import { describe, expect, it } from 'vitest';
import { resolveStage2Plan } from '@/lib/imageStoragePolicy';

describe('resolveStage2Plan (R2 and CSAM are independent)', () => {
  it('uploads to R2 whenever R2 is configured, with or without CSAM', () => {
    expect(resolveStage2Plan({ mode: 'r2', csamScanEnabled: true, uploadCount: 1 })).toEqual({
      action: 'upload',
      probe: true,
    });
    expect(resolveStage2Plan({ mode: 'r2', csamScanEnabled: false, uploadCount: 1 })).toEqual({
      action: 'upload',
      probe: false,
    });
    // Missing/undefined CSAM flag must not stop the upload.
    expect(resolveStage2Plan({ mode: 'r2', uploadCount: 1 })).toEqual({
      action: 'upload',
      probe: false,
    });
  });

  it('stays inline only when R2 genuinely is not configured', () => {
    expect(resolveStage2Plan({ mode: 'inline', csamScanEnabled: true })).toEqual({
      action: 'inline',
    });
    expect(resolveStage2Plan({ mode: 'r2', uploadCount: 0 })).toEqual({ action: 'inline' });
    expect(resolveStage2Plan({})).toEqual({ action: 'inline' });
  });
});
