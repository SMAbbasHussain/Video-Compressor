import React, { useId, useRef } from 'react';
import { clampPercent } from '../../utils';

export const FOCUS_RING_CLASS =
  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 focus-visible:ring-offset-2 focus-visible:ring-offset-surface-950';

function cx(...parts: Array<string | false | null | undefined>): string {
  return parts.filter(Boolean).join(' ');
}

// ---- Card Composition ----

export interface CardProps extends React.HTMLAttributes<HTMLDivElement> {
  children: React.ReactNode;
}

export function Card({ children, className, ...props }: CardProps) {
  return (
    <div
      className={cx(
        'studio-panel rounded-[10px] overflow-hidden',
        className
      )}
      {...props}
    >
      {children}
    </div>
  );
}

export interface CardHeaderProps extends React.HTMLAttributes<HTMLDivElement> {
  children: React.ReactNode;
}

export function CardHeader({ children, className, ...props }: CardHeaderProps) {
  return (
    <div
      className={cx(
        'px-4 py-2.5 border-b border-white/[0.07] flex items-center justify-between gap-3 flex-wrap',
        className
      )}
      {...props}
    >
      {children}
    </div>
  );
}

export interface CardBodyProps extends React.HTMLAttributes<HTMLDivElement> {
  children: React.ReactNode;
}

export function CardBody({ children, className, ...props }: CardBodyProps) {
  return (
    <div className={cx('p-4', className)} {...props}>
      {children}
    </div>
  );
}

export interface CardFooterProps extends React.HTMLAttributes<HTMLDivElement> {
  children: React.ReactNode;
}

export function CardFooter({ children, className, ...props }: CardFooterProps) {
  const hasExplicitJustify = Boolean(className && /\bjustify-/.test(className));
  return (
    <div
      className={cx(
        'px-4 py-3 border-t border-white/[0.07] flex items-center gap-3 flex-wrap',
        !hasExplicitJustify && 'justify-between',
        className
      )}
      {...props}
    >
      {children}
    </div>
  );
}

// ---- Button ----

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger';
export type ButtonSize = 'sm' | 'md' | 'lg';

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  loading?: boolean;
}

const BUTTON_VARIANTS: Record<ButtonVariant, string> = {
  primary:
    'bg-surface-50 hover:bg-white active:bg-surface-200 text-surface-950 border border-white/20 shadow-[inset_0_1px_0_rgba(255,255,255,0.65),0_1px_2px_rgba(0,0,0,0.45)] font-semibold',
  secondary:
    'bg-surface-800 hover:bg-surface-700 active:bg-surface-800 text-surface-100 border border-white/[0.1] hover:border-white/[0.18] shadow-[inset_0_1px_0_rgba(255,255,255,0.04)]',
  ghost:
    'bg-transparent hover:bg-white/[0.06] active:bg-white/[0.09] text-surface-300 hover:text-surface-50 border border-transparent',
  danger:
    'bg-[#2b1416] hover:bg-[#3a191c] active:bg-[#2b1416] text-[#fca5a5] border border-[#ef6b6b]/35 hover:border-[#ef6b6b]/55',
};

const BUTTON_SIZES: Record<ButtonSize, string> = {
  sm: 'min-h-[30px] px-2.5 py-1 text-xs rounded-md',
  md: 'min-h-[34px] px-3 py-1.5 text-[13px] rounded-[7px]',
  lg: 'min-h-[40px] px-4 py-2 text-[13px] rounded-lg',
};

export function Button({
  variant = 'secondary',
  size = 'md',
  loading = false,
  disabled,
  type = 'button',
  className,
  children,
  ...props
}: ButtonProps) {
  const isDisabled = Boolean(disabled || loading);

  return (
    <button
      type={type}
      disabled={isDisabled}
      aria-busy={loading || undefined}
      className={cx(
        'inline-flex items-center justify-center gap-1.5 font-medium touch-manipulation select-none whitespace-nowrap',
        'transition-[background-color,border-color,color,transform] duration-150',
        'enabled:active:scale-[0.985]',
        'disabled:opacity-45 disabled:cursor-not-allowed',
        FOCUS_RING_CLASS,
        BUTTON_VARIANTS[variant],
        BUTTON_SIZES[size],
        className
      )}
      {...props}
    >
      {loading && (
        <svg
          aria-hidden="true"
          className="h-3.5 w-3.5 animate-spin motion-reduce:animate-none shrink-0"
          viewBox="0 0 24 24"
          fill="none"
        >
          <circle
            className="opacity-25"
            cx="12"
            cy="12"
            r="10"
            stroke="currentColor"
            strokeWidth="3"
          />
          <path
            className="opacity-85"
            fill="currentColor"
            d="M4 12a8 8 0 018-8v3a5 5 0 00-5 5H4z"
          />
        </svg>
      )}
      {children}
    </button>
  );
}

