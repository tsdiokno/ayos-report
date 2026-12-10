# Tailwind extraction proposals

Generated from `out/audit.json` by `audit.mjs` (read-only scan).

| metric | value |
|---|---|
| files scanned (`.tsx`) | 63 |
| `className` sites | 901 |
| statically resolved | 840 |
| unparsed (dynamic) | 61 |
| `buttonVariants(...)` call sites (not tokenized) | 10 |
| exact groups (same host element) | 607 |
| near-match groups (Jaccard >= 0.8) | 26 |

The five groups below are ranked by occurrence count. **Read the caveat in
"Not proposed" first**: raw frequency surfaces layout utilities before
semantic components, so the first proposal is deliberately generic.

---

## 1. `<div>` - `space-y-1.5` - 13 occurrences / 10 files

**Occurrences:** `components/BeenHereModal.tsx:113`, `components/DeleteFilterPresetModal.tsx:51`,
`components/MarkFixedModal.tsx:279`, `components/RemoveBookmarkModal.tsx:37`,
`components/SaveFilterPresetModal.tsx:57`, `:66`, `components/SubmissionGate.tsx:35`, `:49`,
`components/UploadModal.tsx:425`, `components/filter/FilterDrawerModal.tsx:107`, `:148`,
`components/map/AddressSearchBar.tsx:72`, `app/r/[id]/not-found.tsx:12`

**Suggested component:** `Stack` (generic, `components/Stack.tsx`) - *not* a semantic
component. `space-y-*` is the only variable, so a polymorphic primitive is the honest
abstraction; the four "title + description" uses are the subset worth a second, semantic
component (`ModalBodyIntro`).

**Proposed props/variants**

```ts
interface StackProps extends React.HTMLAttributes<HTMLElement> {
  as?: 'div' | 'section' | 'ul';        // default 'div'
  space?: '1' | '1.5' | '2' | '2.5' | '3' | '4';  // maps to space-y-<n>
  className?: string;
}
```

`space="1.5"` is the default so call sites stay unchanged in behaviour.

**Intentional vs accidental**

- **Intentional, same meaning:** the title-block cluster -
  `DeleteFilterPresetModal.tsx:51` and `BeenHereModal.tsx:113` both wrap
  `h2 + p.line-clamp-2` (see `DeleteFilterPresetModal.tsx:52-57`). `RemoveBookmarkModal:37`
  and `MarkFixedModal:279` follow the same shape. Four files, one pattern ->
  this is the real `ModalBodyIntro`.
- **Accidental convergence:** `SubmissionGate.tsx:35,49`, `SaveFilterPresetModal.tsx:57,66`,
  `AddressSearchBar.tsx:72`, `FilterDrawerModal.tsx:107,148`, `UploadModal.tsx:425` use the
  same spacing for unrelated content (cards, form sections). Nothing semantic is shared;
  they only agree on the number `1.5`.

**Unsure:** whether the title-block cluster has a stable enough anatomy (always
`h2` + one optional `p`) to justify `ModalBodyIntro` over `Stack` + hand-written children.
I would extract `Stack` first, then look again at the four title blocks.

---

## 2. `<div>` - `flex items-center gap-2` - 11 occurrences / 11 files

**Occurrences:** `components/AgencyInquiryModal.tsx:27`, `components/AgencyLeaderboardModal.tsx:32`,
`components/DropPinFilterModal.tsx:69`, `components/FaqModal.tsx:67`, `components/FilterBar.tsx:338`,
`components/FromDevelopersModal.tsx:27`, `components/InstallAppModal.tsx:85`,
`components/LocationMapPicker.tsx:430`, `components/filter/FilterDrawerModal.tsx:96`,
`components/upload/LocationPermissionModal.tsx:38`, `components/upload/PhotoUploadSection.tsx:72`

**Suggested component:** `Row` (generic) **plus** `ModalTitle` (semantic). This group is
*not* one component: 8 of 11 are `<ModalHeader>` children rendering `icon + h2`, which is
exactly the same de facto component as proposal 3.

