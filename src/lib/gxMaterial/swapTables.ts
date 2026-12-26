// Swap tables: how a stage's texture and vertex-colour reads are shuffled.
//
// The TEV can only rearrange channels *as it reads* a texture (`TEXC` / `TEXA`) or the rasterised
// colour (`RASC` / `RASA`): each stage names one of the material's four swap tables for its texture
// and one for its raster input, and a table says, for each of R, G, B and A, which channel to read
// instead. That is the whole hardware behind Break out channels, Swizzle and Desaturation, and the
// only place in the TEV where one channel can become another.
//
// This module is the single owner of `GxMaterialDoc.swapTables`. A stage the graph authored a
// shuffle for carries a *requirement*: the lanes it needs, with the lanes it does not care about
// left open. A stage with no requirement keeps the table its template names, unchanged — which is
// what keeps every decompiled graph exact: no requirement anywhere means no change at all, and the
// input tables come back by reference.
//
// Allocation: tables a requirement-free stage reads are *pinned* (their content is somebody's
// meaning). A requirement first looks for any table whose content already satisfies it — pinned
// ones included, and the stage's own table before the others — so the stock tables (RGBA, RRRA,
// GGGA, BBBA) serve the splats for free. Only then does it claim a table nobody pins, writing the
// lanes it needs and leaving the rest as they were; requirements that agree share one claimed table.

import type * as GX from '../../../vendor/noclip.website/src/gx/gx_enum';
import type { GxSwapTableDoc } from './types';

/** `TevColorChan` per output lane (R, G, B, A), or undefined where the reader does not care. */
export type SwapLanes = readonly [GX.TevColorChan | undefined, GX.TevColorChan | undefined, GX.TevColorChan | undefined, GX.TevColorChan | undefined];

export type SwapTables = readonly [GxSwapTableDoc, GxSwapTableDoc, GxSwapTableDoc, GxSwapTableDoc];

const R = 0 as GX.TevColorChan;
const G = 1 as GX.TevColorChan;
const B = 2 as GX.TevColorChan;
const A = 3 as GX.TevColorChan;

/** The lanes an unshuffled read uses: `TEXC` reads R, G, B; `TEXA` reads A. */
export function identityLanes(reads: 'rgb' | 'a' | 'rgba'): SwapLanes {
  if (reads === 'rgb') return [R, G, B, undefined];
  if (reads === 'a') return [undefined, undefined, undefined, A];
  return [R, G, B, A];
}

/**
 * The requirement for reading one channel as a single number: through the colour lanes (`TEXC`
 * splatted, e.g. RRR) or through the alpha lane (`TEXA`, and `TEXA` read as a colour).
 */
export function channelLanes(channel: GX.TevColorChan, route: 'color' | 'alpha'): SwapLanes {
  return route === 'color' ? [channel, channel, channel, undefined] : [undefined, undefined, undefined, channel];
}

/** The requirement for a Swizzle: three colour lanes and, optionally, the alpha lane. */
export function swizzleLanes(rgb: readonly [GX.TevColorChan, GX.TevColorChan, GX.TevColorChan], alpha?: GX.TevColorChan): SwapLanes {
  return [rgb[0], rgb[1], rgb[2], alpha];
}

/** Two requirements one stage can meet with one table, or null when a lane disagrees. */
export function mergeSwapLanes(a: SwapLanes | undefined, b: SwapLanes | undefined): SwapLanes | undefined | null {
  if (!a) return b;
  if (!b) return a;
  const out: Array<GX.TevColorChan | undefined> = [];
  for (let lane = 0; lane < 4; lane++) {
    if (a[lane] !== undefined && b[lane] !== undefined && a[lane] !== b[lane]) return null;
    out.push(a[lane] ?? b[lane]);
  }
  return out as unknown as SwapLanes;
}

export function tableSatisfies(table: GxSwapTableDoc, lanes: SwapLanes): boolean {
  return lanes.every((channel, lane) => channel === undefined || table[lane] === channel);
}

export interface SwapStageInput {
  /** Lanes the stage needs from its texture table; undefined when it has no opinion. */
  tex?: SwapLanes;
  ras?: SwapLanes;
  /** The tables the stage names now (its template, or 0): kept when it has no requirement. */
  texTable: number;
  rasTable: number;
  /**
   * Whether the stage reads its texture / raster colour at all. A stage that does not never pins
   * the table it happens to name. Default true, which is always safe.
   */
  readsTex?: boolean;
  readsRas?: boolean;
}

