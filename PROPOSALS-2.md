# Tailwind extraction proposals — pass 2, grouped by area

Read from `tools/class-audit/out/audit.json` (generated `2026-12-10T11:37Z`).
Nothing in this document has been applied; no code was changed.

| metric | value |
|---|---|
| files scanned (`.tsx`) | 63 |
| `className` sites | 901 |
| static / unparsed | 840 / 61 |
| exact groups | 607 |
| exact groups with 2+ occurrences | 134 |
| near-match groups (Jaccard ≥ 0.8) | 26 (31 members) |

## What this pass covers

`PROPOSALS.md` owns 13 of the 134 repeated groups (§1–§5 plus the "Not proposed"
exclusions). This pass reviews the remaining **121 exact groups + all 26 near
groups**, and groups them by the part of the app they render instead of by raw
count.

| already covered in `PROPOSALS.md` | this pass |
|---|---|
| `g001` `space-y-1.5` → `Stack` | forms · §1.3 (`FailureNotice` needs it) |
| `g002` `flex items-center gap-2` → `Row` | — |
| `g003` `h2 text-base font-bold text-stone-950` → `ModalTitle` | — |
| `g004` `flex items-center gap-2.5 pt-1` → `ModalActions` | buttons · §6.2 (extends it) |
| `g005` `flex items-center justify-between gap-2` → `Row` | banners · §3.1 (`ToneStatusCard` header) |
| `g009`, `g012`, `g017`, `g018` Button override strings | inherited exclusion — §4 repeats the argument for `g072`/`n012` |
| `g010`, `g020`, `g021` + all other icon-size groups | inherited exclusion (24 of the 121 are single-icon groups; see "Not proposed") |
| `g014` `<input className="hidden">` | forms · §1.3 (the picker pair owns it) |

Of the 121 remaining groups, **24 are one-icon class strings** (`Check w-3.5 h-3.5`,
`Camera w-7 h-7`, …), **30 repeat only inside a single file** (a loop or a table
header), and the rest cluster into the seven areas below.

## How to read the verdicts

- **Real component** — the same anatomy, at different call sites, for the same
  reason. Extraction changes nothing visible.
- **Partly real** — one sub-shape is stable (header row, footer row, tone ladder)
  inside a group whose other members only share a token or two.
- **Accidental overlap** — same string, unrelated content. Keep it inline.

One structural caveat, because it changes the ranking: the audit groups by
*exact* string + host element, so **the most-repeated construct in the codebase
does not appear anywhere near the top**. The app-surface shell
(`w-full bg-stone-50 rounded-none sm:rounded-xl overflow-hidden shadow-2xs
border-y sm:border border-stone-200`) is written out at nine call sites, but its
tail always differs, so the audit files it as seven singletons plus one
near-match (`g589`/`g590`/`g591`/`g592`/`g593`/`g155`/`g344`, `n023`). Read the
file, not the count — §2.1.

---

## 1. Forms — field anatomy, pickers, and the label nobody extracted

The form surfaces (`UploadModal`, `MarkFixedModal`, `filter/FilterDrawerModal`,
`upload/PhotoUploadSection`, `filter/FilterDrawerLocationSection`,
`LocationMapPicker`) have no shared field primitive at all: there is no `Input`,
`Select`, `Field` or `Label` export anywhere in `components/` or `lib/`.

### 1.1 `FieldLabel` (+ optional-hint span) — **real component**

**Occurrences**

- `g007` `label block text-[11px] font-bold text-stone-700 mb-1` — 5×/2 files:
  `filter/FilterDrawerLocationSection.tsx:47`, `:63`, `:83`,
  `filter/FilterDrawerModal.tsx:268`, `:286`
- `g050` same with `text-stone-600` — `filter/FilterDrawerModal.tsx:229`, `:239`
- `g024` `label block text-xs font-bold text-stone-900` —
  `filter/FilterDrawerModal.tsx:102`, `:143`, `:203`
- `n013` `block text-xs font-bold text-stone-950` / `+mb-1` —
  `MarkFixedModal.tsx:243`
- plus the un-grouped `label text-xs font-bold text-stone-950` at
  `upload/PhotoUploadSection.tsx:69`, `MarkFixedModal.tsx:111`,
  `LocationMapPicker.tsx:423` (each with a different trailing token, so none of
  them lands in `g024`)
- optional-hint span `g097` `span text-stone-500 font-semibold` — 2×/2 files:
  `upload/PhotoUploadSection.tsx:70` (`(1 max, WebP)`), `MarkFixedModal.tsx:112`
  (`(Optional)`); `MarkFixedModal.tsx:244` drifts to `text-stone-400 font-normal`

**Proposed props**

```ts
interface FieldLabelProps extends React.LabelHTMLAttributes<HTMLLabelElement> {
  tone?: 'field' | 'section' | 'muted';  // stone-700 | stone-900 | stone-950
  required?: boolean;                    // trailing red asterisk
  hint?: React.ReactNode;                // "(Optional)", "(1 max, WebP)"
  hintTone?: 'strong' | 'soft';          // font-semibold stone-500 | font-normal stone-400
}
```

**Intentional vs accidental.** Intentional and *already overdue*: five label
tones exist for one role. `stone-950` marks a step label in the two form modals,
`stone-900` a filter-group label, `stone-700`/`stone-600` a sub-field label — that
is a three-level hierarchy rendered as four ad-hoc colours. `n013`
(`MarkFixedModal.tsx:243`) is the same label as `:111` 130 lines above with `mb-1`
added for spacing, which is a per-site override leaking into the same string.

**Unsure.** Whether `hint` should own the parenthetical or the caller should pass
it as a child — `PhotoUploadSection.tsx:70` and `MarkFixedModal.tsx:112` use
`stone-500 font-semibold`, `:244` uses `stone-400 font-normal` for the same
"optional" meaning. I would ship `hint` + `hintTone` and settle on one tone.

### 1.2 `SelectField` / `TextField` — **real component**

**Occurrences**

- `g022` `select w-full h-11 px-3 filter-control-text bg-stone-50 border
  border-stone-200 rounded-xl text-stone-950 focus:outline-none
  focus:border-yellow-400 transition-colors` — 4×/2 files, byte-identical:
  `filter/FilterDrawerLocationSection.tsx:51`, `:69`,
  `filter/FilterDrawerModal.tsx:274`, `:292`
- `n004` the same + `disabled:opacity-40 disabled:bg-stone-100` —
  `filter/FilterDrawerLocationSection.tsx:88` (the barangay select, the only
  conditional one)
- `g131` `input w-full h-10 px-3 filter-control-text bg-stone-50 …` — 2×/1 file:
  `filter/FilterDrawerModal.tsx:241`, `:251` (the custom-date pair: no
  `transition-colors`, no disabled tone)
- `g132` `select w-full h-9 px-2 text-xs bg-stone-50 border border-stone-200
  rounded-lg text-stone-950 font-medium mt-1` — 2×/1 file,
  `UploadModal.tsx:298`, `:373`: same control, different height, radius and no
  focus treatment
- `g598` `select w-full h-11 pl-10 pr-9 text-xs font-bold … appearance-none
  cursor-pointer truncate shadow-2xs` — `ActivityHub.tsx:176`, the icon variant
  of the same control

**Proposed props**

```ts
interface FieldProps {              // wrapper: label + control + error line
  label: string;
  required?: boolean;
  hint?: React.ReactNode;
  error?: string;                   // renders the danger helper line, sets aria-invalid
  children: React.ReactNode;        // the control
}
interface SelectProps extends React.SelectHTMLAttributes<HTMLSelectElement> {
  size?: 'sm' | 'md';               // h-9 rounded-lg | h-11 rounded-xl
  leadingIcon?: LucideIcon;         // pl-10 + absolute icon + ChevronDown
}
interface TextFieldProps extends React.InputHTMLAttributes<HTMLInputElement> {
  invalid?: boolean;
  size?: 'sm' | 'md';
}
```

