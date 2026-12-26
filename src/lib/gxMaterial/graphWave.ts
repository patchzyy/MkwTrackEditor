// Waves: the maths behind the Wave node, the Wave mode of Animated colour, and the recognisers
// that read a baked wave back out of an SRT0 track or a CLR0 table.
//
// The TEV has no clock. Anything that changes over time is baked at compile time into one of the
// archive's animation files: an SRT0 track (Hermite keys) when a wave moves a texture coordinate,
// a CLR0 table (one RGBA8 per frame) when it changes a colour. This file is the pure half of that:
// what a wave's value is at a frame, how to spell it as keys or as a table, and how to tell whether
// a track or a table is one. It imports only the contract's types, so the editor can draw a wave's
// curve with exactly the numbers the compiler will write.
//
// Every shape starts at its low point at phase 0 and reaches its high point half a cycle later
// (Square: low for `1 - duty` of the cycle, then high). `phase` shifts the start along the cycle.

import type { GxAnimKey, GxColor, GxColorAnimDoc, GxFloatTrackDoc } from './types';

/** Game frames per second. */
export const WAVE_FRAMES_PER_SECOND = 60;

export type WaveShape = 'sine' | 'smooth' | 'triangle' | 'sawtooth' | 'square';

export const WAVE_SHAPES: readonly WaveShape[] = ['sine', 'smooth', 'triangle', 'sawtooth', 'square'];

/** What a wave does over one cycle. Shared by the Wave node and Animated colour's Wave mode. */
export interface WaveParams {
  shape: WaveShape;
  /** Seconds per cycle; > 0. */
  period: number;
  /** Where in its cycle the wave starts, 0..1. */
  phase: number;
  /** Square only: the share of the cycle spent high, 0..1. Default 0.5. */
  duty?: number;
}

/** The two values a wave swings between. `min` is the low point; it may be larger than `max`. */
export interface WaveRange {
  min: number;
  max: number;
}

/** Keys per cycle a sine is baked with. Eight Hermite keys with exact slopes stay within 0.07% of the amplitude. */
export const SINE_KEYS_PER_CYCLE = 8;

/** A CLR0 table counts as a wave when re-baking the fitted wave lands within this many steps (of 255) of every frame. */
export const COLOR_WAVE_TOLERANCE = 4;

const f32 = Math.fround;

function wrap01(value: number): number {
  const wrapped = value - Math.floor(value);
  return wrapped >= 1 ? 0 : wrapped;
}

function dutyOf(params: Pick<WaveParams, 'duty'>): number {
  const duty = params.duty ?? 0.5;
  return Number.isFinite(duty) ? Math.max(0, Math.min(1, duty)) : 0.5;
}

/** Frames per cycle. */
export function wavePeriodFrames(params: Pick<WaveParams, 'period'>): number {
  return params.period * WAVE_FRAMES_PER_SECOND;
}

/** The unit wave (0 = low, 1 = high) at a position `u` in the cycle; `u` wraps. */
export function unitWave(shape: WaveShape, u: number, duty = 0.5): number {
  const x = wrap01(u);
  switch (shape) {
    case 'sine': return 0.5 - 0.5 * Math.cos(2 * Math.PI * x);
    case 'smooth': {
      const t = x < 0.5 ? 2 * x : 2 - 2 * x;
      return t * t * (3 - 2 * t);
    }
    case 'triangle': return x < 0.5 ? 2 * x : 2 - 2 * x;
    case 'sawtooth': return x;
    case 'square': return x >= 1 - duty ? 1 : 0;
  }
}

/** The unit wave's slope at `u`, per cycle (right-hand derivative at a corner or jump). */
export function unitWaveSlope(shape: WaveShape, u: number): number {
  const x = wrap01(u);
  switch (shape) {
    case 'sine': return Math.PI * Math.sin(2 * Math.PI * x);
    case 'smooth': {
      const t = x < 0.5 ? 2 * x : 2 - 2 * x;
      const dt = x < 0.5 ? 2 : -2;
      return 6 * t * (1 - t) * dt;
    }
    case 'triangle': return x < 0.5 ? 2 : -2;
    case 'sawtooth': return 1;
    case 'square': return 0;
  }
}

/** Where in the cycle the wave is at `frame`. */
function cyclePosition(params: WaveParams, frame: number): number {
  return frame / wavePeriodFrames(params) + params.phase;
}

/** The wave's value at a game frame. */
export function waveValue(params: WaveParams, range: WaveRange, frame: number): number {
  return range.min + (range.max - range.min) * unitWave(params.shape, cyclePosition(params, frame), dutyOf(params));
}

