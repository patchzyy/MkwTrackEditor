import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent, type ReactNode } from 'react';
import {
  Box,
  Boxes,
  Settings2,
  Check,
  ChevronDown,
  ChevronRight,
  Clapperboard,
  Copy,
  Crosshair,
  Eye,
  EyeOff,
  Flag,
  FlagTriangleRight,
  Folder,
  FolderOpen,
  ListFilter,
  MapPin,
  Milestone,
  Orbit,
  Package,
  Pencil,
  RotateCcw,
  Route,
  Scan,
  Search,
  Shapes,
  SquareDashed,
  Swords,
  Target,
  Trash2,
  TriangleAlert,
  Video,
  Waypoints,
  X,
} from 'lucide-react';
import { ContextMenu, MenuSurface, type MenuItem, type MenuSection } from '../components/Menu';
import { computeTreeWindow } from '../components/treeModel';
import { resolveEditorShortcut } from '../state/useEditorShortcuts';
import { objectIcon } from '../contentBrowser/assetIcons';
import { getObjectInfo } from '../objects/objectInfo';
import {
  CATEGORY_LABELS,
  allFolderIds,
  ancestorsOf,
  buildOutliner,
  clickSelection,
  collectItems,
  defaultObjectName,
  filterOutliner,
  flattenOutliner,
  meshEditStateFromEdits,
  plural,
  rangeKeys,
  typeAheadMatch,
  type OutlinerIconKey,
  type OutlinerNode,
  type OutlinerRow,
} from './outlinerModel';
import type { OutlinerCategory, OutlinerKey, WorldOutlinerProps } from './types';
import './outliner.css';

const ROW_HEIGHT = 22;
const INDENT_PX = 12;
const EMPTY_CATEGORIES: ReadonlySet<OutlinerCategory> = new Set();
const EMPTY_KEYS: ReadonlySet<OutlinerKey> = new Set();

const ICONS: Record<OutlinerIconKey, (size: number) => ReactNode> = {
  folder: (size) => <Folder size={size} />,
  start: (size) => <Flag size={size} />,
  object: (size) => <Box size={size} />,
  checkpoint: (size) => <Milestone size={size} />,
  finishLine: (size) => <FlagTriangleRight size={size} />,
  keyCheckpoint: (size) => <Milestone size={size} />,
  respawn: (size) => <RotateCcw size={size} />,
  driverPoint: (size) => <Route size={size} />,
  itemPoint: (size) => <Waypoints size={size} />,
  routePoint: (size) => <MapPin size={size} />,
  area: (size) => <SquareDashed size={size} />,
  gravity: (size) => <Orbit size={size} />,
  cannon: (size) => <Crosshair size={size} />,
  camera: (size) => <Video size={size} />,
  openingCamera: (size) => <Clapperboard size={size} />,
  goalCamera: (size) => <Target size={size} />,
  battle: (size) => <Swords size={size} />,
  mesh: (size) => <Shapes size={size} />,
  placed: (size) => <Package size={size} />,
};

/** The icon a category shows in the filter menu. */
const CATEGORY_ICONS: Record<OutlinerCategory, OutlinerIconKey> = {
  start: 'start',
  objects: 'object',
  checkpoints: 'checkpoint',
  respawns: 'respawn',
  driverRoutes: 'driverPoint',
  itemRoutes: 'itemPoint',
  objectRoutes: 'routePoint',
  areas: 'area',
  cannons: 'cannon',
  cameras: 'camera',
  battle: 'battle',
  trackModel: 'mesh',
};

function classNames(...values: Array<string | false | null | undefined>): string {
  return values.filter(Boolean).join(' ');
}

function isTypingTarget(target: EventTarget | null): boolean {
  const element = target as HTMLElement | null;
  return !!element && (element.tagName === 'INPUT' || element.tagName === 'TEXTAREA' || element.tagName === 'SELECT' || element.isContentEditable);
}

/**
 * The World Outliner: every thing in the track in one searchable, virtualised tree, like
 * Unreal's. Controlled: selection and visibility live with the caller; search, the kind
 * filter, expansion and the keyboard cursor are local. See `types.ts` for how to mount it.
 */
