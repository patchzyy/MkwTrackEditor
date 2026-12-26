import { createContext, useContext } from 'react';
import type { KmpSelectionContext } from '../kmp/kmpSelectionContext';

/**
 * The editing commands that act on the selection rather than on one field: inserting route
 * points, splitting groups, turning a checkpoint into the finish line. The panel that owns them
 * (KmpInspector) provides them; the record's Details place them next to the fields they belong
 * to. Without a provider the Details simply leave them out.
 */
export interface RecordTools {
  context: KmpSelectionContext;
  hasCollision: boolean;
  onSelectEntity: (entityId: string) => void;

  onInsertPointBefore: () => void;
  onInsertPointAfter: () => void;
  onDeletePoint: () => void;
  onSplitGroup: () => void;
  onMergeGroup: () => void;
  onReverseGroup: () => void;
  onReversePath: () => void;
  onDeleteGroup: () => void;
  onChangeGroupLinks: (side: 'prev' | 'next', links: number[]) => void;

  onSetCheckpointKind: (kind: 'lap' | 'key' | 'normal') => void;
  onAssignNearestRespawn: () => void;
  onAssignAllRespawns: () => void;
  onCreateRespawnHere: () => void;
  onRenumberKeyCheckpoints: () => void;

  onAppendRoutePoint: () => void;
  onReverseRoute: () => void;
}

export const RecordToolsContext = createContext<RecordTools | null>(null);

export function useRecordTools(): RecordTools | null {
  return useContext(RecordToolsContext);
}
