import { describe, expect, it } from 'vitest';
import { getAreaAxes } from './gravityField';
import type { KclMesh } from './kcl';
import { appendKmpGobj, appendKmpPotiPoint, appendKmpPotiRoute, deleteKmpEntity, parseKmp } from './kmp';
import { getSelectionIdAfterRoutePointDeletion } from './kmpEdit';
import { createEmptyKmpFile, readKmpFile, writeKmpFile, type KmpRoute } from './kmpFile';
import { checkpointHeadingDegrees } from './kmpGraph';
import { alignedRotation, distributeObjects, generateRacingLine, nearestSurface, routeGeometry, routeSpeeds, sampleRoute, splineHandles } from './racingLine';

const square: KmpRoute = {
  smooth: 0, forwardBackward: 0,
  points: [[0, 0], [1000, 0], [1000, 1000], [0, 1000]].map(([x, z]) => ({
    position: { x, y: 0, z }, setting1: 0, setting2: 0,
  })),
};
const options = { count: 8, width: 400, driver: true, item: true, checkpoints: true };
const file = { ...createEmptyKmpFile(), routes: [square] };

it.each([129, 255])('keeps all %i gates within the signed respawn index range', count => {
  const generated = generateRacingLine(file, square, { ...options, count });
  expect(generated.respawnPoints).toHaveLength(128);
  expect(generated.checkpoints).toHaveLength(count);
  const respawnPoints = [...generated.respawnPoints, ...generated.respawnPoints.slice(0, 22)];
  const existing = generateRacingLine({ ...file, respawnPoints }, square, { ...options, count });
  expect(existing.respawnPoints).toHaveLength(150);
  for (const result of [generated, existing]) {
    expect(result.checkpoints.every(cp => cp.respawnIndex >= 0 && cp.respawnIndex < 128)).toBe(true);
    expect(new Set(result.checkpoints.map(cp => cp.respawnIndex)).size).toBe(128);
  }
});

describe('smooth route editing', () => {
  it('creates smooth routes directly and saves draggable tangents as ordinary route points', () => {
    const [a, b, c] = square.points;
    const start = parseKmp(appendKmpPotiRoute(parseKmp(writeKmpFile(createEmptyKmpFile())), a.position, true));
    const next = parseKmp(appendKmpPotiPoint(start, 0, 0, b.position));
    const route = parseKmp(appendKmpPotiPoint(next, 0, 1, c.position)).routes[0];
    expect(readKmpFile(next.original).raw.headerValues.POTI).toBe(2);
    expect(route.setting1).toBe(1);
    const segments = routeGeometry(route);
    expect(segments).toHaveLength(3);
    expect(segments[2].samples.at(-1)).toEqual(a.position);
    const handles = splineHandles(route, 0);
    expect(handles.map(h => h.target)).toEqual([1, 2]);
    for (const handle of handles) {
      const changed = { ...route, points: route.points.map((p, index) => index === handle.target
        ? { ...p, position: { ...p.position, x: p.position.x + 20 * handle.multiplier } } : p) };
      const moved = splineHandles(changed, 0).find(h => h.side === handle.side)!;
      expect(moved.position.x).toBeCloseTo(handle.position.x + 20);
    }
    const open = { ...route, setting2: 1 };
    expect(splineHandles(open, 0)).toMatchObject([{ side: 'out', target: 1, multiplier: 4 }]);
    expect(splineHandles(open, 2)).toMatchObject([{ side: 'in', target: 1, multiplier: 4 }]);
  });

  it('detaches removed routes and keeps other object links pointing to the same route', () => {
    const objects = distributeObjects(square, 2, 0xd0);
    objects.forEach((object, index) => { object.routeIndex = index; });
    const routes = [{ ...square, points: square.points.slice(0, 1) }, square];
    const kmp = parseKmp(writeKmpFile({ ...file, objects, routes }));
    const anchor = kmp.entities.find(e => e.id === 'POTI-0-0')!;
    const bytes = deleteKmpEntity(kmp, anchor);
    expect(getSelectionIdAfterRoutePointDeletion(kmp, parseKmp(bytes), anchor)).toBeNull();
    const removed = readKmpFile(bytes);
    expect(removed.objects.map(o => o.routeIndex)).toEqual([0xffff, 0]);
    expect(removed.raw.headerValues.POTI).toBe(4);
  });

  it('uses the owner’s driving settings for traffic speed', () => {
    const objects = distributeObjects(square, 1, 0xd0);
    objects[0].routeIndex = 0;
    const route = { ...square, points: square.points.map((p, i) => ({ ...p, setting1: 2, setting2: i % 2 })) };
    const kmp = parseKmp(writeKmpFile({ ...file, objects, routes: [route] }));
    expect(routeSpeeds(kmp.routes[0], kmp.entities).map(s => s?.label)).toEqual(['30 units/frame', '70 units/frame', '30 units/frame', '70 units/frame']);
    expect(routeSpeeds(kmp.routes[0], [])).toEqual([null, null, null, null]);
  });
});