**Proposed props/variants**

```ts
// generic
interface RowProps { align?: 'center' | 'start'; gap?: '1.5'|'2'|'2.5'; justify?: 'start'|'between'; className?: string }

// semantic, consumed by 8 sites
interface ModalTitleProps { icon?: LucideIcon; iconClassName?: string; id?: string; children: React.ReactNode }
```

**Intentional vs accidental**

- **Intentional (semantic):** `AgencyInquiryModal.tsx:27-34` and `FaqModal.tsx:67-72` are
  identical - a `flex items-center gap-2` div + icon + `<h2 className="text-base font-bold text-stone-950" id=...>`
  (proposal 3). This pair recurs in 7 files; treat it as one `ModalTitle`.
- **Intentional (different role):** the icon colour changes per meaning -
  `text-yellow-600` (`AgencyInquiryModal.tsx:28`, `FaqModal.tsx:68`) vs `text-red-600`
  (`DeleteFilterPresetModal.tsx:45`, a different, tinted group). That belongs in
  `iconClassName`, not in a variant.
- **Accidental convergence:** `FilterBar.tsx:338` (search input + reset button),
  `PhotoUploadSection.tsx:72` (size chip), `LocationMapPicker.tsx:430` (status badge) are
  plain horizontal rows that happen to share `gap-2`. Folding them into `ModalTitle`
  would be wrong.

**Unsure:** whether `Row` is worth having at all. It is a 3-token utility; the value is in
`ModalTitle` (below), not in wrapping `flex items-center gap-2`.

---

## 3. `<h2>` - `text-base font-bold text-stone-950` - 7 occurrences / 7 files

**Occurrences:** `components/AgencyInquiryModal.tsx:31`, `components/AgencyLeaderboardModal.tsx:34`,
`components/DropPinFilterModal.tsx:71`, `components/FaqModal.tsx:69`,
`components/FromDevelopersModal.tsx:31`, `components/InstallAppModal.tsx:87`,
`components/filter/FilterDrawerModal.tsx:98`

