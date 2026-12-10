# TRIAGE — PROPOSALS-2.md (21 candidates)

Source: `PROPOSALS-2.md`, read against `tests/modals.spec.ts` + the 12 PNG baselines.
Coverage facts: one project, 1280×1200, every assertion element-scoped to `[role="dialog"]`.
Corrected from the proposal by reading the baselines: `filter-drawer-modal.png` **does** capture
the location section, both classification selects and the footer; `agency-leaderboard-modal.png`
captures the entire `BlameDashboard` (3 `SurfaceCard`s, 4 KPI tiles, `#1` badge).

## Tier A — pure refactor, verified by an existing baseline. Extract now.

| # | candidate | sites | baseline that watches it | adopt now | risk |
|---|---|---|---|---|---|
| 1 | `SelectField`/`TextField`/`Field` (§1.2) | 10 | `filter-drawer-modal.png` — 5 of 6 `g022`/`n004` selects visible | the 5 drawer selects only | low — `size` prop must reproduce `h-11`, `h-9`, `disabled:` |
| 2 | `FieldLabel` (§1.1) | 14 | `filter-drawer-modal.png` — 8 labels incl. both tones (`stone-700`, `stone-900`) | the 8 drawer labels only | low — tone is a prop, never unified |
| 3 | `ModalBody` / `ModalFooter` (§1 note) | 5+ | ModalBody: 6 baselines; Footer: `filter-drawer`, `install-app` | all captured sites | medium — touches every sheet; run full `test:visual` |
| 4 | `BodyCopy` (§7.3) | 10 | `install-app`, `save-filter-preset`, `delete-filter-preset`, `remove-bookmark`, `drop-pin-filter` | tone/`clamp` only | low — keep `pt-1` as `className` |
| 5 | `ActionRow` / `grow` (§6.2) | 6 | 4 of 6 in captured confirm modals + `mark-fixed` | the 4 modal sites | low — `flex-1` already present |
| 6 | `SegmentWell` (§4.2) | 3 | `filter-drawer-modal.png` — status **and** sort wells | 2 sites; **not** `ReportMediaViewer` | low |

Highest value first: `SelectField` and `FieldLabel` are the most sites with the most byte-identical
honest members, and both are already pixel-guarded by the one fully-populated baseline. `ModalBody`/
`ModalFooter` drops the most repeated chrome but is watched by all 12 baselines, so it is safe and
cheap to prove. `BodyCopy` and `ActionRow` are pure additions at their covered sites. `SegmentWell`
is last on value (3 classes) but costs nothing.

## Tier B — real component, unphotographed. Add the named test first, then extract.

