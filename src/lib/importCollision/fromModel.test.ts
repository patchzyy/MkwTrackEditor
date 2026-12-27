import { describe, expect, it } from 'vitest';
import { parseKcl, raycastDown } from '../kcl';
import { placeOnLayer } from '../../ui/viewport/objectPlacement';
import { AUTOMATIC, EXCLUDE, importCollision, suggestedSurface } from './fromModel';

const deck = [0, 0, 0, 0, 0, 100, 100, 0, 0];
const vertical = [0, 0, 0, 0, 100, 0, 0, 0, 100];
const underside = [0, 0, 0, 100, 0, 0, 0, 0, 100];

function model(...groups: number[][]) {
  return { meshes: groups.map((positions, materialIndex) => ({
    name: 'mesh', materialIndex, positions: new Float32Array(positions),
    normals: new Float32Array(), uvs: new Float32Array(), colors: new Uint8Array(),
  })) };
}

describe('imported collision', () => {
  it('classifies by normal, excludes decorations and preserves full flag overrides', () => {
    const { bytes } = importCollision(model([...deck, ...vertical, ...underside], deck, underside), 10, [AUTOMATIC, EXCLUDE, 0x4606]);
    const mesh = parseKcl(bytes);
    expect(mesh.triangles.map(triangle => triangle.flag)).toEqual([0, 12, 0x4606]);
    expect(mesh.warnings).toEqual([]);
    expect(raycastDown(mesh, 300, 300)?.y).toBeCloseTo(0);
    expect([ 'Grass.001', 'Boost_Ramp', 'kcl_4606', 'Invisible-Wall', 'Sky', 'Stone' ].map(suggestedSurface)).toEqual([3, 7, 0x4606, 13, EXCLUDE, AUTOMATIC]);
  });

  it('adds collision above the original road and drags on the grabbed layer', () => {
    const original = importCollision(model(deck), 10, [0x402]).kcl;
    const raised = deck.map((v, i) => i % 3 === 1 ? 50 : v);
    const { kcl } = importCollision(model(raised), 10, [6], original);
    expect(kcl.triangles.map(t => t.flag)).toEqual([0x402, 6]);
    const from = { x: 200, y: 1200, z: 250 }, down = { x: 0, y: -1, z: 0 };
    const hit = (y: number | null) => placeOnLayer(kcl, from, down, y, false)?.position.y;
    expect(hit(null)).toBeCloseTo(500);
    expect(hit(450)).toBeCloseTo(500);
    expect(hit(50)).toBeCloseTo(0);
    expect(hit(0)).toBeCloseTo(0);
    expect(placeOnLayer(null, from, down, 77, false)?.position.y).toBe(77);
    expect(placeOnLayer(kcl, { ...from, x: -200 }, down, null, false)).toBeNull();
  });

  it('preserves custom KCL parameters and counts only included faces against the limit', () => {
    const original = importCollision(model(deck), 1, [0]).kcl;
    Object.assign(original.header!, { sphereRadius: 123, thickness: 153 });
    const large = model(deck);
    const positions = new Float32Array(65536 * 9);
    for (let i = 0; i < positions.length; i += 9) positions.set(i ? underside : deck, i);
    large.meshes[0].positions = positions;
    const { kcl } = importCollision(large, 2, [AUTOMATIC], original);
    expect(kcl.header).toMatchObject({ sphereRadius: 123, thickness: 153 });
    expect(kcl.triangles).toHaveLength(2);
  });

  it('refuses to lose a thin existing face when adding multiple new faces', () => {
    const original = importCollision(model(deck), 1, [7]).kcl;
    original.triangles[0].c = { x: 0.001, y: 0, z: 0 };
    expect(() => importCollision(model([...deck, ...deck]), 2, [0], original)).toThrow(/existing collision/);
  });

  it('rejects invalid meshes and excessive face counts before export', () => {
    expect(() => importCollision(model(deck), 0, [0])).toThrow(/scale/);
    expect(() => importCollision(model(deck), 1, [EXCLUDE])).toThrow(/material/);
    expect(() => importCollision(model(underside), 1, [AUTOMATIC])).toThrow(/normals/);
    expect(() => importCollision(model(deck), 1, [65536])).toThrow(/type/);
    const huge = model(deck);
    huge.meshes[0].positions = new Float32Array(65535 * 9);
    expect(() => importCollision(huge, 1, [0])).toThrow(/65,534/);
  });
});
