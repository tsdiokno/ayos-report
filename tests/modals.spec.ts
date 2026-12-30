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
 *
 * The `surface cards` describes at the end of this file guard the shared card shell
 * (`TRIAGE.md` Tier B #1) at the sites that had no baseline at all, including one
 * phone viewport for the `rounded-none … border-y` branch.
 *
 * Two passes live in this file. The always-on one is the contract that keeps a refactor reusing
 * the shared components — the class-set pins, the computed-style readbacks, the structure and
 * handler assertions — and it holds on any machine. The pixel pass is opt-in
 * (`VISUAL_BASELINES=1`, see `expectScreenshot`) because text rasterisation is host-dependent.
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

/**
 * The action row inside a sheet's body: the pair of `Button`s under the copy, which
 * `ModalActions` owns (`PROPOSALS.md` §4). Anchored on `Cancel` — the one half every
 * adopting sheet renders with a fixed label — and verified from there.
 *
 * The class set is pinned literally because `maxDiffPixels: 60` would hide a shade- or
 * spacing-only drift, and the computed `gap` / `padding-top` are read back so the tokens
 * are proven live, not strings Tailwind dropped.
 */
const actionRow = (scope: Locator): Locator =>
  scope.getByRole('button', { name: 'Cancel', exact: true }).locator('..');

async function expectActionRow(scope: Locator): Promise<Locator> {
  const row = actionRow(scope);
  await expectClassSet(row, 'flex items-center gap-2.5 pt-1');
  // Both halves stay direct children of the row: a wrapper that moved them out (or in
  // front of the copy) would keep the row's class set and still break the pair.
  await expect(row.locator(':scope > button')).toHaveCount(2);
  await expect(row).toHaveCSS('display', 'flex');
  await expect(row).toHaveCSS('align-items', 'center');
  await expect(row).toHaveCSS('column-gap', '10px'); // gap-2.5
  await expect(row).toHaveCSS('padding-top', '4px'); // pt-1
  return row;
}

/**
 * The pixel guard, which is opt-in.
 *
 * Everything else in this file is what keeps a refactor honest: the class-set pins fail the
 * moment a site retypes the shared component's string instead of reusing it, the computed-style
 * readbacks prove the tokens are live, and the structure/behaviour assertions fail when a row
 * moves or a control stops working. All of that is machine-independent.
 *
 * A screenshot cannot make that claim. Glyph rasterisation is the host's: the Inter bytes are
 * fetched at compile time (`next/font/google`, no cached blob) and the platform owns
 * anti-aliasing, so the same commit on another machine paints the same layout at a different
 * sub-pixel phase — hundreds of text pixels over `maxDiffPixels`, with no code change at all.
 * Comparing by default turns a refactor guard into a machine-dependent red build, which teaches
 * everyone to ignore it.
 *
 * So the baseline pass is opt-in: `VISUAL_BASELINES=1 pnpm test:visual` (PowerShell:
 * `$env:VISUAL_BASELINES='1'; pnpm test:visual`) compares against `modals.spec.ts-snapshots/`.
 * A normal run still resolves every surface below — a sheet that failed to open is a broken
 * flow and is reported by name — and skips only the comparison. Record baselines on the machine
 * you intend to compare on, and read a diff as a smell, never as the contract.
 */
const VISUAL_BASELINES = process.env.VISUAL_BASELINES === '1';

async function expectScreenshot(
  target: Locator,
  name: string,
  options?: { mask?: Locator[] }
): Promise<void> {
  await expect(target).toBeVisible();
  if (!VISUAL_BASELINES) return;
  await expect(target).toHaveScreenshot(name, options);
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
      // A newly generated recovery phrase opens the one-time backup sheet at app root.
      // These baselines predate that sheet, so seed an already-acknowledged device identity
      // (a valid 12-word phrase) instead of dismissing the sheet in every test.
      localStorage.setItem(
        'civicreporter_device_meta_v1',
        JSON.stringify({
          envMode: 'demo',
          deviceId: 'dev-playwright',
          accountId: null,
          recoveryPhrase:
            'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about',
          recoveryBackupAcknowledged: true,
          username: null,
          publicKeyJwk: null,
        })
      );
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
  // The feed opens on Near Me and a fresh browser holds no stored location consent
  // (`civicreporter_location_consent_v1`), so the explanation sheet auto-opens on load.
  // Dismissing it leaves the default no-location Near Me placeholder ("Drop a pin").
  const sheet = dialog(page);
  await expect(sheet.getByRole('heading', { name: /Use your location/ })).toBeVisible();
  await sheet.getByRole('button', { name: 'Cancel' }).click();
  await expect(sheet).toBeHidden();
}

async function openHeaderMenuItem(page: Page, name: string): Promise<void> {
  await page.getByRole('button', { name: 'Open menu' }).click();
  await page.getByRole('menuitem', { name }).click();
}

/**
 * Switches the feed from the default Near Me view to All Reports. A controlled `<select>`
 * ignores a synthetic `selectOption` here; the keyboard path is what a citizen does anyway,
 * and the assertion pins the option order (All Reports, Near Me, Saved Reports).
 */
async function selectAllReportsView(page: Page): Promise<void> {
  const feedView = page.getByLabel('Feed view');
  await feedView.focus();
  await page.keyboard.press('ArrowUp');
  await expect(feedView).toHaveValue('all');
}

/** The seeded All Reports feed — what the report-card baselines encode. */
async function openExploreFeed(page: Page): Promise<void> {
  await openExplore(page);
  await selectAllReportsView(page);
  await expect(page.locator('main article').first()).toBeVisible();
}

/** Re-enters Near Me while no consent is stored, so the explanation sheet opens again. */
async function openNearMeConsentSheet(page: Page): Promise<void> {
  const feedView = page.getByLabel('Feed view');
  await feedView.focus();
  await page.keyboard.press('ArrowUp');
  await expect(feedView).toHaveValue('all');
  await feedView.focus();
  await page.keyboard.press('ArrowDown');
  await expect(feedView).toHaveValue('near_me');
  await expect(dialog(page).getByRole('heading', { name: /Use your location/ })).toBeVisible();
}

/** The default Near Me placeholder after the consent sheet is dismissed: offers "Drop a pin". */
async function openNearMePinPrompt(page: Page): Promise<void> {
  await openExplore(page);
  await expect(page.getByRole('button', { name: 'Drop a pin' })).toBeVisible();
}

/**
 * A saved view needs one active filter, so open the filter drawer, turn on Status = Fixed,
 * and tap "Save View" in the drawer's Saved Views section. The save sheet stacks over the
 * still-mounted drawer, so the returned locator names its own dialog (a bare
 * `getByRole('dialog')` would match both sheets).
 */
async function openSaveViewSheet(page: Page): Promise<Locator> {
  await page.getByRole('button', { name: /^Open filters/ }).click();
  const drawer = page.getByRole('dialog', { name: 'Refine Reports' });
  await drawer.getByRole('button', { name: 'Fixed', exact: true }).click();
  await drawer.getByRole('button', { name: 'Save current filters as a view' }).click();
  const sheet = page.getByRole('dialog', { name: 'Save this view?' });
  await expect(sheet).toBeVisible();
  return sheet;
}

/** Saves the Fixed view from the drawer, then opens its delete sheet from the drawer body. */
async function openDeleteViewSheet(page: Page): Promise<Locator> {
  const saveSheet = await openSaveViewSheet(page);
  await saveSheet.getByRole('button', { name: 'Save view' }).click();
  await expect(saveSheet).toBeHidden();
  const drawer = page.getByRole('dialog', { name: 'Refine Reports' });
  await drawer.getByRole('button', { name: 'Delete this saved view' }).click();
  const sheet = page.getByRole('dialog', { name: 'Delete this view?' });
  await expect(sheet).toBeVisible();
  return sheet;
}

test.describe('icon + title modals', () => {
  test('AgencyInquiryModal', async ({ page }) => {
    await openExplore(page);
    await openHeaderMenuItem(page, 'Representing a Government Agency?');
    await expect(
      page.getByRole('dialog', { name: 'Representing a Government Agency?' })
    ).toBeVisible();
    await expectScrollBody(page, 'overflow-y-auto p-3 sm:p-5 flex-1');
    await expectScreenshot(dialog(page), 'agency-inquiry-modal.png');
  });

  test('AgencyLeaderboardModal', async ({ page }) => {
    await openExplore(page);
    await openHeaderMenuItem(page, 'Agency Summary & Hotlines');
    await expect(
      page.getByRole('dialog', { name: 'Agency Accountability & Hotlines' })
    ).toBeVisible();
    await expectScrollBody(page, 'overflow-y-auto p-3 sm:p-5 flex-1');
    await expectScreenshot(dialog(page), 'agency-leaderboard-modal.png');
  });

  test('FaqModal', async ({ page }) => {
    await openExplore(page);
    await openHeaderMenuItem(page, 'FAQ');
    await expect(
      page.getByRole('dialog', { name: 'Frequently Asked Questions' })
    ).toBeVisible();
    await expectScrollBody(page, 'overflow-y-auto p-3 sm:p-5 flex-1 space-y-2.5 sm:space-y-3');
    await expectScreenshot(dialog(page), 'faq-modal.png');
  });

  test('FromDevelopersModal', async ({ page }) => {
    await openExplore(page);
    await openHeaderMenuItem(page, 'From The Developer/s');
    await expect(
      page.getByRole('dialog', { name: 'From The Developer/s' })
    ).toBeVisible();
    await expectScrollBody(page, 'overflow-y-auto p-3 sm:p-5 flex-1');
    await expectScreenshot(dialog(page), 'from-developers-modal.png');
  });

  test('InstallAppModal', async ({ page }) => {
    await openExplore(page);
    // "Don't show again" retires the banner for good and surfaces the icon-only install
    // button beside the header menu button — the popup menu no longer carries the item.
    const banner = page.getByRole('region', { name: 'Install AyosReport as an app' });
    await banner.getByRole('button', { name: "Don't show again" }).click();
    await expect(banner).toBeHidden();

    await page.getByRole('button', { name: 'Open menu' }).click();
    await expect(page.getByRole('menuitem', { name: 'Install as App' })).toHaveCount(0);
    await page.keyboard.press('Escape');

    await page.getByRole('button', { name: 'Install as App' }).click();
    await expect(page.getByRole('dialog', { name: 'Install AyosReport as an App' })).toBeVisible();
    await expectScrollBody(page, 'overflow-y-auto p-4 sm:p-5 flex-1 space-y-3');
    await expectFooterRow(
      page,
      'px-4 sm:px-5 py-3 bg-stone-50 border-t border-stone-200 flex items-center justify-between gap-3 shrink-0'
    );
    await expectScreenshot(dialog(page), 'install-app-modal.png');
    // The footer's own action still closes the sheet now that the rows are shared.
    await dialog(page).getByRole('button', { name: 'Done' }).click();
    await expect(dialog(page)).toBeHidden();
  });

  test('DropPinFilterModal', async ({ page }) => {
    // The readout is not this suite's data: `/api/geo/reverse` answers with a live Nominatim
    // lookup, and the card renders a row per fact it gets back — a landmark line, a
    // `· <road class>` chip beside the label, and an amber "barangay not confirmed" advisory.
    // A re-tagged OSM street or a dropped `landmark` therefore changes the panel's height by a
    // line (792 px ↔ 774 px) with no code change at all. The canned answer below is the shape
    // the baseline encodes, so the sheet stays a chrome/copy surface instead of a geocoder.
    await mockReverseGeocode(page, PIN_READOUT_ADDRESS);
    await openNearMePinPrompt(page);
    await page.getByRole('button', { name: 'Drop a pin' }).click();
    await expect(page.getByRole('dialog', { name: 'Drop a Pin' })).toBeVisible();
    // The pin's reverse geocode lands a fraction of a second after the sheet opens: the
    // readout is one line while it says "Detecting address..." and four once the lookup
    // settles, so the panel is 18 px shorter mid-lookup. Wait for the settled card — the
    // baseline encodes it, not the race — and pin every row it can render, so a resolved or
    // missing line is asserted instead of merely screenshotted.
    await expect(dialog(page).getByText('Detecting address...')).toBeHidden();
    await expect(
      dialog(page).getByText('P. Paterno Street, Brgy. Barangay 307, City of Manila')
    ).toBeVisible();
    await expect(dialog(page).getByText('Near JG Plaza')).toBeVisible();
    // `roadClass: 'unknown'` renders no chip, and PSGC resolving the barangay means no advisory.
    await expect(dialog(page).getByText('Local street / alley')).toHaveCount(0);
    await expect(
      dialog(page).getByText(/Barangay not confirmed from official boundaries/)
    ).toHaveCount(0);
    await expectScrollBody(page, 'overflow-y-auto p-4 sm:p-5 flex-1 space-y-3 bg-stone-100/60');
    await expectFooterRow(
      page,
      'px-5 py-3.5 bg-stone-50 border-t border-stone-200 flex items-center justify-end gap-2.5 shrink-0'
    );
    // The tile canvas is the only part of this sheet that is not ours: mask it so
    // the baseline covers the modal chrome, copy and footer instead of network tiles.
    await expectScreenshot(dialog(page), 'drop-pin-filter-modal.png', {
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

    // The five controls are `SearchableSelect`s at five sites: Region, City / Municipality
    // and Barangay in the location section, then Issue Category and Concerned Agency. Every
    // one reaches the search threshold (Region 19, Category 14, Agency 24, and the cascade
    // steps are declared likely), so each renders the searchable combobox from the one shared
    // class string; the Barangay and Concerned Agency ones are disabled and add only the
    // disabled tone.
    const selects = drawer.getByRole('combobox');
    await expect(selects).toHaveCount(5);
    const triggerClass =
      'w-full h-11 px-3 filter-control-text bg-stone-50 border border-stone-200 rounded-xl text-stone-950 focus:outline-none focus:border-yellow-400 transition-colors pr-9';
    const trigger = (name: string): Locator => drawer.getByRole('combobox', { name });
    await expectClassSet(trigger('Region'), triggerClass);
    await expectClassSet(trigger('City / Municipality'), triggerClass);
    await expectClassSet(
      trigger('Barangay'),
      `${triggerClass} disabled:opacity-40 disabled:bg-stone-100`
    );
    await expectClassSet(trigger('Issue Category'), triggerClass);
    await expectClassSet(
      trigger('Concerned Agency'),
      `${triggerClass} disabled:opacity-40 disabled:bg-stone-100`
    );

    // A closed trigger shows its selected option's label, and the disabled tone is only half
    // the Barangay gate: the attribute has to reach the control too.
    await expect(trigger('Region')).toHaveValue('All Regions');
    await expect(trigger('City / Municipality')).toHaveValue('All Cities');
    await expect(trigger('Barangay')).toHaveValue('Select a city first');
    await expect(trigger('Issue Category')).toHaveValue('All Categories');
    await expect(trigger('Concerned Agency')).toHaveValue('Select a category first');
    await expect(trigger('Barangay')).toBeDisabled();
    await expect(trigger('Concerned Agency')).toBeDisabled();

    // The drawer's two rewritten rows: the body scrolls the sections (`space-y-5`, tinted)
    // and the footer is the fixed last row of the panel.
    await expectScrollBody(page, 'overflow-y-auto p-4 sm:p-5 flex-1 space-y-5 bg-stone-100/60');
    await expectFooterRow(
      page,
      'px-5 py-3.5 bg-stone-50 border-t border-stone-200 flex items-center justify-between gap-3 shrink-0'
    );

    await expectScreenshot(dialog(page), 'filter-drawer-modal.png');

    // Nothing above changes filter state, so the screenshot is the settled default sheet.
    // The category cascade opens the Concerned Agency gate: choosing an issue category enables
    // the agency select, and agencies the routing engine cannot assign to it are disabled
    // (Spaghetti Wires goes to Meralco/Telcos/LGU, never DPWH).
    const categoryTrigger = trigger('Issue Category');
    await categoryTrigger.focus();
    await categoryTrigger.fill('Spaghetti Wires');
    await categoryTrigger.press('Enter');
    await expect(trigger('Concerned Agency')).toBeEnabled();
    await expect(trigger('Concerned Agency')).toHaveValue('All Government Agencies');
    const agencyTrigger = trigger('Concerned Agency');
    await agencyTrigger.focus();
    await expect(drawer.getByRole('option', { name: 'DPWH · DPWH' })).toHaveAttribute(
      'aria-disabled',
      'true'
    );
    await expect(
      drawer.getByRole('option', { name: 'ELECTRIC · Meralco / Electric Co-ops' })
    ).not.toHaveAttribute('aria-disabled', 'true');
    await agencyTrigger.press('Escape');

    // The wiring is only observable after it: typing filters the open listbox and Enter
    // commits the sole match; the region refills the cascade, the province tier appears as
    // the native select it still is (Region I has four provinces, under the threshold) and
    // Barangay stays gated until a city is chosen.
    const region = trigger('Region');
    await region.focus();
    await expect(region).toHaveAttribute('aria-expanded', 'true');
    await region.fill('Ilocos');
    await expect(drawer.getByRole('option')).toHaveCount(2); // pinned "All Regions" + the match
    await region.press('Enter');
    await expect(region).toHaveValue('Region I (Ilocos Region)');
    await expect(region).toHaveAttribute('aria-expanded', 'false');
    await expect(trigger('City / Municipality')).toHaveValue('Select a province first');
    await expect(trigger('City / Municipality')).toBeDisabled();
    await expect(trigger('Barangay')).toBeDisabled();

    const province = trigger('Province');
    await expect(province).toHaveJSProperty('tagName', 'SELECT');
    await province.focus();
    await page.keyboard.press('ArrowDown');
    await expect(trigger('City / Municipality')).toBeEnabled();
    await expect(trigger('City / Municipality')).toHaveValue('Cities in Ilocos Norte');

    // `Show Results` is the footer's own action; picking a region first also proves the
    // rewritten rows survive an active-filter render.
    await dialog(page).getByRole('button', { name: 'Show Results' }).click();
    await expect(dialog(page)).toBeHidden();
  });
});

test.describe('cancel / confirm footer modals', () => {
  test('NearMeConsentModal', async ({ page }) => {
    await openExplore(page);
    await openNearMeConsentSheet(page);
    await expectScreenshot(dialog(page), 'near-me-consent-modal.png');

    const row = await expectActionRow(dialog(page));
    // Confirming closes the sheet before geolocation is touched, so the browser's
    // permission prompt never races the assertion, and the view stays on `near_me`.
    await row.getByRole('button', { name: 'Sure, I understand' }).click();
    await expect(dialog(page)).toBeHidden();
    await expect(page.getByLabel('Feed view')).toHaveValue('near_me');
  });

  test('SaveFilterPresetModal', async ({ page }) => {
    await openExplore(page);
    const saveSheet = await openSaveViewSheet(page);
    await expect(saveSheet.getByRole('heading', { name: 'Save this view?' })).toBeVisible();
    await expectScreenshot(saveSheet, 'save-filter-preset-modal.png');

    const row = await expectActionRow(saveSheet);
    // `Save view` submits the form the name field belongs to: a row that dropped
    // `type="submit"` — or detached the button from the `<form>` — would look identical
    // and never save, which is exactly what the screenshot cannot see.
    const save = row.getByRole('button', { name: 'Save view' });
    await expect(save).toHaveAttribute('type', 'submit');
    await expect
      .poll(() =>
        save.evaluate(
          (element) =>
            element instanceof HTMLButtonElement &&
            element.form?.querySelector('#save-filter-preset-name') !== null
        )
      )
      .toBe(true);
  });

  test('DeleteFilterPresetModal', async ({ page }) => {
    await openExplore(page);
    const deleteSheet = await openDeleteViewSheet(page);
    // The confirm button counts down before it can be pressed; wait for the settled
    // label so the comparison never races the one-second tick.
    await expect(
      deleteSheet.getByRole('button', { name: 'Delete view', exact: true })
    ).toBeVisible({ timeout: 15_000 });
    await expectScreenshot(deleteSheet, 'delete-filter-preset-modal.png');

    const row = await expectActionRow(deleteSheet);
    // The pair is equal-width because each half carries `flex-1`: the row owns the
    // spacing, never the child widths (`MarkFixedModal`'s pair is deliberately
    // asymmetric), so the `flex-grow` readback happens here, on the symmetric pair.
    for (const name of ['Cancel', 'Delete view']) {
      await expect(row.getByRole('button', { name, exact: true })).toHaveCSS('flex-grow', '1');
    }
    // The countdown button is the row's confirm half; `Cancel` closes only the stacked
    // sheet and leaves the filter drawer open underneath.
    await row.getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect(deleteSheet).toBeHidden();
    await expect(page.getByRole('dialog', { name: 'Refine Reports' })).toBeVisible();
  });

  test('MarkFixedModal', async ({ page }) => {
    await openExploreFeed(page);
    await page.getByRole('button', { name: 'Is this issue fixed?' }).first().click();
    await expect(dialog(page).getByRole('heading', { name: 'Is this issue fixed?' })).toBeVisible();
    await expectScrollBody(page, 'overflow-y-auto p-4 sm:p-5 flex-1 space-y-4');
    // The gate names this device's derived handle, which is random per browser
    // context by design (it is a bearer code) — mask the handle span only, so the
    // rest of the row (the Re-verify affordance) is still covered by the baseline.
    await expectScreenshot(dialog(page), 'mark-fixed-modal.png', {
      mask: [dialog(page).locator('p', { hasText: 'Verified as' }).locator('span')],
    });

    const row = await expectActionRow(dialog(page));
    // The submit half stays a real form submit inside `SubmissionGate`'s column — the
    // label varies with the read-only status, the `type` never does — and `Cancel`
    // resets and closes the sheet.
    await expect(
      row.getByRole('button', { name: /Submit as Fixed|Submissions Paused/ })
    ).toHaveAttribute('type', 'submit');
    await row.getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect(dialog(page)).toBeHidden();
  });

  test('RemoveBookmarkModal', async ({ page }) => {
    await openExploreFeed(page);
    await page.getByRole('button', { name: 'Save report' }).first().click();
    await page.getByRole('button', { name: 'Remove report from Saved' }).first().click();
    await expect(dialog(page).getByRole('heading', { name: 'Remove from Saved?' })).toBeVisible();
    await expectScreenshot(dialog(page), 'remove-bookmark-modal.png');

    const row = await expectActionRow(dialog(page));
    // Same symmetric pair as the delete sheet: both halves carry `flex-1`.
    for (const name of ['Cancel', 'Remove']) {
      await expect(row.getByRole('button', { name, exact: true })).toHaveCSS('flex-grow', '1');
    }
    // Confirming from the row still reaches the store: the card's control flips back to
    // its unsaved state once the sheet closes.
    await row.getByRole('button', { name: 'Remove', exact: true }).click();
    await expect(dialog(page)).toBeHidden();
    await expect(page.getByRole('button', { name: 'Save report' }).first()).toHaveAttribute(
      'aria-pressed',
      'false'
    );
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
    await expectScreenshot(dialog(page), 'location-permission-modal.png');
  });
});

/**
 * The action row on a phone.
 *
 * None of the adopting rows carries a `sm:` branch, but the sheet around it does: below
 * `sm` the panel is a bottom sheet and `Button`'s `md` size drops from `text-sm` to
 * `text-xs`, so the row's width and its two halves' text metrics only render at this
 * viewport. 390 × 844 is the phone the surface-card suite already uses — and the only
 * modal viewport the suite had no baseline for.
 */
test.describe('cancel / confirm footer modals (mobile)', () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test('near-me-consent-modal@mobile', async ({ page }) => {
    await openExplore(page);
    await openNearMeConsentSheet(page);
    await expect(dialog(page)).toBeVisible();
    await expectActionRow(dialog(page));
    await expectScreenshot(dialog(page), 'near-me-consent-modal-mobile.png');
  });
});


/**
 * Surface-card coverage (`TRIAGE.md` Tier B #1).
 *
 * The nine `SurfaceCard` sites share one shell string that no baseline captured: the
 * mobile half (`rounded-none`, `border-y` below `sm`) had no viewport at all, and no test
 * rendered the feed, the activity log, the map panel or an empty state. Each test pins the
 * exact class set *and* screenshots the settled element, because `maxDiffPixels: 60` hides
 * a shade change while the class attribute is the real contract.
 *
 * Preconditions: the same dev server with demo seed data as the modal suite. Card copy and
 * order come from the seeded database, so a re-seed changes these baselines by design.
 */
const SURFACE_CARD_BASE =
  'w-full bg-stone-50 rounded-none sm:rounded-xl overflow-hidden shadow-2xs border-y sm:border border-stone-200';

/** `SurfaceCard` defaults to squircle corners; the report card is the one shell that opts out. */
const SURFACE_CARD_SQUIRCLE = `${SURFACE_CARD_BASE} squircle`;

/** The `floating` variant: the same card with its radius and full border on phones too. */
const FLOATING_SURFACE_CARD_BASE =
  'w-full bg-stone-50 rounded-xl overflow-hidden shadow-2xs border border-stone-200';

/**
 * `ReportCard` renders its photo at `aspect-[4/3]` until the image's `onLoad` measures it
 * and switches to `aspect-[3/4]` for a portrait capture. The photo is `loading="lazy"`, so
 * a screenshot taken before that commit captures the placeholder shape and never the card
 * a citizen sees. Wait for the decode *and* for the frame to match the decoded orientation.
 */
async function expectFeedPhotoSettled(card: Locator): Promise<void> {
  const image = card.locator('img').first();
  await expect(image).toBeVisible();
  await expect
    .poll(() =>
      image.evaluate((element) =>
        element instanceof HTMLImageElement && element.complete && element.naturalWidth > 0
          ? 'decoded'
          : 'pending'
      )
    )
    .toBe('decoded');
  await expect
    .poll(() =>
      image.evaluate((element) => {
        if (!(element instanceof HTMLImageElement)) return false;
        const aspect =
          element.naturalWidth >= element.naturalHeight ? 'aspect-[4/3]' : 'aspect-[3/4]';
        return element.parentElement?.classList.contains(aspect) ?? false;
      })
    )
    .toBe(true);
}

test.describe('surface cards', () => {
  test('feed/report-card', async ({ page }) => {
    await openExploreFeed(page);
    const card = page.locator('main article').first();
    await expect(card).toBeVisible();
    await expectFeedPhotoSettled(card);
    await expectClassSet(card, `${SURFACE_CARD_BASE} transition-all flex flex-col justify-between`);
    // The subtitle is the report's age ("Likely unresolved for 3mo 1w 5d"), measured from
    // the seeded `createdAt` to the runner's clock, so it can never be part of a baseline.
    // Everything else is seeded; mask the age span only, leaving the category line covered.
    await expectScreenshot(card, 'feed-report-card.png', {
      mask: [card.getByText(/^Likely (unresolved for|fixed after)/)],
    });

    // The shell is the card's root, so its own affordances must still live inside it: a
    // wrapper that ate the props would leave the card looking identical but inert.
    await card.getByRole('button', { name: 'Save report' }).click();
    await expect(card.getByRole('button', { name: 'Remove report from Saved' })).toHaveAttribute(
      'aria-pressed',
      'true'
    );
  });

  test('empty-state/card', async ({ page }) => {
    await openExploreFeed(page);
    // A search with no hits is the only no-results state reachable without changing the
    // seeded database, and it keeps the "no reports yet" branch out of the comparison.
    // The search input lives in the filters drawer, so open it, type, then show results.
    await page.getByRole('button', { name: /^Open filters/ }).click();
    await dialog(page).getByPlaceholder(/Search ID/).fill('zzzz-no-such-report');
    await dialog(page).getByRole('button', { name: 'Show Results' }).click();
    await expect(dialog(page)).toBeHidden();
    // Level 3 is part of the card's anatomy: the title is the `h3` the card owns.
    const heading = page.getByRole('heading', {
      level: 3,
      name: 'No reports match these filters',
    });
    await expect(heading).toBeVisible();
    const card = heading.locator('..').locator('..');
    // This is the one shell site that does **not** carry `overflow-hidden` today: a
    // one-token deviation from the other eight, pinned literally here so the extraction
    // cannot quietly add it (adding it is a separate, pixel-neutral fix).
    await expectClassSet(
      card,
      'w-full bg-stone-50 rounded-none sm:rounded-xl squircle p-10 text-center space-y-2.5 shadow-2xs border-y sm:border border-stone-200'
    );
    // The action is a child of the card, not a sibling: the extraction must keep it there.
    const clear = card.getByRole('button', { name: 'Clear Filters' });
    await expect(clear).toBeVisible();
    await expectScreenshot(card, 'empty-state-card.png');

    // Clearing all filters resets the query, so the feed comes back through this button.
    await clear.click();
    await expect(heading).toBeHidden();
    await expect(page.locator('main article').first()).toBeVisible();
  });
});

test.describe('surface cards (mobile)', () => {
  // 390 × 844 is the phone the `rounded-none … border-y` half of the card exists for:
  // above `sm` the same element gains `rounded-xl` and a full border, so only this
  // viewport renders the branch the feed and the activity log actually ship to phones.
  test.use({ viewport: { width: 390, height: 844 } });

  test('feed/list-shell@mobile', async ({ page }) => {
    await openExploreFeed(page);
    const shell = page.getByRole('region', { name: 'Explore Reports Omnibar' });
    await expectClassSet(
      shell,
      `${FLOATING_SURFACE_CARD_BASE} squircle transition-all p-3.5 sm:p-4 space-y-3`
    );

    // The omnibar is the one `floating` card: the radius and the full border survive on
    // phones instead of the edge-to-edge treatment every other card keeps.
    await expect(shell).toHaveCSS('border-top-width', '1px');
    await expect(shell).toHaveCSS('border-left-width', '1px');
    await expect(shell).toHaveCSS('border-top-left-radius', '12px');

    // The Map toggle lives inside the shell, so its pressed state is reachable from here
    // without opening a sheet. The default view is the list, so Map starts unpressed.
    const viewToggle = shell.getByRole('button', { name: 'Toggle map view' });
    await expect(viewToggle).toHaveAttribute('aria-pressed', 'false');
    await expectScreenshot(shell, 'feed-list-shell-mobile.png');
  });

  test('activity-hub/log-card@mobile', async ({ page }) => {
    await openExploreFeed(page);
    // A bookmark is the only activity a fresh browser context can create without a
    // submission gate or geolocation, and it is ungated by design.
    await page.getByRole('button', { name: 'Save report' }).first().click();
    await page
      .getByRole('navigation', { name: 'Primary Navigation Dock' })
      .getByRole('button', { name: 'Activity' })
      .click();
    await expect(page.getByRole('heading', { name: 'Your Activity' })).toBeVisible();

    const entry = page.getByRole('button', { name: /You saved a bookmark on/ });
    await expect(entry).toHaveCount(1);
    const logCard = entry.locator('..');
    await expectClassSet(logCard, `${SURFACE_CARD_SQUIRCLE} divide-y divide-stone-200/80`);
    // The handle line above the list is a random `word-nnnnnn` per browser context, so it
    // can wrap to a different line count and leave the list on a fractional Y offset — the
    // clipped height then rounds to 83 or 84 px between runs. Align the row to the viewport
    // top (the header is not sticky) so the clip starts on a whole pixel; the card's own box
    // is what the baseline records, and the handle is never in frame.
    await logCard.evaluate((element) => element.scrollIntoView({ block: 'start' }));
    // The timestamp is relative age plus the local clock ("just now (07:12 pm, Dec 11,
    // 2026)"), so it can never be part of a baseline. Everything else is seeded.
    await expectScreenshot(logCard, 'activity-hub-log-card-mobile.png', {
      mask: [entry.locator('p.tabular-nums')],
    });

    // The row is still the button that opens the report it names.
    await entry.click();
    await expect(dialog(page)).toBeVisible();
  });
});

test.describe('surface cards (map)', () => {
  test('explore-map/panel', async ({ page }) => {
    await openExploreFeed(page);
    await page.getByRole('button', { name: 'Toggle map view' }).click();
    const mapContainer = page.locator('.leaflet-container');
    await expect(mapContainer).toBeVisible();
    const panel = mapContainer.locator('..');
    await expectClassSet(panel, `relative ${SURFACE_CARD_SQUIRCLE}`);

    // The map is the panel's direct child: the cooperative-gesture wrapper resolves the
    // panel by that relationship, so an extra wrapper would silently disable the hint.
    await expect(panel.locator(':scope > .leaflet-container')).toHaveCount(1);
    await expect(mapContainer).toHaveCount(1);
    // The tile canvas is network content; the panel's frame and sizing are ours.
    await expectScreenshot(panel, 'explore-map-panel.png', {
      mask: [mapContainer],
    });
  });
});

/**
 * Static fix-photo hint coverage.
 *
 * The fix evidence mechanism is server-only and opaque; the hint carries no percentage,
 * tier or downgrade copy. It renders as soon as the Mark Fixed sheet opens.
 */
async function openMarkFixed(page: Page): Promise<void> {
  await openExploreFeed(page);
  await page.getByRole('button', { name: 'Is this issue fixed?' }).first().click();
  await expect(dialog(page).getByRole('heading', { name: 'Is this issue fixed?' })).toBeVisible();
}

test.describe('tone status cards', () => {
  test('mark-fixed/hint', async ({ page }) => {
    await openMarkFixed(page);
    const hint = dialog(page).getByText(
      'A photo is not necessary. Submit your vote to help confirm that the repair is complete.',
      { exact: true }
    );
    await expect(hint).toHaveCount(1);
    await expectClassSet(hint, 'text-[11px] text-stone-500 leading-snug');
    await expect(dialog(page).getByText(/%/)).toHaveCount(0);

    await expectScreenshot(hint, 'mark-fixed-hint.png');
  });
});

/**
 * Status pill coverage (`PROPOSALS-2.md` §6.3, `TRIAGE.md` Tier B #3).
 *
 * The read-only tonal label was never in frame: `FixedStatusPill` renders in feed cards and in
 * the details sheet's heading, and the three `LocationMapPicker` pins only appear on the bare
 * picker (no sheet ever captured them). Each test pins the pill's whole class set and its
 * `span`-only shape, because a ~40 × 20 px element is too small for `maxDiffPixels: 60` to be
 * the real contract.
 *
 * The per-site differences the extraction must keep are visible here: the two `Fixed` tones
 * (`bg-stone-100` in the feed, `bg-stone-50` on the details surface), the two font sizes a
 * captured site uses (`text-xs` and `text-[11px]`), and the two radii in use
 * (`rounded-full` for `Fixed`, `rounded-md` for the badges).
 *
 * The `warning` ("Move map into PH") pin is not reachable from the drop-pin surface — it needs
 * `requiresExplicitPin`, which only the photo-verified fix/upload forms pass — and the
 * `UploadModal` agency badge needs a staged, redacted, vision-analysed photo. Neither has a
 * baseline here; both keep their exact class strings in the source.
 */

/**
 * The pinned readout the `drop-pin-filter-modal` baseline encodes: a Manila street name and a
 * landmark from Nominatim, the PSGC barangay/city at those coordinates, and an `unknown` road
 * class so the `· <road class>` chip stays out. Nothing here is asserted away — the test pins all
 * of it — it only replaces the live lookup, which answers with a different shape per request.
 */
const PIN_READOUT_ADDRESS = {
  street: 'P. Paterno Street',
  barangay: '',
  city: '',
  province: '',
  regionId: '',
  landmark: 'JG Plaza',
  countryCode: 'ph',
  countryName: 'Philippines',
  isInPhilippines: true,
  formattedAddress: 'P. Paterno Street, Brgy. Barangay 307, City of Manila',
  roadClass: 'unknown',
  source: 'osm_nominatim',
  adminSource: 'unknown',
};

/**
 * The pill shell every `Fixed` site shares. The fill token is appended per site so the
 * `muted` / `surface` decision stays visible in the test instead of hiding inside a helper.
 */
const FIXED_PILL_BASE =
  'inline-flex items-center align-middle relative -top-px px-2 py-0.5 mr-2 rounded-full border border-stone-200 text-positive-600 font-bold text-xs leading-none';

/**
 * A read-only label has no role, no tab stop and no handler: a pill that gained any of them
 * would be a control a screenshot could not tell apart from the label it replaced.
 */
async function expectInertLabel(pill: Locator): Promise<void> {
  await expect
    .poll(() =>
      pill.evaluate((element) =>
        [element.tagName, element.getAttribute('role'), element.getAttribute('tabindex')]
          // `join` would turn a missing attribute into an empty string, which reads like one.
          .map((value) => value ?? 'none')
          .join('|')
      )
    )
    .toBe('SPAN|none|none');
}

/**
 * The seeded feed has exactly one fixed report (`2J5Q9Y`: 4 fix votes + 2 photo proofs = 14
 * points, clearing `computeResolutionStatus`'s strong-photo quorum). It sorts last under the
 * default `recent` order, so the card is located by the heading the pill prefixes, never by
 * position. `getByText('Fixed')` alone is not enough: every card's "Is this issue fixed?"
 * button renders the same word inside its own label.
 */
async function openFixedReportCard(page: Page): Promise<Locator> {
  await openExploreFeed(page);
  // The pill and the readout are adjacent spans, so the heading's *text content* is
  // "FixedAmang …"; the accessible name inserts the space that makes this readable.
  const heading = page.getByRole('heading', { level: 2, name: /^Fixed\s/ });
  await expect(heading).toHaveCount(1);
  const card = heading.locator('xpath=ancestor::article');
  await expect(card).toHaveCount(1);
  return card;
}

/**
 * Answers the existing reverse-geocode proxy with a canned address. The pin pills turn on
 * `isInPhilippines`, which only the geocoder supplies — and panning the map across a national
 * border is not a gesture this suite can make deterministically.
 */
async function mockReverseGeocode(page: Page, address: Record<string, unknown>): Promise<void> {
  await page.route('**/api/geo/reverse**', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ ok: true, address }),
    })
  );
}

