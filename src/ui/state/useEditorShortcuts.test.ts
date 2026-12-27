import { describe, expect, it } from 'vitest';
import { resolveEditorShortcut, type ShortcutKeyEvent } from './useEditorShortcuts';

function key(value: string, modifiers: Partial<ShortcutKeyEvent> = {}): ShortcutKeyEvent {
  return { key: value, ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, ...modifiers };
}

const idle = { cameraLook: false };

describe('resolveEditorShortcut', () => {
  it('drops the selection with Y outside camera look', () => {
    expect(resolveEditorShortcut(key('y'), idle)).toBe('dropToSurface');
    expect(resolveEditorShortcut(key('y'), { cameraLook: true })).toBeNull();
  });

  it('maps the Ctrl shortcuts', () => {
    expect(resolveEditorShortcut(key('k', { ctrlKey: true }), idle)).toBe('commands');
    expect(resolveEditorShortcut(key('P', { metaKey: true, shiftKey: true }), idle)).toBe('commands');
    expect(resolveEditorShortcut(key('p', { ctrlKey: true }), idle)).toBeNull();
    expect(resolveEditorShortcut(key('z', { ctrlKey: true }), idle)).toBe('undo');
    expect(resolveEditorShortcut(key('Z', { ctrlKey: true, shiftKey: true }), idle)).toBe('redo');
    expect(resolveEditorShortcut(key('y', { metaKey: true }), idle)).toBe('redo');
    expect(resolveEditorShortcut(key('d', { ctrlKey: true }), idle)).toBe('duplicate');
    expect(resolveEditorShortcut(key('a', { ctrlKey: true }), idle)).toBe('selectAll');
    expect(resolveEditorShortcut(key('s', { ctrlKey: true }), idle)).toBe('export');
    expect(resolveEditorShortcut(key(' ', { ctrlKey: true, code: 'Space' }), idle)).toBe('toggleDrawer');
    expect(resolveEditorShortcut(key('r', { ctrlKey: true, altKey: true }), idle)).toBe('refresh');
    expect(resolveEditorShortcut(key('r', { ctrlKey: true }), idle)).toBeNull();
  });

  it('starts playing on Alt+P, also where Alt changes the printed key', () => {
    expect(resolveEditorShortcut(key('p', { altKey: true }), idle)).toBe('play');
    expect(resolveEditorShortcut(key('π', { altKey: true, code: 'KeyP' }), idle)).toBe('play');
  });

  it('maps the single-letter tools and the Game view', () => {
    expect(resolveEditorShortcut(key('w'), idle)).toBe('translate');
    expect(resolveEditorShortcut(key('E'), idle)).toBe('rotate');
    expect(resolveEditorShortcut(key('r'), idle)).toBe('scale');
    expect(resolveEditorShortcut(key('q'), idle)).toBe('selectTool');
    expect(resolveEditorShortcut(key('g'), idle)).toBe('gameView');
    expect(resolveEditorShortcut(key('P', { shiftKey: true }), idle)).toBe('pathTool');
    expect(resolveEditorShortcut(key('C', { shiftKey: true }), idle)).toBe('checkpointTool');
  });

  it('leaves letters to the camera while flying', () => {
    expect(resolveEditorShortcut(key('w'), { cameraLook: true })).toBeNull();
    expect(resolveEditorShortcut(key('e'), { cameraLook: true })).toBeNull();
    expect(resolveEditorShortcut(key('Escape'), { cameraLook: true })).toBe('escape');
  });

  it('focuses, hides and shows everything, and keeps the numpad for the viewport', () => {
    expect(resolveEditorShortcut(key('f'), idle)).toBe('focus');
    expect(resolveEditorShortcut(key('h'), idle)).toBe('hideSelection');
    expect(resolveEditorShortcut(key('h', { altKey: true }), idle)).toBe('unhideAll');
    expect(resolveEditorShortcut(key('f'), { cameraLook: true })).toBeNull();
    expect(resolveEditorShortcut(key('1', { code: 'Numpad1' }), idle)).toBeNull();
  });

  it('deletes with Delete and Backspace', () => {
    expect(resolveEditorShortcut(key('Delete'), idle)).toBe('delete');
    expect(resolveEditorShortcut(key('Backspace'), idle)).toBe('delete');
  });
});