| # | candidate | sites | tests to add first (file · state · viewport) |
|---|---|---|---|
| 1 | `SurfaceCard` (§2.1) | 9 | `feed/report-card` (first `article` of Explore list, 1280); `feed/list-shell@mobile` (390×844); `activity-hub/log-card@mobile`; `explore-map/panel` (view mode = map, Leaflet masked); `empty-state/card` (no-results filter) |
| 2 | `ToneStatusCard` + tone map (§3.1) | 5 | `mark-fixed/likelihood-{high\|med\|low}` (grant geolocation at a seeded report's coords); `upload/location-summary-{neutral\|danger}`; `upload/read-only-banner` |
| 3 | `StatusPill` (§6.3) | 8 | `feed/fixed-pill` (1280 + 390); `report-details/pills` (click first card); `drop-pin/pin-pills` (`danger`/`warning`/`positive` states) |
| 4 | `ReportMetaLine` (§2.2) | 4 | `feed/meta-line` (1280 + 390); `report-details/meta-line`; `permalink/meta-line` (`/r/<seeded-id>`) |
| 5 | `ButtonSize` `row` (§6.1) | 7 | `header/menu-open` (`role="menu"`, 1280 + 390); `agency-contact/action-rows` (report → contact modal) |
| 6 | `Eyebrow` (§7.1) | 7 | `upload/step-labels` (FloatingDock → "Report an issue"; Turnstile off ⇒ gate ready); `upload/location-kicker`; keep `agency-leaderboard-modal.png` as the KPI-label guard |
| 7 | `HintText` (§7.2) | 8 | `mark-fixed/invalid-note` (submit with empty note); `upload/photo-hint`; `upload/duplicate-hint` |
| 8 | `FailureNotice` (§3.2) | 3 | `upload/submit-failure` + `mark-fixed/submit-failure` (Playwright `route.fulfill` 500; assert AlertBanner **and** `FailureReferenceLine`), 1280 + 390 |
| 9 | `LocationReadoutCard` (§5.1) | 2 | `drop-pin/located` (click map at fixed point, Leaflet masked); `upload/address-confirmed` (geolocation granted) |
| 10 | `PhotoPickerActions` (§1.3) | 2 | `upload/photo-empty` + `upload/photo-picked` (needs a committed photo fixture); plus a functional test: Remove → re-pick the same file |
| 11 | `IconSelect` (§4.1) | 2 | `filter-bar/omnibar` (element `Explore Reports Omnibar`, 1280 + 390); `activity-hub/select` |

Ranked by sites × realness with risk as the tiebreak: `SurfaceCard` is the single highest-value
extraction in the pass but its whole mobile half and its 6 unphotographed call sites make it
unshippable today. `ToneStatusCard`, `StatusPill` and `ReportMetaLine` are high-realness, high-count,
and each needs only 2–3 states. `ButtonSize row` and `Eyebrow` are cheap but the failing surface is
the one place the suite never looks (an open menu, a gate step). `LocationReadoutCard` is the most
honest duplication in the audit (one caller never adopted the existing component) yet only 2 sites,
so it ranks below the count-driven candidates despite its high realness.

Global prerequisite for all 11: add a `mobile` project (390×844) — every `sm:` branch is currently
unbounded; and note that Turnstile-off `.env.local` means verification-step states cannot be
baselined without a second env.

## Tier C — skip

- `PhotoUnavailable` (§2.3) — 4 classes, 2 sites, both in unphotographed cards; the strongest C, revisit only if a media frame is extracted.
- `DismissButton` (§3.3) — partly real: `pill` dismissals vs `square` clear-value buttons are different affordances, and 4 of 6 sites are unphotographed; needs a rule, not a wrapper.
- `MapOverlayPanel` (§5.2) — three roles at three opacities and three z-indexes; shared part is fill+blur only. Fold the z-indexes into `lib/constants.ts` the first time a fourth map surface appears.
- `MapFrame` (§5.3) — overlaps `SurfaceCard` on everything but `aspect-square` + the ring; defer until a fourth map surface exists.
- Also skipped (already excluded by `PROPOSALS-2.md`/`AGENTS.md` §4): the 24 single-icon groups, `BlameDashboard` table cells, `FilterSection` (borderline, waits on `FieldLabel`).

## Not a pure refactor — changes pixels or copy

| candidate | what changes |
|---|---|
| `LocationReadoutCard` | unifies "Finding the address…" vs "Detecting address..." and DMS vs `lat, lng` detail |
| `PhotoPickerActions` | `PhotoUploadSection` gains the `input.value` reset (re-pick starts working); labelled inputs become button + programmatic click |
| `SegmentWell` | adopting at `ReportMediaViewer:66` adds the missing `rounded-xl` (visible corners — a bug fix) |
| `ButtonSize` `row` | menu/action rows go `gap-1.5 → gap-2.5`, `min-h-38 → 40` |
| `ToneStatusCard` | normalising fill/border shade steps (`positive-50/200/800` vs `/300/900`, `danger-50/danger`) |
| `FieldLabel` | one hint tone for "(Optional)" (`stone-500 semibold` vs `stone-400 normal`) |
| `HintText` | component-owned `mt-*` removes `mt-1`/`mt-0.5` (layout shift) |
| `BodyCopy` | dropping `g044`'s `pt-1` once `Stack` lands |
| `Eyebrow` | folds the `BlameDashboard` `text-[11px] font-semibold` KPI label into one weight/size — will fail `agency-leaderboard-modal.png` by design |
| `StatusPill` | only if the four radii / three sizes are normalised; as a pure prop it is not a change |
