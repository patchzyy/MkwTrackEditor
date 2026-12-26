import { Focus, MoreHorizontal } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { IconButton } from '../components/Button';
import { Tooltip } from '../components/Tooltip';
import { MenuSurface, type MenuSection } from '../components/Menu';

/**
 * The "⋯" overflow menu. Everything destructive or rare lives in here so the inspector body
 * never grows a column of buttons.
 */
export function InspectorActionsMenu({ sections, label = 'More' }: { sections: MenuSection[]; label?: string }) {
  const anchorRef = useRef<HTMLButtonElement | null>(null);
  const [open, setOpen] = useState(false);
  const usable = sections.filter((section) => section.items.length > 0);
  const rect = open ? anchorRef.current?.getBoundingClientRect() : undefined;
  return (
    <>
      <IconButton
        ref={anchorRef}
        size="sm"
        variant="ghost"
        className="inspectorActionsButton"
        icon={<MoreHorizontal size={15} />}
        tooltip={label}
        tooltipSide="left"
        disabled={usable.length === 0}
        disabledReason="Nothing else to do with this selection"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
      />
      {open && rect && (
        <MenuSurface
          anchor={{ top: rect.top, left: rect.left, bottom: rect.bottom, right: rect.right }}
          align="end"
          sections={usable}
          label={label}
          minWidth={210}
          onClose={() => setOpen(false)}
        />
      )}
    </>
  );
}

export interface InspectorHeaderAction {
  id: string;
  label: string;
  icon: ReactNode;
  onClick: () => void;
  disabled?: boolean;
  /** Why it is disabled; replaces the label in the tooltip. */
  disabledReason?: string;
  danger?: boolean;
  shortcut?: string;
}

/** A name that edits in place: Enter or leaving the field renames, Escape cancels. */
function EditableName({ value, displayName, onRename }: { value: string; displayName?: string; onRename: (name: string) => void }) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  const commit = () => {
    setEditing(false);
    const next = draft.trim();
    if (next && next !== value) onRename(next);
    else setDraft(value);
  };
  return (
    <input
      className="inspectorHeaderName"
      type="text"
      value={editing ? draft : displayName ?? value}
      title={value}
      aria-label="Name"
      spellCheck={false}
      onFocus={() => setEditing(true)}
      onChange={(event) => setDraft(event.currentTarget.value)}
      onBlur={commit}
      onKeyDown={(event) => {
        if (event.key === 'Enter') event.currentTarget.blur();
        if (event.key === 'Escape') {
          event.stopPropagation();
          setDraft(value);
          requestAnimationFrame(() => (event.target as HTMLInputElement).blur());
        }
      }}
    />
  );
}

/**
 * The header every selection gets: a picture or type icon, the human name (editable where the
 * data has one), what kind of thing it is, one sentence on what it does in the game, and a
 * compact action row (Focus, Duplicate, Delete, then "⋯" for the rest).
 */
export function InspectorHeader({
  title,
  displayName,
  onRename,
  typeName,
  description,
  media,
  badge,
  chips,
  primary,
  onFocus,
  actions,
  sections,
}: {
  title: ReactNode;
  /** Show a friendly label until the user edits the file name. */
  displayName?: string;
  /** Makes a string title editable. */
  onRename?: (name: string) => void;
  /** Plain-language kind, shown under the name. */
  typeName?: string;
  /** One short sentence on what this does in the game, shown under the name. */
  description?: string;
  /** Thumbnail or type icon. Never a text label. */
  media?: ReactNode;
  /** Short status next to the kind, e.g. "3 meshes". */
  badge?: ReactNode;
  /** Small facts shown as pills under the header. Falsy entries are dropped. */
  chips?: Array<string | null | false | undefined>;
  /** The one action worth a button of its own; rendered as an icon button like `actions`. */
  primary?: { label: string; icon?: ReactNode; onClick: () => void; disabled?: boolean; hint?: string };
  /** Frames the selection in the viewport. */
  onFocus?: () => void;
  actions?: InspectorHeaderAction[];
  sections: MenuSection[];
}) {
  const all: InspectorHeaderAction[] = [
    ...(onFocus ? [{ id: 'focus', label: 'Focus in the viewport', icon: <Focus size={14} />, onClick: onFocus, shortcut: 'F' }] : []),
    ...(primary ? [{ id: 'primary', label: primary.label, icon: primary.icon, onClick: primary.onClick, disabled: primary.disabled, disabledReason: primary.hint } as InspectorHeaderAction] : []),
    ...(actions ?? []),
  ];
  const shownChips = (chips ?? []).filter((chip): chip is string => typeof chip === 'string' && chip.length > 0);
  const hasMenu = sections.some((section) => section.items.length > 0);
  return (
    <header className="inspectorHeader">
      <div className="inspectorHeaderRow">
        {media && <div className="inspectorHeaderMedia">{media}</div>}
        <div className="inspectorHeaderCopy">
          {onRename && typeof title === 'string' ? (
            <EditableName value={title} displayName={displayName} onRename={onRename} />
          ) : (
            <h3 className="inspectorHeaderTitle">{title}</h3>
          )}
          {(typeName || badge) && (
            <p className="inspectorHeaderMeta">
              {typeName && <span className="inspectorHeaderType">{typeName}</span>}
              {badge && <span className="inspectorHeaderBadge">{badge}</span>}
            </p>
          )}
        </div>
        {(all.length > 0 || hasMenu) && (
          <div className="inspectorHeaderActions">
            {all.map((action) => (
              <IconButton
                key={action.id}
                size="sm"
                variant="ghost"
                className={action.danger ? 'is-danger' : undefined}
                icon={action.icon}
                tooltip={action.label}
                shortcut={action.shortcut}
                tooltipSide="bottom"
                disabled={action.disabled}
                disabledReason={action.disabledReason}
                onClick={action.onClick}
              />
            ))}
            {hasMenu && <InspectorActionsMenu sections={sections} />}
          </div>
        )}
      </div>
      {description && (
        <Tooltip label={description} side="bottom" className="inspectorHeaderSummaryTip">
          <p className="inspectorHeaderSummary">{description}</p>
        </Tooltip>
      )}
      {shownChips.length > 0 && (
        <div className="inspectorHeaderChips">
          {shownChips.map((chip) => (
            <span className="inspectorHeaderChip" key={chip}>
              {chip}
            </span>
          ))}
        </div>
      )}
    </header>
  );
}