const OUTSIDE_PH_ADDRESS = {
  street: 'Market Street',
  barangay: '',
  city: '',
  province: '',
  regionId: '',
  countryCode: 'us',
  countryName: 'United States',
  isInPhilippines: false,
  formattedAddress: 'Market Street, San Francisco, United States',
  roadClass: 'unknown',
  source: 'osm_nominatim',
  adminSource: 'unknown',
};

const IN_PH_ADDRESS = {
  street: 'Rizal Avenue',
  barangay: 'Poblacion',
  city: 'Makati City',
  province: 'Metro Manila',
  regionId: '1300000000',
  region: 'National Capital Region',
  countryCode: 'ph',
  countryName: 'Philippines',
  isInPhilippines: true,
  formattedAddress: 'Rizal Avenue, Brgy. Poblacion, Makati City',
  roadClass: 'primary',
  source: 'osm_nominatim',
  adminSource: 'unknown',
};

/** The bare picker sheet: the only surface whose `LocationMapPicker` has no `requiresExplicitPin`. */
async function openDropPinSheet(page: Page): Promise<Locator> {
  await openNearMePinPrompt(page);
  await page.getByRole('button', { name: 'Drop a pin' }).click();
  await expect(page.getByRole('dialog', { name: 'Drop a Pin' })).toBeVisible();
  return dialog(page);
}