**Intentional vs accidental.** Real, and the exact group proves it: four sites
agree token-for-token including the focus ring. `n004` is the honest variant
(disabled), not drift. **Accidental overlap:** `g132` (`UploadModal.tsx:298`,
`:373`) looks like drift but is inside a compact AI-summary card where a 44 px
control would double the card height — that is a legitimate `size="sm"`, which is
exactly why the size must be a prop rather than a second string. `g131`
(`FilterDrawerModal.tsx:241`) *is* drift: two date inputs sit 30 px below two
`h-11` selects in the same section and are 4 px shorter.

`MarkFixedModal.tsx:258-262` (the note input) is the same control again, and the
only reason it is not a group is that its class is a template literal with an
error branch — that branch is the `invalid` prop in the sketch above.

**Unsure.** Whether `SelectField` should own the `<option>` list or stay a
wrapper. The location section maps `PH_REGIONS` itself, so a wrapper keeps the
data where it is; the leading-icon variant (`ActivityHub.tsx:149-188`,
`FilterBar.tsx:243-289`) is a separate candidate — §4.1.

### 1.3 `PhotoPickerActions` — **real component**

**Occurrences**

- `MarkFixedModal.tsx:159-198` — two `Button`s (`variant="surface" size="sm"`,
  `flex-1 min-w-[130px] min-h-[40px]`) calling `ref.current?.click()`, with the
  two `<input className="hidden">` declared *after* the buttons (`:184-198`)
- `upload/PhotoUploadSection.tsx:94-128` — the same pair as `<label>` elements
  carrying `buttonVariants({ variant: 'surface', size: 'sm', className: 'flex-1
  min-h-[40px] px-3 gap-2' })`, with the `<input className="hidden">` nested
  inside each label
- `g014` `input hidden` 4×/2 files is the residue the audit *can* see
- `n018` `flex-1 min-h-[40px] px-3 gap-2` / `+text-stone-900` —
  `upload/PhotoUploadSection.tsx:98`, `:116`
- icon drift: `g120` `Camera w-4 h-4 text-stone-800` (2/2) vs
  `upload/PhotoUploadSection.tsx:119` `ImageIcon w-4 h-4 text-stone-700` vs
  `MarkFixedModal.tsx:174` `Upload w-4 h-4` (no tone)

**Proposed props**

```ts
type PhotoSource = 'camera' | 'gallery';
interface PhotoPickerActionsProps {
  onPick: (source: PhotoSource) => void;   // one handler, one place that clears `value`
  cameraRef: React.RefObject<HTMLInputElement>;
  galleryRef: React.RefObject<HTMLInputElement>;
  labels?: { camera?: string; gallery?: string };
  disabled?: boolean;
}
```

**Intentional vs accidental.** Real, and the duplication is the kind that bites:
the two implementations use *different* accessibility mechanisms for the same
control (labelled inputs vs. button + programmatic `.click()`), and only one of
them clears `input.value`, which is why re-picking the same file after "Remove"
works in `MarkFixedModal` (`:142-143`) and silently does nothing in
`PhotoUploadSection`. That is a behavioural difference hiding inside a class
duplication.

**Unsure.** Whether it owns the two hidden inputs (recommended: yes — that is the
part that must not be re-derived) or only the visible buttons.

### Also in this area, but not one of the seven areas you named

Two modal-chrome constructs repeat enough to matter and belong with the form
work, so record them here rather than defer them:

- `g034` `overflow-y-auto p-3 sm:p-5 flex-1` — 3×/3 files
  (`AgencyInquiryModal.tsx:38`, `AgencyLeaderboardModal.tsx:40`,
  `FromDevelopersModal.tsx:38`), plus `n020`/`n021`
  (`DropPinFilterModal.tsx:77`, `MarkFixedModal.tsx:85`, `bg-stone-100/60` and
  `bg-stone-100/70` variants) and `ReportDetailsModal.tsx:97`,
  `filter/FilterDrawerModal.tsx:99` → **`ModalBody`** (padding + tint variants).
- `n022` `px-5 py-3 bg-stone-50 border-t border-stone-200 flex items-center
  justify-between gap-2 shrink-0` — `ReportDetailsModal.tsx:204`,
  `filter/FilterDrawerModal.tsx:306`, `AgencyContactModal.tsx:72` (`py-3.5`) →
  **`ModalFooter`**. `ModalShell.tsx` owns the panel; it owns neither of these,
  so every modal rewrites them.

**Screenshot coverage — forms: none.** `tests/modals.spec.ts` has no
`UploadModal` test and no `PhotoUploadSection` test. `MarkFixedModal` *is*
captured (`mark-fixed-modal.png`), but only in its empty default state: no photo,
no pinned fix, no likelihood banner, no error line — i.e. every candidate above
is invisible to the baseline. `LocationPermissionModal` is `test.fixme`
(`tests/modals.spec.ts:179`, documented as unreachable through the UI).

---

## 2. Cards & report surfaces — the shell nobody named

This is where the audit's ranking misleads most: the three most valuable
extractions in this area are all **invisible to the top of the table**, because
each call site appends a different padding/flex tail.

### 2.1 `SurfaceCard` — **real component, highest value in this pass**

**Occurrences** (one string, nine call sites, seven singleton groups)

| site | variant tail |
|---|---|
| `FilterBar.tsx:239` (`g593`) | `section`, `p-3.5 sm:p-4 space-y-3 transition-all` |
| `ReportCard.tsx:196` | via `cn(...)`, `flex flex-col justify-between` |
| `PermalinkReportView.tsx:149` (`g155`) | `overflow-hidden` only |
| `BlameDashboard.tsx:29` (`g591`) | `p-4 sm:p-6` |
| `BlameDashboard.tsx:82` (`g589`, `n023`) | `divide-y divide-stone-200/80` |
| `BlameDashboard.tsx:191` (`g592`) | `p-4 sm:p-5 flex flex-col justify-between transition-all` |
| `ActivityHub.tsx:225` (`g590`) | `divide-y divide-stone-200/80` |
| `ExploreMapView.tsx:202` (`g344`, `n023`) | `relative` |
| `EmptyStateCard.tsx:26` | `${paddingClass} text-center ${spaceClass}` |

**Proposed props**

```ts
interface SurfaceCardProps extends React.HTMLAttributes<HTMLElement> {
  as?: 'section' | 'article' | 'div';   // default 'div'
  padding?: 'none' | 'sm' | 'md';       // — | p-3.5 sm:p-4 | p-4 sm:p-5
  divided?: boolean;                    // divide-y divide-stone-200/80
  className?: string;                   // the one-off tail
}
```

**Intentional vs accidental.** Real, unambiguously. The mobile-first half of the
string — `rounded-none … border-y` below `sm`, `sm:rounded-xl … sm:border` above
it — is a single design decision (edge-to-edge on a phone, a card on a tablet)
retyped nine times. `EmptyStateCard.tsx:26` and `ReportCard.tsx:196` already
accept a `className`/`paddingClass` escape hatch, which is the shape this
component wants; they just don't share the base.

**Accidental overlap in this group.** `n023` pairs `ExploreMapView.tsx:202` with
`BlameDashboard.tsx:82` at similarity 0.9 — and they *are* the same component
(one map panel, one table panel), so the near-match is a true positive, not
noise. The only genuinely different member is `BlameDashboard.tsx:161`
(`bg-yellow-50 … border-0`), a warning card, which belongs to §3.1.

**Unsure.** Whether `ReportCard` should consume it. `ReportCard` is the only
call site that also needs `justify-between` and a `customFooter`, so it may be
the one place where composing `SurfaceCard` adds noise instead of removing it —
worth measuring before converting.

### 2.2 `ReportMetaLine` — **real component**

The report identity row: an id, then `·`-separated facts, in one 12 px muted
line. Four call sites, all identical in anatomy.

**Occurrences**

- `ReportCard.tsx:204-229` (header: id · distance · severity) and `:276-284`
  (subtitle: Posted date · category)
