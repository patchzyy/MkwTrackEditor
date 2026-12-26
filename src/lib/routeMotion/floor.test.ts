import { describe, expect, it } from 'vitest';
import { kclOctreeLookup, parseKcl, type KclTriangle } from '../kcl';
import { CUSTOM_TRACK_DIR, NINTENDO_TRACK_DIR, listTracks, readTrackBytes } from '../realTrackFixtures.testdata';
import { parseU8 } from '../u8';
import { decodeYaz0 } from '../yaz0';
import { createKclFloorProbe, FLOOR, OBJECT_COLLIDABLE } from './floor';
import { DossunBody } from './objects';

function plane(y = 0, flag = 0, slope = 0): KclTriangle {
  const point = (x: number, z: number) => ({ x, y: y + slope * x, z });
  const length = Math.hypot(slope, 1);
  return {
    a: point(-500, -500), b: point(0, 500), c: point(500, -500), flag, typeName: '',
    normal: { x: -slope / length, y: 1 / length, z: 0 },
  };
}

function probe(...triangles: KclTriangle[]) {
  return createKclFloorProbe({ triangles, warnings: [] });
}

// Two adjacent root cells. Only the second cell lists the prism.
function indexedFloor() {
  const bytes = new Uint8Array(0x96);
  const view = new DataView(bytes.buffer);
  [0x3c, 0x48, 0x68, 0x88].forEach((value, i) => view.setUint32(i * 4, value));
  view.setFloat32(0x10, 64);
  view.setFloat32(0x18, -128);
  view.setUint32(0x20, ~511);
  view.setUint32(0x24, ~255);
  view.setUint32(0x28, ~255);
  view.setUint32(0x2c, 8);
  view.setUint32(0x30, 1);
  view.setUint32(0x34, 1);
  view.setFloat32(0x38, 30);
  [0, 1, 0, 0, 0, -1, -1, 0, 0, Math.SQRT1_2, 0, Math.SQRT1_2]
    .forEach((value, i) => view.setFloat32(0x48 + 4 * i, value));
  view.setFloat32(0x78, 400);
  [1, 2, 3].forEach((value, i) => view.setUint16(0x80 + 2 * i, value));
  view.setUint32(0x88, 0x80000006);
  view.setUint32(0x8c, 0x80000008);
  view.setUint16(0x92, 1);
  return parseKcl(bytes);
}