/** One value per frame, frames 0..duration inclusive: what a CLR0 table holds. */
export function bakeWaveFrames(params: WaveParams, range: WaveRange, duration: number): number[] {
  const frames: number[] = [];
  for (let frame = 0; frame <= duration; frame++) frames.push(waveValue(params, range, frame));
  return frames;
}

/** The loop axis `chooseLoopLength` measures a wave by: one cycle is the step that loops seamlessly. */
export function waveLoopAxis(params: Pick<WaveParams, 'period'>): { rate: number; quantum: number } {
  return { rate: 1 / wavePeriodFrames(params), quantum: 1 };
}

// ---------------------------------------------------------------------------------------------
// Hermite keys (SRT0)
// ---------------------------------------------------------------------------------------------

/**
 * The points of one cycle a shape is baked at, as cycle positions in [0, 1), and what happens at
 * each: a smooth point (one key), a corner (two keys on one frame, the slope changes) or a jump
 * (two keys on one frame, the value changes).
 */
function breakpoints(shape: WaveShape, duty: number): Array<{ u: number; kind: 'smooth' | 'corner' | 'jump' }> {
  switch (shape) {
    case 'sine': return Array.from({ length: SINE_KEYS_PER_CYCLE }, (_, index) => ({ u: index / SINE_KEYS_PER_CYCLE, kind: 'smooth' as const }));
    case 'smooth': return [{ u: 0, kind: 'smooth' }, { u: 0.5, kind: 'smooth' }];
    case 'triangle': return [{ u: 0, kind: 'corner' }, { u: 0.5, kind: 'corner' }];
    case 'sawtooth': return [{ u: 0, kind: 'jump' }];
    case 'square': {
      const rise = 1 - duty;
      if (rise <= 0 || rise >= 1) return [];
      return [{ u: 0, kind: 'jump' }, { u: rise, kind: 'jump' }];
    }
  }
}

/**
 * A wave as NW4R Hermite keys over `[0, duration]`, the way an SRT0 track stores it: a key at
 * each breakpoint the clip crosses (two on one frame at a corner or a jump: the first carries the
 * slope or value coming in, the second the one going out, which is how both NW4R and noclip read a
 * repeated frame), plus a key at each end. A flat wave is one key. Values are float32, as stored.
 */
export function bakeWaveKeys(params: WaveParams, range: WaveRange, duration: number): GxAnimKey[] {
  const period = wavePeriodFrames(params);
  const duty = dutyOf(params);
  const span = range.max - range.min;
  if (!(period > 0) || !(duration > 0) || span === 0) {
    return [{ frame: 0, value: f32(waveValue(params, range, 0)), tangent: 0 }];
  }
  const points = breakpoints(params.shape, duty);
  const slopeAt = (u: number) => (span * unitWaveSlope(params.shape, u)) / period;
  // Left-hand slope / value at a breakpoint: just before it.
  const leftSlope = (u: number) => (span * unitWaveSlope(params.shape, u - 1e-9)) / period;
  const leftValue = (u: number) => range.min + span * unitWave(params.shape, u - 1e-9, duty);
  const valueAt = (u: number) => range.min + span * unitWave(params.shape, u, duty);
  const eps = 1e-6;

  const keys: GxAnimKey[] = [];
  // Float noise at a turning point (sin(π), a slope read a hair before a peak) is snapped away, so a
  // turning point is exactly the low or high value with a slope of exactly 0, as hand-made files have it.
  const snapValue = (value: number) => (Math.abs(value - range.min) <= 1e-9 * Math.abs(span) ? range.min : Math.abs(value - range.max) <= 1e-9 * Math.abs(span) ? range.max : value);
  const snapSlope = (slope: number) => (Math.abs(slope) <= 1e-6 * Math.abs(span / period) ? 0 : slope);
  const push = (frame: number, value: number, tangent: number) => keys.push({ frame: f32(frame), value: f32(snapValue(value)), tangent: f32(snapSlope(tangent)) });

  const start = params.phase;
  const end = duration / period + params.phase;
  // Breakpoints strictly inside the clip, in time order.
  const inside: Array<{ frame: number; u: number; kind: 'smooth' | 'corner' | 'jump' }> = [];
  for (let cycle = Math.floor(start) - 1; cycle <= Math.ceil(end) + 1; cycle++) {
    for (const point of points) {
      const position = cycle + point.u;
      const frame = (position - params.phase) * period;
      if (frame > eps && frame < duration - eps) inside.push({ frame, u: point.u, kind: point.kind });
    }
  }
  inside.sort((a, b) => a.frame - b.frame);

  // The first key: the value at frame 0 and the slope leaving it.
  push(0, valueAt(start), slopeAt(start));
  for (const point of inside) {
    if (point.kind === 'smooth') {
      push(point.frame, valueAt(point.u), slopeAt(point.u));
    } else {
      push(point.frame, leftValue(point.u), leftSlope(point.u));
      push(point.frame, valueAt(point.u), slopeAt(point.u));
    }
  }
  // The last key: the value arriving at `duration`, so a loop that ends on a jump jumps on wrap.
  const endU = end;
  push(duration, leftValue(endU), leftSlope(endU));
  return keys;
}

