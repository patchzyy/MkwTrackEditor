import { describe, expect, it } from 'vitest';
import {
  boundsCenter,
  buildComponentIndexLists,
  buildOutlineMesh,
  buildPosedOutline,
  collectOutlineEdges,
  collectTriangleEdges,
  computeTriangleSoupBounds,
  rayAabbIntersection,
  rayTriangleIntersection,
  splitTrianglesIntoComponents,
} from './meshPick';

describe('rayTriangleIntersection', () => {
  const a = [0, 0, 0];
  const b = [10, 0, 0];
  const c = [0, 10, 0];

  it('hits a triangle straight on and returns the distance', () => {
    const t = rayTriangleIntersection(1, 1, 5, 0, 0, -1, a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
    expect(t).toBeCloseTo(5, 6);
  });

  it('hits back faces too (two sided)', () => {
    const t = rayTriangleIntersection(1, 1, -5, 0, 0, 1, a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
    expect(t).toBeCloseTo(5, 6);
  });

  it('misses outside the triangle', () => {
    expect(rayTriangleIntersection(9, 9, 5, 0, 0, -1, a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2])).toBeNull();
  });

  it('misses when the triangle is behind the ray origin', () => {
    expect(rayTriangleIntersection(1, 1, 5, 0, 0, 1, a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2])).toBeNull();
  });

  it('misses when the ray is parallel to the triangle plane', () => {
    expect(rayTriangleIntersection(1, 1, 5, 1, 0, 0, a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2])).toBeNull();
  });
});

describe('rayAabbIntersection', () => {
  const bounds = { min: { x: -1, y: -1, z: -1 }, max: { x: 1, y: 1, z: 1 } };

  it('returns the near distance for an outside origin', () => {
    expect(rayAabbIntersection(0, 0, 10, 0, 0, -1, bounds)).toBeCloseTo(9, 6);
  });

  it('returns 0 when the origin is inside', () => {
    expect(rayAabbIntersection(0, 0, 0, 0, 0, -1, bounds)).toBe(0);
  });

  it('returns null for a miss', () => {
    expect(rayAabbIntersection(5, 5, 10, 0, 0, -1, bounds)).toBeNull();
  });

  it('handles axis-parallel rays that graze the slab', () => {
    expect(rayAabbIntersection(0, 5, 10, 0, 0, -1, bounds)).toBeNull();
  });
});

describe('splitTrianglesIntoComponents', () => {
  // Two separate quads ("trees") 100 units apart, in one shape.
  const positions = [
    0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0,
    100, 0, 0, 101, 0, 0, 101, 1, 0, 100, 1, 0,
  ];
  const indices = [0, 1, 2, 0, 2, 3, 4, 5, 6, 4, 6, 7];

  it('finds one component per disconnected island', () => {
    const split = splitTrianglesIntoComponents(positions, indices, 0.5);
    expect(split.componentCount).toBe(2);
    expect(Array.from(split.triangleComponent)).toEqual([0, 0, 1, 1]);
    expect(Array.from(split.triangleCounts)).toEqual([2, 2]);
  });

  it('reports per-component bounds', () => {
    const split = splitTrianglesIntoComponents(positions, indices, 0.5);
    expect(boundsCenter(split.bounds[0])).toEqual({ x: 0.5, y: 0.5, z: 0 });
    expect(boundsCenter(split.bounds[1])).toEqual({ x: 100.5, y: 0.5, z: 0 });
  });

  it('welds duplicated vertices that sit within epsilon', () => {
    // Same geometry but with the shared edge duplicated (as the GX vertex loader emits).
    const dupPositions = [0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 0, 0, 1, 1, 0, 0, 1, 0];
    const dupIndices = [0, 1, 2, 3, 4, 5];
    const split = splitTrianglesIntoComponents(dupPositions, dupIndices, 0.001);
    expect(split.componentCount).toBe(1);
  });

  it('merges islands when epsilon is large enough to bridge them', () => {
    const split = splitTrianglesIntoComponents(positions, indices, 200);
    expect(split.componentCount).toBe(1);
  });

  it('builds one index list per component', () => {
    const split = splitTrianglesIntoComponents(positions, indices, 0.5);
    const lists = buildComponentIndexLists(indices, split);
    expect(Array.from(lists[0])).toEqual([0, 1, 2, 0, 2, 3]);
    expect(Array.from(lists[1])).toEqual([4, 5, 6, 4, 6, 7]);
  });
});

describe('bounds and edges', () => {
  it('computes triangle soup bounds', () => {
    const bounds = computeTriangleSoupBounds([0, 0, 0, 2, 4, 6, 1, 1, 1], [0, 1, 2]);
    expect(bounds.min).toEqual({ x: 0, y: 0, z: 0 });
    expect(bounds.max).toEqual({ x: 2, y: 4, z: 6 });
  });

  it('collects unique undirected edges', () => {
    const edges = collectTriangleEdges([0, 1, 2, 0, 2, 3]);
    expect(edges).toHaveLength(5);
  });

  it('caps the edge count', () => {
    const edges = collectTriangleEdges([0, 1, 2, 3, 4, 5], 2);
    expect(edges.length).toBeLessThanOrEqual(2);
  });
});

