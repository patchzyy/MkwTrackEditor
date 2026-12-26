import { describe, expect, it } from 'vitest';
import {
  WAVE_SHAPES,
  bakeColorWaveFrames,
  bakeWaveFrames,
  bakeWaveKeys,
  fitColorWave,
  isWaveBake,
  sampleHermite,
  unitWave,
  waveLoopAxis,
  waveValue,
} from './graphWave';
import type { WaveParams, WaveShape } from './graphWave';
import type { GxAnimKey, GxColorAnimDoc } from './types';

const range = { min: -0.25, max: 0.75 };

describe('unitWave', () => {
  it('starts every shape at its low point and peaks half a cycle later', () => {
    for (const shape of ['sine', 'smooth', 'triangle'] as WaveShape[]) {
      expect(unitWave(shape, 0)).toBeCloseTo(0, 12);
      expect(unitWave(shape, 0.5)).toBeCloseTo(1, 12);
      expect(unitWave(shape, 1)).toBeCloseTo(0, 12);
      expect(unitWave(shape, 0.25)).toBeCloseTo(0.5, 12);
    }
    expect(unitWave('sawtooth', 0)).toBe(0);
    expect(unitWave('sawtooth', 0.75)).toBe(0.75);
    expect(unitWave('square', 0.25)).toBe(0);
    expect(unitWave('square', 0.75)).toBe(1);
    expect(unitWave('square', 0.75, 0.2)).toBe(0);
    expect(unitWave('square', 0.85, 0.2)).toBe(1);
  });

  it('wraps negative and large cycle positions', () => {
    expect(unitWave('triangle', -0.25)).toBeCloseTo(unitWave('triangle', 0.75), 12);
    expect(unitWave('sine', 7.5)).toBeCloseTo(1, 12);
  });
});

describe('waveValue and bakeWaveFrames', () => {
  it('maps the unit wave onto min..max, with the phase shifting the start', () => {
    const params: WaveParams = { shape: 'triangle', period: 1, phase: 0.25 };
    expect(waveValue(params, range, 0)).toBeCloseTo(0.25, 12);
    expect(waveValue(params, range, 15)).toBeCloseTo(0.75, 12);
    expect(waveValue(params, { min: 1, max: 0 }, 15)).toBeCloseTo(0, 12);
  });

  it('gives one value per frame, frames 0..duration', () => {
    const frames = bakeWaveFrames({ shape: 'sine', period: 1, phase: 0 }, range, 60);
    expect(frames).toHaveLength(61);
    expect(frames[0]).toBeCloseTo(-0.25, 12);
    expect(frames[30]).toBeCloseTo(0.75, 12);
    expect(frames[60]).toBeCloseTo(-0.25, 12);
  });

  it('measures the loop in whole cycles', () => {
    expect(waveLoopAxis({ period: 2 })).toEqual({ rate: 1 / 120, quantum: 1 });
  });
});