/** `bakeWaveKeys` as a float track. */
export function bakeWaveTrack(params: WaveParams, range: WaveRange, duration: number): GxFloatTrackDoc {
  return { kind: 'keys', keys: bakeWaveKeys(params, range, duration) };
}

/** A Hermite track's value at a frame, read the way noclip and NW4R read it (a repeated frame jumps). */
export function sampleHermite(keys: readonly GxAnimKey[], frame: number): number {
  if (keys.length === 0) return 0;
  if (keys.length === 1) return keys[0].value;
  let next = 0;
  while (next < keys.length && frame >= keys[next].frame) next++;
  if (next === 0) return keys[0].value;
  if (next === keys.length) return keys[keys.length - 1].value;
  const a = keys[next - 1];
  const b = keys[next];
  const length = b.frame - a.frame;
  const t = (frame - a.frame) / length;
  const t2 = t * t;
  const t3 = t2 * t;
  return (2 * t3 - 3 * t2 + 1) * a.value + (t3 - 2 * t2 + t) * length * a.tangent + (-2 * t3 + 3 * t2) * b.value + (t3 - t2) * length * b.tangent;
}

// ---------------------------------------------------------------------------------------------
// Recognising a baked wave in an SRT0 track
// ---------------------------------------------------------------------------------------------

export interface TrackWave {
  params: WaveParams;
  range: WaveRange;
}

/** How many whole cycles a recognised track may hold. */
const MAX_TRACK_CYCLES = 64;

function sameKeys(a: readonly GxAnimKey[], b: readonly GxAnimKey[], scale: number, slopeScale: number): boolean {
  if (a.length !== b.length) return false;
  for (let index = 0; index < a.length; index++) {
    if (Math.abs(a[index].frame - b[index].frame) > 1e-3) return false;
    if (Math.abs(a[index].value - b[index].value) > 1e-5 * scale + 1e-7) return false;
    if (Math.abs(a[index].tangent - b[index].tangent) > 1e-4 * slopeScale + 1e-8) return false;
  }
  return true;
}

/**
 * The wave a looping track is a bake of, or null. Honest by construction: a wave is only returned
 * when `bakeWaveKeys` with it gives back the same keys (frames to 0.001, values to 1e-5 of the
 * range), so a track that merely looks like a wave stays keyframes. The track has to loop and hold
 * a whole number of cycles. The item box's bob (tangent-0 keys alternating between two levels,
 * evenly spaced) reads as a Smooth wave. A two-key track is never a wave: it is a straight line,
 * which the decompiler reads as a Panner or Rotator first.
 */