- `ReportDetailsModal.tsx:109-124` (copy-id row + subtitle)
- `PermalinkReportView.tsx:182-188` (subtitle)
- `report-detail/ReportMediaViewer.tsx:94-103` (contributor · timestamp)
- groups: `g053` `div flex items-center gap-1.5 flex-wrap min-w-0 text-xs
  text-stone-500` (2/2) + `n009` (`g190` `ReportCard.tsx:276` `+mt-1.5`, `g200`
  `ReportDetailsModal.tsx:109` without `min-w-0`); `g008` `span text-stone-300`
  (5/3 — the `·` separator); `g013` `span font-semibold text-stone-700` (4/4);
  `g030` `span font-medium` (3/3); `g016` `span tabular-nums` (4/4); `g088`
  `span tabular-nums font-semibold` (2/2); `g069` `span font-bold text-stone-700`
  (2/2)

**Proposed props**

```ts
interface ReportMetaLineProps {
  items: Array<{ content: React.ReactNode; tone?: 'muted' | 'strong' | 'numeric'; wide?: boolean }>;
  className?: string;
}
// renders <span aria-hidden="true" className="text-stone-300">·</span> between items
```

**Intentional vs accidental.** Real: the separator span is written out five
times with `aria-hidden="true"`, which is the tell — someone thought about
screen-reader behaviour at each site, independently. `n009`'s two variants
(`mt-1.5`, missing `min-w-0`) are layout accidents, not tones.

**Accidental overlap:** `g054` `flex items-center gap-1.5 flex-wrap pt-0.5`
(`FilterBar.tsx:414` chip row, `ReportCard.tsx:205` meta row) and `n010`
(`ReportDetailsModal.tsx:163`, `+flex-wrap` on a button cluster) live in the
same near-neighbourhood but are unrelated rows — do not fold them in.

### 2.3 `PhotoUnavailable` — **real component** (small, byte-identical)

**Occurrences**

- `ReportCard.tsx:334-337` and `report-detail/ReportMediaViewer.tsx:55-58` —
  `g051` `div flex flex-col items-center justify-center text-stone-400 text-xs
  gap-1.5` (2/2) + `g127` `Camera w-7 h-7` (2/2): same icon size, same copy
  ("Photo unavailable").

**Proposed props:** `{ label?: string }`, defaulting to the current copy.

**Intentional vs accidental.** Real and complete: two files, four classes, zero
drift. Small enough that extraction is arguably below the threshold — but it is
also the only place in the feed and the viewer where a broken, 451-purged image
resolves, so one implementation means the fallback copy can only be wrong once.
Pair it with `g133` `img w-full h-full object-cover` (`ReportCard.tsx:310`,
`ReportMediaViewer.tsx:43`) only if the media frame itself is extracted; the two
images differ in `loading`, `referrerPolicy` and `onError` behaviour, so a shared
`<img>` would carry too many slots to pay for itself.

**Runner-up (not in the top 3):** the BlameDashboard KPI tile is a four-way tone
ladder (`BlameDashboard.tsx:41-77`) containing `g102` `text-xl sm:text-2xl
font-black text-stone-950 tabular-nums flex items-center gap-1` (2/1). It is a
real `KpiTile` (`label`, `value`, `tone`, `icon`, `note`), but four tiles in one
file is below the "second real caller" bar — it becomes one the moment a second
dashboard exists.

**Screenshot coverage — cards: none.** No test renders `ReportCard`,
`ActivityHub`, `PermalinkReportView`, `BlameDashboard`, `EmptyStateCard` or the
feed behind the Explore shell; every screenshot in `tests/modals.spec.ts` is
scoped to `[role="dialog"]` (`tests/modals.spec.ts:17`), so a card is only ever
captured as the background of nothing. The mobile half of `SurfaceCard`
(`rounded-none`, `border-y`) is invisible twice over: the only viewport in
`playwright.config.ts:41` is 1280 × 1200, so no baseline exercises the mobile
branch at all.

---

## 3. Banners & status cards — one tone ladder, four copies

`components/ModalPrimitives.tsx:110` already ships `AlertBanner` (neutral tone,
`role="alert"`), so the neutral case is covered. Everything with a *colour* is
not.

### 3.1 `ToneStatusCard` — **real component, second-highest value**

**Occurrences** (three-way positive/warning/danger ladder, written four times)

- `fix/FixLikelihoodBanner.tsx:16-37` — the most complete copy: an object map of
  `container` / `badge` / `icon` classes per level, then
  `p-3 rounded-xl border text-xs space-y-1.5 transition-colors ${tone.container}`
  at `:37`
- `MarkFixedModal.tsx:203-209` — `p-3 rounded-xl border text-xs space-y-1` with an
  inline ternary: `bg-positive-50 border-positive-300 text-positive-900` /
  `bg-danger-50 border-danger-200 text-danger-900` /
  `bg-yellow-50 border-yellow-300 text-yellow-950`
- `upload/LocationSummaryCard.tsx:47-49` — `rounded-xl border p-3 shadow-2xs` +
  `border-stone-200 bg-stone-100` / `border-danger bg-danger-50/50`
- `UploadModal.tsx:153-157` — `rounded-xl p-3 space-y-1.5 shadow-2xs border` +
  `bg-danger-50/50 border-danger` / `bg-stone-100 border-stone-200`
- `upload/DuplicateMatchBanner.tsx:26` — the yellow variant with a heavier frame:
  `bg-yellow-50/90 border-2 border-yellow-400 rounded-xl p-3 sm:p-3.5 space-y-2.5`

**Proposed props**

```ts
type Tone = 'neutral' | 'positive' | 'warning' | 'danger';
interface ToneStatusCardProps {
  tone: Tone;
  title?: React.ReactNode;          // renders the bold first line
  children?: React.ReactNode;       // the helper copy
  icon?: LucideIcon;
  emphasis?: 'quiet' | 'strong';    // border / border-2 + /90 fill
  className?: string;
}
```

**Intentional vs accidental.** Real: four sites build the same
`fill + border + text` triple per tone and each invents its own shade step
(`positive-50/300/900`, `positive-50/200/800`, `danger-50/200/900`,
`danger-50/ danger`). `components/filter/FilterChip.tsx:15-19` already owns a
three-tone map (`yellow` / `positive` / `danger`) for the chip surface — the tone
*vocabulary* exists; the card surfaces just don't use it. If this lands, extract
the tone→class map once (a `Tone` type plus one map) so `FilterChip`,
`FixedStatusPill` and this card cannot drift apart.

**Accidental overlap:** the `space-y-1` in `MarkFixedModal.tsx:203` vs
`space-y-1.5` elsewhere is not a meaning difference — it is one card with one
helpline vs. one with two. Do not make it a prop.

**Unsure.** Whether `emphasis="strong"` is a real second variant or just the
duplicate-match banner's one-off (`border-2`). I would start with `quiet` only
and let that banner keep its frame in `className`.

### 3.2 `FailureNotice` (`AlertBanner` + `FailureReferenceLine`) — **real component**

**Occurrences** (the same two-component stack, three times, with three different
spacings)

- `UploadModal.tsx:424-429` — `<div className="space-y-1.5">` + `AlertBanner` +
  `FailureReferenceLine className="px-1"`
- `MarkFixedModal.tsx:278-283` — the same stack, same classes, `px-1`
- `SubmissionGate.tsx:48-55` — same wrapper, `AlertBanner compact` + a retry link
- groups: `g077` `FailureReferenceLine px-1` (2/2), `g076` `px-0.5` (2/2, the
  under-preview case), `g001` `space-y-1.5` (13/10, covered as `Stack`)

**Proposed props**

```ts
interface FailureNoticeProps {
  message: string;            // user-facing cause copy
  facts: FailureManifest;     // the allow-listed manifest, already in state
  compact?: boolean;
  children?: React.ReactNode; // e.g. SubmissionGate's "Retry verification"
}
```

**Intentional vs accidental.** Real, and it is a contract rather than a style:
`AGENTS.md` §6 requires the reference line to sit *under* the failing surface —
never inside or over the photo preview — and `lib/failureManifest.ts` is its only
serializer. Three sites already honour that by hand; the per-site `px-0.5` /
`px-1` is the drift that proves nobody owns the composition. Extracting it makes
"one line, under the surface" structural instead of a review note.

**Unsure.** Whether `SubmissionGate.tsx:48-55` belongs. It renders `AlertBanner`
+ a `Button`, not a `FailureReferenceLine` (a verification failure has no
manifest), so it is the same shape with a different second child — a `children`
slot covers both, a `facts` prop does not.

