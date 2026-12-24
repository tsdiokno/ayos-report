# components/

Presentational components. Stateful UI, form and map logic belongs in `hooks/`, domain logic
in `lib/`. The canonical reuse list lives in `AGENTS.md` §8; this file records the prop
surface of the shared primitives so a call site does not re-derive a class string.

## Modal chrome

Every sheet is `ModalShell` + a header row + (optionally) a body row and a footer row. The
shell owns the panel; the four primitives own the rows, so no modal rewrites them.

| component | file | props | use it for |
|---|---|---|---|
| `ModalShell` | `ModalShell.tsx` | `isOpen`, `onClose?`, `children`, `extraOverlay?`, `zIndexClass?`, `backdropClassName?`, `panelClassName?`, `maxWidthClass?`, `maxHeightClass?`, `bgClass?`, `ariaLabelledBy?`, `closeOnBackdropClick?`, `closeOnEscape?`, `captureEscape?`, `lockBodyScroll?` | The one panel: portal, `100dvh` backdrop, mobile bottom sheet / desktop centered dialog, safe-area padding, scroll lock. Never render a modal without it. |
| `ModalHeader` | `ModalPrimitives.tsx` | `children`, `onClose`, `closeAriaLabel?`, `className?` (default `px-5 py-3.5`) | The top row: title on the left, the close button on the right. `className` only replaces the padding (e.g. the sticky header). |
| `ModalTitle` | `ModalPrimitives.tsx` | `icon?`, `iconClassName?` (default `text-yellow-600`), `children` | The icon + `h2` a self-naming sheet renders inside `ModalHeader`. It registers its own id with `ModalShell`, so never pass `ariaLabelledBy` alongside it. |
| `ModalBody` | `ModalPrimitives.tsx` | `padding?: 'default' \| 'compact'`, `space?: 'none' \| 'xs' \| 'sm' \| 'md' \| 'lg'`, `tint?: 'none' \| 'muted'` (+ `HTMLAttributes`, no `className`) | The scrolling row between header and footer. It owns `overflow-y-auto` + `flex-1`; the props reproduce each sheet's padding (`p-4`/`p-3`), vertical rhythm and fill tint. |
| `ModalFooter` | `ModalPrimitives.tsx` | `padding?: 'default' \| 'compact'`, `align?: 'between' \| 'end'`, `gap?: 'default' \| 'tight'` (+ `HTMLAttributes`, no `className`) | The bordered action row at the bottom of a sheet. It owns `shrink-0`, `bg-stone-50`, `border-t`; the props reproduce the status+action vs actions-only variants. |
| `ModalActions` | `ModalPrimitives.tsx` | `children` (no `className`, no width or alignment props) | The Cancel/Confirm pair *inside* a sheet's body, under the copy it acts on. It owns `flex items-center gap-2.5 pt-1` and nothing else: each `Button` keeps its own `flex-1`, tone, `type` and `disabled`, so `MarkFixedModal`'s asymmetric pair stays asymmetric. Use `ModalFooter` instead when the actions belong in a bordered band at the bottom of the panel. |

A sheet may only adopt a shared row once it has a screenshot baseline in `tests/`, because
the rows are the part of a modal a screenshot measures. The five `ModalActions` sites are
watched by their sheets' baselines (plus `near-me-consent-modal-mobile` for the phone
branch); `upload/LocationPermissionModal` shares the class string but has none, so it stays
hand-rolled until its `test.fixme` can be driven. Sites still hand-rolling body/footer rows
(no baseline yet): `ReportDetailsModal`, `AgencyContactModal`, `upload/UploadSuccessView`.

## Cards

One shell for every feed, map and dashboard card: edge-to-edge on a phone (`rounded-none` +
`border-y`) and a rounded, fully bordered card from `sm` up.

| component | file | props | use it for |
|---|---|---|---|
| `SurfaceCard` | `SurfaceCard.tsx` | `as?: 'div' \| 'section' \| 'article'`, `padding?: 'none' \| 'sm' \| 'md' \| 'lg'`, `variant?: 'default' \| 'floating'`, `className`, forwarded `ref` (+ `HTMLAttributes`; no `divided`/`hover` props) | The card root. `as` carries the semantics (a report card is an `article`, the omnibar is a `section`) and `className` carries the site's own tail, merged last so a caller override still wins. `floating` keeps the radius and full border on phones too (the omnibar). |

Baselines: `feed-report-card`, `feed-list-shell-mobile`, `activity-hub-log-card-mobile`,
`explore-map-panel`, `empty-state-card`, plus `agency-leaderboard-modal` for the dashboard
cards. Two sites still hand-write the shell and must not be copied: `EmptyStateCard` (its
string omits `overflow-hidden`) and `PermalinkReportView` (omits `w-full`).

## Labels

One read-only tonal label. It owns `px-2 py-0.5`; every other axis is a prop, because the sites
genuinely differ (the same reason `ToneStatusCard` keeps `toneClassName` verbatim).

| component | file | props | use it for |
|---|---|---|---|
| `StatusPill` | `StatusPill.tsx` | `tone?: 'muted' \| 'surface' \| 'positive' \| 'warning' \| 'attention' \| 'danger'` (default `muted`), `size?: 'xs' \| 'sm' \| 'md'` (default `md`), `radius?: 'md' \| 'full'` (default `full`), `weight?: 'bold' \| 'black'` (default `bold`), `icon?: ReactNode` (rendered verbatim before the label), `className` (site tail, merged last), `children` | A read-only status label — the `Fixed` chip, the likelihood badge, the map pin states, the `#1` rank badge. The three sizes (`text-[10px]`/`text-[11px]`/`text-xs`) and two radii are deliberately **not** normalised, and display/layout utilities (`flex` vs `inline-flex`, `shrink-0`, `animate-in`) stay with the call site. Presentational: no `role`, no handler — the pressable sibling is `filter/FilterChip.tsx`. |
| `FixedStatusPill` | `FixedStatusPill.tsx` | `tone?: 'muted' \| 'surface'` | The one `Fixed` label, rendered by the feed card, details sheet, permalink page and map panel. A `StatusPill` carrying that label's alignment tail, so those four call sites stay unchanged. |

Baselines: `feed-fixed-pill`, `report-details-pills`, `drop-pin-pin-pills-danger`,
`drop-pin-pin-pills-positive` (each at 1280 and 390), plus `mark-fixed-likelihood-*` and
`agency-leaderboard-modal` from before. Two adopted sites cannot be photographed today: the
`warning` pin needs `requiresExplicitPin` and the upload agency chip needs a staged,
vision-analysed photo — both only exist on photo-verified forms.

