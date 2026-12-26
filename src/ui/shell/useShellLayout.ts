import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import {
  DEFAULT_SHELL_LAYOUT,
  DRAWER_MIN_HEIGHT,
  OUTLINER_MAX_SHARE,
  OUTLINER_MIN_SHARE,
  SHELL_LAYOUT_STORAGE_KEY,
  clamp,
  clickDrawerTab,
  fitDrawerHeight,
  fitSideWidth,
  fitShellLayout,
  type DockPanel,
  parseShellLayout,
  showDrawerTab,
  type DrawerTab,
  type ShellLayout,
  type SideTab,
} from './shellLayout';

type Drag =
  | { kind: 'side' | 'outlinerWidth'; startX: number; start: number; sign: number; reserve: number }
  | { kind: 'drawer'; startY: number; start: number }
  | { kind: 'outliner'; startY: number; start: number; columnHeight: number };

function readStored(): ShellLayout {
  if (typeof window === 'undefined') return DEFAULT_SHELL_LAYOUT;
  try {
    return parseShellLayout(window.localStorage.getItem(SHELL_LAYOUT_STORAGE_KEY));
  } catch {
    return DEFAULT_SHELL_LAYOUT;
  }
}

/**
 * Sizes, collapse state and tabs of the level editor's docks, persisted to local storage, plus the
 * drag handlers of the three splits. While a playtest runs the docks are drawn closed without
 * touching (or saving) the user's own layout.
 */
export function useShellLayout() {
  const [preferred, setLayout] = useState<ShellLayout>(readStored);
  const [frame, setFrame] = useState<DOMRectReadOnly | null>(null);
  const layout = fitShellLayout(preferred, frame?.width ?? 1280, frame?.height ?? 800);
  const [docking, setDocking] = useState<DockPanel | null>(null);
  const [docksHidden, setDocksHidden] = useState(false);
  const [dragging, setDragging] = useState<Drag['kind'] | null>(null);
  const dragRef = useRef<Drag | null>(null);
  const bodyRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!bodyRef.current) return;
    const observer = new ResizeObserver(([entry]) => setFrame(entry.contentRect));
    observer.observe(bodyRef.current);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    try {
      window.localStorage.setItem(SHELL_LAYOUT_STORAGE_KEY, JSON.stringify(preferred));
    } catch {
      // Private mode or a full quota must never break the editor.
    }
  }, [preferred]);

  const patch = useCallback((next: Partial<ShellLayout>) => setLayout((current) => ({ ...current, ...next })), []);

  useEffect(() => {
    if (!dragging) return;
    const onMove = (event: PointerEvent) => {
      const drag = dragRef.current;
      const body = bodyRef.current?.getBoundingClientRect();
      if (!drag || !body) return;
      if ('startX' in drag) {
        const width = fitSideWidth(Math.round(drag.start + drag.sign * (event.clientX - drag.startX)), body.width - drag.reserve);
        patch(drag.kind === 'side' ? { sideWidth: width } : { outlinerWidth: width });
      } else if (drag.kind === 'drawer') {
        const drawerHeight = Math.round(drag.start + (drag.startY - event.clientY) * (layout.drawerDock === 'top' ? -1 : 1));
        patch({ drawerOpen: true, drawerHeight: fitDrawerHeight(drawerHeight, body.height) });
      } else {
        const share = drag.start + (event.clientY - drag.startY) / Math.max(1, drag.columnHeight);
        patch({ outlinerShare: clamp(share, OUTLINER_MIN_SHARE, OUTLINER_MAX_SHARE) });
      }
    };
    const onUp = () => {
      dragRef.current = null;
      setDragging(null);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
    window.addEventListener('blur', onUp);
    const previousCursor = document.body.style.cursor;
    document.body.style.cursor = dragging === 'side' || dragging === 'outlinerWidth' ? 'ew-resize' : 'ns-resize';
    document.body.style.userSelect = 'none';
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      window.removeEventListener('blur', onUp);
      document.body.style.cursor = previousCursor;
      document.body.style.userSelect = '';
    };
  }, [dragging, patch, layout.drawerDock]);

  const beginSideResize = useCallback(
    (event: ReactPointerEvent) => {
      event.preventDefault();
      dragRef.current = { kind: 'side', startX: event.clientX, start: layout.sideWidth, sign: layout.inspectorDock === 'left' ? 1 : -1, reserve: layout.split ? layout.outlinerWidth + 2 : 0 };
      setDragging('side');
    },
    [layout.sideWidth, layout.inspectorDock, layout.split, layout.outlinerWidth],
  );

  const beginDrawerResize = useCallback(
    (event: ReactPointerEvent) => {
      event.preventDefault();
      dragRef.current = { kind: 'drawer', startY: event.clientY, start: layout.drawerOpen ? layout.drawerHeight : DRAWER_MIN_HEIGHT };
      setDragging('drawer');
    },
    [layout.drawerHeight, layout.drawerOpen],
  );

  const beginOutlinerResize = useCallback(
    (event: ReactPointerEvent, columnHeight: number) => {
      event.preventDefault();
      dragRef.current = { kind: 'outliner', startY: event.clientY, start: layout.outlinerShare, columnHeight };
      setDragging('outliner');
    },
    [layout.outlinerShare],
  );

  return {
    layout,
    docking,
    setDocking,
    dock: patch,
    bodyRef,
    dragging,
    /** What is drawn: the stored layout, with every dock closed while a playtest borrows the window. */
    sideOpen: layout.sideOpen && !docksHidden,
    drawerOpen: layout.drawerOpen && !docksHidden,
    docksHidden,
    setDocksHidden,
    setSideOpen: (open: boolean) => patch({ sideOpen: open }),
    toggleSide: () => setLayout((current) => ({ ...current, sideOpen: !current.sideOpen })),
    setOutlinerOpen: (open: boolean) => patch({ outlinerOpen: open, sideOpen: true }),
    toggleOutliner: () => setLayout((current) => ({ ...current, outlinerOpen: !current.outlinerOpen, sideOpen: true })),
    setSideTab: (tab: SideTab) => patch({ sideTab: tab, sideOpen: true }),
    clickDrawerTab: (tab: DrawerTab) => setLayout((current) => clickDrawerTab(current, tab)),
    showDrawerTab: (tab: DrawerTab) => setLayout((current) => showDrawerTab(current, tab)),
    toggleDrawer: () => setLayout((current) => ({ ...current, drawerOpen: !current.drawerOpen })),
    beginSideResize,
    beginOutlinerWidthResize: (event: ReactPointerEvent) => {
      event.preventDefault();
      dragRef.current = { kind: 'outlinerWidth', startX: event.clientX, start: layout.outlinerWidth, sign: layout.outlinerDock === 'left' ? 1 : -1, reserve: layout.sideWidth + 2 };
      setDragging('outlinerWidth');
    },
    resetOutlinerWidth: () => patch({ outlinerWidth: DEFAULT_SHELL_LAYOUT.outlinerWidth }),
    beginDrawerResize,
    beginOutlinerResize,
    resetSideWidth: () => patch({ sideWidth: DEFAULT_SHELL_LAYOUT.sideWidth, sideOpen: true }),
    resetDrawerHeight: () => patch({ drawerHeight: DEFAULT_SHELL_LAYOUT.drawerHeight, drawerOpen: true }),
    resetOutlinerShare: () => patch({ outlinerShare: DEFAULT_SHELL_LAYOUT.outlinerShare }),
    resetLayout: () => setLayout(DEFAULT_SHELL_LAYOUT),
  };
}

export type ShellLayoutApi = ReturnType<typeof useShellLayout>;
