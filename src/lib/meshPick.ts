// Pure geometry helpers for picking and splitting MDL0 shape geometry.
//
// These are deliberately free of any renderer dependency so they can be unit tested
// and reused both by the noclip scene (CPU picker) and by the app.

export interface MeshPickVec3 {
  x: number;
  y: number;
  z: number;
}

export interface MeshBounds {
  min: MeshPickVec3;
  max: MeshPickVec3;
}

/**
 * Moller-Trumbore ray/triangle intersection, two sided.
 * Returns the ray parameter `t` (distance along a normalized direction) or null.
 */
export function rayTriangleIntersection(
  originX: number, originY: number, originZ: number,
  dirX: number, dirY: number, dirZ: number,
  ax: number, ay: number, az: number,
  bx: number, by: number, bz: number,
  cx: number, cy: number, cz: number,
  epsilon = 1e-7,
): number | null {
  const e1x = bx - ax;
  const e1y = by - ay;
  const e1z = bz - az;
  const e2x = cx - ax;
  const e2y = cy - ay;
  const e2z = cz - az;

  const px = dirY * e2z - dirZ * e2y;
  const py = dirZ * e2x - dirX * e2z;
  const pz = dirX * e2y - dirY * e2x;

  const det = e1x * px + e1y * py + e1z * pz;
  if (det > -epsilon && det < epsilon) return null;
  const invDet = 1 / det;

  const tx = originX - ax;
  const ty = originY - ay;
  const tz = originZ - az;

  const u = (tx * px + ty * py + tz * pz) * invDet;
  if (u < -epsilon || u > 1 + epsilon) return null;

  const qx = ty * e1z - tz * e1y;
  const qy = tz * e1x - tx * e1z;
  const qz = tx * e1y - ty * e1x;

  const v = (dirX * qx + dirY * qy + dirZ * qz) * invDet;
  if (v < -epsilon || u + v > 1 + epsilon) return null;

  const t = (e2x * qx + e2y * qy + e2z * qz) * invDet;
  if (t <= epsilon) return null;
  return t;
}

/** Slab test. Returns the near hit distance (0 when the origin is inside) or null. */
export function rayAabbIntersection(
  originX: number, originY: number, originZ: number,
  dirX: number, dirY: number, dirZ: number,
  bounds: MeshBounds,
): number | null {
  let tMin = 0;
  let tMax = Number.POSITIVE_INFINITY;

  const axis = (origin: number, dir: number, min: number, max: number): boolean => {
    if (Math.abs(dir) < 1e-12) return origin >= min && origin <= max;
    const inv = 1 / dir;
    let t0 = (min - origin) * inv;
    let t1 = (max - origin) * inv;
    if (t0 > t1) {
      const swap = t0;
      t0 = t1;
      t1 = swap;
    }
    if (t0 > tMin) tMin = t0;
    if (t1 < tMax) tMax = t1;
    return tMax >= tMin;
  };

  if (!axis(originX, dirX, bounds.min.x, bounds.max.x)) return null;
  if (!axis(originY, dirY, bounds.min.y, bounds.max.y)) return null;
  if (!axis(originZ, dirZ, bounds.min.z, bounds.max.z)) return null;
  if (tMax < 0) return null;
  return tMin;
}

export function createEmptyBounds(): MeshBounds {
  return {
    min: { x: Number.POSITIVE_INFINITY, y: Number.POSITIVE_INFINITY, z: Number.POSITIVE_INFINITY },
    max: { x: Number.NEGATIVE_INFINITY, y: Number.NEGATIVE_INFINITY, z: Number.NEGATIVE_INFINITY },
  };
}

export function expandBounds(bounds: MeshBounds, x: number, y: number, z: number): void {
  if (x < bounds.min.x) bounds.min.x = x;
  if (y < bounds.min.y) bounds.min.y = y;
  if (z < bounds.min.z) bounds.min.z = z;
  if (x > bounds.max.x) bounds.max.x = x;
  if (y > bounds.max.y) bounds.max.y = y;
  if (z > bounds.max.z) bounds.max.z = z;
}