export function isWaveBake(track: GxFloatTrackDoc | undefined, duration: number, loop: boolean): TrackWave | null {
  if (!track || track.kind !== 'keys' || !loop || !(duration > 0)) return null;
  const keys = track.keys;
  // Two keys is a straight line: a scroll (a one-cycle Sawtooth says the same, and a Panner says it better).
  if (keys.length < 3) return null;
  let low = Infinity;
  let high = -Infinity;
  for (const key of keys) {
    low = Math.min(low, key.value);
    high = Math.max(high, key.value);
  }
  const span = high - low;
  if (!(span > 0)) return null;
  const nearLow = (value: number) => Math.abs(value - low) <= 1e-5 * span + 1e-7;
  const nearHigh = (value: number) => Math.abs(value - high) <= 1e-5 * span + 1e-7;

  for (const shape of WAVE_SHAPES) {
    for (let cycles = 1; cycles <= MAX_TRACK_CYCLES; cycles++) {
      const period = duration / cycles;
      // A quick count check before baking anything.
      const perCycle = shape === 'sine' ? SINE_KEYS_PER_CYCLE : shape === 'sawtooth' ? 2 : shape === 'smooth' ? 2 : 4;
      if (keys.length < perCycle * cycles - 2 || keys.length > perCycle * cycles + 4) continue;
      // Phase candidates: the cycle starts (u = 0) at a key sitting on the low point.
      const phases = new Set<number>([0]);
      for (const key of keys) if (nearLow(key.value)) phases.add(Math.round(wrap01(-key.frame / period) * 1e9) / 1e9);
      // Square: the share of the cycle spent high, from the first low-to-high jump to the next high-to-low one.
      const duties = new Set<number>([0.5]);
      if (shape === 'square') {
        for (let index = 0; index + 1 < keys.length; index++) {
          const a = keys[index];
          const b = keys[index + 1];
          if (a.frame !== b.frame || !nearLow(a.value) || !nearHigh(b.value)) continue;
          const fall = keys.find((key, at) => at > index + 1 && key.frame > b.frame && nearLow(key.value));
          if (fall) duties.add(Math.round((((fall.frame - b.frame) / period) % 1) * 1e9) / 1e9);
          break;
        }
      }
      for (const phase of phases) {
        for (const duty of shape === 'square' ? duties : [undefined]) {
          const params: WaveParams = { shape, period: period / WAVE_FRAMES_PER_SECOND, phase };
          if (duty !== undefined) params.duty = duty;
          const range = { min: low, max: high };
          if (sameKeys(bakeWaveKeys(params, range, duration), keys, span, span / period)) return { params, range };
        }
      }
    }
  }
  return null;
}

// ---------------------------------------------------------------------------------------------
// Colour waves (CLR0)
// ---------------------------------------------------------------------------------------------

export interface ColorWave {
  params: WaveParams;
  /** The colour at the wave's low point and at its high point, each channel a whole step of 255. */
  low: GxColor;
  high: GxColor;
  /** Whole cycles in the clip. */
  cycles: number;
  /** The worst difference, in steps of 255, between the table and the wave re-baked from these values. */
  maxError: number;
}

function byteOf(value: number, shift: number): number {
  return (value >>> shift) & 0xff;
}

const SHIFTS = [24, 16, 8, 0] as const;

function toByte(value: number): number {
  return Math.max(0, Math.min(255, Math.round(value * 255)));
}

/**
 * A CLR0 table as one RGBA8 per frame, frames 0..duration: each channel faded from `low` to
 * `high` by the unit wave. The colours are rounded to bytes first, the way Animated colour's
 * gradient bake rounds its keys.
 */
export function bakeColorWaveFrames(params: WaveParams, low: GxColor, high: GxColor, duration: number): number[] {
  const a = [toByte(low.r), toByte(low.g), toByte(low.b), toByte(low.a)];
  const b = [toByte(high.r), toByte(high.g), toByte(high.b), toByte(high.a)];
  const duty = dutyOf(params);
  const out: number[] = [];
  for (let frame = 0; frame <= duration; frame++) {
    const w = unitWave(params.shape, cyclePosition(params, frame), duty);
    const channels = a.map((value, channel) => Math.max(0, Math.min(255, Math.round(value + (b[channel] - value) * w))));
    out.push(((channels[0] << 24) | (channels[1] << 16) | (channels[2] << 8) | channels[3]) >>> 0);
  }
  return out;
}

/** Least squares `c + s·sin(x) + k·cos(x)` over `values`, with `x` running `cycles` whole turns over the table. */
function fitHarmonic(values: readonly number[], cycles: number): { c: number; s: number; k: number } | null {
  const n = values.length;
  const m = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  const v = [0, 0, 0];
  for (let i = 0; i < n; i++) {
    const x = (2 * Math.PI * cycles * i) / (n - 1);
    const row = [1, Math.sin(x), Math.cos(x)];
    for (let r = 0; r < 3; r++) {
      v[r] += row[r] * values[i];
      for (let c = 0; c < 3; c++) m[r][c] += row[r] * row[c];
    }
  }
  const solved = solve3(m, v);
  return solved ? { c: solved[0], s: solved[1], k: solved[2] } : null;
}

function solve3(matrix: number[][], vector: number[]): [number, number, number] | null {
  const rows = matrix.map((row, index) => [...row, vector[index]]);
  for (let column = 0; column < 3; column++) {
    let pivot = column;
    for (let row = column + 1; row < 3; row++) if (Math.abs(rows[row][column]) > Math.abs(rows[pivot][column])) pivot = row;
    if (Math.abs(rows[pivot][column]) < 1e-12) return null;
    [rows[column], rows[pivot]] = [rows[pivot], rows[column]];
    for (let row = 0; row < 3; row++) {
      if (row === column) continue;
      const factor = rows[row][column] / rows[column][column];
      for (let k = column; k < 4; k++) rows[row][k] -= factor * rows[column][k];
    }
  }
  return [rows[0][3] / rows[0][0], rows[1][3] / rows[1][1], rows[2][3] / rows[2][2]];
}