// ---- Badge ----

export type BadgeTone = 'neutral' | 'primary' | 'success' | 'warning' | 'danger';

export interface BadgeProps extends React.HTMLAttributes<HTMLSpanElement> {
  tone?: BadgeTone;
  dot?: boolean;
  children: React.ReactNode;
}

const BADGE_TONES: Record<BadgeTone, { wrap: string; dot: string }> = {
  neutral: {
    wrap: 'bg-white/[0.04] text-surface-300 border-white/[0.08]',
    dot: 'bg-surface-400',
  },
  primary: {
    wrap: 'bg-primary-500/[0.12] text-primary-300 border-primary-500/25',
    dot: 'bg-primary-500',
  },
  success: {
    wrap: 'bg-[#5cc993]/[0.1] text-[#7ad9a8] border-[#5cc993]/25',
    dot: 'bg-[#5cc993]',
  },
  warning: {
    wrap: 'bg-[#e5a94c]/[0.11] text-[#f0be6e] border-[#e5a94c]/25',
    dot: 'bg-[#e5a94c]',
  },
  danger: {
    wrap: 'bg-[#ef6b6b]/[0.12] text-[#f89696] border-[#ef6b6b]/25',
    dot: 'bg-[#ef6b6b]',
  },
};

export function Badge({
  tone = 'neutral',
  dot = false,
  className,
  children,
  ...props
}: BadgeProps) {
  const styles = BADGE_TONES[tone];
  return (
    <span
      className={cx(
        'inline-flex items-center gap-1.5 rounded-[5px] border px-2 py-0.5 text-[11px] font-medium leading-4 tabular-nums',
        styles.wrap,
        className
      )}
      {...props}
    >
      {dot && (
        <span
          aria-hidden="true"
          className={cx('h-1.5 w-1.5 rounded-full shrink-0', styles.dot)}
        />
      )}
      {children}
    </span>
  );
}

// ---- SegmentedControl ----

export interface SegmentedOption<T extends string> {
  value: T;
  label: string;
  suffix?: React.ReactNode;
  disabled?: boolean;
  ariaLabel?: string;
}

export interface SegmentedControlProps<T extends string> {
  options: ReadonlyArray<SegmentedOption<T>>;
  value: T;
  onChange: (value: T) => void;
  ariaLabel: string;
  role?: 'tablist' | 'radiogroup';
  size?: 'sm' | 'md';
  disabled?: boolean;
  fullWidth?: boolean;
  className?: string;
}

export function SegmentedControl<T extends string>({
  options,
  value,
  onChange,
  ariaLabel,
  role = 'radiogroup',
  size = 'md',
  disabled = false,
  fullWidth = false,
  className,
}: SegmentedControlProps<T>) {
  const buttonRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const itemRole = role === 'tablist' ? 'tab' : 'radio';

  const handleKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>, currentIndex: number) => {
    const enabledIndices = options
      .map((opt, idx) => (!disabled && !opt.disabled ? idx : -1))
      .filter((idx) => idx >= 0);

    if (enabledIndices.length === 0) return;

    let targetIndex: number | null = null;
    const pos = enabledIndices.indexOf(currentIndex);

    if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
      e.preventDefault();
      targetIndex = enabledIndices[(pos + 1) % enabledIndices.length];
    } else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
      e.preventDefault();
      targetIndex = enabledIndices[(pos - 1 + enabledIndices.length) % enabledIndices.length];
    } else if (e.key === 'Home') {
      e.preventDefault();
      targetIndex = enabledIndices[0];
    } else if (e.key === 'End') {
      e.preventDefault();
      targetIndex = enabledIndices[enabledIndices.length - 1];
    }

    if (targetIndex !== null) {
      const targetOption = options[targetIndex];
      if (targetOption) {
        onChange(targetOption.value);
        buttonRefs.current[targetIndex]?.focus();
      }
    }
  };

  return (
    <div
      role={role}
      aria-label={ariaLabel}
      className={cx(
        fullWidth ? 'flex w-full' : 'inline-flex',
        'items-center gap-0.5 bg-surface-950/90 border border-white/[0.08] rounded-lg p-[3px]',
        className
      )}
    >
      {options.map((opt, idx) => {
        const isSelected = opt.value === value;
        const isDisabled = disabled || Boolean(opt.disabled);
        const selectionProps =
          itemRole === 'tab'
            ? { 'aria-selected': isSelected }
            : { 'aria-checked': isSelected };

        return (
          <button
            key={opt.value}
            ref={(el) => {
              buttonRefs.current[idx] = el;
            }}
            type="button"
            role={itemRole}
            {...selectionProps}
            aria-label={opt.ariaLabel}
            disabled={isDisabled}
            tabIndex={isSelected ? 0 : -1}
            onClick={() => onChange(opt.value)}
            onKeyDown={(e) => handleKeyDown(e, idx)}
            className={cx(
              fullWidth && 'flex-1',
              'inline-flex items-center justify-center gap-1.5 rounded-[5px] font-medium touch-manipulation select-none whitespace-nowrap',
              'transition-[background-color,color,box-shadow] duration-150',
              'disabled:opacity-40 disabled:cursor-not-allowed',
              size === 'sm' ? 'min-h-[28px] px-2.5 py-1 text-xs' : 'min-h-[32px] px-3 py-1 text-[13px]',
              isSelected
                ? 'bg-surface-700 text-surface-50 shadow-[inset_0_1px_0_rgba(255,255,255,0.09),0_1px_2px_rgba(0,0,0,0.4)]'
                : 'text-surface-400 hover:text-surface-100 hover:bg-white/[0.04]',
              FOCUS_RING_CLASS
            )}
          >
            <span>{opt.label}</span>
            {opt.suffix}
          </button>
        );
      })}
    </div>
  );
}