describe('outline meshes', () => {
  // A unit cube with split vertices (4 per face, as MDL0 stores them when UVs differ per face),
  // two triangles per face, wound counter-clockwise seen from outside.
  const corners = (x: number, y: number, z: number) => [x, y, z];
  const faces = [
    [[0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1]], // +Z
    [[1, 0, 0], [0, 0, 0], [0, 1, 0], [1, 1, 0]], // -Z
    [[1, 0, 1], [1, 0, 0], [1, 1, 0], [1, 1, 1]], // +X
    [[0, 0, 0], [0, 0, 1], [0, 1, 1], [0, 1, 0]], // -X
    [[0, 1, 1], [1, 1, 1], [1, 1, 0], [0, 1, 0]], // +Y
    [[0, 0, 0], [1, 0, 0], [1, 0, 1], [0, 0, 1]], // -Y
  ];
  const cubePositions = faces.flatMap((face) => face.flatMap(([x, y, z]) => corners(x, y, z)));
  const cubeIndices = faces.flatMap((_, f) => [f * 4, f * 4 + 1, f * 4 + 2, f * 4, f * 4 + 2, f * 4 + 3]);

  const outline = (mesh: ReturnType<typeof buildOutlineMesh>, eye: { x: number; y: number; z: number }, orthographic = false) => {
    const edges: Array<[number, number]> = [];
    collectOutlineEdges(mesh, eye, orthographic, (a, b) => edges.push([a, b]));
    return edges;
  };

  it('welds split vertices, so a closed cube has no open edges', () => {
    const mesh = buildOutlineMesh(cubePositions, cubeIndices);
    expect(mesh.positions.length / 3).toBe(8);
    expect(mesh.triangles.length / 3).toBe(12);
    expect(mesh.edges.length / 2).toBe(18);
  });

  it('draws only the silhouette of a closed mesh, not its triangle edges', () => {
    const mesh = buildOutlineMesh(cubePositions, cubeIndices);
    // Looking at a corner: three faces visible, the outline is a hexagon.
    expect(outline(mesh, { x: 5, y: 6, z: 7 })).toHaveLength(6);
    // Straight on, orthographic: just the square of the front face.
    expect(outline(mesh, { x: 0, y: 0, z: 1 }, true)).toHaveLength(4);
  });

  it('draws the border of an open surface, not its diagonals, from either side', () => {
    const quad = [0, 0, 0, 1, 0, 0, 1, 0, 1, 0, 0, 1];
    const mesh = buildOutlineMesh(quad, [0, 1, 2, 0, 2, 3]);
    expect(outline(mesh, { x: 0.5, y: 3, z: 0.5 })).toHaveLength(4);
    expect(outline(mesh, { x: 0.5, y: -3, z: 0.5 })).toHaveLength(4);
  });

  it('keeps the outline on a moving surface with split vertices', () => {
    const vertices = new Float32Array([0, 0, 0, 1, 0, 0, 1, 0, 1, 0, 0, 0, 0, 0, 1]);
    const pose = buildPosedOutline(vertices, new Uint16Array([0, 1, 2, 3, 2, 4]));
    const edges = pose(vertices).edges;
    const moved = pose(vertices.map((v, i) => i % 3 === 1 ? v + 5 : v));
    expect(moved.edges).toBe(edges);
    expect(Array.from(moved.positions)).toEqual([0, 5, 0, 1, 5, 0, 1, 5, 1, 0, 5, 1]);
    expect(outline(moved, { x: 0, y: 7, z: 0 })).toHaveLength(4);
  });

  it('keeps initially touching edges separate when different joints pull them apart', () => {
    const vertices = new Float32Array([0, 0, 0, 1, 0, 0, 1, 0, 1, 0, 0, 0, 1, 0, 1, 0, 0, 1]);
    const pose = buildPosedOutline(vertices, new Uint16Array([0, 1, 2, 3, 4, 5]), new Int32Array([0, 0, 0, 1, 1, 1]));
    const moved = pose(vertices.map((v, i) => i >= 9 && i % 3 === 1 ? 2 : v));
    expect(outline(moved, { x: 0, y: 7, z: 0 })).toHaveLength(6);
  });

  it('ignores a double-sided copy and degenerate triangles', () => {
    const quad = [0, 0, 0, 1, 0, 0, 1, 0, 1, 0, 0, 1];
    const mesh = buildOutlineMesh(quad, [0, 1, 2, 0, 2, 3, 2, 1, 0, 3, 2, 0, 0, 0, 1]);
    expect(mesh.triangles.length / 3).toBe(2);
    expect(outline(mesh, { x: 0.5, y: 3, z: 0.5 })).toHaveLength(4);
  });
});