export function WorldOutliner({
  track,
  meshes,
  placedMeshes,
  meshEditState,
  issues,
  selection,
  primary = null,
  hiddenCategories = EMPTY_CATEGORIES,
  hiddenItems = EMPTY_KEYS,
  objectName = defaultObjectName,
  onSelect,
  onFocus,
  onToggleVisibility,
  onDuplicate,
  onDelete,
  onRename,
  onOpenTrackSettings,
  trackSettingsActive = false,
  className,
}: WorldOutlinerProps) {
  const file = track?.kmpFile ?? null;
  const placed = placedMeshes ?? track?.importedMeshes;
  const meshEdits = track?.meshEdits;
  const editState = useMemo(() => meshEditState ?? meshEditStateFromEdits(meshEdits), [meshEditState, meshEdits]);

  const tree = useMemo(
    () => buildOutliner({ file, meshes, placedMeshes: placed, meshEditState: editState, issues, objectName }),
    [file, meshes, placed, editState, issues, objectName],
  );

  const [query, setQuery] = useState('');
  const [kindFilter, setKindFilter] = useState<ReadonlySet<OutlinerCategory> | null>(null);
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());
  const [cursorId, setCursorId] = useState<string | null>(null);
  const [anchorId, setAnchorId] = useState<string | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number; node: OutlinerNode } | null>(null);
  const [filterMenu, setFilterMenu] = useState<{ top: number; left: number; bottom: number; right: number } | null>(null);
  const [renaming, setRenaming] = useState<OutlinerKey | null>(null);
  const [pendingReveal, setPendingReveal] = useState<string | null>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [viewportHeight, setViewportHeight] = useState(400);

  const listRef = useRef<HTMLDivElement | null>(null);
  const emittedPrimaryRef = useRef<OutlinerKey | null>(null);
  const typeAheadRef = useRef<{ text: string; at: number }>({ text: '', at: 0 });

  const searching = query.trim().length > 0;
  const filtered = useMemo(() => filterOutliner(tree, query, kindFilter), [tree, query, kindFilter]);
  const effectiveExpanded = useMemo(() => (searching ? allFolderIds(filtered) : expanded), [searching, filtered, expanded]);
  const rows = useMemo(() => flattenOutliner(filtered, effectiveExpanded), [filtered, effectiveExpanded]);
  const rowIndexById = useMemo(() => new Map(rows.map((row, index) => [row.node.id, index])), [rows]);
  const selectedSet = useMemo(() => new Set(selection), [selection]);
  const presentCategories = useMemo(() => tree.map((node) => node.category), [tree]);
  const itemCount = useMemo(() => tree.reduce((sum, node) => sum + node.keys.length, 0), [tree]);

  useLayoutEffect(() => {
    const element = listRef.current;
    if (!element || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => setViewportHeight(element.clientHeight));
    observer.observe(element);
    setViewportHeight(element.clientHeight);
    return () => observer.disconnect();
  }, []);

  // A selection made somewhere else (a viewport click) opens its folders and scrolls to it.
  useEffect(() => {
    if (primary === emittedPrimaryRef.current) return;
    emittedPrimaryRef.current = primary;
    if (!primary) return;
    const path = ancestorsOf(tree, primary);
    setExpanded((current) => {
      if (path.every((id) => current.has(id))) return current;
      const next = new Set(current);
      for (const id of path) next.add(id);
      return next;
    });
    setCursorId(primary);
    setAnchorId(primary);
    setPendingReveal(primary);
  }, [primary, tree]);

  useEffect(() => {
    if (!pendingReveal) return;
    const index = rowIndexById.get(pendingReveal);
    if (index !== undefined) scrollRowIntoView(index);
    setPendingReveal(null);
  }, [pendingReveal, rowIndexById]);

  function scrollRowIntoView(index: number) {
    const element = listRef.current;
    if (!element) return;
    const top = index * ROW_HEIGHT;
    if (top < element.scrollTop) element.scrollTop = top;
    else if (top + ROW_HEIGHT > element.scrollTop + element.clientHeight) element.scrollTop = top + ROW_HEIGHT - element.clientHeight;
  }

  function emitSelection(keys: OutlinerKey[], mode: 'replace' | 'add' | 'toggle' | 'range', preferred: OutlinerKey | null) {
    const primaryKey = preferred && keys.includes(preferred) ? preferred : keys.at(-1) ?? null;
    emittedPrimaryRef.current = primaryKey;
    onSelect(keys, { primary: primaryKey, mode });
  }

  function toggleExpanded(node: OutlinerNode, force?: boolean) {
    if (searching) return;
    setExpanded((current) => {
      const next = new Set(current);
      const open = force ?? !next.has(node.id);
      if (open) next.add(node.id);
      else next.delete(node.id);
      return next;
    });
  }

  function setSubtreeExpanded(node: OutlinerNode, open: boolean) {
    const ids = allFolderIds([node]);
    setExpanded((current) => {
      const next = new Set(current);
      for (const id of ids) {
        if (open) next.add(id);
        else next.delete(id);
      }
      return next;
    });
  }

  function handleRowClick(row: OutlinerRow, event: ReactMouseEvent) {
    const result = clickSelection(selection, rows, row.node, { ctrl: event.ctrlKey || event.metaKey, shift: event.shiftKey }, anchorId);
    if (!event.shiftKey) setAnchorId(row.node.id);
    setCursorId(row.node.id);
    emitSelection(result.keys, result.mode, row.node.key ?? row.node.keys[0] ?? null);
  }

  function moveCursor(index: number, extend: boolean) {
    const row = rows[Math.max(0, Math.min(rows.length - 1, index))];
    if (!row) return;
    setCursorId(row.node.id);
    scrollRowIntoView(rowIndexById.get(row.node.id) ?? 0);
    if (extend && anchorId) {
      emitSelection(rangeKeys(rows, anchorId, row.node.id), 'range', row.node.key);
      return;
    }
    setAnchorId(row.node.id);
    emitSelection([...row.node.keys], 'replace', row.node.key ?? row.node.keys[0] ?? null);
  }

  function rowHidden(node: OutlinerNode): boolean {
    if (node.kind === 'category') return hiddenCategories.has(node.category);
    return node.keys.length > 0 && node.keys.every((key) => hiddenItems.has(key));
  }

  function setNodeVisible(node: OutlinerNode, visible: boolean) {
    if (!onToggleVisibility) return;
    if (node.kind === 'category') onToggleVisibility({ categories: [node.category], keys: [], visible });
    else onToggleVisibility({ categories: [], keys: [...node.keys], visible });
  }

  function focusKeys(keys: readonly OutlinerKey[]) {
    if (keys.length > 0) onFocus?.([...keys]);
  }

  function handleKeyDown(event: ReactKeyboardEvent<HTMLDivElement>) {
    if (isTypingTarget(event.target)) return;
    const cursorIndex = cursorId ? rowIndexById.get(cursorId) ?? -1 : -1;
    const cursor = cursorIndex >= 0 ? rows[cursorIndex] : null;
    const ctrl = event.ctrlKey || event.metaKey;
    const handled = (() => {
      switch (event.key) {
        case 'ArrowDown':
          moveCursor(cursorIndex + 1, event.shiftKey);
          return true;
        case 'ArrowUp':
          moveCursor(cursorIndex < 0 ? 0 : cursorIndex - 1, event.shiftKey);
          return true;
        case 'Home':
          moveCursor(0, event.shiftKey);
          return true;
        case 'End':
          moveCursor(rows.length - 1, event.shiftKey);
          return true;
        case 'ArrowRight':
          if (!cursor) return false;
          if (cursor.expandable && !cursor.expanded) toggleExpanded(cursor.node, true);
          else if (cursor.expanded) moveCursor(cursorIndex + 1, false);
          return true;
        case 'ArrowLeft': {
          if (!cursor) return false;
          if (cursor.expanded) toggleExpanded(cursor.node, false);
          else if (cursor.parentId) moveCursor(rowIndexById.get(cursor.parentId) ?? cursorIndex, false);
          return true;
        }
        case 'Enter':
          focusKeys(selection);
          return true;
        case 'Delete':
          if (!onDelete || selection.length === 0) return false;
          onDelete([...selection]);
          return true;
        case 'F2':
          if (!cursor?.node.renamable || !onRename || !cursor.node.key) return false;
          setRenaming(cursor.node.key);
          return true;
        case 'Escape':
          if (!searching) return false;
          setQuery('');
          return true;
        default:
          break;
      }
      if (ctrl && event.key.toLowerCase() === 'a') {
        emitSelection(filtered.flatMap((node) => node.keys), 'replace', primary);
        return true;
      }
      if (ctrl && event.key.toLowerCase() === 'd' && onDuplicate && selection.length > 0) {
        onDuplicate([...selection]);
        return true;
      }
      if (ctrl || event.altKey || event.key.length !== 1) return false;
      const now = performance.now();
      const buffer = now - typeAheadRef.current.at < 700 ? typeAheadRef.current.text : '';
      if (!buffer && resolveEditorShortcut(event, { cameraLook: false })) return false;
      if (event.key === ' ' && !buffer) return false;
      const text = buffer + event.key;
      typeAheadRef.current = { text, at: now };
      const match = typeAheadMatch(rows, text, buffer ? Math.max(0, cursorIndex) : cursorIndex + 1);
      if (match >= 0) moveCursor(match, false);
      return true;
    })();
    if (handled) {
      event.preventDefault();
      event.stopPropagation();
    }
  }

  function openContextMenu(row: OutlinerRow, event: ReactMouseEvent) {
    event.preventDefault();
    event.stopPropagation();
    const inSelection = row.node.keys.length > 0 && row.node.keys.every((key) => selectedSet.has(key));
    if (!inSelection) {
      setAnchorId(row.node.id);
      emitSelection([...row.node.keys], 'replace', row.node.key ?? row.node.keys[0] ?? null);
    }
    setCursorId(row.node.id);
    setMenu({ x: event.clientX, y: event.clientY, node: row.node });
  }

  function menuSections(node: OutlinerNode): MenuSection[] {
    const selected = node.keys.every((key) => selectedSet.has(key)) && selection.length > 0 ? [...selection] : [...node.keys];
    const many = selected.length > 1;
    const hidden = rowHidden(node);
    const main: MenuItem[] = [
      { id: 'focus', label: 'Focus', icon: <Scan size={14} />, shortcut: 'F', disabled: selected.length === 0, onSelect: () => focusKeys(selected) },
    ];
    if (node.renamable && onRename && node.key) {
      main.push({ id: 'rename', label: 'Rename', icon: <Pencil size={14} />, shortcut: 'F2', onSelect: () => setRenaming(node.key) });
    }
    if (onDuplicate) {
      main.push({ id: 'duplicate', label: many ? `Duplicate ${selected.length} items` : 'Duplicate', icon: <Copy size={14} />, shortcut: 'Ctrl+D', disabled: selected.length === 0, onSelect: () => onDuplicate(selected) });
    }
    if (onDelete) {
      main.push({ id: 'delete', label: many ? `Delete ${selected.length} items` : 'Delete', icon: <Trash2 size={14} />, shortcut: 'Delete', danger: true, disabled: selected.length === 0, onSelect: () => onDelete(selected) });
    }

    const more: MenuItem[] = [];
    if (onToggleVisibility) {
      more.push({
        id: 'visibility',
        label: hidden ? 'Show' : 'Hide',
        icon: hidden ? <Eye size={14} /> : <EyeOff size={14} />,
        onSelect: () => (node.kind === 'item' && many ? onToggleVisibility({ categories: [], keys: selected, visible: hidden }) : setNodeVisible(node, hidden)),
      });
    }
    if (node.kind === 'item') {
      const sameKind = collectItems(tree).filter((candidate) => candidate.kindId === node.kindId).map((candidate) => candidate.key!);
      more.push({
        id: 'select-kind',
        label: `Select all ${node.kindPlural}`,
        icon: <Boxes size={14} />,
        onSelect: () => emitSelection(sameKind, 'replace', node.key),
      });
    } else {
      more.push(
        { id: 'expand', label: 'Expand all', icon: <FolderOpen size={14} />, onSelect: () => setSubtreeExpanded(node, true) },
        { id: 'collapse', label: 'Collapse all', icon: <Folder size={14} />, onSelect: () => setSubtreeExpanded(node, false) },
      );
    }
    return [
      { id: 'main', items: main },
      { id: 'more', items: more },
    ];
  }

  // The list can shrink under a stale scroll position (a search); window from where it really is.
  const effectiveScrollTop = Math.min(scrollTop, Math.max(0, rows.length * ROW_HEIGHT - viewportHeight));
  const window_ = computeTreeWindow(rows.length, effectiveScrollTop, viewportHeight, ROW_HEIGHT);
  const visibleRows = rows.slice(window_.start, window_.end);
  const filterActive = kindFilter !== null && presentCategories.some((category) => !kindFilter.has(category));

  return (
    <div className={classNames('worldOutliner', className)}>
      <div className="worldOutlinerToolbar">
        <label className="worldOutlinerSearch">
          <Search size={13} aria-hidden />
          <input
            type="text"
            placeholder="Search..."
            aria-label="Search the outliner"
            value={query}
            onChange={(event) => {
              setQuery(event.currentTarget.value);
              if (listRef.current) listRef.current.scrollTop = 0;
              setScrollTop(0);
            }}
            onKeyDown={(event) => {
              if (event.key === 'Escape' && query) {
                event.preventDefault();
                event.stopPropagation();
                setQuery('');
              } else if (event.key === 'ArrowDown') {
                event.preventDefault();
                listRef.current?.focus();
                moveCursor(0, false);
              }
            }}
          />
          {query && (
            <button type="button" className="worldOutlinerClear" aria-label="Clear search" onClick={() => setQuery('')}>
              <X size={12} />
            </button>
          )}
        </label>
        <button
          type="button"
          className={classNames('worldOutlinerFilterButton', filterActive && 'is-active')}
          aria-label="Filter by kind"
          title="Filter by kind"
          aria-haspopup="menu"
          onClick={(event) => {
            const rect = event.currentTarget.getBoundingClientRect();
            setFilterMenu(filterMenu ? null : { top: rect.top, left: rect.left, bottom: rect.bottom + 2, right: rect.right });
          }}
        >
          <ListFilter size={14} />
        </button>
      </div>

      {onOpenTrackSettings && file && (
        <button
          type="button"
          className={classNames('worldOutlinerRow', 'worldOutlinerPinned', trackSettingsActive && 'is-selected')}
          title="Laps, the starting grid, speed and the sun flare"
          onClick={onOpenTrackSettings}
        >
          <span className="worldOutlinerIcon">
            <Settings2 size={13} aria-hidden="true" />
          </span>
          <span className="worldOutlinerLabel">Track settings</span>
        </button>
      )}

      <div
        ref={listRef}
        className="worldOutlinerList"
        role="tree"
        aria-label="Outliner"
        aria-multiselectable
        tabIndex={0}
        onScroll={(event) => setScrollTop(event.currentTarget.scrollTop)}
        onKeyDown={handleKeyDown}
        onMouseDown={(event) => {
          // Clicking the empty area under the rows clears the selection, as in Unreal.
          if (event.target === event.currentTarget || (event.target as HTMLElement).classList.contains('worldOutlinerSpacer')) {
            if (selection.length > 0 && event.button === 0) emitSelection([], 'replace', null);
          }
        }}
      >
        {rows.length === 0 ? (
          <p className="worldOutlinerEmpty">{tree.length === 0 ? 'Open a track to see what is in it.' : 'Nothing matches.'}</p>
        ) : (
          <div className="worldOutlinerSpacer" style={{ height: `${window_.totalHeight}px` }}>
            <div className="worldOutlinerRows" style={{ transform: `translateY(${window_.offsetY}px)` }}>
              {visibleRows.map((row) => (
                <OutlinerRowView
                  key={row.node.id}
                  row={row}
                  selected={row.node.keys.length > 0 && row.node.keys.every((key) => selectedSet.has(key))}
                  primary={row.node.key !== null && row.node.key === primary}
                  cursor={row.node.id === cursorId}
                  hidden={rowHidden(row.node)}
                  inheritedHidden={hiddenCategories.has(row.node.category) || (row.node.key !== null && hiddenItems.has(row.node.key))}
                  canToggleVisibility={!!onToggleVisibility}
                  renaming={renaming !== null && renaming === row.node.key}
                  searching={searching}
                  onClick={(event) => handleRowClick(row, event)}
                  onDoubleClick={() => (row.node.kind === 'item' ? focusKeys(row.node.keys) : toggleExpanded(row.node))}
                  onContextMenu={(event) => openContextMenu(row, event)}
                  onToggleExpanded={() => toggleExpanded(row.node)}
                  onToggleVisible={() => setNodeVisible(row.node, rowHidden(row.node))}
                  onRename={(name) => {
                    setRenaming(null);
                    if (row.node.key && name.trim() && name.trim() !== row.node.label) onRename?.(row.node.key, name.trim());
                    listRef.current?.focus();
                  }}
                />
              ))}
            </div>
          </div>
        )}
      </div>

      <div className="worldOutlinerFooter">
        {plural(itemCount, 'item')}
        {selection.length > 0 && <span> ({selection.length} selected)</span>}
      </div>

      {menu && <ContextMenu x={menu.x} y={menu.y} sections={menuSections(menu.node)} onClose={() => setMenu(null)} label={`${menu.node.label} actions`} />}

      {filterMenu && (
        <MenuSurface anchor={filterMenu} align="end" onClose={() => setFilterMenu(null)} label="Filter by kind" minWidth={200}>
          <div className="uiMenuSection">
            <div className="uiMenuSectionTitle">Show</div>
            <FilterItem label="Everything" checked={!filterActive} onToggle={() => setKindFilter(null)} />
            <div className="uiMenuSeparator" role="separator" />
            {presentCategories.map((category) => (
              <FilterItem
                key={category}
                label={CATEGORY_LABELS[category]}
                icon={ICONS[CATEGORY_ICONS[category]](14)}
                checked={!kindFilter || kindFilter.has(category)}
                onToggle={() =>
                  setKindFilter((current) => {
                    const next = new Set(current ?? presentCategories);
                    if (next.has(category)) next.delete(category);
                    else next.add(category);
                    return presentCategories.every((present) => next.has(present)) ? null : next;
                  })
                }
              />
            ))}
          </div>
        </MenuSurface>
      )}
    </div>
  );
}