// ---- ToggleSwitch ----

export interface ToggleSwitchProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  id?: string;
  label?: string;
  ariaLabel?: string;
  ariaLabelledBy?: string;
  description?: string;
  disabled?: boolean;
  accent?: 'primary' | 'emerald';
  className?: string;
}

export function ToggleSwitch({
  checked,
  onChange,
  id,
  label,
  ariaLabel,
  ariaLabelledBy,
  description,
  disabled = false,
  className,
}: ToggleSwitchProps) {
  const autoId = useId();
  const switchId = id || autoId;
  const labelId = `${switchId}-label`;
  const descId = `${switchId}-desc`;

  return (
    <div className={cx('flex items-start justify-between gap-3', className)}>
      {(label || description) && (
        <div className="min-w-0 flex-1 pt-0.5">
          {label && (
            <label
              id={labelId}
              htmlFor={switchId}
              className={cx(
                'block text-[13px] font-medium leading-tight',
                disabled ? 'cursor-not-allowed text-surface-400' : 'cursor-pointer text-surface-100'
              )}
            >
              {label}
            </label>
          )}
          {description && (
            <p id={descId} className="text-xs text-surface-400 leading-snug mt-0.5">
              {description}
            </p>
          )}
        </div>
      )}

      <button
        id={switchId}
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={ariaLabel || (!ariaLabelledBy && !label ? 'Toggle setting' : undefined)}
        aria-labelledby={ariaLabelledBy || (label ? labelId : undefined)}
        aria-describedby={description ? descId : undefined}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className={cx(
          'relative inline-flex min-h-[30px] min-w-[40px] shrink-0 items-center justify-end rounded-full',
          'touch-manipulation disabled:opacity-45 disabled:cursor-not-allowed',
          FOCUS_RING_CLASS
        )}
      >
        <span
          aria-hidden="true"
          className={cx(
            'relative inline-flex h-[20px] w-[36px] items-center rounded-full transition-colors duration-150',
            checked
              ? 'bg-surface-50'
              : 'bg-surface-800 shadow-[inset_0_0_0_1px_rgba(255,255,255,0.14)]'
          )}
        >
          <span
            className={cx(
              'inline-block h-[14px] w-[14px] rounded-full transition-transform duration-150 motion-reduce:transition-none',
              checked
                ? 'translate-x-[19px] bg-surface-950'
                : 'translate-x-[3px] bg-surface-400'
            )}
          />
        </span>
      </button>
    </div>
  );
}

// ---- ProgressBar ----

export interface ProgressBarProps {
  value: number;
  label: string;
  indeterminate?: boolean;
  size?: 'sm' | 'md';
  tone?: 'primary' | 'emerald';
  className?: string;
}

