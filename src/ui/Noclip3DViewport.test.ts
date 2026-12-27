import { describe, expect, it, vi } from 'vitest';
import { appendKmpArea, appendKmpCamera, appendKmpCheckpoint, appendKmpGobj, appendKmpPoint, appendKmpPotiRoute, parseKmp, patchKmpAreaField, patchKmpCameraField, patchKmpEntityRouteIndex } from '../lib/kmp';
import { createEmptyKmpFile, readKmpFile, writeKmpFile } from '../lib/kmpFile';
import { getCheckpointGraph, setCheckpointGraph, splitGroupAtPoint } from '../lib/kmpGraph';
import type { Viewer } from '../../vendor/noclip.website/src/viewer';
import { Camera } from '../../vendor/noclip.website/src/Camera';
import { screenToWorldRay, getInitialCameraFrame, getRouteInsertCandidate, getVisibleEntitiesForRouteFilter } from './Noclip3DViewport';

vi.mock('../../vendor/noclip.website/src/SaveManager', () => ({ GlobalSaveManager: {} }));

describe('screen to collision', () => {
  it.each([-1, 0])('casts forward in perspective and orthographic views with clip depth %s', clip => {
    const camera = new Camera();
    camera.clipSpaceNearZ = clip;
    const viewer = { camera } as Viewer;
    const canvas = { getBoundingClientRect: () => ({ left: 10, top: 20, width: 100, height: 100 }) } as HTMLCanvasElement;
    camera.setPerspective(Math.PI / 2, 1, 1);
    const center = screenToWorldRay(60, 70, canvas, viewer)!;
    expect(center.origin.z).toBeCloseTo(-1);
    expect(center.direction.z).toBeCloseTo(-1);
    expect(screenToWorldRay(85, 70, canvas, viewer)!.direction.x).toBeGreaterThan(0);
    camera.setOrthographic(50, 1, 1, 500);
    const right = screenToWorldRay(85, 70, canvas, viewer)!;
    expect(right.origin.x).toBeGreaterThan(0);
    expect(right.direction.x).toBeCloseTo(0);
    expect(right.direction.z).toBeCloseTo(-1);
  });
});

describe('Opening camera', () => {
  it('looks forward from above the grid even with distant scenery', () => {
    let kmp = parseKmp(writeKmpFile(createEmptyKmpFile()));
    kmp = parseKmp(appendKmpPoint(kmp, 'KTPT', { x: 1000, y: 2000, z: 3000 }));
    kmp = parseKmp(appendKmpGobj(kmp, 101, { x: 500000, y: 0, z: 0 }));
    const start = kmp.entities.find(entity => entity.section === 'KTPT')!;
    start.ktptPlayerIndex = -1;
    start.rotation = { x: 0, y: 90, z: 0 };
    const { eye, target } = getInitialCameraFrame({ kmp });
    expect(eye[0]).toBeLessThan(100);
    expect(eye[1]).toBeGreaterThan(200);
    expect(target[0]).toBeGreaterThan(100);
    expect(target[2]).toBeCloseTo(300);
  });

  it('keeps an overview when there is no race start', () => {
    expect(Array.from(getInitialCameraFrame({}).target)).toEqual([0, 0, 0]);
  });
});

describe('Camera mode picking', () => {
  it('only allows cameras and their exclusive route points, even when other layers are visible', () => {
    const position = { x: 0, y: 0, z: 0 };
    let kmp = parseKmp(writeKmpFile(createEmptyKmpFile()));
    for (let route = 0; route < 4; route++) kmp = parseKmp(appendKmpPotiRoute(kmp, position));
    for (let camera = 0; camera < 3; camera++) {
      kmp = parseKmp(appendKmpCamera(kmp, position));
      kmp = parseKmp(patchKmpCameraField(kmp, kmp.entities.find((entity) => entity.id === `CAME-${camera}`)!, 'routeIndex', camera));
    }
    kmp = parseKmp(appendKmpPoint(kmp, 'ENPT', position));
    kmp = parseKmp(appendKmpGobj(kmp, 101, position));
    kmp = parseKmp(patchKmpEntityRouteIndex(kmp, kmp.entities.find((entity) => entity.id === 'GOBJ-0')!, 1));
    kmp = parseKmp(appendKmpArea(kmp, position));
    kmp = parseKmp(patchKmpAreaField(kmp, kmp.entities.find((entity) => entity.id === 'AREA-0')!, 'routeIndex', 2));
    expect(getVisibleEntitiesForRouteFilter(kmp.entities, {}, kmp, undefined, true).map((entity) => entity.id)).toEqual([
      'CAME-0', 'CAME-1', 'CAME-2', 'POTI-0-0',
    ]);
    expect(getVisibleEntitiesForRouteFilter(kmp.entities, {}, kmp).map((entity) => entity.id)).toContain('GOBJ-0');
    expect(getVisibleEntitiesForRouteFilter(kmp.entities, { POTI_CAMERA: false }, kmp, undefined, true).map((entity) => entity.id)).toEqual(['CAME-0', 'CAME-1', 'CAME-2']);
  });
});

describe('Alt-click route insertion', () => {
  it('uses the actual smooth closing segment', () => {
    const points = [[0, 0], [10000, 0], [10000, 10000], [0, 10000]].map(([x, z]) => ({
      position: { x, y: 0, z }, setting1: 0, setting2: 0,
    }));
    const route = { smooth: 1, forwardBackward: 0, points };
    const kmp = parseKmp(writeKmpFile({ ...createEmptyKmpFile(), routes: [route] }));
    const cursor = { x: -750, y: 0, z: 5000 };
    const candidate = getRouteInsertCandidate(kmp, 'POTI-0-0', cursor, 0, 0, {} as HTMLCanvasElement, {} as Viewer);
    expect(candidate?.target).toEqual({ section: 'POTI', routeIndex: 0, afterPointIndex: 3 });
    expect(candidate?.position.x).toBeCloseTo(cursor.x);
    expect(candidate?.position.z).toBeCloseTo(cursor.z);
  });
});

describe('Alt-click checkpoint insert / fork target', () => {
  it('still forks off a group whose checkpoint links all leave it', () => {
    let kmp = parseKmp(writeKmpFile(createEmptyKmpFile()));
    for (let i = 0; i < 4; i++) kmp = parseKmp(appendKmpCheckpoint(kmp, { x: i * 1000, y: 0, z: 0 }));
    const file = readKmpFile(kmp.original);
    const split = setCheckpointGraph(file, splitGroupAtPoint(getCheckpointGraph(file), 0, 2));
    // Group A = [0, 1] -> B = [2, 3]: 0 jumps straight to 2, and 1 (A's end) follows CKPH to 2.
    const document = parseKmp(writeKmpFile({ ...split, checkpoints: split.checkpoints.map((checkpoint, i) => (i === 0 ? { ...checkpoint, next: 2 } : checkpoint)) }));
    const candidate = getRouteInsertCandidate(document, 'CKPT-1', { x: 1000, y: 0, z: 50000 }, 0, 0, {} as HTMLCanvasElement, {} as Viewer);
    expect(candidate?.target).toEqual({ section: 'CKPT', groupIndex: 0, localPointIndex: 1, mode: 'fork' });
    expect(candidate?.position).toEqual({ x: 1000, y: 0, z: 50000 });
  });
});
