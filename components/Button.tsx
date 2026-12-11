import React from 'react';
import { cn } from '@/lib/utils';

export type ButtonVariant =
  | 'default'
  | 'surface'
  | 'segment'
  | 'subtle'
  | 'ghost'
  | 'positive'
  | 'danger'
  | 'accent'
  | 'overlay'
  | 'overlayOutline'
  | 'link';

export type ButtonSize =
  | 'xs'
  | 'sm'
  | 'md'
  | 'lg'
  | 'tile'
  | 'icon-xs'
  | 'icon-sm'
  | 'icon-md'
  | 'fab'
  | 'inline';

export type ButtonShape = 'rounded' | 'pill' | 'square';

export type ButtonActiveTone = 'default' | 'positive' | 'danger';

export interface ButtonVariantOptions {
  variant?: ButtonVariant;
  size?: ButtonSize;
  shape?: ButtonShape;
  active?: boolean;
  activeTone?: ButtonActiveTone;
  fullWidth?: boolean;
  className?: string;
}

const SIZE_CLASSES: Record<ButtonSize, string> = {
  xs: 'min-h-[30px] px-2.5 py-1 text-[11px] font-bold gap-1',
  sm: 'min-h-[38px] px-3.5 py-1.5 text-xs font-bold gap-1.5',
  md: 'min-h-[44px] px-4 py-2 text-xs sm:text-sm font-bold gap-1.5',
  lg: 'h-12 px-5 py-2.5 text-sm font-black gap-2',
  tile: 'min-h-[40px] p-2 text-xs font-semibold flex-col items-start justify-center text-left',
  'icon-xs': 'w-7 h-7 p-0',
  'icon-sm': 'w-9 h-9 p-0',
  'icon-md': 'min-w-[44px] min-h-[44px] w-11 h-11 p-0',
  fab: 'w-16 h-16 p-0',
  inline: 'p-0',
};

const SHAPE_CLASSES: Record<ButtonShape, string> = {
  rounded: 'rounded-xl',
  pill: 'rounded-full',
  square: 'rounded-lg',
};

function resolveSurfaceClasses(
  variant: ButtonVariant,
  active: boolean,
  activeTone: ButtonActiveTone
): string {
  if (variant === 'segment') {
    if (active) {
      if (activeTone === 'positive') return 'neu-positive font-bold';
      if (activeTone === 'danger') return 'neu-danger font-bold';
      return 'neu-segment-active font-bold';
    }
    return 'bg-transparent text-stone-600';
  }

  if (variant === 'ghost') {
    if (active) {
      if (activeTone === 'positive') return 'neu-positive';
      if (activeTone === 'danger') return 'neu-danger';
      return 'neu-ghost neu-pressed text-stone-950';
    }
    return 'neu-ghost text-stone-700';
  }

  if (variant === 'link') {
    return 'bg-transparent text-stone-600';
  }

  const baseSurface: Record<Exclude<ButtonVariant, 'segment' | 'ghost' | 'link'>, string> = {
    default: 'neu-raised text-stone-950',
    surface: 'neu-raised-surface text-stone-950',
    subtle: 'neu-raised-sm text-stone-800',
    positive: 'neu-positive text-white',
    danger: 'neu-danger text-white',
    accent: 'neu-accent text-white',
    overlay: 'neu-overlay backdrop-blur-xs',
    /** Transparent over a dark surface (photo scrim): the lightest token, border only. */
    overlayOutline: 'bg-transparent border border-stone-50/80 text-stone-50 backdrop-blur-xs',
  };

  if (active) {
    if (activeTone === 'positive') return 'neu-positive neu-pressed text-white';
    if (activeTone === 'danger') return 'neu-danger neu-pressed text-white';
    return cn(baseSurface[variant], 'neu-pressed font-bold');
  }

  return baseSurface[variant];
}

export function buttonVariants({
  variant = 'default',
  size = 'md',
  shape = 'rounded',
  active = false,
  activeTone = 'default',
  fullWidth = false,
  className,
}: ButtonVariantOptions = {}): string {
  const isStructuralBox = variant !== 'link' && size !== 'inline';

  return cn(
    'inline-flex items-center justify-center transition-all duration-150 cursor-pointer select-none',
    'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-yellow-400 focus-visible:ring-offset-2 focus-visible:ring-offset-stone-50',
    'disabled:opacity-55 disabled:cursor-not-allowed disabled:pointer-events-none',
    isStructuralBox && 'active:scale-[0.98]',
    SIZE_CLASSES[size],
    variant !== 'link' && SHAPE_CLASSES[shape],
    resolveSurfaceClasses(variant, active, activeTone),
    fullWidth && 'w-full',
    className
  );
}

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  shape?: ButtonShape;
  active?: boolean;
  activeTone?: ButtonActiveTone;
  fullWidth?: boolean;
  isLoading?: boolean;
  leftIcon?: React.ReactNode;
  rightIcon?: React.ReactNode;
}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  (
    {
      type = 'button',
      variant = 'default',
      size = 'md',
      shape = 'rounded',
      active = false,
      activeTone = 'default',
      fullWidth = false,
      isLoading = false,
      leftIcon,
      rightIcon,
      disabled,
      className,
      children,
      ...props
    },
    ref
  ) => {
    return (
      <button
        ref={ref}
        type={type}
        disabled={disabled || isLoading}
        className={buttonVariants({
          variant,
          size,
          shape,
          active,
          activeTone,
          fullWidth,
          className,
        })}
        {...props}
      >
        {leftIcon}
        {children}
        {rightIcon}
      </button>
    );
  }
);

Button.displayName = 'Button';
