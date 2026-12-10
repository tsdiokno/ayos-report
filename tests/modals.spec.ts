import { test, expect, type Locator, type Page } from '@playwright/test';

/**
 * Visual regression coverage for the modal surfaces named in
 * `tools/class-audit/PROPOSALS.md`: the seven modals that already share the
 * icon + title header, and the six that share the Cancel/Confirm footer row.
 *
 * Every modal is opened through the UI a citizen uses — nothing is mounted
 * directly — and every screenshot is scoped to `[role="dialog"]`, so the map or
 * feed behind a sheet can never make the comparison flaky.
 *
 * Preconditions of the baselines: the dev server (`pnpm dev`) with demo seed data
 * and Turnstile unconfigured, i.e. a stock `.env.local`. A configured Turnstile
 * site key adds the verification step to `MarkFixedModal`'s gate.
 */

const dialog = (page: Page): Locator => page.getByRole('dialog');

/** Waits for the Explore shell, which is the last thing the dev server compiles. */
async function openExplore(page: Page): Promise<void> {
  await page.goto('/');
  await expect(page.getByRole('region', { name: 'Explore Reports Omnibar' })).toBeVisible();
}

async function openHeaderMenuItem(page: Page, name: string): Promise<void> {
  await page.getByRole('button', { name: 'Open menu' }).click();
  await page.getByRole('menuitem', { name }).click();
}

/** Near Me with no location yet, i.e. the empty state that offers "Drop a pin". */
async function selectNearMeView(page: Page): Promise<void> {
  const feedView = page.getByLabel('Feed view');
  // A controlled `<select>` ignores a synthetic `selectOption` here; the keyboard
  // path is what a citizen does anyway, and the assertion pins the option order.
  await feedView.focus();
  await page.keyboard.press('ArrowDown');
  await expect(feedView).toHaveValue('near_me');
}

async function openNearMePinPrompt(page: Page): Promise<void> {
  await selectNearMeView(page);
  await expect(dialog(page).getByRole('heading', { name: /Use your location/ })).toBeVisible();
  await dialog(page).getByRole('button', { name: 'Cancel' }).click();
  await expect(page.getByRole('button', { name: 'Drop a pin' })).toBeVisible();
}

/**
 * A saved view needs one active filter, so turn on Status = Fixed and close the
 * drawer. The feed then offers "Save View" (and, once saved, "Delete View").
 */
async function createSavedView(page: Page): Promise<void> {
  await page.getByRole('button', { name: /^Open filters/ }).click();
  await dialog(page).getByRole('button', { name: 'Fixed', exact: true }).click();
  await dialog(page).getByRole('button', { name: 'Close filters' }).click();
  await expect(page.getByRole('button', { name: 'Save current filters as a view' })).toBeVisible();
}

test.describe('icon + title modals', () => {
  test('AgencyInquiryModal', async ({ page }) => {
    await openExplore(page);
    await openHeaderMenuItem(page, 'Representing a Government Agency?');
    await expect(
      page.getByRole('dialog', { name: 'Representing a Government Agency?' })
    ).toBeVisible();
    await expect(dialog(page)).toHaveScreenshot('agency-inquiry-modal.png');
  });

  test('AgencyLeaderboardModal', async ({ page }) => {
    await openExplore(page);
    await openHeaderMenuItem(page, 'Agency Summary & Hotlines');
    await expect(
      page.getByRole('dialog', { name: 'Agency Accountability & Hotlines' })
    ).toBeVisible();
    await expect(dialog(page)).toHaveScreenshot('agency-leaderboard-modal.png');
  });

  test('FaqModal', async ({ page }) => {
    await openExplore(page);
    await openHeaderMenuItem(page, 'FAQ');
    await expect(
      page.getByRole('dialog', { name: 'Frequently Asked Questions' })
    ).toBeVisible();
    await expect(dialog(page)).toHaveScreenshot('faq-modal.png');
  });

  test('FromDevelopersModal', async ({ page }) => {
    await openExplore(page);
    await openHeaderMenuItem(page, 'From The Developer/s');
    await expect(
      page.getByRole('dialog', { name: 'From The Developer/s' })
    ).toBeVisible();
    await expect(dialog(page)).toHaveScreenshot('from-developers-modal.png');
  });

  test('InstallAppModal', async ({ page }) => {
    await openExplore(page);
    await openHeaderMenuItem(page, 'Install as App');
    await expect(page.getByRole('dialog', { name: 'Install AyosReport as an App' })).toBeVisible();
    await expect(dialog(page)).toHaveScreenshot('install-app-modal.png');
  });

  test('DropPinFilterModal', async ({ page }) => {
    await openExplore(page);
    await openNearMePinPrompt(page);
    await page.getByRole('button', { name: 'Drop a pin' }).click();
    await expect(page.getByRole('dialog', { name: 'Drop a Pin' })).toBeVisible();
    // The tile canvas is the only part of this sheet that is not ours: mask it so
    // the baseline covers the modal chrome, copy and footer instead of network tiles.
    await expect(dialog(page)).toHaveScreenshot('drop-pin-filter-modal.png', {
      mask: [dialog(page).locator('.leaflet-container')],
    });
  });

  test('FilterDrawerModal', async ({ page }) => {
    await openExplore(page);
    await page.getByRole('button', { name: /^Open filters/ }).click();
    await expect(page.getByRole('dialog', { name: 'Refine Reports' })).toBeVisible();
    await expect(dialog(page)).toHaveScreenshot('filter-drawer-modal.png');
  });
});