### 3.3 `DismissButton` (generalise `ModalCloseButton`) — **partly real**

**Occurrences** (one affordance, six implementations, four combinations)

| site | classes |
|---|---|
| `ModalPrimitives.tsx:13-30` | `subtle` / `icon-sm` / `pill` / `X w-4 h-4` |
| `upload/DuplicateMatchBanner.tsx:32-43` | `subtle` / `icon-xs` / `pill` / `X w-3.5 h-3.5` |
| `InstallAppBanner.tsx:105-115` | `ghost` / `icon-xs` / `pill` / `X w-4 h-4`, `absolute top-2.5 right-2.5` |
| `ExploreMapView.tsx:230-239` | `ghost` / `icon-xs` / `square` / `w-6 h-6` |
| `FilterBar.tsx:349-358` | `ghost` / `icon-xs` / `square` / `w-8 h-8` |
| `FilterBar.tsx:398-407` | `ghost` / `icon-xs` / `square` / `w-6 h-6` |
| groups | `g021` `X w-4 h-4` (4/3), `g020` `X w-3.5 h-3.5` (4/3), `g128` `w-8 h-8` (2/1) |

**Proposed props:** `ModalCloseButton` already takes `ariaLabel` + `className`
(`ModalPrimitives.tsx:7-11`). The change is to export it as `IconDismissButton`
with `size?: 'sm' | 'md'` and use it at the five non-modal sites.

**Intentional vs accidental.** **Partly real.** The four modal/banner dismissals
agree on `pill` and differ only in icon size (4 vs 3.5), which is drift. The two
`FilterBar` clear buttons use `square` on purpose — they clear a *value*, not a
surface — so they are a different affordance and should not be forced into the
same component. `ExploreMapView.tsx:230` closes a pin preview, which is closer to
"dismiss a surface" than to "clear a value": that is the arguable one.

**Unsure.** Whether the `-mr-1 -mt-1` optical offsets (`ExploreMapView.tsx:236`)
belong in the component. They are per-parent negative margins, so `className` is
the honest place — same precedent as `Button`.

**Screenshot coverage — banners: none, and structurally so.** No test renders
`InstallAppBanner`, `FixLikelihoodBanner` or `DuplicateMatchBanner`; they appear
inside `UploadModal` / `MarkFixedModal` only in states the baselines never reach
(no photo, no geo inference, no duplicates). `AlertBanner` and the
failed-submission stack appear only when a submission fails, which no baseline
captures — every modal screenshot is of a *successful default* state, so the
error path of every form is unphotographed.

---

## 4. Filter bar & filter drawer

Two of this area's loudest strings are **already excluded** by `PROPOSALS.md`
("Not proposed → Button override strings"), and that exclusion still holds:
`g012` `flex-1 min-h-[40px] px-2.5 filter-control-text gap-1 whitespace-nowrap`
(4×/1 file, `filter/FilterDrawerModal.tsx:151`, `:162`, `:176`, `:190`), `n011`
(`:137`, `+gap-1`), `g072` `h-11 px-3.5 filter-control-text shrink-0
whitespace-nowrap` (`FilterBar.tsx:297`, `:323`) and `n012` (`FilterBar.tsx:310`,
`+text-red-700`). These are `Button` `className` overrides; the fix is a
`ButtonSize`, not a component — see §6.1 for how far that argument reaches.

What is left in this area is three real wrappers.

### 4.1 `IconSelect` — **real component**

A `<select>` with a leading icon, a trailing `ChevronDown`, and
`appearance-none … truncate` so the native control disappears. Two call sites,
four absolutely positioned children each, all at identical offsets.

**Occurrences**

- `FilterBar.tsx:243-289` — `relative flex-1 min-w-0` (`g082` 2/1) wrapping
  three possible leading icons at `absolute left-3.5 top-1/2 -translate-y-1/2`
  (`:247`, `:252`, `:257`), the select (`:265`), and
  `ChevronDown absolute right-3 top-1/2 -translate-y-1/2` (`:288`)
- `ActivityHub.tsx:149-188` — the same, with four leading icons (`:153`, `:158`,
  `:163`, `:168`) and a `w-full sm:w-56` wrapper
- groups: `g119` `ChevronDown w-4 h-4 text-stone-500 absolute right-3 top-1/2
  -translate-y-1/2 pointer-events-none` (2/2), `g123` `Bookmark w-4 h-4
  text-yellow-600 fill-yellow-400 absolute left-3.5 top-1/2 -translate-y-1/2
  pointer-events-none` (2/2), `g598`

**Proposed props**

```ts
interface IconSelectProps extends Omit<React.SelectHTMLAttributes<HTMLSelectElement>, 'size'> {
  icon: LucideIcon;                 // rendered aria-hidden at left-3.5
  iconClassName?: string;           // 'text-yellow-600' | 'text-stone-500'
  wrapperClassName?: string;        // 'relative flex-1 min-w-0' | 'relative w-full sm:w-56'
}
```

**Intentional vs accidental.** Real: the `pointer-events-none` on all three
positioned children, the icon tone switching per selected value, and the
`appearance-none` are four decisions repeated at two sites. The *icons* differ
per value (`Navigation` / `Bookmark` / `Compass` vs `UserCheck` / `Bookmark` /
`Eye` / `ClipboardList`), so the icon must be a prop, not a variant map.

**Unsure.** Whether the tone belongs to the caller or the component. Both sites
use `text-yellow-600` for an "active" state and `text-stone-500` for the default,
which is a tone, not a per-icon choice — `tone?: 'default' | 'accent'` would be
honest.

### 4.2 `SegmentWell` — **real component**

The `neu-well` tray that groups segment buttons.

**Occurrences**

- `filter/FilterDrawerModal.tsx:103` — `flex items-center gap-1.5 p-1.5 neu-well
  rounded-xl`
- `filter/FilterDrawerModal.tsx:144` — same + `overflow-x-auto`
- `n016` `filter/FilterDrawerModal.tsx:150` (`g195`, `+rounded-xl`) and
  `report-detail/ReportMediaViewer.tsx:66` (`g193`, no `rounded-xl`,
  `overflow-x-auto`)
- `n015` (`g191`/`g192`) is the adjacent *checklist* row (`flex items-center
  gap-1.5 font-bold min-w-0`, `FilterBar.tsx:379`) — not this component.

**Proposed props:** `{ children: React.ReactNode; scroll?: boolean; className?: string }`

**Intentional vs accidental.** Real but shallow: three call sites, one of which
(`ReportMediaViewer.tsx:66`) forgets `rounded-xl`, which is why the media tab
well inside a rounded card renders with square corners today. That is the kind
of drift a wrapper prevents, and it is the whole justification for a
three-class component.

### 4.3 `FilterSection` — **real, small**

**Occurrences:** `g086` `div space-y-2.5 pt-1 border-t border-stone-200` 2×/2
files — `filter/FilterDrawerLocationSection.tsx:34` and
`filter/FilterDrawerModal.tsx:266`. Also `n017`
(`UploadModal.tsx:313-314`, `+flex-wrap min-w-0`) which is a card header, not a
section.

**Proposed props:** `{ children: React.ReactNode; className?: string }`.

**Intentional vs accidental.** Real — the drawer's rule-and-gap pattern for
"a new group of filters", used once directly and once as the root of the
extracted location section (which is already its own component, so it cannot
benefit from the extraction until the wrapper exists). Borderline: two sites is
the minimum that justifies a component, and the `pt-1` is the sibling spacing
`PROPOSALS.md` §4 already wrestled with for `ModalActions`. Recommend deferring
until §1.1's `FieldLabel` lands, since most of the section body is labels.

**Screenshot coverage — filter bar: one state only.** `FilterBar` (the omnibar,
its proximity banner and its chip row) has no baseline at all.
`filter-drawer-modal.png` captures `FilterDrawerModal` once, in its initial
state: default status/sort/date, no active geo filter, so
`FilterDrawerLocationSection` is below the fold of an element-scoped screenshot
and the custom-date branch (`:226-249`) never renders. Every candidate in this
area is unphotographed in the state that matters.

---

## 5. Map UI — one readout card, two implementations