export function unionBounds(target: MeshBounds, source: MeshBounds): void {
  if (isBoundsEmpty(source)) return;
  expandBounds(target, source.min.x, source.min.y, source.min.z);
  expandBounds(target, source.max.x, source.max.y, source.max.z);
}

export function isBoundsEmpty(bounds: MeshBounds): boolean {
  return !(bounds.min.x <= bounds.max.x && bounds.min.y <= bounds.max.y && bounds.min.z <= bounds.max.z);
}

export function boundsCenter(bounds: MeshBounds): MeshPickVec3 {
  return {
    x: (bounds.min.x + bounds.max.x) * 0.5,
    y: (bounds.min.y + bounds.max.y) * 0.5,
    z: (bounds.min.z + bounds.max.z) * 0.5,
  };
}

export function boundsRadius(bounds: MeshBounds): number {
  if (isBoundsEmpty(bounds)) return 0;
  return 0.5 * Math.hypot(bounds.max.x - bounds.min.x, bounds.max.y - bounds.min.y, bounds.max.z - bounds.min.z);
}

/** Axis-aligned bounds of a whole triangle soup given as a flat position array + index list. */
export function computeTriangleSoupBounds(positions: ArrayLike<number>, indices: ArrayLike<number>): MeshBounds {
  const bounds = createEmptyBounds();
  for (let i = 0; i < indices.length; i++) {
    const base = indices[i] * 3;
    expandBounds(bounds, positions[base], positions[base + 1], positions[base + 2]);
  }
  return bounds;
}

/**
 * Cells with more vertices than this are welded internally only; their neighbours are not
 * scanned pairwise. Keeps `splitTrianglesIntoComponents` linear on dense course meshes.
 */
const MAX_CROSS_CELL_WELD_BUCKET = 48;

export interface TriangleComponentSplit {
  /** Component id for each triangle (`indices.length / 3` entries). */
  triangleComponent: Int32Array;
  componentCount: number;
  /** Bounds per component, in the same space as `positions`. */
  bounds: MeshBounds[];
  /** Triangle count per component. */
  triangleCounts: Int32Array;
}

/**
 * Split a triangle soup into connected components. Triangles are considered connected
 * when they share a vertex position within `epsilon`. This is what makes "click a single
 * tree out of a 30-tree shape" work.
 */
