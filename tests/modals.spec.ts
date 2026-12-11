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

/**
 * The two rows a sheet rewrites below its header: the scrolling body and the bordered
 * footer row. Both are direct children of `[role="dialog"]` (the header is the first),
 * so position is part of the contract — a row that stops being a direct child also
 * stops being the flex item the panel sized.
 */
const modalRows = (page: Page): Locator => dialog(page).locator(':scope > div');
const modalBody = (page: Page): Locator => modalRows(page).nth(1);
const modalFooter = (page: Page): Locator => modalRows(page).last();

/**
 * Pins an element's whole class set, ignoring attribute order: the sheets list the same
 * Tailwind tokens in the order each one was written, and that order is not the contract.
 * An extra or missing token still fails, which is the point — a lost `flex-1` or a
 * widened `p-4` is exactly what this guards.
 */
async function expectClassSet(locator: Locator, expected: string): Promise<void> {
  const tokens = (value: string) => value.split(/\s+/).filter(Boolean).sort().join(' ');
  const sorted = tokens(expected);
  await expect
    .poll(
      () =>
        locator.evaluate((element) =>
          (element.getAttribute('class') ?? '')
            .split(/\s+/)
            .filter(Boolean)
            .sort()
            .join(' ')
        ),
      { message: `class set should be "${sorted}"` }
    )
    .toBe(sorted);
}

/**
 * The body's scroll ownership, which no screenshot can see: at 1280×1200 every sheet
 * happens to fit, so a lost `flex-1` or `overflow-y-auto` would only break on a phone.
 * The class set is pinned literally because the `p-3` / `p-4` padding split exists only
 * below `sm`, and there is no mobile project to render it.
 */
async function expectScrollBody(page: Page, expectedClass: string): Promise<void> {
  await expectClassSet(modalBody(page), expectedClass);
  await expect(modalBody(page)).toHaveCSS('overflow-y', 'auto');
  await expect(modalBody(page)).toHaveCSS('flex-grow', '1');
}

/**
 * The footer variant and its place in the panel. `shrink-0` is invisible while the
 * content fits, and a footer that stops being the last child would put the panel's
 * safe-area padding under it instead of below it.
 */
async function expectFooterRow(page: Page, expectedClass: string): Promise<void> {
  await expectClassSet(modalFooter(page), expectedClass);
  await expect(modalFooter(page)).toHaveCSS('flex-shrink', '0');
}

