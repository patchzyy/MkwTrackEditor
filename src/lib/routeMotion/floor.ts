import type { KclHeader, KclMesh, KclTriangle } from '../kcl';
import { v3, type V3 } from './rail';

export const FLOOR = 0x20e80fff;
const SOLID = 0xf0f8ffff;
export const OBJECT_COLLIDABLE = 0x64ebdfff;
export const VEHICLE_COLLIDABLE = 0xeaf8bdff;
const f = Math.fround;

export interface FloorContact {
  offset: V3;
  normal: V3;
  mask: number;
}

/** Sphere center in world coordinates. Cached checks narrow the search at radius + 0.1. */
export type FloorProbe = (x: number, y: number, z: number, radius: number, mask?: number, cached?: boolean) => FloorContact | null;

interface Prism {
  origin: V3;
  normal: V3;
  ca: V3;
  ab: V3;
  bc: V3;
  height: number;
  type: number;
}

// Keep the stored planes, including prisms the display mesh drops during reconstruction.
function readPrism(data: DataView, header: KclHeader, index: number): Prism | null {
  const at = header.triangleOffset + index * 16;
  if (at + 16 > Math.min(data.byteLength, header.octreeOffset))
    return null;
  const vector = (p: number): V3 => [data.getFloat32(p), data.getFloat32(p + 4), data.getFloat32(p + 8)];
  const origin = header.positionOffset + data.getUint16(at + 4) * 12;
  const plane = (offset: number) => header.normalOffset + data.getUint16(at + offset) * 12;
  const face = plane(6), ca = plane(8), ab = plane(10), bc = plane(12);
  if (origin + 12 > header.normalOffset || Math.max(face, ca, ab, bc) + 12 > header.triangleOffset + 16)
    return null;
  return {
    origin: vector(origin), normal: vector(face), ca: vector(ca), ab: vector(ab), bc: vector(bc),
    height: data.getFloat32(at), type: 1 << (data.getUint16(at + 14) & 31),
  };
}

// Meshes created in memory can have vertices only.
function trianglePrism(tri: KclTriangle): Prism {
  const vec = (p: KclTriangle['a']): V3 => [p.x, p.y, p.z];
  const a = vec(tri.a), b = vec(tri.b), c = vec(tri.c), normal = vec(tri.normal);
  const edge = (p: V3, q: V3, inside: V3) => {
    const n = v3.normalize(v3.cross(v3.sub(q, p), normal));
    return v3.dot(n, v3.sub(inside, p)) > 0 ? v3.scale(n, -1) : n;
  };
  const bc = edge(b, c, a);
  return {
    origin: a, normal, ca: edge(c, a, b), ab: edge(a, b, c), bc,
    height: v3.dot(v3.sub(b, a), bc), type: 1 << (tri.flag & 31),
  };
}