export function ProgressBar({
  value,
  label,
  indeterminate = false,
  size = 'md',
  tone = 'primary',
  className,
}: ProgressBarProps) {
  const clamped = Math.round(clampPercent(value));
  const fillClass = tone === 'emerald' ? 'bg-[#5cc993]' : 'bg-primary-500';

  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={indeterminate ? undefined : clamped}
      aria-valuetext={indeterminate ? 'Preparing…' : `${clamped}%`}
      className={cx(
        'w-full bg-white/[0.07] rounded-full overflow-hidden',
        size === 'sm' ? 'h-[3px]' : 'h-[5px]',
        className
      )}
    >
      {indeterminate ? (
        <div
          className={cx(
            'h-full w-2/5 rounded-full progress-indeterminate',
            fillClass
          )}
        />
      ) : (
        <div
          className={cx(
            'h-full rounded-full transition-[width] duration-200 ease-out',
            fillClass
          )}
          style={{ width: `${clamped}%` }}
        />
      )}
    </div>
  );
}

// ---- StatusBanner ----

export type StatusBannerTone = 'info' | 'warning' | 'success' | 'danger';

export interface StatusBannerProps {
  tone?: StatusBannerTone;
  title?: string;
  children: React.ReactNode;
  action?: React.ReactNode;
  onDismiss?: () => void;
  dismissLabel?: string;
  role?: 'status' | 'alert';
  compact?: boolean;
  className?: string;
}

const BANNER_STYLES: Record<StatusBannerTone, { container: string; title: string; dot: string }> = {
  info: {
    container: 'bg-surface-900 border-white/[0.09] text-surface-300',
    title: 'text-surface-100',
    dot: 'bg-primary-500',
  },
  warning: {
    container: 'bg-[#1c1710] border-[#e5a94c]/25 text-[#edd3a4]',
    title: 'text-[#f0be6e]',
    dot: 'bg-[#e5a94c]',
  },
  success: {
    container: 'bg-[#111c16] border-[#5cc993]/25 text-[#c9ebd8]',
    title: 'text-[#7ad9a8]',
    dot: 'bg-[#5cc993]',
  },
  danger: {
    container: 'bg-[#1d1213] border-[#ef6b6b]/30 text-[#f3c4c4]',
    title: 'text-[#f89696]',
    dot: 'bg-[#ef6b6b]',
  },
};

export function StatusBanner({
  tone = 'info',
  title,
  children,
  action,
  onDismiss,
  dismissLabel = 'Dismiss notice',
  role,
  compact = false,
  className,
}: StatusBannerProps) {
  const styles = BANNER_STYLES[tone];
  const resolvedRole = role || (tone === 'danger' ? 'alert' : 'status');

  return (
    <div
      role={resolvedRole}
      aria-live={resolvedRole === 'alert' ? 'assertive' : 'polite'}
      className={cx(
        'rounded-lg border flex items-center justify-between gap-3 flex-wrap',
        compact ? 'px-3 py-2' : 'px-3.5 py-2.5 items-start',
        styles.container,
        className
      )}
    >
      <div className={cx('flex gap-2.5 min-w-0 flex-1', compact ? 'items-center' : 'items-start')}>
        <span
          aria-hidden="true"
          className={cx(
            'h-2 w-2 rounded-full shrink-0',
            compact ? '' : 'mt-1.5',
            styles.dot
          )}
        />
        <div className="min-w-0 flex-1 text-xs leading-relaxed">
          {title && (
            <p className={cx('font-medium text-[13px] leading-snug', !compact && 'mb-0.5', styles.title)}>
              {title}
            </p>
          )}
          <div>{children}</div>
        </div>
      </div>

      {(action || onDismiss) && (
        <div className="flex items-center gap-2 shrink-0">
          {action}
          {onDismiss && (
            <button
              type="button"
              onClick={onDismiss}
              aria-label={dismissLabel}
              className={cx(
                'inline-flex items-center justify-center min-h-[28px] min-w-[28px] rounded-md',
                'text-surface-400 hover:text-surface-50 hover:bg-white/[0.07]',
                'transition-colors duration-150 touch-manipulation',
                FOCUS_RING_CLASS
              )}
            >
              <svg aria-hidden="true" className="h-3.5 w-3.5" viewBox="0 0 20 20" fill="currentColor">
                <path d="M6.28 5.22a.75.75 0 00-1.06 1.06L8.94 10l-3.72 3.72a.75.75 0 101.06 1.06L10 11.06l3.72 3.72a.75.75 0 101.06-1.06L11.06 10l3.72-3.72a.75.75 0 00-1.06-1.06L10 8.94 6.28 5.22z" />
              </svg>
            </button>
          )}
        </div>
      )}
    </div>
  );
}
