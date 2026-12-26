import { defaultCheckpointGate } from './checkpoint3d';
import { getAreaAxes } from './gravityField';
import { raycastMesh, type KclMesh } from './kcl';
import { isMoonviewVehicle, objectPlacementSettings, type KmpEntity, type KmpRoute as PreviewRoute } from './kmp';
import { cameraUsesRoute, createPathGroup, type KmpFile, type KmpObject, type KmpRoute, type Vec3 } from './kmpFile';
import { assignNearestRespawns, checkpointLinkBytes, createCheckpointAcross, createEnemyPoint, createItemPoint, createRespawnFromCheckpoint } from './kmpGraph';
import { buildRail, cubicBezier, s16, v3, type V3 } from './routeMotion/rail';

const degrees = 180 / Math.PI;
const xyz = ({ x, y, z }: Vec3): V3 => [x, y, z];
const vector = ([x, y, z]: V3): Vec3 => ({ x, y, z });

export function alignedRotation(rotation: Vec3, normal: Vec3): Vec3 {
  const up = v3.normalize(xyz(normal));
  if (!v3.length(up)) return rotation;
  const axes = getAreaAxes(rotation);
  let right = v3.cross(up, xyz(axes.z));
  if (v3.length(right) < 1e-6) right = v3.cross(up, xyz(axes.y));
  right = v3.normalize(right);
  const forward = v3.cross(right, up);
  const h = Math.hypot(right[0], right[1]);
  return {
    x: h < 1e-6 ? 0 : Math.atan2(up[2], forward[2]) * degrees,
    y: Math.atan2(-right[2], h) * degrees,
    z: (h < 1e-6 ? Math.atan2(-up[0], up[1]) : Math.atan2(right[1], right[0])) * degrees,
  };
}

export function nearestSurface(mesh: KclMesh, position: Vec3) {
  const down = raycastMesh(mesh, { ...position, y: position.y + 0.1 }, { x: 0, y: -1, z: 0 });
  const up = raycastMesh(mesh, { ...position, y: position.y - 0.1 }, { x: 0, y: 1, z: 0 });
  return !down || (up && up.distance < down.distance) ? up : down;
}

const geometry = new WeakMap<PreviewRoute, ReturnType<typeof routeGeometry>>();

export function previewGeometry(route: PreviewRoute) {
  const cached = geometry.get(route);
  if (cached) return cached;
  const segments = routeGeometry(route);
  geometry.set(route, segments);
  return segments;
}

export function routeGeometry(route: KmpRoute | PreviewRoute) {
  const rail = buildRail({
    setting1: 'smooth' in route ? route.smooth : route.setting1,
    setting2: 'forwardBackward' in route ? route.forwardBackward : route.setting2,
    points: route.points.map(({ position, setting1, setting2 }) => ({ ...position, setting1, setting2 })),
  });
  if (!rail) return [];
  return rail.lineTransitions.map((_, i) => {
    const spline = rail.splineTransitions[i];
    const start = rail.points[i].pos;
    const end = rail.points[(i + 1) % rail.pointCount].pos;
    const samples = spline ? Array.from({ length: 17 }, (_, j) => vector(cubicBezier(j / 16, spline))) : [vector(start), vector(end)];
    return { samples, outgoing: spline && vector(spline.p1), incoming: spline && vector(spline.p2) };
  });
}

// these controllers interpolate setting 1 and fall back to their first object setting
const perPointSpeed = new Set([0xca, 0xce, 0xd2, 0xd3, 0xd4, 0xd5, 0xda, 0xdd, 0xe4, 0xec, 0x192, 0x200]);