describe('bakeWaveKeys', () => {
  const cases: Array<{ shape: WaveShape; period: number; phase: number; duty?: number; duration: number }> = [];
  for (const shape of WAVE_SHAPES) {
    cases.push({ shape, period: 1, phase: 0, duration: 180 });
    cases.push({ shape, period: 1.5, phase: 0.3, duration: 270 });
    cases.push({ shape, period: 0.7, phase: 0.9, duration: 100 }); // not a whole number of cycles
  }
  cases.push({ shape: 'square', period: 2, phase: 0.1, duty: 0.2, duration: 240 });

  it.each(cases)('redraws the $shape wave (period $period s, phase $phase)', ({ shape, period, phase, duty, duration }) => {
    const params: WaveParams = { shape, period, phase, duty };
    const keys = bakeWaveKeys(params, range, duration);
    expect(keys[0].frame).toBe(0);
    expect(keys[keys.length - 1].frame).toBe(duration);
    for (let index = 1; index < keys.length; index++) expect(keys[index].frame).toBeGreaterThanOrEqual(keys[index - 1].frame);
    const span = range.max - range.min;
    // A sine is eight Hermite keys a cycle: within 0.1% of the swing. Every other shape is exact.
    const tolerance = shape === 'sine' ? 1e-3 * span : 1e-5 * span;
    for (let step = 0; step <= duration * 8; step++) {
      const frame = step / 8 + 0.0137;
      if (frame > duration) break;
      expect(Math.abs(sampleHermite(keys, frame) - waveValue(params, range, frame))).toBeLessThan(tolerance);
    }
  });

  it('spells a corner or a jump as two keys on one frame, read on the far side', () => {
    const keys = bakeWaveKeys({ shape: 'sawtooth', period: 1, phase: 0 }, { min: 0, max: 1 }, 120);
    const jump = keys.filter((key) => key.frame === 60);
    expect(jump).toHaveLength(2);
    expect(jump[0].value).toBeCloseTo(1, 6);
    expect(jump[1].value).toBe(0);
    expect(sampleHermite(keys, 60)).toBe(0);
    expect(sampleHermite(keys, 59.999)).toBeCloseTo(1, 3);
    // The last key arrives at the top, so the loop jumps back on wrap.
    expect(keys[keys.length - 1].value).toBeCloseTo(1, 6);
  });

  it('bakes a Smooth wave as tangent-0 keys at its turning points, the item box\'s way', () => {
    const keys = bakeWaveKeys({ shape: 'smooth', period: 100 / 60, phase: 0 }, { min: -0.1, max: 0.1 }, 300);
    expect(keys.map((key) => key.frame)).toEqual([0, 50, 100, 150, 200, 250, 300]);
    expect(keys.every((key) => key.tangent === 0)).toBe(true);
    expect(keys.map((key) => key.value)).toEqual([-0.1, 0.1, -0.1, 0.1, -0.1, 0.1, -0.1].map(Math.fround));
  });

  it('stores float32 values, as the file does', () => {
    for (const key of bakeWaveKeys({ shape: 'sine', period: 1.3, phase: 0.2 }, range, 78)) {
      expect(Math.fround(key.value)).toBe(key.value);
      expect(Math.fround(key.tangent)).toBe(key.tangent);
      expect(Math.fround(key.frame)).toBe(key.frame);
    }
  });

  it('is one key when the wave does not move', () => {
    expect(bakeWaveKeys({ shape: 'sine', period: 1, phase: 0 }, { min: 0.5, max: 0.5 }, 60)).toEqual([{ frame: 0, value: 0.5, tangent: 0 }]);
  });
});

describe('isWaveBake', () => {
  const recognised: WaveParams[] = [
    { shape: 'sine', period: 1, phase: 0 },
    { shape: 'sine', period: 0.5, phase: 0.375 },
    { shape: 'smooth', period: 2, phase: 0.5 },
    { shape: 'triangle', period: 1, phase: 0.25 },
    { shape: 'sawtooth', period: 1, phase: 0 },
    { shape: 'square', period: 1, phase: 0, duty: 0.25 },
  ];

  it.each(recognised)('reads a baked $shape wave back to the same wave', (params) => {
    const duration = 240;
    const keys = bakeWaveKeys(params, range, duration);
    const found = isWaveBake({ kind: 'keys', keys }, duration, true);
    expect(found).not.toBeNull();
    expect(found!.params.shape).toBe(params.shape);
    // Whatever reading it settles on, it has to bake back to the very same keys.
    expect(bakeWaveKeys(found!.params, found!.range, duration)).toEqual(keys);
  });

  it('reads the item box\'s bob as a Smooth wave', () => {
    // mat_question translateT: 7 keys over 300 frames, tangent 0, alternating ±0.1.
    const keys: GxAnimKey[] = [0, 50, 100, 150, 200, 250, 300].map((frame, index) => ({
      frame, value: Math.fround(index % 2 === 0 ? 0.1 : -0.1), tangent: 0,
    }));
    const found = isWaveBake({ kind: 'keys', keys }, 300, true);
    expect(found).not.toBeNull();
    expect(found!.params.shape).toBe('smooth');
    expect(found!.params.period).toBeCloseTo(100 / 60, 9);
    expect(found!.params.phase).toBeCloseTo(0.5, 9);
    expect(found!.range.min).toBeCloseTo(-0.1, 6);
    expect(found!.range.max).toBeCloseTo(0.1, 6);
  });

  it('leaves scrolls, eases, one-shot clips and constants alone', () => {
    const scroll = { kind: 'keys' as const, keys: [{ frame: 0, value: 0, tangent: 1 / 120 }, { frame: 120, value: 1, tangent: 1 / 120 }] };
    expect(isWaveBake(scroll, 120, true)).toBeNull();
    const ease = { kind: 'keys' as const, keys: [{ frame: 0, value: 0, tangent: 0 }, { frame: 40, value: 1, tangent: 0 }, { frame: 120, value: 0, tangent: 0 }] };
    expect(isWaveBake(ease, 120, true)).toBeNull();
    const sine = { kind: 'keys' as const, keys: bakeWaveKeys({ shape: 'sine', period: 1, phase: 0 }, range, 120) };
    expect(isWaveBake(sine, 120, false)).toBeNull();
    expect(isWaveBake({ kind: 'constant', value: 1 }, 120, true)).toBeNull();
    // Not a whole number of cycles in the clip.
    const partial = { kind: 'keys' as const, keys: bakeWaveKeys({ shape: 'sine', period: 0.7, phase: 0 }, range, 100) };
    expect(isWaveBake(partial, 100, true)).toBeNull();
  });
});

