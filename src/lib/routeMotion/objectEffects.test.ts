import { existsSync, readFileSync } from 'node:fs';
import { mat4, vec3 } from 'gl-matrix';
import { describe, expect, it } from 'vitest';
import { effectEnabled, flamePolePose, objectEffect, readEffectProject, readEffectTextures } from './objectEffects';
import { ObjectParticles, particlePosition } from './objectParticles';

function project(magic: number, size: number) {
  const v = new DataView(new ArrayBuffer(64 + size));
  v.setUint32(0, magic);
  v.setUint32(4, 0xfeff0009);
  v.setUint32(8, v.byteLength);
  v.setUint32(16, magic);
  v.setUint32(24, 8);
  v.setUint32(32, 32);
  v.setUint16(36, 1);
  v.setUint16(40, 4);
  v.setUint32(42, 0x666f6700);
  v.setUint32(46, 32);
  v.setUint32(50, magic === 0x52454654 ? size - 32 : size);
  return v;
}

function emitter() {
  const v = project(0x52454646, 0x1ec);
  v.setUint32(64 + 4, 0x14c);
  v.setUint8(64 + 15, 9);
  v.setUint16(64 + 16, 0xffff);
  v.setUint16(64 + 18, 3);
  for (const offset of [0x18, 0x68, 0x6c, 0x70]) v.setFloat32(64 + offset, 1);
  v.setFloat32(64 + 0x54, 2);
  v.setUint32(64 + 0x154, 0x8c);
  v.setUint16(64 + 0x1e0, 2);
  v.setUint8(64 + 0x1e2, 65);
  return readEffectProject(v);
}

describe('course effects', () => {
  it('resolves model-free placements, shared effects and variants', () => {
    expect(objectEffect('taimatsu', 0)).toMatchObject({ root: 'rk_taimatsu', placed: true, ambient: false });
    expect(objectEffect('EnvFire', 0)).toMatchObject({ root: 'rk_EnvFire', placed: true, ambient: true });
    expect(objectEffect('EnvSnow', 0)?.root).toBe('rk_snow');
    expect(objectEffect('Fall_Y', 2)?.root).toBe('rk_yoshiFallsC');
    expect(objectEffect('cruiserR', 0)?.path).toBe('./effect/cruiser/rk_cruiser');
    expect(objectEffect('truckChimSmk', 92, 2)?.root).toBe('rk_truckChimSmkW_A');
    expect(objectEffect('truckChimSmk', 0, 0)).toBeNull();
    expect(objectEffect('itembox', 0)).toMatchObject({ root: 'rk_itemBox', path: './Effect/RKRace' });
    expect(objectEffect('Hwanwan', 0, 3)).toEqual(objectEffect('itembox', 0));
    expect(objectEffect('Hwanwan', 0, 0)).toBeNull();
    expect(objectEffect('w_woodbox', 0)?.path).toBe('./effect/woodbox/rk_woodbox');
  });

  it('uses the flame jet delay, ascent, hold, descent and additional cycle frames', () => {
    const pole = (frame: number) => flamePolePose('FlamePole', frame, [60, 2000, 4, 0], 0);
    expect(pole(2137)).toBeNull();
    expect(pole(2138)).toEqual({ scale: 4, y: -1536 });
    expect(pole(2184)?.y).toBeCloseTo(0);
    expect(pole(2307)?.y).toBeCloseTo(-918);
    expect(pole(2353)).toBeNull();
    expect(pole(2738)).toEqual(pole(2138));
  });

  it('honors steam countdowns and the one-frame state transitions', () => {
    const enabled = (frame: number, delay = 1) => effectEnabled('Steam', frame, [0, delay, 3, 1], false);
    expect(Array.from({ length: 9 }, (_, i) => enabled(i))).toEqual([false, false, true, true, false, false, false, false, true]);
    expect(enabled(3, 0)).toBe(false);
    expect(enabled(4, 0)).toBe(true);
    expect(effectEnabled('Hanabi', 750, [750], true)).toBe(false);
    const smoke = (frame: number) => effectEnabled('volsmk', frame, [0, 3, 2], true);
    expect([179, 180, 299, 300, 309, 310].map(smoke)).toEqual([false, true, true, true, true, false]);
  });

  it('reads the palette following CI8 texture bytes and rejects truncated colors', () => {
    const v = project(0x52454654, 100);
    v.setUint16(68, 8);
    v.setUint16(70, 8);
    v.setUint32(72, 64);
    v.setUint8(76, 9);
    v.setUint8(77, 2);
    v.setUint16(78, 2);
    v.setUint32(80, 4);
    v.setUint32(160, 0xabcd1234);
    expect(readEffectTextures(v).get('fog')?.palette).toEqual(new Uint8Array([0xab, 0xcd, 0x12, 0x34]));
    v.setUint16(78, 3);
    expect(readEffectTextures(v).has('fog')).toBe(false);
  });

  it.each([7, 9])('keeps v%i archive-relative texture data inside its view', (version) => {
    const v = project(0x52454654, 64);
    v.setUint16(6, version);
    v.setUint16(68, 8);
    v.setUint16(70, 8);
    v.setUint32(72, 32);
    v.setUint8(96, 123);
    const padded = new Uint8Array(256);
    padded.set(new Uint8Array(v.buffer), 13);
    expect(readEffectTextures(new DataView(padded.buffer, 13, v.byteLength)).get('fog')?.data[0]).toBe(123);
    expect(() => readEffectTextures(new DataView(padded.buffer, 13, v.byteLength - 1))).toThrow();
    expect(() => readEffectProject(v)).toThrow();
    v.setUint16(40, 0xffff);
    expect(() => readEffectTextures(v)).toThrow();
  });

  it('retains the birth pose through movement and stops on pause, expiry and rewind', () => {
    const particles = new ObjectParticles(emitter(), 'fog', 1);
    const pose = mat4.create();
    particles.sample(0, pose, false);
    pose[12] = 90;
    particles.sample(1, pose, false);
    particles.sample(1, pose, false);
    expect(particles.particles.map(p => p.pos[0])).toEqual([0, 90]);
    expect(Array.from(particlePosition(vec3.create(), particles.particles[0], 1))).toEqual([0, 2, 0]);
    particles.sample(3, null, false);
    expect(particles.particles.map(p => p.birth)).toEqual([1]);
    particles.sample(0, pose, false);
    expect(particles.particles.map(p => p.pos[0])).toEqual([90]);
    particles.sample(100, null, false);
    expect(particles.particles).toHaveLength(0);
  });
});

