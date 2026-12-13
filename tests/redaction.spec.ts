import { test, expect } from '@playwright/test';

/**
 * The redaction paint contract, in a real engine.
 *
 * `app/redaction-probe` runs the shipped `renderRedactedPhoto` on a deterministic high-detail
 * fixture and reports the edge energy of the box before and after. This is the only test that can
 * catch the failure that shipped: a treatment that reports success while the pixels never change
 * (an engine where `ctx.filter` is an expando). It runs on every configured project, so adding an
 * engine means adding a project, not a second copy of the assertions.
 */
test('covers the detected box (edge energy falls by at least 65%)', async ({ page, browserName }) => {
  await page.goto('/redaction-probe');
  const probe = page.getByTestId('redaction-probe');
  await expect(probe).toHaveAttribute(
    'data-treatment',
    /^(blur|mosaic|fill|error)$/,
    { timeout: 30_000 }
  );

  const treatment = await probe.getAttribute('data-treatment');
  const summary = await probe.innerText();
  expect(treatment, `${browserName} probe: ${summary}`).not.toBe('error');
  // A flat cover is the fail-closed fallback, not a passing treatment: this fixture must be
  // covered by the pyramid, otherwise the probe is measuring the fallback.
  expect(treatment).not.toBe('fill');

  const before = Number(await probe.getAttribute('data-before'));
  const after = Number(await probe.getAttribute('data-after'));
  test.info().annotations.push({
    type: 'redaction-probe',
    description: `${browserName}: treatment=${treatment} before=${before.toFixed(3)} after=${after.toFixed(3)} ratio=${(after / before).toFixed(3)}`,
  });
  expect(before).toBeGreaterThan(5);
  expect(after / before).toBeLessThanOrEqual(0.35);
});