This area's groups are mostly *leaf* utilities that look like duplication and are
not: `g134` `div w-full h-full z-0` (2/2, `LocationMapPicker.tsx:472`,
`ReportPinMap.tsx:118`) is the Leaflet mount point — it is written twice because
two components mount a map, and it must stay a bare div that the map owns.
`n023` (`ExploreMapView.tsx:202` / `BlameDashboard.tsx:82`) belongs to §2.1, not
here. What remains is three container-level constructs.

### 5.1 `LocationReadoutCard` — **real component, the clearest map finding**

**Occurrences** — the same card, in two files, already diverging:

- `LocationMapPicker.tsx:549-598` — `p-3 bg-stone-100 border border-stone-200
  rounded-xl space-y-1.5 transition-all shadow-2xs` (`g296`, `n008`), then
  `flex items-start justify-between gap-2` (`g027` 3/3) →
  `div min-w-0 flex-1` (`g032` 3/3) → kicker `text-[10px] font-bold uppercase
  tracking-wider text-stone-500` (`:552`) → bold primary line with a danger tone
  (`:566-569`) → `text-[11px] font-semibold text-amber-700` sub-note (`n024`,
  `:576`) → `div shrink-0 text-right` for the coordinates (`:589`)
- `upload/LocationSummaryCard.tsx:46-88` — `rounded-xl border p-3 shadow-2xs` +
  tone (`:47`), `flex items-start justify-between gap-2` (`:51`), `min-w-0
  flex-1` (`:52`), the same kicker (`:53`, `g089` 2/2), the same bold primary
  line with a danger tone (`:57-61`), a `text-[11px]` second line (`:68`), a
  `Change` link (`:78-85`)
- cross-reference: `g096` `span text-stone-400 font-normal` (2/2 — the
  "Detecting address…" placeholder, `LocationMapPicker.tsx:571`,
  `MarkFixedModal.tsx:244`)

**Proposed props**

```ts
interface LocationReadoutCardProps {
  kicker?: string;                  // 'Location' | 'Detected Address'
  primary: React.ReactNode;
  secondary?: React.ReactNode;
  detail?: React.ReactNode;         // provenance · accuracy · coords, or DMS
  tone?: 'neutral' | 'danger';
  isResolving?: boolean;            // 'Finding the address…' / 'Detecting address...'
  action?: React.ReactNode;         // 'Change' | 'Reset Pin'
  aside?: React.ReactNode;          // the right-aligned Coordinates block
}
```

**Intentional vs accidental.** Real. `LocationSummaryCard.tsx` is already the
extracted, documented version of this card (its doc comment explains why it
mounts no map); `LocationMapPicker.tsx:549` is the older inline copy that was
never folded in — which is why the two now spell the resolving placeholder
differently (`'Finding the address…'` with a precomposed ellipsis at
`LocationSummaryCard.tsx:63` vs `'Detecting address...'` with three periods at
`LocationMapPicker.tsx:571`). One card, two copies, already user-visibly
inconsistent. This is the strongest "the component exists but not everyone uses
it" case in the audit.

**Accidental overlap:** `g032` `min-w-0 flex-1` (3/3, third site
`upload/UploadSuccessView.tsx:32`) and `g027` (third site
`PermalinkReportView.tsx:152`) are 2-token layout utilities that happen to
co-occur; they are not evidence for the card, and extracting them as `Row` /
`Column` primitives would be over-abstraction. The card is the real unit.

**Unsure.** Whether the `aside` slot is worth having (`LocationMapPicker` shows
DMS coordinates right-aligned; `LocationSummaryCard` puts the pair inside
`detail` as one `·`-joined string). I would ship `detail` + `aside` and let the
second caller pass nothing.

### 5.2 `MapOverlayPanel` — **partly real**

The in-map chrome: a translucent panel with its own z-index, blur and corner
radius, floating above the tile layer.

**Occurrences**

- `ExploreMapView.tsx:209` — `absolute … z-[500] bg-stone-50/95 backdrop-blur-sm
  border border-stone-200 rounded-xl p-3 shadow-xl`
- `LocationMapPicker.tsx:536-545` — `absolute bottom-2 left-2 right-2 z-10` +
  `bg-stone-950/85 backdrop-blur-xs text-stone-50 text-[10px] font-medium px-2.5
  py-1 rounded-lg flex items-center justify-between shadow-sm`
- `ReportPinMap.tsx:127` (`g137`) — `absolute bottom-2.5 right-2.5 z-[400] px-2
  py-1 bg-stone-50/90 text-stone-700 rounded-lg text-[10px] font-bold
  backdrop-blur-xs flex items-center gap-1 border border-stone-200 shadow-2xs`

**Proposed props:** `{ children; position: 'top' | 'bottom-left' | 'bottom-right'; tone?: 'light' | 'dark' }`

**Intentional vs accidental.** **Partly real.** All three are "floating map
chrome", but they are three different *roles* (a report preview, an instruction
hint, an attribution link) at three opacities (`/85`, `/90`, `/95`) and three
z-indexes (`z-10`, `z-[400]`, `z-[500]`) chosen per surface. The shared part is
real (translucent fill + blur + rounded corners + shadow); the role-specific part
is the content. A panel that owns the *chrome* and takes content as children is
honest; anything that also owns the content is not.

**Unsure.** The z-index values are load-bearing (above Leaflet's panes, below
`ModalShell`). Per `AGENTS.md` §0 they should come from `lib/constants.ts`, and
these three sites are the only place they appear — worth folding into the same
change rather than inventing a prop.

### 5.3 `MapFrame` — **partly real, and probably not yet**

**Occurrences**

- `LocationMapPicker.tsx:462-471` — `relative w-full aspect-square rounded-xl
  overflow-hidden border bg-stone-100 shadow-2xs transition-colors` + a tone ring
  ladder (`border-danger ring-1 ring-danger/40`, `border-yellow-400 ring-1
  ring-yellow-400/50`, `border-stone-200`)
- `ReportPinMap.tsx:116` (`g586`) — `w-full aspect-square rounded-xl
  overflow-hidden border border-stone-200 relative shadow-2xs bg-stone-100`
- `ExploreMapView.tsx:202` (covered by `SurfaceCard`, §2.1)
- mount divs: `g134` (above)

**Proposed props:** `{ aspect: 'square' | 'fill'; ring?: 'none' | 'warning' | 'danger'; children }`

**Intentional vs accidental.** **Partly real.** `ReportPinMap.tsx:116` and
`LocationMapPicker.tsx:462` are the same frame — same aspect ratio, radius and
shadow — and one grows a validation ring. That is a real component. But it
overlaps `SurfaceCard` (§2.1) on everything except `aspect-square` and the ring,
and `ExploreMapView` deliberately does not use an aspect ratio
(`h-[64vh] min-h-[420px] max-h-[680px]`, `:204`). Recommendation: extract the ring
ladder with the tone map from §3.1 first, and revisit `MapFrame` only if a fourth
map surface appears.

**Screenshot coverage — map UI: none.** No baseline contains a live map:
`ExploreMapView`, `ReportPinMap` and `LocationMapPicker` are never screenshotted,
and the one modal that contains a map masks it (`tests/modals.spec.ts:109-111`
masks `.leaflet-container`, so the drop-pin baseline covers chrome and footer
only). Every candidate above is unphotographed, which is the strongest argument
for touching this area last.

---

## 6. Buttons — three shapes, and none of them wants a new component

`PROPOSALS.md` excluded four `Button` override strings, arguing the fix is a
`ButtonSize`/`ButtonVariant` rather than a component. That reasoning holds for
most of this area, and the audit shows exactly which two sizes are missing.

### 6.1 `ButtonSize` `row` (a menu/action row) — **real, but a size, not a component**

**Occurrences**

- `g023` `w-full justify-start gap-2.5 px-3 py-2 text-xs font-semibold
  text-stone-800 rounded-lg` — 4×/1 file, `Header.tsx:114`, `:130`, `:146`,
  `:162`
- `n005` `Header.tsx:178` (`g602`, `+text-left`) — the fifth menu item, which
  needs `text-left` only because its label wraps to two lines