test.describe('cancel / confirm footer modals', () => {
  test('NearMeConsentModal', async ({ page }) => {
    await openExplore(page);
    await selectNearMeView(page);
    await expect(dialog(page)).toHaveScreenshot('near-me-consent-modal.png');
  });

  test('SaveFilterPresetModal', async ({ page }) => {
    await openExplore(page);
    await createSavedView(page);
    await page.getByRole('button', { name: 'Save current filters as a view' }).click();
    await expect(dialog(page).getByRole('heading', { name: 'Save this view?' })).toBeVisible();
    await expect(dialog(page)).toHaveScreenshot('save-filter-preset-modal.png');
  });

  test('DeleteFilterPresetModal', async ({ page }) => {
    await openExplore(page);
    await createSavedView(page);
    await page.getByRole('button', { name: 'Save current filters as a view' }).click();
    await page.getByRole('button', { name: 'Save view' }).click();
    await page.getByRole('button', { name: 'Delete this saved view' }).click();
    // The confirm button counts down before it can be pressed; wait for the settled
    // label so the comparison never races the one-second tick.
    await expect(
      dialog(page).getByRole('button', { name: 'Delete view', exact: true })
    ).toBeVisible({ timeout: 15_000 });
    await expect(dialog(page)).toHaveScreenshot('delete-filter-preset-modal.png');
  });

  test('MarkFixedModal', async ({ page }) => {
    await openExplore(page);
    await page.getByRole('button', { name: 'Is this issue fixed?' }).first().click();
    await expect(dialog(page).getByRole('heading', { name: 'Is this issue fixed?' })).toBeVisible();
    // The gate names this device's derived handle, which is random per browser
    // context by design (it is a bearer code) — mask the handle span only, so the
    // rest of the row (the Re-verify affordance) is still covered by the baseline.
    await expect(dialog(page)).toHaveScreenshot('mark-fixed-modal.png', {
      mask: [dialog(page).locator('p', { hasText: 'Verified as' }).locator('span')],
    });
  });

  test('RemoveBookmarkModal', async ({ page }) => {
    await openExplore(page);
    await page.getByRole('button', { name: 'Save report' }).first().click();
    await page.getByRole('button', { name: 'Remove report from Saved' }).first().click();
    await expect(dialog(page).getByRole('heading', { name: 'Remove from Saved?' })).toBeVisible();
    await expect(dialog(page)).toHaveScreenshot('remove-bookmark-modal.png');
  });

  /**
   * `UploadModal`/`MarkFixedModal` render this sheet only for a photo picked through
   * the camera input on a phone, with no EXIF GPS and geolocation still on `prompt`
   * (`resolveLocationAcquisition` → `device_consent`), and only after the whole
   * bounded pipeline has verified one. Reaching it from a test therefore needs a
   * mobile UA, a committed photo fixture and a live ORT face/plate session — the
   * sheet is unreachable through any UI path today, so it has no baseline yet.
   */
  test.fixme('LocationPermissionModal', async ({ page }) => {
    // TODO: drive the phone-camera capture described above, then assert the sheet.
    await expect(dialog(page)).toHaveScreenshot('location-permission-modal.png');
  });
});