async function assertFeedFixedPill(page: Page, screenshot: string): Promise<void> {
  const card = await openFixedReportCard(page);
  // The pill is the heading's first `span`; the location readout is the second.
  const pill = card.locator('h2 > span').first();
  await expect(pill).toHaveText('Fixed');
  await expectClassSet(pill, `${FIXED_PILL_BASE} bg-stone-100`);
  await expectInertLabel(pill);
  // It decorates the card's own affordance: inside the heading and behind the "View details"
  // button, so it must never become a second control of its own.
  await expect(pill.locator('xpath=ancestor::h2')).toHaveCount(1);
  await expect(pill.locator('xpath=ancestor::button')).toHaveCount(1);

  await expectScreenshot(pill, screenshot);

  // The pill is not a nested control: clicking it still opens the report it labels.
  await pill.click();
  await expect(dialog(page)).toBeVisible();
}

async function assertReportDetailsPill(page: Page, screenshot: string): Promise<void> {
  const card = await openFixedReportCard(page);
  await card.getByRole('button', { name: /^View details for/ }).first().click();

  // The details sheet's heading carries the same pill ahead of its location readout.
  const pill = dialog(page).locator('h3 > span').first();
  await expect(pill).toBeVisible();
  await expect(pill).toHaveText('Fixed');
  await expectClassSet(pill, `${FIXED_PILL_BASE} bg-stone-50`);
  await expectInertLabel(pill);

  // The heading owns the row: the pill is its first child and the location readout follows it.
  await expect(pill.locator('xpath=ancestor::h3')).toHaveCount(1);
  await expect
    .poll(() => pill.evaluate((element) => element.parentElement?.firstElementChild === element))
    .toBe(true);
  await expect(pill.locator('xpath=following-sibling::span[1]')).toHaveCount(1);

  await expectScreenshot(pill, screenshot);
}