- `g031` `buttonVariants({ … className: 'min-h-[42px] px-3.5 py-2.5
  justify-start text-left gap-2.5' })` — 3×/1 file, `AgencyContactActions.tsx:180`,
  `:196`, `:215` (the email / SMS / portal action rows)
- `g041` `span text-xs font-bold text-stone-950 truncate` (3/1) is the label that
  goes with it; `n007` (`map/AddressSearchBar.tsx:142`, `+block`) is the same
  label in a different row

**Why a size and not a component.** `Button.tsx:47` already ships
`tile: 'min-h-[40px] p-2 text-xs font-semibold flex-col items-start
justify-center text-left'` — the *column* form of exactly this row. Adding
`row: 'min-h-[40px] px-3 py-2 text-xs font-semibold justify-start text-left
gap-2.5'` covers both groups across seven call sites and deletes two
`className` strings that each carry three overrides. `size="sm"` stays for
anything genuinely smaller.

**Intentional vs accidental.** Real, and the clearest "the variant exists, the
size does not" case: menu rows and agency action rows are the same control
(a navigational row with a leading icon), which is why both hand-write
`justify-start` and `gap-2.5` on top of a centred size. `gap-2.5` sits between
`sm`'s `gap-1.5` and `md`'s `gap-1.5` — the drift is small but visible.

**Unsure.** Whether `text-stone-800` belongs in the size. `Header` sets it on the
button; `AgencyContactActions` puts the tone on a child `<span>` — so tone
belongs to the call site, as `Button` already does elsewhere.

### 6.2 `ActionRow` (equal-width button pair) — **real, and it extends §4 of the first pass**

**Occurrences** (`flex-1` on both halves of a two-button row, six files)

- `DeleteFilterPresetModal.tsx:68` / `:77` — `flex-1 text-stone-800
  whitespace-nowrap` / `flex-1 whitespace-nowrap` (`g028`, `g029`, 3/3 each with
  the two below)
- `NearMeConsentModal.tsx:53` / `:61` — same pair
- `RemoveBookmarkModal.tsx:54` / `:62` — same pair
- `BeenHereModal.tsx:149` / `:178` — `flex-1 text-stone-800` (`g065` 2/1)
- `ExploreEmptyState.tsx:82` / `:91` — `flex-1 text-xs whitespace-nowrap`
  (`g066` 2/1), plus `g104` `text-xs mt-1` (2/1)
- `PermalinkReportView.tsx:267` / `:281` — `flex-1 px-3.5 text-xs text-stone-800`
  (`g064` 2/1)

**Proposed props** (on `ModalActions` from `PROPOSALS.md` §4, or standalone):

```ts
interface ActionRowProps {
  children: React.ReactNode;
  grow?: boolean;        // flex-1 on each child
  className?: string;
}
```

**Intentional vs accidental.** Real: "two equal buttons" is a layout decision
that appears in three modals, one empty state, one permalink and one banner
footer. `PROPOSALS.md` §4 already noticed the same three modals from the *footer
spacing* side — this is the same construct from the *child width* side, which is
the argument for putting `grow` on `ModalActions` rather than starting a second
component. `n001` (`ActivityHub.tsx:269`, `+justify-center`) is the accidental
member: a centred chip row, not an action pair.

**Unsure.** Whether cloning children to add `flex-1` is acceptable here. `Button`
already accepts `fullWidth` (`Button.tsx:38`), so the alternative is `fullWidth`
plus a `flex-1` wrapper `div` — more markup, no magic.

### 6.3 `StatusPill` / `Badge` — **real, and `FixedStatusPill` is already half of it**

**Occurrences** (small tone-coloured read-only label)

- `components/FixedStatusPill.tsx:8-12` — already extracted: tone →
  `bg-stone-100` / `bg-stone-50`, `px-2 py-0.5 rounded-full … text-positive-600
  font-bold text-xs`
- `fix/FixLikelihoodBanner.tsx:47-52` — `px-2 py-0.5 rounded-md text-[11px]
  font-black shrink-0 tabular-nums` + a per-level fill
- `LocationMapPicker.tsx:432-435` — `text-[11px] font-black text-white bg-danger
  px-2 py-0.5 rounded-md flex items-center gap-1` + icon
- `LocationMapPicker.tsx:437-439` — `text-[11px] font-bold text-yellow-900
  bg-yellow-100 border border-yellow-300 px-2 py-0.5 rounded-md`
- `LocationMapPicker.tsx:441-444` — `text-[11px] font-black text-white
  bg-positive px-2 py-0.5 rounded-md flex items-center gap-1` + icon
- `UploadModal.tsx:319-323` — `inline-flex items-center gap-1 px-2 py-0.5
  rounded-md text-[10px] font-bold bg-yellow-100 text-yellow-900 border
  border-yellow-300`
- `FilterBar.tsx:330-332` — `min-w-[20px] h-5 px-1 rounded-full bg-stone-950
  text-stone-50 font-black filter-control-text flex items-center justify-center
  tabular-nums` (active-filter count)
- `BlameDashboard.tsx:114-116` — `font-black bg-danger text-white px-2 py-0.5
  rounded-md text-[11px]` (the `#1` rank badge)

**Proposed props**

```ts
interface StatusPillProps {
  tone?: 'neutral' | 'positive' | 'warning' | 'danger' | 'inverted';
  shape?: 'rounded' | 'pill';
  icon?: LucideIcon;
  children: React.ReactNode;
}
```

**Intentional vs accidental.** Real: seven sites, one role (read-only tonal
label), four radii (`rounded-md` / `rounded-full` / `rounded-lg` / none) and
three sizes (`text-[10px]`, `text-[11px]`, `text-xs`). `FixedStatusPill` proves
the shape was worth naming once; the remaining seven are the same shape under
different names. `FilterChip` (`filter/FilterChip.tsx:15-19`) is the
*interactive* sibling and must stay separate — it owns a remove button.

**Unsure.** Whether to extend `FixedStatusPill` or supersede it. Superseding
touches its four call sites (`ReportCard.tsx:265`, `ReportDetailsModal.tsx:114`,
`PermalinkReportView.tsx:178`, `ExploreMapView.tsx:228`); extending means a new
name for the same thing. I would add `StatusPill` and leave `FixedStatusPill` as a
three-line wrapper over it, so no call site moves in the same change.

**Runner-up:** `g047` `Check w-3.5 h-3.5 text-positive-600 shrink-0` (3/3 —
`PermalinkReportView.tsx:270`, `ReportCard.tsx:381`,
`upload/DuplicateMatchBanner.tsx:61`) is an icon-size group, excluded by
`PROPOSALS.md`, *except* that all three are the same "confirmed" glyph inside a
`Button`. `InstallAppBanner.tsx:82-87` already passes `Download`/`ArrowRight`
through `leftIcon`/`rightIcon`, so a `leftIcon` tone convention would absorb
them without a new component.

**Screenshot coverage — buttons: indirect only.** The 12 modal baselines render
`Button` in `default`, `danger` and `segment` (the filter drawer), so those three
variants have pixel coverage *inside a dialog*. Nothing covers: the header menu
row (§6.1's exact case — every test opens the menu and then screenshots only the
dialog, `tests/modals.spec.ts:26-28`), the equal-width pair on a narrow viewport
(§6.2, needs the mobile branch no test uses), or any pill (§6.3 —
`FixedStatusPill` appears in feed cards, which are never captured).

---

## 7. Text styles — three roles, twenty strings

The audit's `span`/`p`/`strong` groups in this area (15 span groups, 9 `p`
groups, 3 `strong` groups) mostly encode one of three roles: a **kicker**, a
**hint**, and a **body paragraph**. Everything else is emphasis inside a sentence
(`g070` `strong font-bold text-stone-950`, `g099` `strong text-stone-900
font-semibold`, `g100` `strong text-stone-950 font-bold tabular-nums`) — those
are accidental and stay inline.

### 7.1 `Eyebrow` (uppercase micro-label) — **real, and someone already extracted it once**

**Occurrences**

- `SubmissionGate.tsx:15-16` — a local `STEP_LABEL_CLASS` constant:
  `text-[10px] font-bold uppercase tracking-wider text-stone-500 flex
  items-center gap-1.5`