describe('colour waves', () => {
  const low = { r: 10 / 255, g: 200 / 255, b: 0, a: 1 };
  const high = { r: 250 / 255, g: 40 / 255, b: 128 / 255, a: 1 };

  function entry(frames: number[], mask = 0x000000ff): GxColorAnimDoc {
    return { duration: frames.length - 1, loop: true, mask, frames, constant: false };
  }

  it('bakes one RGBA8 per frame, frames 0..duration', () => {
    const frames = bakeColorWaveFrames({ shape: 'sine', period: 2, phase: 0 }, low, high, 120);
    expect(frames).toHaveLength(121);
    expect(frames[0]).toBe(0x0ac800ff);
    expect(frames[60]).toBe(0xfa2880ff);
    expect(frames[120]).toBe(0x0ac800ff);
  });

  it('reads a baked sine back exactly', () => {
    const params: WaveParams = { shape: 'sine', period: 200 / 60 / 2, phase: 0.3 };
    const frames = bakeColorWaveFrames(params, low, high, 200);
    const found = fitColorWave(entry(frames));
    expect(found).not.toBeNull();
    expect(found!.params.shape).toBe('sine');
    expect(found!.cycles).toBe(2);
    expect(found!.maxError).toBe(0);
    expect(found!.params.phase).toBeCloseTo(0.3, 4);
    expect(bakeColorWaveFrames(found!.params, found!.low, found!.high, 200)).toEqual(frames);
  });

  it('reads a two-colour back-and-forth as a Triangle', () => {
    const frames = bakeColorWaveFrames({ shape: 'triangle', period: 2.5, phase: 0 }, low, high, 150);
    const found = fitColorWave(entry(frames));
    expect(found?.params.shape).toBe('triangle');
    expect(found?.maxError).toBeLessThanOrEqual(1);
  });

  it('accepts a sloppy sine within four steps and refuses one further off', () => {
    const frames = bakeColorWaveFrames({ shape: 'sine', period: 150 / 60, phase: 0 }, low, high, 150);
    const jitter = (amount: number) => frames.map((value, index) => {
      const r = Math.max(0, Math.min(255, ((value >>> 24) & 0xff) + (index % 3 === 0 ? amount : index % 3 === 1 ? -amount : 0)));
      return ((r << 24) | (value & 0x00ffffff)) >>> 0;
    });
    expect(fitColorWave(entry(jitter(2)))).not.toBeNull();
    expect(fitColorWave(entry(jitter(9)))).toBeNull();
  });

  it('only looks at the channels the mask animates', () => {
    const frames = bakeColorWaveFrames({ shape: 'sine', period: 1, phase: 0 }, low, high, 60);
    // Garbage in alpha, which the mask keeps.
    const noisy = frames.map((value, index) => ((value & 0xffffff00) | ((index * 37) & 0xff)) >>> 0);
    expect(fitColorWave(entry(noisy, 0x000000ff))).not.toBeNull();
    expect(fitColorWave(entry(noisy, 0x00000000))).toBeNull();
  });

  it('refuses gradients and constants', () => {
    const ramp = Array.from({ length: 61 }, (_, frame) => ((Math.min(255, frame * 7) << 24) | 0xff) >>> 0);
    ramp[30] = 0xff0000ff;
    expect(fitColorWave(entry(ramp))).toBeNull();
    expect(fitColorWave({ ...entry([0xff0000ff]), constant: true })).toBeNull();
  });

  it('reads a clip that plays once too: Wave mode keeps the entry\'s loop flag', () => {
    const frames = bakeColorWaveFrames({ shape: 'sine', period: 1, phase: 0 }, low, high, 60);
    expect(fitColorWave({ ...entry(frames), loop: false })).not.toBeNull();
  });
});