export function routeSpeeds(route: PreviewRoute, entities: KmpEntity[]) {
  const owners = entities.filter(e => (e.section === 'GOBJ' && e.routeIndex === route.index)
    || (e.camera && cameraUsesRoute(e.camera.type) && e.camera.routeIndex !== 0xff && e.camera.routeIndex === route.index));
  let boxSpeed = 0;
  return route.points.map(({ setting1, setting2 }) => {
    if (setting1) boxSpeed = setting1;
    const speeds = owners.flatMap(({ objectId, objectSettings: settings, camera }) => {
      if (camera) return [setting1 || camera.vCam / 100];
      if (!objectId || !settings) return [];
      if (isMoonviewVehicle(objectId) && setting2 <= 1) return [s16(settings[1 + setting2])];
      if (objectId === 0x191) return [s16(settings[1]) > 0 ? 10 : 0];
      if (objectId === 0xc9) return [boxSpeed || s16(settings[0])];
      if (perPointSpeed.has(objectId)) return [setting1 || s16(settings[0])];
      if (objectId >= 0xd7 && objectId <= 0xd9) return [setting2];
      return [];
    });
    if (!speeds.length) return null;
    const min = Math.min(...speeds), max = Math.max(...speeds);
    const label = (min === max ? String(max) : min + '–' + max) + ' units/frame';
    const t = Math.max(0, Math.min(1, max / 100));
    const color: [number, number, number] = [0.2 + t * 0.8, 0.8 - t * 0.35, 1 - t * 0.9];
    return { label, color };
  });
}

// the game derives tangents from adjacent points, so dragging a handle moves the corresponding neighbour.
export function splineHandles(route: PreviewRoute, index: number, segments = routeGeometry(route)) {
  const n = route.points.length;
  if (route.setting1 !== 1 || n < 2 || (!route.setting2 && n === 2)) return [];
  const previous = (index + n - 1) % n, next = (index + 1) % n;
  const outgoing = segments[index]?.outgoing, incoming = segments[previous]?.incoming;
  const atEnd = route.setting2 === 1 && (index === 0 || index === n - 1);
  const handles = [];
  if (outgoing) handles.push({ side: 'out', position: outgoing, target: next, multiplier: atEnd ? (n === 2 ? 10 : 4) : 10 });
  if (incoming) handles.push({ side: 'in', position: incoming, target: previous, multiplier: atEnd ? 4 : 10 });
  return handles;
}

export function sampleRoute(route: KmpRoute, count: number) {
  if (!Number.isInteger(count) || count < 1 || count > 255) throw new Error('Use 1 to 255 samples.');
  const spans: { a: V3; b: V3; start: number; length: number }[] = [];
  let distance = 0;
  for (const { samples } of routeGeometry(route)) {
    for (let i = 1; i < samples.length; i++) {
      const a = xyz(samples[i - 1]), b = xyz(samples[i]);
      const length = v3.length(v3.sub(b, a));
      if (length < 0.001) continue;
      spans.push({ a, b, start: distance, length });
      distance += length;
    }
  }
  if (!spans.length || !Number.isFinite(distance)) throw new Error('The route needs at least two distinct points.');
  let cursor = 0;
  const step = distance / (route.forwardBackward === 1 && count > 1 ? count - 1 : count);
  return Array.from({ length: count }, (_, i) => {
    const d = step * i;
    while (cursor + 1 < spans.length && spans[cursor + 1].start <= d) cursor++;
    const { a, b, start, length } = spans[cursor];
    const position = vector(v3.lerp(a, b, (d - start) / length));
    const yaw = Math.atan2(b[0] - a[0], b[2] - a[2]) * degrees;
    return { position, yaw };
  });
}

export function distributeObjects(route: KmpRoute, count: number, objectId: number, mesh?: KclMesh): KmpObject[] {
  return sampleRoute(route, count).map(({ position, yaw }) => {
    const hit = mesh && nearestSurface(mesh, position);
    const rotation = { x: 0, y: yaw, z: 0 };
    return {
      objectId, extendedPresence: 0, presenceFlags: 0x3f, routeIndex: 0xffff, settings: objectPlacementSettings(objectId),
      scale: { x: 1, y: 1, z: 1 }, position: hit?.position ?? position,
      rotation: hit ? alignedRotation(rotation, hit.triangle.normal) : rotation,
    };
  });
}