async function assertPinDangerPill(page: Page, screenshot: string): Promise<void> {
  await mockReverseGeocode(page, OUTSIDE_PH_ADDRESS);
  await openDropPinSheet(page);

  const pill = dialog(page).getByText('Outside Philippines', { exact: true });
  await expect(pill).toBeVisible();
  await expectClassSet(
    pill,
    'text-[11px] font-black text-white bg-danger px-2 py-0.5 rounded-md flex items-center gap-1'
  );
  await expectInertLabel(pill);
  // The warning glyph is a decoration before the label, not a nested control.
  await expect(pill.locator(':scope > svg')).toHaveCount(1);
  await expect(pill.locator(':scope > svg')).toHaveClass(/w-3 h-3/);
  // It sits in the picker's header row, next to the "Location Pin" label.
  await expect(pill.locator('xpath=parent::div')).toHaveClass('flex items-center gap-2');

  await expectScreenshot(pill, screenshot);
}

/**
 * The picker's one-tap `Use my location` shortcut, which replaced the transient `Pinned in PH`
 * chip: the caller's starting viewport is a national-scale guess, so this is how a citizen starts
 * somewhere they recognise instead. It is a real control, offered before any move, sitting in the
 * picker's header row next to the `Location Pin` label.
 */
async function assertPinLocateButton(page: Page, screenshot: string): Promise<void> {
  await mockReverseGeocode(page, IN_PH_ADDRESS);
  await openDropPinSheet(page);

  const button = dialog(page).getByRole('button', { name: 'Use my location', exact: true });
  await expect(button).toBeVisible();
  // The read-only chip it replaced must not come back beside it.
  await expect(dialog(page).getByText('Pinned in PH', { exact: true })).toHaveCount(0);

  // A control, not a label: a `button` element, focusable, enabled.
  await expect(button).toHaveJSProperty('tagName', 'BUTTON');
  await expect(button).toBeEnabled();
  await expect(button.locator(':scope > svg')).toHaveCount(1);
  // It sits in the picker's header row, next to the "Location Pin" label.
  await expect(button.locator('xpath=parent::div')).toHaveClass('flex items-center gap-2');

  await expectScreenshot(button, screenshot);

  // One device fix becomes the pin: the readout follows the coordinates the device reports
  // instead of the default viewport the sheet opened on.
  await page.context().grantPermissions(['geolocation']);
  await page.context().setGeolocation({ latitude: 14.5547, longitude: 121.0244 });
  await button.click();
  await expect(dialog(page)).toContainText('14.5547° N');
}

