import { ChevronDown } from 'lucide-react';
import { forwardRef, type ButtonHTMLAttributes, type ReactNode } from 'react';
import { Tooltip, type TooltipSide } from './Tooltip';

/** `play` is the green Play button; `ghost` has no fill until hovered. */
export type ButtonVariant = 'default' | 'primary' | 'ghost' | 'danger' | 'play';
export type ButtonSize = 'sm' | 'md';

interface BaseButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'title'> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  /** Leading icon. Use 16px lucide icons for `md`, 14px for `sm`. */
  icon?: ReactNode;
  /** Pressed / selected look, mirrored to `aria-pressed`. */
  active?: boolean;
  /** Tooltip text. Also used as the accessible name when there is no visible label. */
  tooltip?: string;
  /** Muted second paragraph in the tooltip, under `tooltip` as its title line. */
  tooltipDescription?: ReactNode;
  /** Trailing dropdown caret, for buttons that open a menu. */
  caret?: boolean;
  /** Keyboard shortcut shown in the tooltip, e.g. `"Ctrl+Z"`. */
  shortcut?: string;
  tooltipSide?: TooltipSide;
  /** Explains a disabled button. Replaces `tooltip` while `disabled` is true. */
  disabledReason?: string;
}

function classNames(...values: Array<string | false | null | undefined>): string {
  return values.filter(Boolean).join(' ');
}

/**
 * Text (optionally icon + text) button. `className` is appended, so legacy class names such
 * as `button` keep working while call sites migrate.
 */
export const Button = forwardRef<HTMLButtonElement, BaseButtonProps>(function Button(
  {
    variant = 'default',
    size = 'md',
    icon,
    active,
    tooltip,
    tooltipDescription,
    caret = false,
    shortcut,
    tooltipSide = 'bottom',
    disabledReason,
    className,
    children,
    disabled,
    type,
    'aria-label': ariaLabel,
    ...rest
  },
  ref,
) {
  const label = disabled && disabledReason ? disabledReason : tooltip;
  const button = (
    <button
      ref={ref}
      type={type ?? 'button'}
      className={classNames(
        'uiButton',
        `uiButton--${variant}`,
        `uiButton--${size}`,
        active && 'is-active',
        caret && 'has-caret',
        className,
      )}
      aria-pressed={active === undefined ? undefined : active}
      aria-label={ariaLabel ?? (children ? undefined : tooltip)}
      disabled={disabled}
      {...rest}
    >
      {icon}
      {children !== undefined && children !== null && children !== false && <span className="uiButtonLabel">{children}</span>}
      {caret && <ChevronDown className="uiButtonCaret" size={12} aria-hidden="true" />}
    </button>
  );
  if (!label) return button;
  // A disabled button emits no pointer events, so the tooltip has to sit on the wrapper.
  return (
    <Tooltip
      label={label}
      description={disabled && disabledReason ? undefined : tooltipDescription}
      shortcut={disabled ? undefined : shortcut}
      side={tooltipSide}
      className={disabled ? 'uiTooltipAnchor--overlay' : undefined}
    >
      {button}
    </Tooltip>
  );
});

/** Square icon-only button. `tooltip` is required so it always has an accessible name. */
export const IconButton = forwardRef<HTMLButtonElement, Omit<BaseButtonProps, 'children' | 'icon'> & { icon: ReactNode; tooltip: string }>(
  function IconButton({ className, icon, ...rest }, ref) {
    return (
      <Button ref={ref} className={classNames('uiIconButton', className)} icon={icon} {...rest} />
    );
  },
);

/**
 * Unreal toolbar button: an icon, optionally with a `label` beside it and a dropdown `caret`.
 * No fill until hovered; `active` gives the pressed look. Icon-only when there is no label.
 */
export const ToolButton = forwardRef<HTMLButtonElement, Omit<BaseButtonProps, 'children'> & { tooltip: string; label?: ReactNode }>(
  function ToolButton({ className, tooltipSide = 'bottom', label, ...rest }, ref) {
    const labelled = label !== undefined && label !== null && label !== false;
    return (
      <Button
        ref={ref}
        className={classNames('uiToolButton', labelled && 'uiToolButton--labelled', className)}
        tooltipSide={tooltipSide}
        {...rest}
      >
        {labelled ? label : undefined}
      </Button>
    );
  },
);