/** Waits for the Explore shell, which is the last thing the dev server compiles. */
async function openExplore(page: Page): Promise<void> {
  // `GeoFenceModal` opens over every sheet as soon as `/api/geo` resolves this machine
  // outside the Philippines, and its overlay swallows the click that opens one — which
  // made this suite depend on the runner's IP address (the baselines were recorded from a
  // visitor the notice never fired for). "Don't show again" persists exactly this key, so
  // setting it up front restores the state the baselines encode instead of mocking the
  // notice per test.
  await page.addInitScript(() => {
    try {
      localStorage.setItem('civicreporter_geo_notice_dismissed_v1', '1');
    } catch {
      // Storage unavailable: the notice decides on its own, as it does in the app.
    }
  });
  // `useInstallBanner` mounts its banner on the first client commit (`isHydrated`), which
  // shifts the omnibar's toolbar down a frame after hydration: a click that Playwright
  // hit-tests just before that commit lands on the banner (or its dismiss button) instead
  // of the button it aimed at, so the sheet never opens. Waiting for the banner is the
  // deterministic part of that — it also fixes the layout the baselines were taken in, so
  // suppressing it instead (INSTALL_BANNER_SUPPRESSED_KEY) would reflow every sheet.
  await page.goto('/');
  await expect(page.getByRole('region', { name: 'Explore Reports Omnibar' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Install AyosReport as an app' })).toBeVisible();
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
    await expectScrollBody(page, 'overflow-y-auto p-3 sm:p-5 flex-1');
    await expect(dialog(page)).toHaveScreenshot('agency-inquiry-modal.png');
  });

  test('AgencyLeaderboardModal', async ({ page }) => {
    await openExplore(page);
    await openHeaderMenuItem(page, 'Agency Summary & Hotlines');
    await expect(
      page.getByRole('dialog', { name: 'Agency Accountability & Hotlines' })
    ).toBeVisible();
    await expectScrollBody(page, 'overflow-y-auto p-3 sm:p-5 flex-1');
    await expect(dialog(page)).toHaveScreenshot('agency-leaderboard-modal.png');
  });

  test('FaqModal', async ({ page }) => {
    await openExplore(page);
    await openHeaderMenuItem(page, 'FAQ');
    await expect(
      page.getByRole('dialog', { name: 'Frequently Asked Questions' })
    ).toBeVisible();
    await expectScrollBody(page, 'overflow-y-auto p-3 sm:p-5 flex-1 space-y-2.5 sm:space-y-3');
    await expect(dialog(page)).toHaveScreenshot('faq-modal.png');
  });

  test('FromDevelopersModal', async ({ page }) => {
    await openExplore(page);
    await openHeaderMenuItem(page, 'From The Developer/s');
    await expect(
      page.getByRole('dialog', { name: 'From The Developer/s' })
    ).toBeVisible();
    await expectScrollBody(page, 'overflow-y-auto p-3 sm:p-5 flex-1');
    await expect(dialog(page)).toHaveScreenshot('from-developers-modal.png');
  });

  test('InstallAppModal', async ({ page }) => {
    await openExplore(page);
    await openHeaderMenuItem(page, 'Install as App');
    await expect(page.getByRole('dialog', { name: 'Install AyosReport as an App' })).toBeVisible();
    await expectScrollBody(page, 'overflow-y-auto p-4 sm:p-5 flex-1 space-y-3');
    await expectFooterRow(
      page,
      'px-4 sm:px-5 py-3 bg-stone-50 border-t border-stone-200 flex items-center justify-between gap-3 shrink-0'
    );
    await expect(dialog(page)).toHaveScreenshot('install-app-modal.png');
    // The footer's own action still closes the sheet now that the rows are shared.
    await dialog(page).getByRole('button', { name: 'Done' }).click();
    await expect(dialog(page)).toBeHidden();
  });

  test('DropPinFilterModal', async ({ page }) => {
    await openExplore(page);
    await openNearMePinPrompt(page);
    await page.getByRole('button', { name: 'Drop a pin' }).click();
    await expect(page.getByRole('dialog', { name: 'Drop a Pin' })).toBeVisible();
    // The pin's reverse geocode lands a fraction of a second after the sheet opens: the
    // readout is one line while it says "Detecting address..." and two once the street
    // resolves, so the panel is 18 px shorter mid-lookup. Wait for the resolved copy —
    // the baseline encodes the settled card, not the race.
    await expect(dialog(page).getByText('Detecting address...')).toBeHidden();
    await expectScrollBody(page, 'overflow-y-auto p-4 sm:p-5 flex-1 space-y-3 bg-stone-100/60');
    await expectFooterRow(
      page,
      'px-5 py-3.5 bg-stone-50 border-t border-stone-200 flex items-center justify-end gap-2.5 shrink-0'
    );
    // The tile canvas is the only part of this sheet that is not ours: mask it so
    // the baseline covers the modal chrome, copy and footer instead of network tiles.
    await expect(dialog(page)).toHaveScreenshot('drop-pin-filter-modal.png', {
      mask: [dialog(page).locator('.leaflet-container')],
    });
    // `Cancel` lives in that footer row; it must still close the sheet.
    await dialog(page).getByRole('button', { name: 'Cancel' }).click();
    await expect(dialog(page)).toBeHidden();
  });

  test('FilterDrawerModal', async ({ page }) => {
    await openExplore(page);
    await page.getByRole('button', { name: /^Open filters/ }).click();
    await expect(page.getByRole('dialog', { name: 'Refine Reports' })).toBeVisible();

    // The eight field labels are the drawer's two label ranks, and each one is pinned to
    // its literal class string: a 12 px `stone-900` group heading (Status, Sort Order,
    // Date Range) and an 11 px `stone-700` sub-field label (the location section plus the
    // two classification selects). A shade-only change would hide under
    // `maxDiffPixels: 60`, so the class attribute — not the pixels — is the contract.
    // The custom-date pair is absent by design: it only renders for `datePreset === 'custom'`.
    const drawer = dialog(page);
    await expect(drawer.locator('label')).toHaveCount(8);
    await expect(drawer.getByText('Status', { exact: true })).toHaveClass(
      'block text-xs font-bold text-stone-900'
    );
    await expect(drawer.getByText('Sort Order', { exact: true })).toHaveClass(
      'block text-xs font-bold text-stone-900'
    );
    await expect(drawer.getByText('Date Range', { exact: true })).toHaveClass(
      'block text-xs font-bold text-stone-900'
    );
    await expect(drawer.getByText('Region', { exact: true })).toHaveClass(
      'block text-[11px] font-bold text-stone-700 mb-1'
    );
    await expect(drawer.getByText('City / Municipality', { exact: true })).toHaveClass(
      'block text-[11px] font-bold text-stone-700 mb-1'
    );
    await expect(drawer.getByText('Barangay', { exact: true })).toHaveClass(
      'block text-[11px] font-bold text-stone-700 mb-1'
    );
    await expect(drawer.getByText('Issue Category', { exact: true })).toHaveClass(
      'block text-[11px] font-bold text-stone-700 mb-1'
    );
    await expect(drawer.getByText('Concerned Agency', { exact: true })).toHaveClass(
      'block text-[11px] font-bold text-stone-700 mb-1'
    );

    // The five selects are one control at five sites: Region, City / Municipality and
    // Barangay in the location section, then Issue Category and Concerned Agency. Four of
    // them are byte-identical and the Barangay one adds only the disabled tone, so each
    // class string is pinned literally — a shade-only drift in `h-11`/`rounded-xl` would
    // hide under `maxDiffPixels: 60`, and the class attribute is the real contract.
    const selects = drawer.getByRole('combobox');
    await expect(selects).toHaveCount(5);
    const selectClass =
      'w-full h-11 px-3 filter-control-text bg-stone-50 border border-stone-200 rounded-xl text-stone-950 focus:outline-none focus:border-yellow-400 transition-colors';
    await expect(selects.nth(0)).toHaveClass(selectClass); // Region
    await expect(selects.nth(1)).toHaveClass(selectClass); // City / Municipality
    await expect(selects.nth(2)).toHaveClass(
      `${selectClass} disabled:opacity-40 disabled:bg-stone-100`
    ); // Barangay
    await expect(selects.nth(3)).toHaveClass(selectClass); // Issue Category
    await expect(selects.nth(4)).toHaveClass(selectClass); // Concerned Agency

    // The disabled tone is only half the Barangay gate: the attribute has to reach the
    // control too, and no screenshot can see the difference.
    await expect(selects.nth(2)).toBeDisabled();
    // Every control is a controlled `<select>` on the 'all' sentinel in the default sheet.
    for (const index of [0, 1, 2, 3, 4]) {
      await expect(selects.nth(index)).toHaveValue('all');
    }

    // The drawer's two rewritten rows: the body scrolls the sections (`space-y-5`, tinted)
    // and the footer is the fixed last row of the panel.
    await expectScrollBody(page, 'overflow-y-auto p-4 sm:p-5 flex-1 space-y-5 bg-stone-100/60');
    await expectFooterRow(
      page,
      'px-5 py-3.5 bg-stone-50 border-t border-stone-200 flex items-center justify-between gap-3 shrink-0'
    );

    await expect(dialog(page)).toHaveScreenshot('filter-drawer-modal.png');

    // Nothing above changes filter state, so the screenshot is the settled default sheet.
    // The handler wiring is only observable after it: picking a region refills the city
    // select and leaves Barangay gated, which is what the extraction must not break.
    await selects.nth(0).focus();
    await page.keyboard.press('ArrowDown');
    await expect(selects.nth(0)).not.toHaveValue('all');
    await expect(selects.nth(1).locator('option').first()).toHaveText(/^Cities in /);
    await expect(selects.nth(2)).toBeDisabled();
    await expect(selects.nth(2).locator('option').first()).toHaveText('Select a city first');

    // `Show Results` is the footer's own action; picking a region first also proves the
    // rewritten rows survive an active-filter render.
    await dialog(page).getByRole('button', { name: 'Show Results' }).click();
    await expect(dialog(page)).toBeHidden();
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
    await expectScrollBody(page, 'overflow-y-auto p-4 sm:p-5 flex-1 space-y-4');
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