export interface RacingLineOptions {
  count: number;
  width: number;
  driver: boolean;
  item: boolean;
  checkpoints: boolean;
}

export function generateRacingLine(file: KmpFile, route: KmpRoute, options: RacingLineOptions, mesh?: KclMesh): KmpFile {
  if (route.forwardBackward === 1 || route.points.length < 3) throw new Error('Choose a looping route with at least three points.');
  if (options.count < 3 || options.count > 255 || !Number.isFinite(options.width) || options.width <= 0) throw new Error('Use 3 to 255 points and a positive width.');
  if (!options.driver && !options.item && !options.checkpoints) throw new Error('Choose at least one path to generate.');
  const samples = sampleRoute(route, options.count).map(({ position }) => (mesh && nearestSurface(mesh, position)?.position) || position);
  const n = samples.length;
  const groups = () => [{ ...createPathGroup(0, n), next: [0], prev: [0] }];
  const next = { ...file };
  const required = [
    ...(options.driver ? ['ENPT', 'ENPH'] : []),
    ...(options.item ? ['ITPT', 'ITPH'] : []),
    ...(options.checkpoints ? ['CKPT', 'CKPH', 'JGPT'] : []),
  ];
  const missing = required.filter(name => !file.sectionLayout.includes(name));
  if (missing.length) throw new Error('Missing course sections: ' + missing.join(', '));
  if (options.driver) {
    next.enemyPoints = samples.map(p => createEnemyPoint(p));
    next.enemyGroups = groups();
    next.areas = file.areas.map(area => {
      const previous = file.enemyPoints[area.enemyPointIndex];
      if (area.type !== 4 || !previous || area.enemyPointIndex === 0xff) return area;
      const distance = (p: Vec3) => v3.length(v3.sub(xyz(p), xyz(previous.position)));
      const enemyPointIndex = samples.reduce((best, p, i) => distance(p) < distance(samples[best]) ? i : best, 0);
      return { ...area, enemyPointIndex };
    });
  }
  if (options.item) {
    next.itemPoints = samples.map(p => createItemPoint(p));
    next.itemGroups = groups();
  }
  if (!options.checkpoints) return next;
  next.checkpointGroups = groups();
  let key = 0;
  const interval = Math.max(1, Math.round(n / 4));
  next.checkpoints = samples.map((p, i) => {
    const [dx, , dz] = v3.sub(xyz(samples[(i + 1) % n]), xyz(samples[(i + n - 1) % n]));
    if (Math.hypot(dx, dz) < 0.001) throw new Error('A gate has no forward direction. Check the route for overlapping points.');
    const cp = createCheckpointAcross(p, Math.atan2(dx, dz) * degrees, options.width);
    if (file.checkpoints3D) {
      const height = (x: number, z: number) => mesh ? nearestSurface(mesh, { x, y: p.y, z })?.position.y ?? p.y : p.y;
      cp.gate3d = defaultCheckpointGate(height(cp.x1, cp.z1), height(cp.x2, cp.z2));
    }
    const type = i === 0 ? 0 : i % interval === 0 ? ++key : 0xff;
    return { ...cp, ...checkpointLinkBytes(i, next.checkpointGroups), type };
  });
  if (!file.respawnPoints.length) {
    const count = Math.min(128, n);
    next.respawnPoints = Array.from({ length: count }, (_, id) => {
      const i = Math.floor(id * n / count);
      return createRespawnFromCheckpoint(next.checkpoints[i], { groundY: samples[i].y, id });
    });
  }
  const selectable = { ...next, respawnPoints: next.respawnPoints.slice(0, 128) };
  return { ...next, checkpoints: assignNearestRespawns(selectable, { all: true }).file.checkpoints };
}
