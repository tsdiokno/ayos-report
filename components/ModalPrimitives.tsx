'use client';

import React from 'react';
import { AlertCircle, AlertTriangle, X, type LucideIcon } from 'lucide-react';
import { Button } from './Button';

interface ModalCloseButtonProps {
  onClick: () => void;
  ariaLabel?: string;
  className?: string;
}

const ModalCloseButton: React.FC<ModalCloseButtonProps> = ({
  onClick,
  ariaLabel = 'Close',
  className = '',
}) => {
  return (
    <Button
      variant="subtle"
      size="icon-sm"
      shape="pill"
      onClick={onClick}
      className={`text-stone-700 shrink-0 ${className}`.trim()}
      aria-label={ariaLabel}
    >
      <X className="w-4 h-4" />
    </Button>
  );
};

interface ModalHeaderProps {
  children: React.ReactNode;
  onClose: () => void;
  closeAriaLabel?: string;
  className?: string;
}

export const ModalHeader: React.FC<ModalHeaderProps> = ({
  children,
  onClose,
  closeAriaLabel = 'Close',
  className = 'px-5 py-3.5',
}) => {
  return (
    <div
      className={`${className} border-b border-stone-200 flex items-center justify-between gap-3 shrink-0 bg-stone-50`}
    >
      {children}
      <ModalCloseButton onClick={onClose} ariaLabel={closeAriaLabel} />
    </div>
  );
};

/**
 * How a `ModalTitle` hands its generated id to the `ModalShell` that labels the dialog.
 * `null` means "no title is mounted", so the panel drops `aria-labelledby` instead of
 * pointing at an id nothing renders.
 */
type ModalTitleIdRegistrar = (id: string | null) => void;

export const ModalTitleIdContext = React.createContext<ModalTitleIdRegistrar | null>(null);

interface ModalTitleProps {
  /** Icon shown before the title. The tone (and any shrink behaviour) lives in `iconClassName`. */
  icon?: LucideIcon;
  iconClassName?: string;
  children: React.ReactNode;
}

/**
 * The icon + `h2` header row every self-naming modal renders inside `ModalHeader`.
 *
 * The title owns its id: it is generated here and registered with `ModalShell`, so a call
 * site can neither forget the `ariaLabelledBy` prop nor let it drift from the `<h2>`.
 * Unmounting clears the registration, so a sheet that swaps its title never leaves the
 * panel labelled by a dead id.
 */
export const ModalTitle: React.FC<ModalTitleProps> = ({
  icon: Icon,
  iconClassName = 'text-yellow-600',
  children,
}) => {
  const titleId = React.useId();
  const registerTitleId = React.useContext(ModalTitleIdContext);

  React.useEffect(() => {
    if (!registerTitleId) return;
    registerTitleId(titleId);
    return () => registerTitleId(null);
  }, [registerTitleId, titleId]);

  return (
    <div className="flex items-center gap-2">
      {Icon && <Icon className={`w-4 h-4 ${iconClassName}`} />}
      <h2 id={titleId} className="text-base font-bold text-stone-950">
        {children}
      </h2>
    </div>
  );
};

const MODAL_BODY_PADDING_CLASS = {
  /** `p-4 sm:p-5` — the map, filter drawer, install guide and fix form. */
  default: 'p-4 sm:p-5',
  /** `p-3 sm:p-5` — the icon + title sheets (inquiry, leaderboard, FAQ, developers). */
  compact: 'p-3 sm:p-5',
} as const;

const MODAL_BODY_SPACE_CLASS = {
  none: '',
  /** The FAQ list's responsive pair. */
  xs: 'space-y-2.5 sm:space-y-3',
  sm: 'space-y-3',
  md: 'space-y-4',
  lg: 'space-y-5',
} as const;

const MODAL_BODY_TINT_CLASS = {
  none: '',
  muted: 'bg-stone-100/60',
} as const;

type ModalBodyPadding = keyof typeof MODAL_BODY_PADDING_CLASS;
type ModalBodySpace = keyof typeof MODAL_BODY_SPACE_CLASS;
type ModalBodyTint = keyof typeof MODAL_BODY_TINT_CLASS;

interface ModalBodyProps extends Omit<React.HTMLAttributes<HTMLDivElement>, 'className'> {
  padding?: ModalBodyPadding;
  space?: ModalBodySpace;
  tint?: ModalBodyTint;
  children: React.ReactNode;
}

/**
 * The scrolling row every sheet rewrites between its header and its footer.
 *
 * `ModalShell` owns the panel but not this row: `overflow-y-auto` is what keeps a long
 * sheet inside the panel instead of stretching it past `max-h-[9*dvh]`, and `flex-1` is
 * what makes the row take the height the header and footer leave. Both are invisible in
 * a screenshot while the content happens to fit, so they are owned here rather than
 * restated at every call site.
 *
 * Padding, rhythm and tint are props because the sheets genuinely differ: the icon +
 * title sheets pad `p-3` on a phone, the map and drawer fill the body with two tinted
 * tones, and each one spaces its children differently. Each axis keeps its own literal
 * class string — nothing is unified, so no call site can drift a few pixels.
 *
 * There is deliberately no `className`: a second class slot is how these rows drifted in
 * the first place. `ReportDetailsModal` (a `ref` on the scroller) and the `bg-stone-100/70`
 * bodies of `AgencyContactModal` / `UploadSuccessView` are not call sites yet — they get
 * their own baseline first, and the darker tint plus `ref` arrive with them.
 */