// PAL searchBlock 0x807BE030 and searchMultiBlock 0x807BE12C. The latter visits
// every leaf intersecting the bounds in root X/Y/Z order, then octant order.
function prismIndices(data: DataView, h: KclHeader, center: V3, extent: number): Iterable<number> {
  const shift = h.coordShift;
  if (shift > 31 || h.yShift > 31 || h.zShift > 31)
    return [];
  const min = [h.areaMin.x, h.areaMin.y, h.areaMin.z];
  const masks = [h.xMask, h.yMask, h.zMask];
  const lo = center.map((v, i) => Math.trunc(f(f(v - extent) - min[i])));
  const hi = center.map((v, i) => Math.trunc(f(f(v + extent) - min[i])));
  for (let i = 0; i < 3; i++) {
    lo[i] = Math.max(0, lo[i]);
    hi[i] = Math.min(~masks[i] >>> 0, hi[i]);
    if (extent ? lo[i] >= hi[i] : lo[i] > hi[i])
      return [];
  }
  const indices = new Set<number>();
  let budget = data.byteLength >>> 2;
  function visit(base: number, index: number, x: number, y: number, z: number, size: number): void {
    const at = base + index * 4;
    if (--budget < 0 || at + 4 > data.byteLength)
      return;
    const entry = data.getUint32(at);
    if (entry & 0x80000000) {
      for (let p = base + (entry & 0x7fffffff) + 2; p + 2 <= data.byteLength; p += 2) {
        const prism = data.getUint16(p);
        if (!prism)
          break;
        indices.add(prism);
      }
      return;
    }
    if (size <= 1 || !entry)
      return;
    const half = size / 2;
    for (let i = 0; i < 8; i++) {
      const a = x + (i & 1 ? half : 0), b = y + (i & 2 ? half : 0), c = z + (i & 4 ? half : 0);
      if (a <= hi[0] && a + half > lo[0] && b <= hi[1] && b + half > lo[1] && c <= hi[2] && c + half > lo[2])
        visit(base + entry, i, a, b, c, half);
    }
  }
  const size = 2 ** shift;
  for (let x = lo[0] >>> shift; x <= hi[0] >>> shift && budget > 0; x++)
    for (let y = lo[1] >>> shift; y <= hi[1] >>> shift && budget > 0; y++)
      for (let z = lo[2] >>> shift; z <= hi[2] >>> shift && budget > 0; z++)
        visit(h.octreeOffset, (x | (y << h.yShift) | (z << h.zShift)) >>> 0, x * size, y * size, z * size, size);
  return indices;
}

function dot(a: V3, b: V3): number {
  return f(f(a[0] * b[0] + f(a[1] * b[1])) + f(a[2] * b[2]));
}

// Kinoko EGG::Mathf::frsqrte table, with the low 24 zero bits removed from the estimate.
const estimates = [
  [0x69fa, 0x15a0], [0x5f2e, 0x13cc], [0x554a, 0x1234], [0x4c30, 0x10d4],
  [0x43c8, 0xf9c], [0x3bfc, 0xe88], [0x34b8, 0xd94], [0x2df0, 0xcb8],
  [0x2794, 0xbf0], [0x219c, 0xb40], [0x1bfc, 0xaa0], [0x16ae, 0xa0c],
  [0x11a8, 0x984], [0xce6, 0x90c], [0x862, 0x898], [0x416, 0x82c],
  [0xffe8, 0x1e90], [0xf0a4, 0x1c00], [0xe2a8, 0x19c0], [0xd5c8, 0x17c8],
  [0xc9e4, 0x1610], [0xbedc, 0x1490], [0xb498, 0x1330], [0xab00, 0x11f8],
  [0xa204, 0x10e8], [0x9994, 0xfe8], [0x91a0, 0xf08], [0x8a1c, 0xe38],
  [0x8304, 0xd78], [0x7c48, 0xcc8], [0x75e4, 0xc28], [0x6fd0, 0xb98],
];

// PAL FrSqrt 0x80085040. Rounding the estimate before refinement changes edge contacts.
function sphereSqrt(value: number): number {
  const exponent = Math.floor(Math.log2(value));
  const key = Math.floor(value * 2 ** (15 - exponent));
  const [base, decrement] = estimates[((exponent + 1) & 1) * 16 + ((key >> 11) & 15)];
  const mantissa = (1 << 28) + (base << 12) - decrement * (key & 0x7ff);
  const scale = 2 ** (Math.floor((-1 - exponent) / 2) - 28);
  const estimate = mantissa * scale;
  const square = f(estimate * ((mantissa + 8) & ~15) * scale);
  return f(value * f(f(estimate * 0.5) * f(3 - square * value)));
}

