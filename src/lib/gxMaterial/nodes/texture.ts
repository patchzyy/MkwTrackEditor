// Texture, UV, time and procedural nodes, compiler half.
//
// This area's own file: add node types here (and in files this one imports) without touching any
// shared file. See `registry.ts` for the recipe — augment `GraphNodeTypeMap`, then add a
// `defineNodeCore({...})` entry to the array below. `nodes/index.ts` already includes it.
//
// None of these reach a TEV stage through a `lower` hook:
//
//   - `wave` is a value over time (`curve`). `foldWaves` (graphFold.ts) bakes whatever colour or
//     alpha a Wave feeds into an animated konst colour (a CLR0 entry), and a Wave wired into a
//     Panner's or Rotator's `time` becomes the SRT0 track (graphAnimation.ts).
//   - `distortion` sits in a texture's coordinate chain. It owns an indirect stage and an indirect
//     matrix; the stage that samples the texture binds them (`indirectBindingFor`, shaderGraph.ts).
//   - `flipbookSheet` is a coordinate node: tiling plus stepped offset tracks in the SRT0 entry.

import type { GraphNodeBase } from '../types';
import type { WaveParams } from '../graphWave';
import { defineNodeCore, type NodeCoreDef } from './registry';

export type { WaveParams, WaveShape } from '../graphWave';

declare module '../types' {
  interface GraphNodeTypeMap {
    wave: GraphWaveNode;
    distortion: GraphDistortionNode;
    flipbookSheet: GraphFlipbookSheetNode;
  }
  interface GraphAnimatedColorNode {
    /**
     * Wave mode: the colour fades between `keys[0]` (the wave's low point) and `keys[1]` (its high
     * point) by this wave instead of along the keys. The compiler picks the clip length (whole
     * cycles, preferring a length the archive already plays); `duration` is the length it last had.
     */
    wave?: WaveParams;
  }
}

/** A value that changes over time, Unreal's Time → Sine pattern in one node. */
export interface GraphWaveNode extends GraphNodeBase, WaveParams {
  type: 'wave';
  /** The output swings between these. */
  min: number;
  max: number;
  /** Pins the loop length in frames, as on a Panner. */
  loopFrames?: number;
}

/**
 * Pushes a texture's coordinates about by a distortion map (heat haze, water). Sits in the texture's
 * coordinate chain; the map has a coordinate chain of its own on `mapUv`, so a Panner there makes
 * the distortion move.
 */
export interface GraphDistortionNode extends GraphNodeBase {
  type: 'distortion';
  /** The layer holding the distortion map. */
  sampler: number;
  /** UV set the map reads when nothing is wired into `mapUv`. */
  texCoord: number;
  /** Largest push across, in pixels of the distorted texture; negative pushes the other way. */
  strengthU: number;
  /** Largest push down, in pixels. */
  strengthV: number;
  /** Degrees; turns the direction of both pushes. */
  angle: number;
  /** True: mid-grey in the map means no push (normal maps, DuDv maps). False: black does. */
  centered: boolean;
  encodingTemplate?: unknown;
}

/** Plays the cells of one texture atlas in order (Unreal's SubUV / Flipbook function). */
export interface GraphFlipbookSheetNode extends GraphNodeBase {
  type: 'flipbookSheet';
  columns: number;
  rows: number;
  /** Cells played, row by row from `startCell`. */
  frameCount: number;
  startCell: number;
  framesPerSecond: number;
  loop: boolean;
  encodingTemplate?: unknown;
}

export const TEXTURE_NODE_CORES: readonly NodeCoreDef[] = [
  defineNodeCore({
    type: 'wave',
    sockets: { title: 'Wave', inputs: [], outputs: [{ name: 'out', type: 'curve' }] },
  }),
  defineNodeCore({
    type: 'distortion',
    sockets: { title: 'Distortion', inputs: [{ name: 'uv', type: 'uv' }, { name: 'mapUv', type: 'uv' }], outputs: [{ name: 'uv', type: 'uv' }] },
  }),
  defineNodeCore({
    type: 'flipbookSheet',
    sockets: { title: 'Flipbook sheet', inputs: [{ name: 'uv', type: 'uv' }], outputs: [{ name: 'uv', type: 'uv' }] },
  }),
];
