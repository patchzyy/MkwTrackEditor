import type { BrresStringRef } from './brresRaw';
import { readResDic, resDicSize } from './resDic';
import { isStringRecord } from './stringPool';

export interface UserDataBlock {
  offset: number;
  size: number;
  refs: BrresStringRef[];
}

/** NW4R ResUserData contains a size, an embedded dictionary and its typed items. */
export function readUserData(
  data: Uint8Array,
  offset: number,
  end: number,
  readName: (at: number) => string,
  poolFloor = data.length,
): UserDataBlock {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const invalid = () => new Error('BRRES: invalid user data block.');
  if (offset <= 0 || offset % 4 || offset + 4 + resDicSize(0) > end || end > data.length) throw invalid();
  const size = view.getUint32(offset);
  const table = offset + 4;
  const tableSize = resDicSize(view.getUint32(table + 4));
  if (offset + size > end || size < 4 + tableSize || view.getUint32(table) !== tableSize) throw invalid();
  const pooled = (at: number) => {
    if (at < poolFloor && !isStringRecord(data, at)) throw invalid();
    const value = readName(at);
    if (!value) throw invalid();
    return value;
  };
  const dic = readResDic(data, table, pooled)!;
  const refs: BrresStringRef[] = [];
  const ranges: Array<[number, number]> = [];
  dic.entries.forEach(({ name, dataOffset: item }, i) => {
    if (item % 4 || item < table + tableSize || item + 0x18 > offset + size) throw invalid();
    const length = view.getUint32(item);
    const value = view.getInt32(item + 4);
    const count = view.getUint32(item + 8);
    const type = view.getUint32(item + 0x0c);
    if (length < 0x18 || item + length > offset + size || type > 2) throw invalid();
    ranges.push([item, item + length]);
    if (pooled(item + view.getInt32(item + 0x10)) !== name) throw invalid();
    refs.push({ offset: table + 0x20 + i * 0x10, base: table, value: name });
    refs.push({ offset: item + 0x10, base: item, value: name });
    if (type === 2) {
      // String items point directly into the pool. Numeric arrays live in the item.
      if (count > 1 || (count && !value)) throw invalid();
      if (value) refs.push({ offset: item + 4, base: item, value: pooled(item + value) });
    } else if (count && (value < 0x18 || value % 4 || value + count * 4 > length)) throw invalid();
  });
  ranges.sort(([a], [b]) => a - b);
  if (ranges.some(([start], i) => i > 0 && start < ranges[i - 1][1])) throw invalid();
  return { offset, size, refs };
}

export function moveStringRefs(refs: BrresStringRef[], delta: number): BrresStringRef[] {
  return refs.map(({ offset, base = 0, value }) => ({ offset: offset + delta, base: base + delta, value }));
}
