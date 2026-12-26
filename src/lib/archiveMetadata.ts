// editor-only data follows immutable archive revisions through unrelated edits and undo
type Transfer = (before: Uint8Array, after: Uint8Array) => void;
const transfers = new Set<Transfer>();

export function registerArchiveMetadata(transfer: Transfer) {
  transfers.add(transfer);
  return () => transfers.delete(transfer);
}

export function carryArchiveMetadata(before: Uint8Array, after: Uint8Array) {
  if (before !== after) for (const transfer of transfers) transfer(before, after);
}