test.describe('status pills', () => {
  test('feed/fixed-pill', async ({ page }) => {
    await assertFeedFixedPill(page, 'feed-fixed-pill.png');
  });

  test('report-details/pills', async ({ page }) => {
    await assertReportDetailsPill(page, 'report-details-pills.png');
  });

  test('drop-pin/pin-pills-danger', async ({ page }) => {
    await assertPinDangerPill(page, 'drop-pin-pin-pills-danger.png');
  });

  test('drop-pin/locate-button', async ({ page }) => {
    await assertPinLocateButton(page, 'drop-pin-locate-button.png');
  });
});

/**
 * The same four states at 390 × 844: the pills carry no `sm:` branch, but the sheets and cards
 * they sit in do (bottom sheet geometry, the row's wrapping), so the surrounding layout only
 * renders at this viewport.
 */
test.describe('status pills (mobile)', () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test('feed/fixed-pill@mobile', async ({ page }) => {
    await assertFeedFixedPill(page, 'feed-fixed-pill-mobile.png');
  });

  test('report-details/pills@mobile', async ({ page }) => {
    await assertReportDetailsPill(page, 'report-details-pills-mobile.png');
  });

  test('drop-pin/pin-pills-danger@mobile', async ({ page }) => {
    await assertPinDangerPill(page, 'drop-pin-pin-pills-danger-mobile.png');
  });

  test('drop-pin/locate-button@mobile', async ({ page }) => {
    await assertPinLocateButton(page, 'drop-pin-locate-button-mobile.png');
  });
});

