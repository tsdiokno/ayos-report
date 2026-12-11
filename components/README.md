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

A sheet may only adopt `ModalBody` / `ModalFooter` once it has a screenshot baseline in
`tests/`, because the rows are the part of a modal a screenshot measures. Sites still
hand-rolling them (no baseline yet): `ReportDetailsModal`, `AgencyContactModal`,
`upload/UploadSuccessView`.
