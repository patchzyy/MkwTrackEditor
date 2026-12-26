import type { ReactNode } from 'react';

function classNames(...values: Array<string | false | null | undefined>): string {
  return values.filter(Boolean).join(' ');
}

/**
 * Horizontal strip of controls.
 *
 * - `variant="inline"` (default): just a row, no chrome.
 * - `variant="bar"`: Unreal's main toolbar row, a full-width strip of icon + label buttons.
 * - `variant="floating"` (or `floating`): the dark chrome that sits over the 3D viewport.
 */
export function Toolbar({
  label,
  floating = false,
  variant,
  className,
  children,
}: {
  label: string;
  floating?: boolean;
  variant?: 'inline' | 'bar' | 'floating';
  className?: string;
  children: ReactNode;
}) {
  const resolved = variant ?? (floating ? 'floating' : 'inline');
  return (
    <div className={classNames('uiToolbar', resolved !== 'inline' && `uiToolbar--${resolved}`, className)} role="toolbar" aria-label={label}>
      {children}
    </div>
  );
}

/** Groups related toolbar controls so the separators land in sensible places. */
export function ToolbarGroup({ className, children }: { className?: string; children: ReactNode }) {
  return <div className={classNames('uiToolbarGroup', className)}>{children}</div>;
}

/** 1px vertical rule between toolbar groups. */
export function ToolbarSeparator() {
  return <span className="uiToolbarSeparator" role="separator" aria-orientation="vertical" />;
}

/** Pushes everything after it to the right-hand end of the toolbar. */
export function ToolbarSpacer() {
  return <span className="uiToolbarSpacer" aria-hidden="true" />;
}