- `UploadModal.tsx:160`, `:252` — the same string inlined (`g038` 3/2 with the
  constant above), and again at `:315` without the flex (`g089` 2/2)
- `upload/LocationSummaryCard.tsx:53` — the same string, no flex (`g089`)
- `LocationMapPicker.tsx:552` (with `flex items-center gap-1.5 flex-wrap`) and
  `:590` (bare) — inlined twice more
- contrast group: `BlameDashboard.tsx:42`, `:50`, `:59`, `:68` use
  `text-[11px] font-semibold text-stone-500 mb-0.5` for the same "small label
  above a value" role at a different weight

**Proposed props**

```ts
interface EyebrowProps extends React.HTMLAttributes<HTMLSpanElement> {
  as?: 'span' | 'div';
  icon?: LucideIcon;      // renders at w-3 h-3
  inline?: boolean;       // no flex wrapper
}
```

**Intentional vs accidental.** Real, and the strongest single argument in this
area: `SubmissionGate.tsx` already decided this string was worth a named
constant, and four other files inlined it anyway. Extracting `Eyebrow` deletes the
constant and the five inline copies, and gives the `BlameDashboard` variant a
place to land (`weight="semibold" size="11"`) instead of looking like a sixth
style.

**Unsure.** Whether the kicker should be `<span>` or `<p>`. Both sites use
`<span>` inside a flex header, and `LocationMapPicker.tsx:552` mixes it with a
`·`-separated suffix on the same line — so `as` matters.

### 7.2 `HintText` (fine print under a control) — **real**

**Occurrences**

- `g039` `p text-[11px] text-stone-500 leading-relaxed` — 3×/2 files:
  `ActivityHub.tsx:142`, `SubmissionGate.tsx:56`, `:78`
- `g092` `span text-[11px] text-stone-500` — 2×/2 files:
  `ReportDetailsModal.tsx:205`, `filter/FilterDrawerLocationSection.tsx:41`
- `n019` `text-[11px] font-semibold text-danger leading-snug` —
  `MarkFixedModal.tsx:265` (`+mt-1`), `UploadModal.tsx:232` (`g285`/`g383`)
- `n024` `text-[11px] font-semibold text-amber-700 leading-snug` —
  `LocationMapPicker.tsx:576` (`+mt-0.5`)
- `g090` `p text-[11px] opacity-90 leading-snug` — 2×/2 files:
  `MarkFixedModal.tsx:223`, `TurnstileWidget.tsx:178`

**Proposed props**

```ts
interface HintTextProps {
  tone?: 'muted' | 'warning' | 'danger';
  weight?: 'normal' | 'semibold';
  as?: 'p' | 'span';
  className?: string;   // the mt-0.5 / mt-1 that five sites each decide alone
  children: React.ReactNode;
}
```

**Intentional vs accidental.** Real for the tone ladder (`muted` under a form,
`danger` under an invalid field, `warning` under an unresolved address); the
`mt-*` differences are not. `n019`'s two members are the *same* field error in
two files, one with `mt-1` and one without — top margin is the only difference, so
the component should own the spacing and leave `className` as a rare override.

**Unsure.** Whether `opacity-90` (`g090`) is a fourth tone or a mistake. It is
used inside two tinted cards where the colour is already inherited, so a
`tone="inherit"` reading would be more honest than either.

### 7.3 `BodyCopy` (modal body paragraph) — **real, three tones**

**Occurrences**

- `g019` `p text-xs text-stone-700 leading-relaxed` — 4×/4 files:
  `InstallAppBanner.tsx:71`, `InstallAppModal.tsx:137`, `ModalPrimitives.tsx:103`,
  `SaveFilterPresetModal.tsx:61`
- `g043` `p text-xs text-stone-600 leading-relaxed` — 3×/3 files:
  `DropPinFilterModal.tsx:78`, `upload/LocationPermissionModal.tsx:52`,
  `app/r/[id]/not-found.tsx:16`
- `g044` `p text-xs text-stone-700 pt-1 leading-relaxed` — 3×/3 files:
  `BeenHereModal.tsx:132`, `DeleteFilterPresetModal.tsx:58`,
  `RemoveBookmarkModal.tsx:44`
- `g042` `p text-xs font-semibold text-stone-700 line-clamp-2 leading-relaxed` —
  3×/3 files: `BeenHereModal.tsx:125`, `DeleteFilterPresetModal.tsx:55`,
  `RemoveBookmarkModal.tsx:41`
- `g085` `div space-y-2 px-1 text-xs sm:text-[13px] text-stone-800
  leading-relaxed` — 2×/2 files: `PermalinkReportView.tsx:204`,
  `ReportDetailsModal.tsx:130`

**Proposed props**

```ts
interface BodyCopyProps {
  tone?: 'strong' | 'muted';   // stone-700 | stone-600
  size?: 'xs' | 'meta';        // text-xs | text-xs sm:text-[13px]
  clamp?: 2;                   // line-clamp-2 (the modal intro paragraph)
  className?: string;
  children: React.ReactNode;
}
```

**Intentional vs accidental.** Real for `strong`/`muted` and for `clamp` (the
truncated question summary in the three confirm modals is a deliberate
three-file pattern). `g044`'s `pt-1` is not a tone: it is a body paragraph
compensating for a missing wrapper — the first pass already flagged `space-y-1.5`
as `Stack`, and once that lands the `pt-1` disappears instead of becoming a prop.

**Runner-up (not in the top 3):** the heading family is four strings for three
roles — `g103` `h1 text-xl sm:text-2xl font-black text-stone-950 tracking-tight`
(2/2, `ActivityHub.tsx:138`, `BlameDashboard.tsx:31`), `g040` `h2 text-lg
font-black text-stone-950 leading-snug` (3/3, the confirm-modal question, plus
`n006` `NearMeConsentModal.tsx:39` `+sm:text-xl`), `g106` `h3 text-xs sm:text-sm
font-black text-stone-950 leading-snug` (2/2, `FaqModal.tsx:81`,
`InstallAppModal.tsx:133`) and `n025` (`GeoFenceModal.tsx:197`, `+tracking-tight`
on a `text-base sm:text-lg` variant). That is a real `PageTitle` / `SectionTitle`
/ `CardTitle` set, but three of the four are two-site groups and one
(`NearMeConsentModal.tsx:39`) exists only because a long question needs the extra
step — collect them after `BodyCopy`, not before.

**Screenshot coverage — text styles: modal-only.** Every level above *is*
photographed inside the 12 captured dialogs (so `g019`, `g040`, `g042`, `g044`
have pixel coverage), and none of them is photographed where the app-level
hierarchy lives: the `ActivityHub` / `BlameDashboard` `h1` (`g103`), the feed's
meta line (§2.2), or `Eyebrow` in a form (`UploadModal` is uncaptured). A
typography change that only touches `text-[10px]` / `text-[11px]` would pass CI on
the modals and regress the feed silently.

---

## Screenshot coverage, area by area

`pnpm test:visual` is one Chromium project at 1280 × 1200
(`playwright.config.ts:41`) whose every assertion is element-scoped to
`[role="dialog"]` (`tests/modals.spec.ts:17`). The baselines are:
`agency-inquiry`, `agency-leaderboard`, `faq`, `from-developers`, `install-app`,
`drop-pin-filter` (Leaflet masked), `filter-drawer`, `near-me-consent`,
`save-filter-preset`, `delete-filter-preset`, `mark-fixed` (handle masked),
`remove-bookmark` — 12 passing, plus `location-permission` as `test.fixme`.