export function splitTrianglesIntoComponents(
  positions: ArrayLike<number>,
  indices: ArrayLike<number>,
  epsilon = 1.0,
): TriangleComponentSplit {
  const triangleCount = Math.floor(indices.length / 3);
  const vertexCount = Math.floor(positions.length / 3);
  const parent = new Int32Array(vertexCount);
  for (let i = 0; i < vertexCount; i++) parent[i] = i;

  const find = (a: number): number => {
    let root = a;
    while (parent[root] !== root) root = parent[root];
    let node = a;
    while (parent[node] !== root) {
      const next = parent[node];
      parent[node] = root;
      node = next;
    }
    return root;
  };
  const union = (a: number, b: number): void => {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent[Math.max(ra, rb)] = Math.min(ra, rb);
  };

  // Weld vertices that sit within `epsilon` of each other using a uniform grid.
  const cell = Math.max(epsilon, 1e-6);
  const buckets = new Map<string, number[]>();
  const usedVertex = new Uint8Array(vertexCount);
  for (let i = 0; i < indices.length; i++) usedVertex[indices[i]] = 1;

  const cellKey = (cx: number, cy: number, cz: number) => `${cx},${cy},${cz}`;
  const cellOf = (value: number) => Math.floor(value / cell);

  for (let v = 0; v < vertexCount; v++) {
    if (!usedVertex[v]) continue;
    const base = v * 3;
    const key = cellKey(cellOf(positions[base]), cellOf(positions[base + 1]), cellOf(positions[base + 2]));
    const bucket = buckets.get(key);
    if (bucket === undefined) buckets.set(key, [v]);
    else bucket.push(v);
  }

  const epsilonSq = epsilon * epsilon;
  // Only walk "forward" neighbours; every cell pair is still visited exactly once.
  const neighbourOffsets: Array<[number, number, number]> = [];
  for (let dx = -1; dx <= 1; dx++)
    for (let dy = -1; dy <= 1; dy++)
      for (let dz = -1; dz <= 1; dz++)
        if (dx * 9 + dy * 3 + dz >= 0) neighbourOffsets.push([dx, dy, dz]);

  for (const [key, bucket] of buckets) {
    // Everything inside one cell is within ~epsilon: weld it in linear time. This is the
    // hot path for the duplicated vertices the GX vertex loader emits.
    for (let i = 1; i < bucket.length; i++) union(bucket[0], bucket[i]);

    // Cross-cell welding is the expensive part, so only do it for sparse cells. Skipping it
    // can only split a component that should have been joined, never merge unrelated ones.
    if (bucket.length > MAX_CROSS_CELL_WELD_BUCKET) continue;
    const parts = key.split(',');
    const cx = Number(parts[0]);
    const cy = Number(parts[1]);
    const cz = Number(parts[2]);
    for (const [dx, dy, dz] of neighbourOffsets) {
      if (dx === 0 && dy === 0 && dz === 0) continue;
      const other = buckets.get(cellKey(cx + dx, cy + dy, cz + dz));
      if (other === undefined || other.length > MAX_CROSS_CELL_WELD_BUCKET) continue;
      for (let i = 0; i < bucket.length; i++) {
        const a = bucket[i];
        const ab = a * 3;
        for (let j = 0; j < other.length; j++) {
          const b = other[j];
          if (a === b) continue;
          const bb = b * 3;
          const ddx = positions[ab] - positions[bb];
          const ddy = positions[ab + 1] - positions[bb + 1];
          const ddz = positions[ab + 2] - positions[bb + 2];
          if (ddx * ddx + ddy * ddy + ddz * ddz <= epsilonSq) union(a, b);
        }
      }
    }
  }

  for (let t = 0; t < triangleCount; t++) {
    union(indices[t * 3], indices[t * 3 + 1]);
    union(indices[t * 3 + 1], indices[t * 3 + 2]);
  }

  const rootToComponent = new Map<number, number>();
  const triangleComponent = new Int32Array(triangleCount);
  const bounds: MeshBounds[] = [];
  const triangleCounts: number[] = [];

  for (let t = 0; t < triangleCount; t++) {
    const root = find(indices[t * 3]);
    let component = rootToComponent.get(root);
    if (component === undefined) {
      component = bounds.length;
      rootToComponent.set(root, component);
      bounds.push(createEmptyBounds());
      triangleCounts.push(0);
    }
    triangleComponent[t] = component;
    triangleCounts[component]++;
    for (let k = 0; k < 3; k++) {
      const base = indices[t * 3 + k] * 3;
      expandBounds(bounds[component], positions[base], positions[base + 1], positions[base + 2]);
    }
  }

  return {
    triangleComponent,
    componentCount: bounds.length,
    bounds,
    triangleCounts: Int32Array.from(triangleCounts),
  };
}

/**
 * Builds one index list per connected component so the renderer can issue a separate
 * draw call (and therefore a separate transform) per component.
 */
export function buildComponentIndexLists(indices: ArrayLike<number>, split: TriangleComponentSplit): Uint32Array[] {
  const lists: Uint32Array[] = [];
  const cursors = new Int32Array(split.componentCount);
  for (let c = 0; c < split.componentCount; c++) lists.push(new Uint32Array(split.triangleCounts[c] * 3));
  for (let t = 0; t < split.triangleComponent.length; t++) {
    const component = split.triangleComponent[t];
    const list = lists[component];
    let cursor = cursors[component];
    list[cursor++] = indices[t * 3];
    list[cursor++] = indices[t * 3 + 1];
    list[cursor++] = indices[t * 3 + 2];
    cursors[component] = cursor;
  }
  return lists;
}

/**
 * A triangle mesh prepared for drawing its outline: vertices welded by position (MDL0 shapes
 * split vertices wherever a UV or normal changes, which would make every seam look like an open
 * edge), duplicate and degenerate triangles dropped, and every edge listed with the triangles
 * that share it.
 */
