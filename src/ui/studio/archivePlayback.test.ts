import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { parseU8 } from '../../lib/u8';
import { decodeYaz0 } from '../../lib/yaz0';
import AnimationController from '../../../vendor/noclip.website/src/AnimationController';
import ArrayBufferSlice from '../../../vendor/noclip.website/src/ArrayBufferSlice';
import { ArchivePlayback } from '../../../vendor/noclip.website/src/MarioKartWii/ArchivePlayback';
import { parse, type RRES, type SCN0, type SHP0 } from '../../../vendor/noclip.website/src/rres/brres';
import { buildAnimationRows, readVisualArchive } from '../visual/visualArchive';
import { buildStudioAnimationGroups, type StudioArchiveSummary } from './studioOutlinerModel';

const course = 'public/dev-tracks/old_mario_gc.szs';

function scene(name: string): SCN0 {
  return {
    name, duration: 2, loopMode: 0, lights: [], fogs: [], cameras: [],
    lightSets: [{ name: 'Sun', refNumber: 1, lightNames: [], lightIds: [], ambLightId: 0, ambLightName: 'Sky' }],
    ambLights: [{ name: 'Sky', refNumber: 2, hasColor: true, hasAlpha: true, color: Uint32Array.of(0xff0000ff, 0x00ff00ff, 0x0000ffff) }],
  };
}

describe('manual BRRES animation playback', () => {
  it.skipIf(!existsSync(course))('offers the supplied Chain Chomp morph in Studio and Visual controls and restores the toggle on reload', async () => {
    const entries = parseU8(decodeYaz0(new Uint8Array(readFileSync(course))));
    const data = entries.find(entry => entry.path.endsWith('wanwan.brres'))!.data!;
    const rres = parse(new ArrayBufferSlice(data.buffer, data.byteOffset, data.byteLength));
    const clock = new AnimationController(60);
    const playback = new ArchivePlayback(clock, rres);
    const animations = playback.list();
    const archive = { animations, archivePath: 'wanwan.brres', label: 'Chomp' } as StudioArchiveSummary;
    const groups = buildStudioAnimationGroups([archive]);
    expect(groups.toggles).toContainEqual(expect.objectContaining({ kind: 'shp0', name: 'wanwan', enabled: true, supported: true }));
    const visual = await readVisualArchive('wanwan.brres', data);
    expect(buildAnimationRows(visual.animations, animations)).toContainEqual(expect.objectContaining({ kind: 'shp0', name: 'wanwan', togglable: true }));
    const bindSHP0 = vi.fn();
    playback.bindShapes({ bindSHP0 });
    expect(bindSHP0).toHaveBeenCalledWith(clock, rres.shp0![0]);
    expect(playback.set('shp0', 'wanwan', false)).toBe(true);
    const next = new ArchivePlayback(clock, rres, playback);
    next.bindShapes({ bindSHP0 });
    expect(bindSHP0).toHaveBeenCalledTimes(1);
    expect(next.set('shp0', 'wanwan', true)).toBe(true);
    next.bindShapes({ bindSHP0 });
    expect(bindSHP0).toHaveBeenCalledTimes(2);
  });

  it('uses the active course morph and refuses clips with no shape target', () => {
    const clips = ['course', 'alternate', 'missing'].map(name => ({ name, duration: 20, loopMode: 0, groups: [] } as SHP0));
    const rres = { shp0: clips, scn0: [], mdl0: [{ name: 'course', shapes: [{ morphs: new Map([[clips[0], []], [clips[1], []]]) }] }] } as unknown as RRES;
    const clock = new AnimationController(60);
    const playback = new ArchivePlayback(clock, rres);
    expect(playback.set('shp0', 'alternate', true)).toBe(true);
    expect(playback.set('shp0', 'missing', true)).toBe(false);
    const bindSHP0 = vi.fn();
    playback.bindShapes({ bindSHP0 });
    expect(bindSHP0).toHaveBeenCalledTimes(1);
    expect(bindSHP0).toHaveBeenCalledWith(clock, clips[1]);
  });

  it('seeks the archive lighting on the shared clock, switches rigs and falls back when off', () => {
    const clock = new AnimationController(60);
    const cameraOnly = { ...scene('camera'), lightSets: [] };
    const rres = { scn0: [cameraOnly, scene('sky'), scene('sunset')], shp0: [] } as unknown as RRES;
    const playback = new ArchivePlayback(clock, rres);
    expect(playback.set('scn0', 'camera', true)).toBe(false);
    const lights = playback.updateLights()!;
    expect(lights.lightSet[1].ambLightObjIndex).toBe(2);
    expect(lights.ambLightObj[2]).toMatchObject({ r: 1, g: 0 });
    clock.setTimeInFrames(1);
    expect(playback.updateLights()!.ambLightObj[2]).toMatchObject({ r: 0, g: 1 });
    expect(playback.set('scn0', 'sunset', true)).toBe(true);
    expect(playback.list().filter(row => row.enabled).map(row => row.name)).toEqual(['sunset']);
    expect(playback.set('scn0', 'sunset', false)).toBe(true);
    expect(playback.updateLights()).toBeNull();
  });
});