function FilterItem({ label, icon, checked, onToggle }: { label: string; icon?: ReactNode; checked: boolean; onToggle: () => void }) {
  return (
    <button type="button" role="menuitemcheckbox" aria-checked={checked} className="uiMenuItem worldOutlinerFilterItem" onClick={onToggle}>
      <span className="worldOutlinerFilterCheck">{checked && <Check size={13} />}</span>
      {icon && <span className="uiMenuItemIcon">{icon}</span>}
      <span className="uiMenuItemLabel">{label}</span>
    </button>
  );
}

interface OutlinerRowViewProps {
  row: OutlinerRow;
  selected: boolean;
  primary: boolean;
  cursor: boolean;
  hidden: boolean;
  inheritedHidden: boolean;
  canToggleVisibility: boolean;
  renaming: boolean;
  searching: boolean;
  onClick: (event: ReactMouseEvent) => void;
  onDoubleClick: () => void;
  onContextMenu: (event: ReactMouseEvent) => void;
  onToggleExpanded: () => void;
  onToggleVisible: () => void;
  onRename: (name: string) => void;
}

function OutlinerRowView({
  row,
  selected,
  primary,
  cursor,
  hidden,
  inheritedHidden,
  canToggleVisibility,
  renaming,
  searching,
  onClick,
  onDoubleClick,
  onContextMenu,
  onToggleExpanded,
  onToggleVisible,
  onRename,
}: OutlinerRowViewProps) {
  const { node } = row;
  const icon = node.icon === 'folder' ? (row.expanded ? <FolderOpen size={14} /> : <Folder size={14} />) : node.objectId !== null ? <ObjectIcon objectId={node.objectId} /> : ICONS[node.icon](14);
  const tooltip = node.detail && node.kind === 'item' ? `${node.label} (${node.detail})` : node.label;
  return (
    <div
      className={classNames(
        'worldOutlinerRow',
        node.kind === 'category' && 'is-category',
        node.kind !== 'item' && 'is-folder',
        selected && 'is-selected',
        primary && 'is-primary',
        cursor && 'is-cursor',
        (hidden || inheritedHidden) && 'is-hidden',
        node.muted && 'is-muted',
      )}
      role="treeitem"
      aria-level={row.depth + 1}
      aria-selected={selected}
      aria-expanded={row.expandable ? row.expanded : undefined}
      data-outliner-id={node.id}
      onClick={onClick}
      onDoubleClick={onDoubleClick}
      onContextMenu={onContextMenu}
    >
      <span className="worldOutlinerEyeCell">
        {canToggleVisibility && (
          <button
            type="button"
            className={classNames('worldOutlinerEye', hidden && 'is-off')}
            tabIndex={-1}
            aria-label={hidden ? `Show ${node.label}` : `Hide ${node.label}`}
            title={hidden ? 'Show in the viewport' : 'Hide in the viewport'}
            onClick={(event) => {
              event.stopPropagation();
              onToggleVisible();
            }}
            onDoubleClick={(event) => event.stopPropagation()}
          >
            {hidden ? <EyeOff size={13} /> : <Eye size={13} />}
          </button>
        )}
      </span>
      <span className="worldOutlinerIndent" style={{ width: `${row.depth * INDENT_PX}px` }} />
      <span className="worldOutlinerTwisty">
        {row.expandable && !searching && (
          <button
            type="button"
            tabIndex={-1}
            aria-label={row.expanded ? `Collapse ${node.label}` : `Expand ${node.label}`}
            onClick={(event) => {
              event.stopPropagation();
              onToggleExpanded();
            }}
            onDoubleClick={(event) => event.stopPropagation()}
          >
            {row.expanded ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
          </button>
        )}
        {row.expandable && searching && <ChevronDown size={12} className="worldOutlinerTwistyStatic" />}
      </span>
      <span className={classNames('worldOutlinerIcon', node.kind !== 'item' && 'is-folder')}>{icon}</span>
      {node.accent && <span className="worldOutlinerSwatch" style={{ background: node.accent }} />}
      {renaming ? (
        <RenameField initial={node.label} onDone={onRename} />
      ) : (
        <span className="worldOutlinerLabel" title={tooltip}>
          {node.label}
        </span>
      )}
      {node.issueLevel && (
        <span className={classNames('worldOutlinerIssue', node.issueLevel === 'error' && 'is-error')} title={node.issueLevel === 'error' ? 'Has a problem that will break the track' : 'Has a warning'}>
          <TriangleAlert size={12} />
        </span>
      )}
      {node.detail && <span className="worldOutlinerDetail">{node.detail}</span>}
    </div>
  );
}

function ObjectIcon({ objectId }: { objectId: number }) {
  const Icon = objectIcon(objectId, getObjectInfo(objectId).category);
  return <Icon size={14} />;
}

function RenameField({ initial, onDone }: { initial: string; onDone: (name: string) => void }) {
  const [value, setValue] = useState(initial);
  const doneRef = useRef(false);
  const finish = (name: string) => {
    if (doneRef.current) return;
    doneRef.current = true;
    onDone(name);
  };
  return (
    <input
      className="worldOutlinerRename"
      autoFocus
      value={value}
      aria-label="New name"
      onFocus={(event) => event.currentTarget.select()}
      onChange={(event) => setValue(event.currentTarget.value)}
      onClick={(event) => event.stopPropagation()}
      onDoubleClick={(event) => event.stopPropagation()}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.key === 'Enter') finish(value);
        if (event.key === 'Escape') finish(initial);
      }}
      onBlur={() => finish(value)}
    />
  );
}