**Suggested component:** `ModalTitle` - pair with proposal 2. Every one of these 7 `h2`
sits exactly two lines below a `flex items-center gap-2` div (proposal 2's occurrences),
so they are two halves of one component.

**Proposed props/variants**

```ts
interface ModalTitleProps {
  id: string;                 // required: each modal wires ariaLabelledBy to it
  icon?: LucideIcon;
  iconClassName?: string;     // tone: 'text-yellow-600' | 'text-red-600' | ...
  children: React.ReactNode;
}
```

**Intentional vs accidental**

- **Intentional:** the class string is byte-identical across 7 unrelated modals, and every
  call site passes an `id` matched by the modal's `ariaLabelledBy`
  (`AgencyInquiryModal.tsx:24` vs `:31`). Zero drift -> this is already a component that
  nobody extracted.
- **Accidental / not this component:** the *other* `h2` group
  (`text-lg font-black text-stone-950 leading-snug`, seen at `DeleteFilterPresetModal.tsx:52`)
  is a body-level question title, not a header title. Its near-match adds `sm:text-xl`
  (`BeenHereModal.tsx:114`) - a deliberate responsive upgrade on long questions, not drift.
  Keep the two groups apart.

**Unsure:** whether the modal `ariaLabelledBy` wiring belongs in `ModalShell` instead of
`ModalTitle` (it would remove the `id` prop entirely). That is a `ModalShell` API change,
outside this audit.

---

## 4. `<div>` - `flex items-center gap-2.5 pt-1` - 6 occurrences / 6 files

**Occurrences:** `components/DeleteFilterPresetModal.tsx:63`, `components/MarkFixedModal.tsx:285`,
`components/NearMeConsentModal.tsx:48`, `components/RemoveBookmarkModal.tsx:49`,
`components/SaveFilterPresetModal.tsx:80`, `components/upload/LocationPermissionModal.tsx:58`

**Suggested component:** `ModalActions` (footer action row).

**Proposed props/variants**

```ts
interface ModalActionsProps { children: React.ReactNode; align?: 'start' | 'center' }
```

**Intentional vs accidental**

- **Intentional:** all six wrap exactly two `Button`s (cancel + confirm), e.g.
  `DeleteFilterPresetModal.tsx:63-77` (`variant="default"` cancel, `variant="danger"` confirm).
  The `pt-1` is the gap above the row, consistent across all six.
- **Accidental:** the sole near-match is `components/ActivityHub.tsx:269` (similarity 0.80,
  `+justify-center`). That is a centred chip row, not a modal footer - it should stay
  separate, and the near-match is a false positive worth noting.

**Unsure:** whether `pt-1` should be part of the component or remain a passed `className`.
It is spacing between *siblings*, so keeping it inside `ModalActions` is only safe if the
body's `space-y-4` is also standardised.

---

## 5. `<div>` - `flex items-center justify-between gap-2` - 6 occurrences / 5 files

**Occurrences:** `components/ExploreMapView.tsx:225`, `components/FilterBar.tsx:242`,
`components/UploadModal.tsx:159`, `components/UploadModal.tsx:251`,
`components/fix/FixLikelihoodBanner.tsx:39`, `components/upload/DuplicateMatchBanner.tsx:27`

**Suggested component:** `Row` with `justify="between"` (same primitive as proposal 2),
or a semantic `LabelRow` if the label/action split is stable.

**Proposed props/variants:** `justify?: 'start' | 'between'`, `wrap?: boolean`, `gap?: '2' | '2.5'`.

**Intentional vs accidental**

- **Intentional:** the right-hand side is an action cluster / status chip in every case -
  `UploadModal.tsx:159-167` puts a `text-[10px] uppercase` label on the left and a
  `shrink-0` button cluster on the right. That is the same anatomy as
  `fix/FixLikelihoodBanner.tsx:39` and `upload/DuplicateMatchBanner.tsx:27`.
- **Intentional near-matches:** `g026 +flex-wrap` (3 sites, e.g. `LocationMapPicker.tsx:422`,
  `PermalinkReportView.tsx:224`) - wrapping is a real layout requirement when the right-hand
  cluster can be wide.
- **Probably accidental:** `g209 +pt-0.5` (`ExploreMapView.tsx:246`) and `g210 +pt-2`
  (`components/filter/FilterDrawerLocationSection.tsx:35`). Both are one-off top offsets;
  if a `Row` primitive lands, these should become a `className` override, not new variants.

**Unsure:** whether `flex-wrap` deserves to be a prop or should stay a `className`
override (the repo's `Button` keeps one-off layout in `className`; following that
precedent argues for override).



---

## Not proposed (and why)

- **`Button` override strings** (ranks 9, 12, 17, 18 of the table - `text-xs whitespace-nowrap`,
  `flex-1 min-h-[40px] px-2.5 filter-control-text gap-1`, `text-[11px] text-stone-500 underline font-medium`).
  `components/Button.tsx` already owns variants; these are per-call-site overrides arriving
  through its `className` prop. Extracting them would duplicate the existing seam. If they
  repeat, the fix is a new `ButtonSize`/`ButtonVariant`, not a new component.
- **Icon sizing** (`Check` `w-3.5 h-3.5 stroke-[2.5]`, `X` `w-3.5 h-3.5`). These are
  `lucide-react` icons, counted per icon component in `audit.json`. A shared size token
  would help, but a component per size is over-abstraction.
- **`<input className="hidden">`** (rank 14). Accessibility boilerplate for file inputs;
  belongs in the upload component that owns the picker, not a primitive.

## Caveat on ranking

Raw frequency ranks layout utilities first because they are short and reused everywhere.
The audit's most valuable finding is not rank 1 but **ranks 2 + 3 being two halves of one
un-extracted `ModalTitle`** - a class pair that is byte-identical across 7 modals and is
already a component in everything but name. Frequency alone would not have shown that;
the host-element split plus the near-match diffs did.