export interface OutlineMesh {
  /** Welded positions, 3 floats per vertex. */
  positions: Float32Array;
  /** Welded vertex indices, 3 per triangle. */
  triangles: Uint32Array;
  /** Two welded vertex indices per edge. */
  edges: Uint32Array;
  /** Edge `e`'s triangles are `edgeTriangles[edgeTriangleStart[e] .. edgeTriangleStart[e + 1])`. */
  edgeTriangleStart: Uint32Array;
  edgeTriangles: Uint32Array;
  /** Per-triangle scratch for `collectOutlineEdges`. */
  facing: Uint8Array;
}

/** Builds an `OutlineMesh` from a triangle soup (3 floats per vertex, 3 indices per triangle). */
export function buildOutlineMesh(positions: ArrayLike<number>, indices: ArrayLike<number>, sourceVertices?: number[], joints?: Int32Array | null): OutlineMesh {
  // Weld on a grid a hundred-thousandth of the shape's size: tight enough to keep distinct
  // vertices apart, loose enough to merge the float noise of split vertices.
  let extent = 0;
  for (let axis = 0; axis < 3; axis++) {
    let min = Infinity;
    let max = -Infinity;
    for (let i = axis; i < positions.length; i += 3) {
      if (positions[i] < min) min = positions[i];
      if (positions[i] > max) max = positions[i];
    }
    if (max > min) extent = Math.max(extent, max - min);
  }
  const scale = 1 / Math.max(extent * 1e-5, 1e-6);
  const weldOf = new Int32Array(positions.length / 3).fill(-1);
  const byKey = new Map<string, number>();
  const welded: number[] = [];
  const weld = (vertex: number): number => {
    const cached = weldOf[vertex];
    if (cached >= 0) return cached;
    const x = positions[vertex * 3];
    const y = positions[vertex * 3 + 1];
    const z = positions[vertex * 3 + 2];
    const key = `${Math.round(x * scale)},${Math.round(y * scale)},${Math.round(z * scale)},${joints?.[vertex] ?? 0}`;
    let id = byKey.get(key);
    if (id === undefined) {
      id = welded.length / 3;
      byKey.set(key, id);
      welded.push(x, y, z);
      sourceVertices?.push(vertex);
    }
    weldOf[vertex] = id;
    return id;
  };

  const triangles: number[] = [];
  const seenTriangles = new Set<string>();
  for (let t = 0; t + 2 < indices.length; t += 3) {
    const a = weld(indices[t]);
    const b = weld(indices[t + 1]);
    const c = weld(indices[t + 2]);
    if (a === b || b === c || c === a) continue;
    // A double-sided copy (same corners, either winding) would make every edge a silhouette.
    const sorted = [a, b, c].sort((p, q) => p - q);
    const key = `${sorted[0]},${sorted[1]},${sorted[2]}`;
    if (seenTriangles.has(key)) continue;
    seenTriangles.add(key);
    triangles.push(a, b, c);
  }

  const vertexCount = welded.length / 3;
  const edgeOf = new Map<number, number>();
  const edges: number[] = [];
  const edgeTriangleLists: number[][] = [];
  for (let t = 0; t < triangles.length / 3; t++) {
    for (let corner = 0; corner < 3; corner++) {
      const p = triangles[t * 3 + corner];
      const q = triangles[t * 3 + ((corner + 1) % 3)];
      const lo = Math.min(p, q);
      const hi = Math.max(p, q);
      const key = lo * vertexCount + hi;
      let edge = edgeOf.get(key);
      if (edge === undefined) {
        edge = edges.length / 2;
        edgeOf.set(key, edge);
        edges.push(lo, hi);
        edgeTriangleLists.push([]);
      }
      edgeTriangleLists[edge].push(t);
    }
  }
  const edgeTriangleStart = new Uint32Array(edgeTriangleLists.length + 1);
  for (let e = 0; e < edgeTriangleLists.length; e++) edgeTriangleStart[e + 1] = edgeTriangleStart[e] + edgeTriangleLists[e].length;
  const edgeTriangles = new Uint32Array(edgeTriangleStart[edgeTriangleLists.length]);
  edgeTriangleLists.forEach((list, e) => edgeTriangles.set(list, edgeTriangleStart[e]));

  return {
    positions: new Float32Array(welded),
    triangles: new Uint32Array(triangles),
    edges: new Uint32Array(edges),
    edgeTriangleStart,
    edgeTriangles,
    facing: new Uint8Array(triangles.length / 3),
  };
}