export const ModalBody: React.FC<ModalBodyProps> = ({
  padding = 'default',
  space = 'none',
  tint = 'none',
  children,
  ...rest
}) => {
  const className = [
    'overflow-y-auto',
    MODAL_BODY_PADDING_CLASS[padding],
    'flex-1',
    MODAL_BODY_SPACE_CLASS[space],
    MODAL_BODY_TINT_CLASS[tint],
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <div {...rest} className={className}>
      {children}
    </div>
  );
};

const MODAL_FOOTER_PADDING_CLASS = {
  /** `px-5 py-3.5` — the map and filter drawer rows. */
  default: 'px-5 py-3.5',
  /** `px-4 sm:px-5 py-3` — the install guide's tighter row. */
  compact: 'px-4 sm:px-5 py-3',
} as const;

const MODAL_FOOTER_ALIGN_CLASS = {
  /** A status line on the left, the primary action on the right. */
  between: 'justify-between',
  /** Actions only, packed to the right. */
  end: 'justify-end',
} as const;

const MODAL_FOOTER_GAP_CLASS = {
  default: 'gap-3',
  tight: 'gap-2.5',
} as const;

type ModalFooterPadding = keyof typeof MODAL_FOOTER_PADDING_CLASS;
type ModalFooterAlign = keyof typeof MODAL_FOOTER_ALIGN_CLASS;
type ModalFooterGap = keyof typeof MODAL_FOOTER_GAP_CLASS;

interface ModalFooterProps extends Omit<React.HTMLAttributes<HTMLDivElement>, 'className'> {
  padding?: ModalFooterPadding;
  align?: ModalFooterAlign;
  gap?: ModalFooterGap;
  children: React.ReactNode;
}

/**
 * The bordered action row at the bottom of a sheet.
 *
 * `shrink-0` is the load-bearing part: without it a growing body squeezes the footer
 * instead of scrolling, and the panel's `pb-[env(safe-area-inset-bottom)]` lands on the
 * actions. Alignment, gap and padding are props so `justify-end` (map picker) and
 * `justify-between` (status + action) stay distinct, and the install guide keeps its
 * `px-4 sm:px-5` mobile inset. No `className`, for the same reason as `ModalBody`.
 *
 * `ReportDetailsModal` (`gap-2`, `py-3`) and `AgencyContactModal` (`gap-2`) are not call
 * sites yet — neither has a baseline; their gap values arrive with their tests.
 */
export const ModalFooter: React.FC<ModalFooterProps> = ({
  padding = 'default',
  align = 'between',
  gap = 'default',
  children,
  ...rest
}) => {
  const className = `${MODAL_FOOTER_PADDING_CLASS[padding]} bg-stone-50 border-t border-stone-200 flex items-center ${MODAL_FOOTER_ALIGN_CLASS[align]} ${MODAL_FOOTER_GAP_CLASS[gap]} shrink-0`;

  return (
    <div {...rest} className={className}>
      {children}
    </div>
  );
};

interface ModalActionsProps {
  children: React.ReactNode;
}

/**
 * The pair of actions inside a sheet's *body*, under the copy it acts on.
 *
 * `ModalFooter` is the bordered band at the bottom of the panel; a short confirm sheet
 * instead renders its Cancel/Confirm pair in the flow of the question, so the buttons
 * follow the copy rather than sitting in a separate row. `pt-1` is owned here because it
 * is that separation at every adopting site, and a `className` slot is how these rows
 * drifted in the first place.
 *
 * Child widths stay with the children: four sheets give both halves `flex-1` for an
 * equal pair, `MarkFixedModal` deliberately does not (Cancel hugs its label, Submit
 * grows), so the row never touches the buttons it wraps.
 */
export const ModalActions: React.FC<ModalActionsProps> = ({ children }) => {
  return <div className="flex items-center gap-2.5 pt-1">{children}</div>;
};

interface AlertBannerProps {
  /** User-facing cause copy. Technical diagnostics never render here: see
   * `components/FailureReferenceLine.tsx` for the one copyable reference row. */
  message: string;
  compact?: boolean;
}

export const AlertBanner: React.FC<AlertBannerProps> = ({ message, compact = false }) => {
  return (
    <div
      role="alert"
      className={`${
        compact ? 'p-2.5' : 'p-3'
      } bg-stone-100 border border-stone-200 rounded-xl text-xs text-stone-800`}
    >
      <p className="font-bold leading-snug">{message}</p>
    </div>
  );
};


interface TerminalBlockCardProps {
  message: string;
  onClose: () => void;
  icon?: 'circle' | 'triangle';
  compact?: boolean;
}

export const TerminalBlockCard: React.FC<TerminalBlockCardProps> = ({
  message,
  onClose,
  icon = 'circle',
  compact = false,
}) => {
  const Icon = icon === 'triangle' ? AlertTriangle : AlertCircle;
  return (
    <div
      className={
        compact
          ? 'py-6 text-center space-y-4'
          : 'p-6 flex-1 flex flex-col items-center justify-center text-center space-y-4'
      }
    >
      <div className="w-12 h-12 mx-auto rounded-full bg-danger-100 border border-danger-200 flex items-center justify-center text-danger">
        <Icon className="w-6 h-6" />
      </div>
      <div className="space-y-1 max-w-sm mx-auto">
        <h3 className="text-sm font-black text-stone-950">Submission Blocked</h3>
        <p className="text-xs text-stone-700 leading-relaxed">{message}</p>
      </div>
      <Button
        variant="default"
        size="md"
        onClick={onClose}
        className="px-5 text-xs"
      >
        Close
      </Button>
    </div>
  );
};