/** How many whole cycles a colour wave may hold. */
const MAX_COLOR_CYCLES = 8;

/**
 * The colour wave a CLR0 entry is, or null: every channel the mask animates fading between two
 * colours by one Sine or Triangle wave with a whole number of cycles in the clip, re-baking to
 * within `tolerance` steps of every frame. Channels the mask leaves alone take frame 0's value.
 * The clip may loop or play once; Wave mode keeps the entry's own loop flag. On the RetroRewind6
 * corpus 225 of 402 CLR0 tables (56%) read as a wave: 215 Sine, 10 Triangle.
 */
export function fitColorWave(entry: Pick<GxColorAnimDoc, 'frames' | 'mask' | 'constant' | 'duration'>, tolerance = COLOR_WAVE_TOLERANCE): ColorWave | null {
  const frames = entry.frames ?? [];
  if (entry.constant || frames.length < 4) return null;
  const duration = frames.length - 1;
  if (duration !== entry.duration) return null;
  const mask = entry.mask >>> 0;
  const animated = SHIFTS.map((shift) => ((mask >>> shift) & 0xff) !== 0xff);
  const channels = SHIFTS.map((shift) => frames.map((value) => byteOf(value, shift)));
  const ranges = channels.map((values, index) => (animated[index] ? Math.max(...values) - Math.min(...values) : 0));
  const lead = ranges.indexOf(Math.max(...ranges));
  if (ranges[lead] <= 0) return null;

  let best: ColorWave | null = null;
  for (let cycles = 1; cycles <= MAX_COLOR_CYCLES; cycles++) {
    const harmonic = fitHarmonic(channels[lead], cycles);
    if (!harmonic) continue;
    // lead ≈ c + R·sin(x + θ); the unit Sine is 0.5 − 0.5·cos(2πu) = 0.5 + 0.5·sin(2πu − π/2).
    const theta = Math.atan2(harmonic.k, harmonic.s);
    const phase = Math.round(wrap01((theta + Math.PI / 2) / (2 * Math.PI)) * 1e6) / 1e6;
    for (const shape of ['sine', 'triangle'] as const) {
      const params: WaveParams = { shape, period: duration / cycles / WAVE_FRAMES_PER_SECOND, phase };
      const w = Array.from({ length: frames.length }, (_, frame) => unitWave(shape, cyclePosition(params, frame)));
      const low = [0, 0, 0, 0];
      const high = [0, 0, 0, 0];
      for (let channel = 0; channel < 4; channel++) {
        const values = channels[channel];
        if (!animated[channel] || ranges[channel] === 0) {
          low[channel] = high[channel] = values[0];
          continue;
        }
        // values ≈ low + (high − low)·w, least squares.
        const n = values.length;
        const mw = w.reduce((sum, value) => sum + value, 0) / n;
        const mv = values.reduce((sum, value) => sum + value, 0) / n;
        let num = 0;
        let den = 0;
        for (let i = 0; i < n; i++) {
          num += (w[i] - mw) * (values[i] - mv);
          den += (w[i] - mw) * (w[i] - mw);
        }
        const slope = den > 0 ? num / den : 0;
        const intercept = mv - slope * mw;
        low[channel] = Math.max(0, Math.min(255, Math.round(intercept)));
        high[channel] = Math.max(0, Math.min(255, Math.round(intercept + slope)));
      }
      const lowColor: GxColor = { r: low[0] / 255, g: low[1] / 255, b: low[2] / 255, a: low[3] / 255 };
      const highColor: GxColor = { r: high[0] / 255, g: high[1] / 255, b: high[2] / 255, a: high[3] / 255 };
      const rebaked = bakeColorWaveFrames(params, lowColor, highColor, duration);
      let maxError = 0;
      for (let frame = 0; frame < frames.length && maxError <= tolerance; frame++) {
        for (let channel = 0; channel < 4; channel++) {
          if (!animated[channel]) continue;
          maxError = Math.max(maxError, Math.abs(byteOf(rebaked[frame], SHIFTS[channel]) - channels[channel][frame]));
        }
      }
      if (maxError <= tolerance && (!best || maxError < best.maxError)) best = { params, low: lowColor, high: highColor, cycles, maxError };
    }
  }
  return best;
}