const retail = '.scratch/retail/';
function read(path: string) {
  const bytes = readFileSync(retail + path);
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
}

describe.skipIf(!existsSync(retail + 'koopa_course/effect/taimatsu/rk_taimatsu.breff'))('supplied course projects', () => {
  it('reads the single-screen torch flipbook, color fade and particle size', () => {
    const path = 'koopa_course/effect/taimatsu/rk_taimatsu';
    const torch = readEffectProject(read(path + '.breff')).get('rk_taimatsu')!;
    const textures = readEffectTextures(read(path + '.breft'));
    expect(torch.life).toBe(25);
    expect(torch.draw.stages[0].color).toEqual([2, 4, 8, 15]);
    expect(torch.draw.sources[1]).toEqual({ rgb: 2, alpha: 1 });
    expect(torch.draw.blend).toEqual([1, 4, 1, 0]);
    expect(torch.textureKeys.map(key => key.name)).toEqual(Array.from({ length: 9 }, (_, i) => 'mr_Fireanim' + String(4 + i).padStart(2, '0')));
    for (const key of torch.textureKeys) expect(textures.get(key.name)?.data.length).toBe(1024);
    // The 25th alpha key is 0x0a. The zeros after it are alignment padding.
    expect(torch.curves.get(3)?.(24)).toBe(10);
    expect(torch.curves.get(24)?.(12)).toBe(1);
  });

  it('reads both smoke stacks and the wake from a ship with nested child emitters', () => {
    const project = readEffectProject(read('old_donkey_64/effect/DKship64/rk_DKship64.breff'));
    const ship = new ObjectParticles(project, 'rk_DKshipSplash', 1);
    ship.sample(0, mat4.create(), true);
    const smoke = ship.particles.filter(p => p.emitter === project.get('rk_DKshipSmk'));
    expect(new Set(smoke.map(p => p.pos[0]))).toEqual(new Set([-650, 650]));
    expect(ship.particles.some(p => p.emitter === project.get('rk_DKshipTailR'))).toBe(true);
  });

  it('scales the snow alpha keys over its lifetime and warms the ember field', () => {
    const snow = readEffectProject(read('boardcross_course/effect/EnvSnow/rk_EnvSnow.breff')).get('rk_snow')!;
    expect(snow.curves.get(3)?.(0)).toBe(0);
    expect(snow.curves.get(3)?.(30)).toBe(255);
    const project = readEffectProject(read('koopa_course/effect/EnvFire/rk_EnvFire.breff'));
    const embers = new ObjectParticles(project, 'rk_EnvFire', 1);
    embers.sample(0, mat4.create(), true);
    expect(embers.particles).toHaveLength(400);
  });
});