// reuse the welded edges as the shape animates
export function buildPosedOutline(positions: Float32Array, indices: Uint16Array, joints?: Int32Array | null) {
  const sources: number[] = [];
  const mesh = buildOutlineMesh(positions, indices, sources, joints);
  return (pose: Float32Array) => {
    for (let i = 0; i < sources.length; i++) {
      const start = sources[i] * 3;
      mesh.positions[i * 3] = pose[start];
      mesh.positions[i * 3 + 1] = pose[start + 1];
      mesh.positions[i * 3 + 2] = pose[start + 2];
    }
    return mesh;
  };
}

/**
 * The edges that outline `mesh` as seen from a viewpoint, in the mesh's own space: open edges,
 * plus the silhouette — edges between a triangle that faces the viewer and one that does not.
 * `eye` is the camera position, or for an orthographic camera the direction towards the viewer
 * (`orthographic` true). Calls `emit` with each edge's two welded vertex indices.
 */
export function collectOutlineEdges(
  mesh: OutlineMesh,
  eye: MeshPickVec3,
  orthographic: boolean,
  emit: (a: number, b: number) => void,
): void {
  const { positions: p, triangles, facing } = mesh;
  for (let t = 0; t < facing.length; t++) {
    const a = triangles[t * 3] * 3;
    const b = triangles[t * 3 + 1] * 3;
    const c = triangles[t * 3 + 2] * 3;
    const e1x = p[b] - p[a], e1y = p[b + 1] - p[a + 1], e1z = p[b + 2] - p[a + 2];
    const e2x = p[c] - p[a], e2y = p[c + 1] - p[a + 1], e2z = p[c + 2] - p[a + 2];
    const nx = e1y * e2z - e1z * e2y;
    const ny = e1z * e2x - e1x * e2z;
    const nz = e1x * e2y - e1y * e2x;
    const dx = orthographic ? eye.x : eye.x - p[a];
    const dy = orthographic ? eye.y : eye.y - p[a + 1];
    const dz = orthographic ? eye.z : eye.z - p[a + 2];
    facing[t] = nx * dx + ny * dy + nz * dz > 0 ? 1 : 0;
  }
  const { edges, edgeTriangleStart: start, edgeTriangles } = mesh;
  for (let e = 0; e < edges.length / 2; e++) {
    const first = start[e];
    const end = start[e + 1];
    let outline = end - first === 1;
    for (let i = first + 1; !outline && i < end; i++) outline = facing[edgeTriangles[i]] !== facing[edgeTriangles[first]];
    if (outline) emit(edges[e * 2], edges[e * 2 + 1]);
  }
}

/** Collects the unique undirected edges of a triangle soup, capped at `maxEdges`. */
export function collectTriangleEdges(indices: ArrayLike<number>, maxEdges = 20000): Array<[number, number]> {
  const seen = new Set<number>();
  const edges: Array<[number, number]> = [];
  const push = (a: number, b: number) => {
    if (edges.length >= maxEdges) return;
    const lo = Math.min(a, b);
    const hi = Math.max(a, b);
    const key = lo * 0x100000 + hi;
    if (seen.has(key)) return;
    seen.add(key);
    edges.push([lo, hi]);
  };
  for (let t = 0; t + 2 < indices.length; t += 3) {
    push(indices[t], indices[t + 1]);
    push(indices[t + 1], indices[t + 2]);
    push(indices[t + 2], indices[t]);
    if (edges.length >= maxEdges) break;
  }
  return edges;
}