describe('PAL object sphere contacts', () => {
  it('uses the original KCL planes, cell list, sphere limit and strict prism depth', () => {
    const mesh = indexedFloor();
    expect(mesh.triangles).toHaveLength(1);
    mesh.triangles[0].normal.y = -1;
    const check = createKclFloorProbe(mesh);
    expect(check(246, 20, 50, 50)).toBeNull();
    expect(check(256, 20, 50, 50)).toEqual({ offset: [0, 10, 0], normal: [0, 1, 0], mask: 1 });
    expect(check(256, 30, 50, 50)).toBeNull();
    expect(check(256, -34, 50, 50)).toBeNull();
    expect(check(256, -33, 50, 50)?.offset[1]).toBe(63);
    expect(check(512, 20, 20, 50)).toBeNull();
  });

  it('collects cached contacts across cells at the full rolling Chomp radius', () => {
    const check = createKclFloorProbe(indexedFloor());
    expect(check(246, 20, 50, 50, OBJECT_COLLIDABLE, true)?.offset).toEqual([0, 30, 0]);
    expect(check(180, 20, 50, 50, OBJECT_COLLIDABLE, true)).toBeNull();
  });

  it('resolves child lists relative to their block and skips malformed branch offsets', () => {
    const bytes = new Uint8Array(0xb4);
    bytes.set(indexedFloor().source!.subarray(0, 0x88));
    const view = new DataView(bytes.buffer);
    view.setUint32(0x88, 8);
    view.setUint32(0x8c, 0x7fffffff);
    // (150, 20, 20) is in octant 3 after subtracting areaMin.
    view.setUint32(0x90 + 3 * 4, 0x8000001e);
    view.setUint16(0xb0, 1);
    const check = createKclFloorProbe(parseKcl(bytes));
    expect(check(150, 20, 20, 30)?.offset).toEqual([0, 10, 0]);
    expect(check(120, 20, 20, 30)).toBeNull();
    expect(check(300, 20, 20, 30)).toBeNull();
  });

  it('combines per-axis extrema while retaining the deepest floor normal', () => {
    const flat = plane(), bank = plane(0, 0x2009, 0.75);
    for (const check of [probe(flat, bank), probe(bank, flat, flat)]) {
      const hit = check(0, 20, 0, 50)!;
      expect(hit.offset[0]).toBeCloseTo(-20.4);
      expect(hit.offset[1]).toBe(30);
      expect(hit.normal).toEqual([-0.6, 0.8, 0]);
      expect(hit.mask).toBe(0x201);
    }
  });

  it('ignores distant decks and arbitrary stacks of triggers and walls', () => {
    const layers = Array.from({ length: 16 }, (_, i) => plane(i, i % 2 ? 0x18 : 0x0c));
    const check = probe(...layers, plane(500), plane(-500), plane(0, 0x1d));
    expect(check(0, 45, 0, 50)?.offset).toEqual([0, 5, 0]);
    expect(check(0, 60, 0, 50)).toBeNull();
    // The highest wall is at 14. The trigger at 15 has no solid contact.
    expect(check(0, 45, 0, 50, OBJECT_COLLIDABLE)?.offset).toEqual([0, 19, 0]);
  });

  it('uses the sphere cross-section and plane rejection at edges and corners', () => {
    const check = probe({
      ...plane(), a: { x: 0, y: 0, z: 0 }, b: { x: 0, y: 0, z: 500 }, c: { x: 500, y: 0, z: 0 },
    });
    expect(check(-30, 35, 100, 50)?.offset[1]).toBeCloseTo(5, 4);
    expect(check(-30, 20, 100, 50)).toBeNull();
    expect(check(-18, 35, -24, 50)?.offset[1]).toBeCloseTo(5, 4);
    expect(check(-18, 25, -24, 50)).toBeNull();
    expect(check(-18, 41, -24, 50)).toBeNull();
  });

  it('measures a stomp by advancing until contact, including drops past the former ray range', () => {
    const body = new DossunBody([0, 6110, 0], 0, probe(plane()), 10);
    // The setup fall reaches -16 at frame 27. The higher in-game wind-up reaches -292 at frame 28.
    expect(body.fullDuration).toBe(27 + 60 + 611 + 10);
    body.startBeforeFall();
    for (let i = 0; i < 38; i++)
      body.calcStomp();
    expect(body.stomping).toBe('grounded');
    expect(body.pos[1]).toBe(0);
  });
});

const tracks = [...listTracks(CUSTOM_TRACK_DIR, 3), ...listTracks(NINTENDO_TRACK_DIR, 3)];
describe.runIf(tracks.length > 0)('course KCL', () => {
  it('finds indexed road faces across retail and custom tracks', () => {
    for (const path of tracks) {
      const entries = parseU8(decodeYaz0(readTrackBytes(path)));
      const mesh = parseKcl(entries.find(e => e.path.toLowerCase().endsWith('course.kcl'))!.data);
      const check = createKclFloorProbe(mesh);
      let found = 0;
      for (let i = 0; i < mesh.triangles.length && found < 16; i += 17) {
        const { a, b, c, flag } = mesh.triangles[i];
        const type = 1 << (flag & 31);
        if (!(type & FLOOR))
          continue;
        const p = { x: (a.x + b.x + c.x) / 3, y: (a.y + b.y + c.y) / 3, z: (a.z + b.z + c.z) / 3 };
        if (!kclOctreeLookup(mesh, p)?.includes(i))
          continue;
        const hit = check(p.x, p.y, p.z, 10, type);
        expect(hit?.mask, path).toBe(type);
        expect(hit?.offset.every(Number.isFinite), path).toBe(true);
        found++;
      }
      expect(found, path).toBeGreaterThan(0);
    }
  });
});