| area | coverage today | what that means for the proposals above |
|---|---|---|
| forms | **none** — `UploadModal` and `PhotoUploadSection` are never opened; `MarkFixedModal` only in its empty state | §1.1–§1.3 and the `ModalBody`/`ModalFooter` note are all unphotographed |
| cards | **none** — no `ReportCard`, `ActivityHub`, `PermalinkReportView`, `BlameDashboard`, `EmptyStateCard` or feed | §2.1–§2.3 cannot be verified visually at all |
| banners | **none** — no install banner, no likelihood banner, no duplicate banner; the failure stack only renders on a failed submit | §3.1–§3.3 are unphotographed |
| filter bar | **one state** — `filter-drawer-modal.png` at defaults; `FilterBar` itself never captured | §4.1 (`FilterBar` omnibar) has no baseline; §4.2/§4.3 only appear below the fold |
| map UI | **none** — the one map in a baseline is masked (`.leaflet-container`) | §5.1–§5.3 are unphotographed |
| buttons | **indirect** — inside dialogs only (`default`, `danger`, `segment`) | §6.1 and §6.3 have none where they are used |
| text styles | **partial** — modal typography only | §7.1's form usages and the app-level `h1` have none |

Two structural gaps worth naming, because they affect every area:

1. **The mobile branch of every `sm:` pair has no baseline.** `SurfaceCard`'s
   `rounded-none … border-y` half, `g073` (`MobileTabBar`), `g036`/`g079`/`g080`
   (`BlameDashboard` table cells) and every `flex-1` action pair only render
   differently below `sm`, and no project sets a phone viewport.
2. **Only success states are photographed.** Every modal baseline is the default,
   valid, empty state; no error, loading, submitting, disabled or resolved state
   has a baseline, which is exactly where §1.2's `invalid`, §3.2's `FailureNotice`
   and §6.2's disabled pairs live.

---

## Ranked shortlist

Ranked by (call sites removed) × (chance the extraction is uncontroversial), not
by occurrence count.

| # | candidate | area | sites | verdict | why this rank |
|---|---|---|---|---|---|
| 1 | `SurfaceCard` (§2.1) | cards | 9 | real | one string, nine sites, zero disagreement on the shell; fixes the mobile/desktop split in one place |
| 2 | `LocationReadoutCard` (§5.1) | map UI | 2 | real | a component already exists and one caller never adopted it — the copies have already diverged in user-visible copy |
| 3 | `ToneStatusCard` + one tone map (§3.1) | banners | 4 | real | four hand-rolled tone ladders; `FilterChip` already owns the vocabulary |
| 4 | `ButtonSize` `row` (§6.1) | buttons | 7 | real, as a size | deletes seven `className` strings that each re-add `justify-start`/`gap-2.5` to a centred size |
| 5 | `SelectField`/`TextField` + `Field` (§1.2) | forms | 9+ | real | the filter drawer alone has four byte-identical selects; the two shorter controls are already drift |
| 6 | `ReportMetaLine` (§2.2) | cards | 4 | real | the `·` separator is written five times, each with its own `aria-hidden` |
| 7 | `FieldLabel` (§1.1) | forms | 12 | real | one role, four tones; needs a decision on the hierarchy before it ships |
| 8 | `FailureNotice` (§3.2) | banners | 3 | real | encodes a documented contract ("under the surface") structurally |
| 9 | `ModalBody` / `ModalFooter` (§1, note) | modal chrome | 5+ | real | `ModalShell` owns the panel but not the two rows every modal rewrites |
| 10 | `Eyebrow` (§7.1) | text | 7 | real | one file already extracted it to a constant; five others ignored it |
| 11 | `ActionRow`/`grow` (§6.2) | buttons | 6 | real | extends first-pass §4 rather than starting a parallel component |
| 12 | `StatusPill` (§6.3) | buttons | 7 | real | seven tone labels, four radii; `FixedStatusPill` is the precedent |
| 13 | `HintText` (§7.2) | text | 8 | real | the tone ladder is real, the `mt-*` drift is not |
| 14 | `BodyCopy` (§7.3) | text | 5 | real | three tones of one paragraph; waits on `Stack` for `pt-1` |
| 15 | `IconSelect` (§4.1) | filter bar | 2 | real | four positioned children per site, but only two sites |
| 16 | `PhotoPickerActions` (§1.3) | forms | 2 | real | the duplication already hides a behavioural difference; two sites only |
| 17 | `PhotoUnavailable` (§2.3) | cards | 2 | real, tiny | byte-identical; cheap, but it is 4 classes |
| 18 | `SegmentWell` (§4.2) | filter bar | 3 | real | removes a missing-`rounded-xl` bug; three classes |
| 19 | `DismissButton` (§3.3) | banners | 6 | partly real | two of the six are a different affordance; needs a rule, not a wrapper |
| 20 | `MapOverlayPanel` (§5.2) | map UI | 3 | partly real | chrome is shared, roles are not; pulls z-indexes into `lib/constants.ts` |
| 21 | `MapFrame` (§5.3) | map UI | 2 | partly real | overlaps `SurfaceCard`; defer until a fourth map surface exists |
| — | `FilterSection` (§4.3) | filter bar | 2 | borderline | defer until `FieldLabel` lands |

**If only three land:** `SurfaceCard`, `ToneStatusCard` (with the shared tone map)
and `ButtonSize row`. The first two remove the most hand-copied design decisions;
the third removes the most overrides without inventing an abstraction.

**Sequencing that avoids rework:** `Stack` (first pass §1) → `SurfaceCard` →
`ToneStatusCard`/tone map → `StatusPill` → `Eyebrow`/`HintText`/`BodyCopy` →
`FieldLabel`/`SelectField` → the rest. Every earlier step removes a `className`
that a later candidate would otherwise have to absorb.

## Not proposed (and why)

- **The 24 single-icon groups** (`g010` `Check w-3.5 h-3.5 stroke-[2.5]`, `g020`
  `X w-3.5 h-3.5`, `g047`, `g109`–`g131`, …). Inherited exclusion from
  `PROPOSALS.md`: a component per icon size is over-abstraction. The one
  exception is called out in §6.3's runner-up (`Check` inside a confirmed
  button), which is a `Button` prop question, not an icon one.
- **`g079`/`g080`/`g036` — `BlameDashboard` table cells** (`th py-3 px-4`,
  `td py-3.5 px-4 text-right font-bold tabular-nums text-stone-700`,
  `th … text-right`). Six cells, one table, one file, and no second table in the
  app. A `<DataTable>` here would generalise from a single caller — `AGENTS.md`
  §4 says no.
- **`g018` `Button text-xs` (4/1), `g104` `text-xs mt-1` (2/1)**, and the
  `g061`/`g065`/`g066` `flex-1` singles that are not part of a pair — all
  `Button` `className` overrides, inherited exclusion.
- **Two-token layout utilities** — `g052`/`g055`/`g058`/`g059`/`g060`/`g081`
  (`flex items-center gap-2 shrink-0`, `relative`, `pt-2`, …), `n015`, `n017`,
  `n010`, `n014`. Two or three call sites each, with unrelated content; the first
  pass already declined `Row`, and nothing here argues past that.
- **`g069`/`g070`/`g097`/`g099`/`g100`/`g101` — emphasis inside a sentence**
  (`strong font-bold text-stone-950`, `span font-semibold text-stone-700`).
  Emphasis is typography, not a component; folding it into `BodyCopy` would force
  the copy to become structured data.
- **`g095`/`g096`/`g108` — a role-less pair of utilities** (`text-stone-400`,
  `truncate`). No shared meaning.
- **`g031`/`g023` *without* the size change.** If `ButtonSize row` is rejected,
  these must **not** become a `MenuRow` component: the duplication is a
  `Button`-contract question, and `AGENTS.md` §8 keeps `Button` as the seam.

## Caveats on this pass

- **Counts are from one scan** (`2026-12-10T11:37Z`). Any edit since then shifts
  line numbers, not conclusions.
- **`variantCalls` are unparsed by design** (10 sites — `buttonVariants(...)`
  arguments are not tokenized), so `AgencyContactActions.tsx:177-215` and
  `upload/PhotoUploadSection.tsx:95` only appear here because the surrounding
  string happened to be a literal. A seam that hides its classes behind a helper
  is invisible to this audit — worth remembering before reading a low count as
  "not duplicated".
- **No code was changed.** Nothing above was compiled, typechecked or run;
  `pnpm check` and `pnpm test:visual` were not executed for this document. The one
  behavioural claim that should be reproduced before being written down as a bug
  is §1.3's "re-picking the same file does nothing in `PhotoUploadSection`": it
  follows from the missing `input.value` reset at that call site, and needs a
  device to confirm.

