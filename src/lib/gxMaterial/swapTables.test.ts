import { describe, expect, it } from 'vitest';
import * as GX from '../../../vendor/noclip.website/src/gx/gx_enum';
import { DEFAULT_SWAP_TABLES } from './defaults';
import {
  allocateSwapTables,
  channelLanes,
  identityLanes,
  mergeSwapLanes,
  swizzleLanes,
  tableSatisfies,
  type SwapTables,
} from './swapTables';

const { R, G, B, A } = GX.TevColorChan;
const stock = (): SwapTables => DEFAULT_SWAP_TABLES.map((table) => [...table]) as unknown as SwapTables;

describe('swap lane requirements', () => {
  it('merge when they agree and refuse when a lane disagrees', () => {
    expect(mergeSwapLanes(channelLanes(R, 'color'), channelLanes(G, 'alpha'))).toEqual([R, R, R, G]);
    expect(mergeSwapLanes(channelLanes(R, 'color'), identityLanes('rgb'))).toBeNull();
    expect(mergeSwapLanes(undefined, identityLanes('a'))).toEqual(identityLanes('a'));
  });

  it('are met by any table that agrees on the lanes they name', () => {
    expect(tableSatisfies(DEFAULT_SWAP_TABLES[1], channelLanes(R, 'color'))).toBe(true);
    expect(tableSatisfies(DEFAULT_SWAP_TABLES[1], channelLanes(R, 'alpha'))).toBe(false);
    expect(tableSatisfies(DEFAULT_SWAP_TABLES[0], swizzleLanes([R, G, B]))).toBe(true);
  });
});

describe('allocateSwapTables', () => {
  it('changes nothing, by reference, when no stage has a requirement', () => {
    const tables = stock();
    const result = allocateSwapTables(tables, [{ texTable: 3, rasTable: 1 }, { texTable: 0, rasTable: 0 }]);
    expect(result.tables).toBe(tables);
    expect(result.changed).toBe(false);
    expect(result.texTable).toEqual([3, 0]);
    expect(result.rasTable).toEqual([1, 0]);
  });

  it('serves a splat from the stock tables for free', () => {
    const tables = stock();
    const result = allocateSwapTables(tables, [
      { tex: channelLanes(G, 'color'), texTable: 0, rasTable: 0 },
      { tex: channelLanes(B, 'color'), texTable: 0, rasTable: 0 },
      { texTable: 0, rasTable: 0 },
    ]);
    expect(result.tables).toBe(tables);
    expect(result.texTable).toEqual([2, 3, 0]);
  });

  it('keeps a stage on its own table when that table already does the job', () => {
    const result = allocateSwapTables(stock(), [{ tex: identityLanes('rgb'), texTable: 2, rasTable: 0, readsRas: false }]);
    // Table 2 is GGGA: no good for identity colour lanes, so table 0 serves instead.
    expect(result.texTable).toEqual([0]);
  });

  it('claims a table no stage pins, from the top down, and never rewrites a pinned one', () => {
    const tables = stock();
    const result = allocateSwapTables(tables, [
      // Desaturation's first stage: RRR in the colour lanes, G in the alpha lane.
      { tex: [R, R, R, G], texTable: 0, rasTable: 0 },
      // A plain stage reading table 3 pins it.
      { texTable: 3, rasTable: 0 },
    ]);
    expect(result.changed).toBe(true);
    expect(result.texTable).toEqual([2, 3]);
    expect(result.tables[2]).toEqual([R, R, R, G]);
    expect(result.tables[3]).toEqual(DEFAULT_SWAP_TABLES[3]);
    expect(result.tables[0]).toEqual(DEFAULT_SWAP_TABLES[0]);
    expect(tables[2]).toEqual(DEFAULT_SWAP_TABLES[2]);
  });

  it('lets requirements that agree share one claimed table, and texture and raster share the pool', () => {
    const result = allocateSwapTables(stock(), [
      { tex: [B, undefined, undefined, R], texTable: 0, rasTable: 0, readsRas: false },
      { ras: [B, G, undefined, undefined], texTable: 0, rasTable: 0, readsTex: false },
    ]);
    expect(result.texTable[0]).toBe(result.rasTable[1]);
    expect(tableSatisfies(result.tables[result.texTable[0]], [B, G, undefined, R])).toBe(true);
  });

  it('says so when there are more shuffles than tables', () => {
    const result = allocateSwapTables(stock(), [
      { texTable: 0, rasTable: 0 },
      { tex: [B, R, G, A], texTable: 0, rasTable: 0, readsRas: false },
      { tex: [G, B, R, A], texTable: 0, rasTable: 0, readsRas: false },
      { tex: [A, A, A, R], texTable: 0, rasTable: 0, readsRas: false },
      { tex: [R, R, G, B], texTable: 0, rasTable: 0, readsRas: false },
    ]);
    expect(result.error).toMatch(/four/);
  });

  it('does not let a stage that reads no texture pin the table it names', () => {
    const result = allocateSwapTables(stock(), [
      { tex: [B, G, R, A], texTable: 0, rasTable: 0, readsRas: false },
      { texTable: 3, rasTable: 0, readsTex: false },
      { texTable: 2, rasTable: 0, readsTex: false },
      { texTable: 1, rasTable: 0, readsTex: false },
    ]);
    expect(result.error).toBeUndefined();
    expect(result.texTable[0]).toBe(3);
  });
});
