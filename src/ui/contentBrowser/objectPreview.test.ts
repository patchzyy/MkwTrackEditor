import { describe, expect, it } from 'vitest';
import type { NoclipBrresSummary } from '../../lib/noclipBrres';
import type { CommonResourceArchive } from '../../lib/objflow';
import type { TrackDocument } from '../../lib/track';
import { objectModelSources, samePreviewSources } from './objectPreview';

const bytes = (n: number) => new Uint8Array([n]);
const summary = (models: number, previewDataUrl?: string): NoclipBrresSummary =>
  ({ models: Array.from({ length: models }, (_, i) => ({ name: `m${i}`, nodes: 1, materials: 1, shapes: 1 })), textures: [], previewDataUrl, animations: { srt0: [], pat0: [], clr0: [], chr0: [], vis0: [], shp0: [], scn0: [] } }) as NoclipBrresSummary;

function common(resources: string, files: string[], objectId = 0x191): CommonResourceArchive {
  const entry = { objectId, name: resources.split(',')[0], resources };
  return {
    objFlow: { entries: [entry], byId: new Map([[entry.objectId, entry]]) },
    resourceEntries: [],
    byBaseName: new Map(files.map((file, index) => [file.toLowerCase(), { path: `Extracted/${file}`, type: 'file' as const, data: bytes(index + 1) }])),
  } as unknown as CommonResourceArchive;
}

describe('object preview sources', () => {
  it('uses the shared copy of every model resource, in ObjFlow order', () => {
    const sources = objectModelSources(0x191, common('kuribo, kuribo_eff', ['kuribo.brres', 'kuribo_eff.brres']), {});
    expect(sources.map((source) => source.name)).toEqual(['kuribo.brres', 'kuribo_eff.brres']);
  });

  it('skips archives known to hold no model, and unknown ids', () => {
    const archive = common('kuribo, kuribo_eff', ['kuribo.brres', 'kuribo_eff.brres']);
    expect(objectModelSources(0x191, archive, { 'kuribo.brres': summary(0) }).map((source) => source.name)).toEqual(['kuribo_eff.brres']);
    expect(objectModelSources(0x999, archive, {})).toEqual([]);
    expect(objectModelSources(0x191, null, {})).toEqual([]);
  });

  it('falls back to the track copy when only the track ships the model', () => {
    const track = {
      archiveEntries: [{ path: './kuribo.brres', type: 'file', data: bytes(9) }],
      brresFiles: ['./kuribo.brres'],
      brresSummaries: { './kuribo.brres': summary(1, 'data:track') },
    } as unknown as TrackDocument;
    const sources = objectModelSources(0x191, common('kuribo', []), {}, track);
    expect(sources).toHaveLength(1);
    expect(sources[0].data).toEqual(bytes(9));
    const bundled = common('kuribo', ['kuribo.brres']);
    const local = objectModelSources(0x191, bundled, {}, track);
    expect(samePreviewSources(sources, local)).toBe(true);
    expect(samePreviewSources(local, objectModelSources(0x191, bundled, {}))).toBe(false);
  });

  it('uses the mushroom texture archive for the Mushroom Gorge tree, never as a second model', () => {
    const archive = common('kinokoT1', ['kinokoT1.brres', 'kinoko.brres'], 0x142);
    const sources = objectModelSources(0x142, archive, {});
    expect(sources).toHaveLength(1);
    expect(sources[0].extraTextures).toBe(archive.byBaseName.get('kinoko.brres')!.data);
    expect(samePreviewSources(sources, [{ ...sources[0], extraTextures: bytes(3) }])).toBe(false);
  });

  it('invalidates an image when only the selected model changes', () => {
    const source = { name: 'models.brres', data: bytes(1) };
    expect(samePreviewSources([source], [{ ...source, name: 'other.brres' }])).toBe(false);
    expect(samePreviewSources([{ ...source, modelName: 'a' }], [{ ...source, modelName: 'b' }])).toBe(false);
  });
});