// PAL KColData 0x807C1514 (plane) and 0x807C0F00 (cache prefilter).
function penetration(p: Prism, center: V3, radius: number, thickness: number, prefilter = false): number {
  const r: V3 = [f(center[0] - p.origin[0]), f(center[1] - p.origin[1]), f(center[2] - p.origin[2])];
  const ca = dot(r, p.ca), ab = dot(r, p.ab), bc = f(dot(r, p.bc) - p.height);
  if (Math.max(ca, ab, bc) >= radius)
    return 0;
  const plane = dot(r, p.normal);
  const depth = f(radius - plane);
  if (depth <= 0 || depth >= (prefilter ? f(thickness + radius) : thickness))
    return 0;
  if (ca <= 0 && ab <= 0 && bc <= 0)
    return depth;

  // Keep the two furthest edge planes in cyclic order for the corner calculation.
  let a: V3, b: V3, da: number, db: number;
  if (ab >= ca && ab > bc) {
    if (ca >= bc) [a, b, da, db] = [p.ca, p.ab, ca, ab];
    else [a, b, da, db] = [p.ab, p.bc, ab, bc];
  } else if (bc >= ca) {
    if (ab >= ca) [a, b, da, db] = [p.ab, p.bc, ab, bc];
    else [a, b, da, db] = [p.bc, p.ca, bc, ca];
  } else {
    if (bc >= ab) [a, b, da, db] = [p.bc, p.ca, bc, ca];
    else [a, b, da, db] = [p.ca, p.ab, ca, ab];
  }
  const cos = dot(a, b), edge = Math.max(da, db), planeSq = f(plane * plane);
  let lateralSq: number;
  if (f(cos * edge) > Math.min(da, db)) {
    if (!prefilter && edge > plane)
      return 0;
    lateralSq = f(edge * edge);
  } else {
    const t = f(f(f(cos * db) - da) / f(f(cos * cos) - 1));
    const s = f(db - f(t * cos));
    const x = f(f(a[0] * t) + f(b[0] * s)), y = f(f(a[1] * t) + f(b[1] * s)), z = f(f(a[2] * t) + f(b[2] * s));
    lateralSq = f(f(z * z + f(x * x)) + f(y * y));
    if (!prefilter && lateralSq > planeSq)
      return 0;
  }
  const remaining = f(f(radius * radius) - lateralSq);
  return remaining >= planeSq && remaining > 0 ? f(sphereSqrt(remaining) - plane) : 0;
}

export function createKclFloorProbe(mesh: KclMesh): FloorProbe {
  const { header, source } = mesh;
  const data = source && new DataView(source.buffer, source.byteOffset, source.byteLength);
  const prisms: (Prism | null)[] = data && header ? [] : mesh.triangles.map(trianglePrism);
  const thickness = header?.thickness ?? 300;
  const maxRadius = header?.sphereRadius ?? Infinity;
  return (x, y, z, radius, mask = FLOOR, cached = false) => {
    const center: V3 = [f(x), f(y), f(z)];
    radius = f(cached ? radius : Math.min(radius, maxRadius));
    if (!center.every(Number.isFinite) || !(radius > 0 && Number.isFinite(radius)))
      return null;
    const scope = f(radius + 0.1);
    const indices = data && header ? prismIndices(data, header, center, cached && scope > maxRadius ? scope : 0) : prisms.keys();
    const low: V3 = [0, 0, 0], high: V3 = [0, 0, 0];
    let normal: V3 = [0, 1, 0], deepest = 0, flags = 0, cacheSize = 0;
    for (const index of indices) {
      if (prisms[index] === undefined && data && header)
        prisms[index] = readPrism(data, header, index);
      const p = prisms[index];
      if (!p || !(p.type & mask))
        continue;
      if (cached) {
        if (!(penetration(p, center, scope, thickness, true) > 0))
          continue;
        if (++cacheSize > 255)
          break;
      }
      const depth = penetration(p, center, radius, thickness);
      if (!(depth > 0))
        continue;
      flags |= p.type;
      if (!(p.type & SOLID))
        continue;
      if ((p.type & FLOOR) && depth > deepest) {
        deepest = depth;
        normal = p.normal;
      }
      for (let i = 0; i < 3; i++) {
        const delta = f(p.normal[i] * depth);
        low[i] = Math.min(low[i], delta);
        high[i] = Math.max(high[i], delta);
      }
    }
    if (!flags)
      return null;
    const offset: V3 = [f(low[0] + high[0]), f(low[1] + high[1]), f(low[2] + high[2])];
    return { offset, normal: [...normal], mask: flags >>> 0 };
  };
}
