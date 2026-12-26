import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { CourseMeshList } from '../../lib/brres/courseMeshes';
import { KMP_NULL_INDEX_16, createEmptyKmpFile } from '../../lib/kmpFile';
import type { TrackDocument } from '../../lib/track';
import { WorldOutliner } from './WorldOutliner';
import { meshKey } from './types';

const file = {
  ...createEmptyKmpFile(),
  startPoints: [{ position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 }, playerIndex: -1, padding: 0 }],
  objects: [0x65, 0x65].map((objectId) => ({
    objectId,
    extendedPresence: 0,
    position: { x: 0, y: 0, z: 0 },
    rotation: { x: 0, y: 0, z: 0 },
    scale: { x: 1, y: 1, z: 1 },
    routeIndex: KMP_NULL_INDEX_16,
    settings: [0, 0, 0, 0, 0, 0, 0, 0],
    presenceFlags: 0x3f,
  })),
};

const meshes: CourseMeshList = {
  modelName: 'course',
  nodeNames: new Map(),
  meshes: [{ drawOpIndex: 0, shapeIndex: 0, shapeName: 'Polygon.000', materialName: 'Road', nodeId: 0, nodeName: 'root', modelName: 'course', list: 'opaque', triangleCount: 1, vertexCount: 3 }],
};

const track = { kmpFile: file, meshEdits: [], importedMeshes: [] } as unknown as TrackDocument;

function render(props: Partial<Parameters<typeof WorldOutliner>[0]> = {}) {
  return renderToStaticMarkup(createElement(WorldOutliner, { track, meshes, selection: [], onSelect: () => undefined, ...props }));
}

describe('WorldOutliner', () => {
  it('shows one folder per kind of thing and a grammatical item count', () => {
    const markup = render();
    expect(markup).toContain('Start positions');
    expect(markup).toContain('Objects');
    expect(markup).toContain('Track model');
    expect(markup).toContain('4 items');
    expect(markup).not.toContain('Checkpoints');
  });

  it('counts the selection in the footer', () => {
    const markup = render({ selection: [meshKey(0)], primary: meshKey(0) });
    expect(markup).toContain('(1 selected)');
  });

  it('greys out and marks a hidden category', () => {
    const markup = render({ hiddenCategories: new Set(['objects']), onToggleVisibility: () => undefined });
    expect(markup).toMatch(/worldOutlinerRow is-category is-folder is-hidden[^"]*" role="treeitem"[^>]*data-outliner-id="cat:objects"/);
    expect(markup).toContain('aria-label="Show Objects"');
    expect(markup).toContain('aria-label="Hide Track model"');
  });

  it('says so when no track is open', () => {
    expect(render({ track: null, meshes: null })).toContain('Open a track to see what is in it.');
  });
});