describe('racing line tools', () => {
  it('samples loops without a repeated start and includes both ends on open routes', () => {
    const samples = sampleRoute(square, 8);
    expect(samples[1]).toEqual({ position: { x: 500, y: 0, z: 0 }, yaw: 90 });
    expect(samples[7].position).toEqual({ x: 0, y: 0, z: 500 });
    expect(sampleRoute({ ...square, forwardBackward: 1 }, 7).at(-1)?.position).toEqual(square.points[3].position);
    const boxes = distributeObjects(square, 4, 0x191);
    expect(boxes[1]).toMatchObject({ rotation: { y: 0 }, routeIndex: 0xffff, settings: [600, 40, 120, 0, 0, 0, 0, 0] });
    expect(boxes[0].settings).not.toBe(boxes[1].settings);
    expect(() => sampleRoute({ ...square, points: [square.points[0], square.points[0]] }, 4)).toThrow(/distinct/);
  });

  it('saves three connected loops, a finish, correctly oriented gates and respawn links', () => {
    const next = generateRacingLine({ ...file, checkpoints3D: true }, square, options);
    const restored = readKmpFile(writeKmpFile(next));
    for (const groups of [restored.enemyGroups, restored.itemGroups, restored.checkpointGroups]) {
      expect(groups).toHaveLength(1);
      expect(groups[0]).toMatchObject({ start: 0, length: 8 });
      expect(groups[0].next[0]).toBe(0);
      expect(groups[0].prev[0]).toBe(0);
    }
    expect(restored.checkpoints[0]).toMatchObject({ type: 0, prev: 255, next: 1 });
    expect(restored.checkpoints[7]).toMatchObject({ prev: 6, next: 255 });
    expect(restored.checkpoints[0].gate3d).toBeDefined();
    expect(checkpointHeadingDegrees(restored.checkpoints[1])).toBeCloseTo(90);
    expect(restored.checkpoints.map(cp => cp.respawnIndex)).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
    expect(restored.itemPoints.map(p => p.position)).toEqual(restored.enemyPoints.map(p => p.position));
    expect(restored.routes).toEqual(file.routes);
    expect(file.enemyGroups).toHaveLength(0);
    const changed = generateRacingLine(restored, square, { ...options, count: 5, item: false, checkpoints: false });
    expect(changed.enemyPoints).toHaveLength(5);
    expect(changed.itemPoints).toBe(restored.itemPoints);
    expect(changed.checkpoints).toBe(restored.checkpoints);
    expect(() => generateRacingLine(file, { ...square, forwardBackward: 1 }, options)).toThrow(/loop/);
  });
});

describe('surface placement', () => {
  it('picks the nearest deck and preserves alignment through the object writer', () => {
    const mesh: KclMesh = {
      warnings: [], triangles: [100, 500].map(y => ({
        a: { x: -100, y, z: -100 }, b: { x: 0, y, z: 100 }, c: { x: 100, y, z: -100 },
        flag: 0, typeName: 'Road', normal: { x: 0, y: 1, z: 0 },
      })),
    };
    expect(nearestSurface(mesh, { x: 0, y: 115, z: 0 })?.position.y).toBeCloseTo(100);
    expect(nearestSurface(mesh, { x: 0, y: 480, z: 0 })?.position.y).toBeCloseTo(500);
    for (const normal of [{ x: 0.6, y: 0.8, z: 0 }, { x: 0, y: 0, z: 1 }]) {
      const rotation = alignedRotation({ x: 0, y: 0, z: 0 }, normal);
      const bytes = appendKmpGobj(parseKmp(writeKmpFile(file)), 0x65, square.points[0].position, rotation);
      const up = getAreaAxes(readKmpFile(bytes).objects[0].rotation).y;
      expect(up.x).toBeCloseTo(normal.x);
      expect(up.y).toBeCloseTo(normal.y);
      expect(up.z).toBeCloseTo(normal.z);
    }
  });
});