export interface SwapAllocation {
  /** The material's tables; the input object itself when no table changed. */
  tables: SwapTables;
  changed: boolean;
  /** Per input stage: the table index it names now. */
  texTable: number[];
  rasTable: number[];
  /** Set when the requirements need more distinct tables than the four the hardware has. */
  error?: string;
}

const TOO_MANY = 'This material shuffles colour channels in more different ways than the hardware allows '
  + '(four, shared by every step). Read the same channels the same way in more places, or use fewer channel nodes.';

interface TableState {
  content: GX.TevColorChan[];
  pinned: boolean;
  /** Lanes requirements have been promised from this table (pinned tables promise all four). */
  promised: SwapLanes | undefined;
}

/**
 * Gives every requirement a table. Pure and deterministic; a set of stages with no requirement
 * returns the input tables by reference and every stage's own table indices.
 */
export function allocateSwapTables(tables: SwapTables, stages: readonly SwapStageInput[]): SwapAllocation {
  const texTable = stages.map((stage) => stage.texTable);
  const rasTable = stages.map((stage) => stage.rasTable);
  if (stages.every((stage) => !stage.tex && !stage.ras)) return { tables, changed: false, texTable, rasTable };

  const state: TableState[] = tables.map((table) => ({ content: [...table], pinned: false, promised: undefined }));
  for (const stage of stages) {
    if (!stage.tex && stage.readsTex !== false) pin(state, stage.texTable);
    if (!stage.ras && stage.readsRas !== false) pin(state, stage.rasTable);
  }

  type Need = { lanes: SwapLanes; own: number; assign: (table: number) => void };
  const needs: Need[] = [];
  stages.forEach((stage, index) => {
    if (stage.tex) needs.push({ lanes: stage.tex, own: stage.texTable, assign: (table) => { texTable[index] = table; } });
    if (stage.ras) needs.push({ lanes: stage.ras, own: stage.rasTable, assign: (table) => { rasTable[index] = table; } });
  });

  // Pass 1: whatever the tables already say. The stage's own table first, so an untouched stage stays put.
  const open: Need[] = [];
  for (const need of needs) {
    const order = [need.own, 0, 1, 2, 3].filter((table, position, list) => table >= 0 && table < 4 && list.indexOf(table) === position);
    const found = order.find((table) => tableSatisfies(state[table].content as unknown as GxSwapTableDoc, need.lanes));
    if (found === undefined) {
      open.push(need);
      continue;
    }
    promise(state[found], need.lanes);
    need.assign(found);
  }

  // Pass 2: claim tables. One already claimed whose promises agree, else a fresh one, from the top
  // down: table 0 is what every stage names by default, so it is the last one to give away.
  let error: string | undefined;
  for (const need of open) {
    const claimed = [3, 2, 1, 0].find((table) => !state[table].pinned && state[table].promised !== undefined
      && mergeSwapLanes(state[table].promised, need.lanes) !== null);
    const fresh = [3, 2, 1, 0].find((table) => !state[table].pinned && state[table].promised === undefined);
    const table = claimed ?? fresh;
    if (table === undefined) {
      error = TOO_MANY;
      continue;
    }
    need.lanes.forEach((channel, lane) => {
      if (channel !== undefined) state[table].content[lane] = channel;
    });
    promise(state[table], need.lanes);
    need.assign(table);
  }

  const changed = state.some((entry, index) => entry.content.some((channel, lane) => channel !== tables[index][lane]));
  const result: SwapAllocation = {
    tables: changed ? (state.map((entry) => [...entry.content]) as unknown as SwapTables) : tables,
    changed,
    texTable,
    rasTable,
  };
  if (error) result.error = error;
  return result;
}

function pin(state: TableState[], table: number): void {
  if (table < 0 || table > 3) return;
  state[table].pinned = true;
  state[table].promised = state[table].content.slice() as unknown as SwapLanes;
}

function promise(entry: TableState, lanes: SwapLanes): void {
  entry.promised = mergeSwapLanes(entry.promised, lanes) ?? entry.promised;
}
