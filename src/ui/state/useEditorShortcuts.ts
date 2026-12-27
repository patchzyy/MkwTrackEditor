import { useEffect, useRef } from 'react';

/** Everything the level editor's keyboard can do. */
export type EditorShortcutAction =
  | 'undo'
  | 'redo'
  | 'copy'
  | 'paste'
  | 'duplicate'
  | 'fillBetween'
  | 'open'
  | 'export'
  | 'refresh'
  | 'selectAll'
  | 'escape'
  | 'delete'
  | 'translate'
  | 'rotate'
  | 'scale'
  | 'selectTool'
  | 'pathTool'
  | 'checkpointTool'
  | 'gameView'
  | 'play'
  | 'toggleDrawer'
  | 'commands'
  | 'shortcuts'
  | 'dropToSurface'
  | 'focus'
  | 'hideSelection'
  | 'unhideAll'
  | 'narrowMesh'
  | 'widenMesh';

export interface ShortcutKeyEvent {
  key: string;
  code?: string;
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
}

/**
 * Which action a key press means, or null. `Ctrl+Alt+R` rather than `Ctrl+R` because the browser
 * keeps that one for itself; the numpad belongs to the viewport.
 */
export function resolveEditorShortcut(event: ShortcutKeyEvent, state: { cameraLook: boolean }): EditorShortcutAction | null {
  const key = event.key.toLowerCase();
  const meta = event.ctrlKey || event.metaKey;
  if (meta && event.altKey) return key === 'r' ? 'refresh' : null;
  if (meta) {
    if (key === 'k' || (event.shiftKey && key === 'p')) return 'commands';
    if (key === ' ' || event.code === 'Space') return 'toggleDrawer';
    if (key === 'z') return event.shiftKey ? 'redo' : 'undo';
    if (key === 'y') return 'redo';
    if (key === 'c') return 'copy';
    if (key === 'v') return 'paste';
    if (key === 'd') return 'duplicate';
    if (key === 'l') return 'fillBetween';
    if (key === 'o') return 'open';
    if (key === 's') return 'export';
    if (key === 'a') return 'selectAll';
    return null;
  }
  if (event.altKey) {
    if (key === 'p' || event.code === 'KeyP') return 'play';
    if (key === 'h' || event.code === 'KeyH') return 'unhideAll';
    return null;
  }
  if (event.key === 'Escape') return 'escape';
  if (event.key === 'Delete' || event.key === 'Backspace') return 'delete';
  if (event.key === '?') return 'shortcuts';
  // While the right mouse button flies the camera, WASD-style letters are movement keys.
  if (state.cameraLook) return null;
  if (event.shiftKey) {
    if (key === 'p') return 'pathTool';
    if (key === 'c') return 'checkpointTool';
    return null;
  }
  if (key === 'w') return 'translate';
  if (key === 'e') return 'rotate';
  if (key === 'r') return 'scale';
  if (key === 'q') return 'selectTool';
  if (key === 'g') return 'gameView';
  if (key === 'y') return 'dropToSurface';
  if (key === 'f') return 'focus';
  if (key === 'h') return 'hideSelection';
  if (event.key === '[') return 'narrowMesh';
  if (event.key === ']') return 'widenMesh';
  return null;
}

/**
 * An action handler returns `false` when it did nothing with the key, so the browser (or the
 * viewport's own handler) still gets it.
 */
export type EditorShortcutHandlers = Partial<Record<EditorShortcutAction, () => boolean | void>>;

/** The level editor's global keyboard shortcuts. Keys typed into a field are left alone. */
export function useEditorShortcuts(handlers: EditorShortcutHandlers, enabled = true) {
  const handlersRef = useRef(handlers);
  handlersRef.current = handlers;

  useEffect(() => {
    if (!enabled) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      // While a playtest runs its keys are the controller, except Escape, which the playtest handles.
      if (document.documentElement.dataset.playtest === 'active') return;
      const target = event.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable)) return;
      if (event.defaultPrevented || event.isComposing || target?.closest?.('[role="dialog"], [role="menu"]')) return;
      const action = resolveEditorShortcut(event, { cameraLook: document.documentElement.dataset.viewportCameraLook === 'active' });
      const handler = action ? handlersRef.current[action] : undefined;
      if (!handler) return;
      if (event.repeat && action !== 'undo' && action !== 'redo') {
        event.preventDefault();
        return;
      }
      if (handler() === false) return;
      event.preventDefault();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [enabled]);
}
