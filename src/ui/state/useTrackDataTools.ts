import { useCallback, useEffect, useMemo, useState, type Dispatch, type MutableRefObject, type SetStateAction } from 'react';
import { raycastDown } from '../../lib/kcl';
import { effectiveGateHeight, linkedCheckpoint } from '../../lib/checkpoint3d';
import type { KmpEntity, Vec3 } from '../../lib/kmp';
import type { KmpFile } from '../../lib/kmpFile';
import type { PathPointSection } from '../../lib/kmpGraph';
import type { TrackIssue } from '../../lib/kmpValidation';
import type { CommonResourceArchive } from '../../lib/objflow';
import { validateTrack, type TrackDocument } from '../../lib/track';
import type { KmpInspector } from '../kmp/KmpInspector';
import { getKmpSelectionContext } from '../kmp/kmpSelectionContext';
import { useKmpGraphActions } from '../kmp/useKmpGraphActions';
import type { FrameRequest, PathLinkSection } from '../Noclip3DViewport';
import type { useClipboard } from './useClipboard';
import type { useEditorHistory } from './useEditorHistory';
import type { useKmpEditActions } from './useKmpEditActions';
import type { EditorSelection } from './useSelection';

type KmpInspectorProps = Parameters<typeof KmpInspector>[0];

/** A one-click repair for an issue in the Issues list. */
export interface KmpQuickFix {
  label: string;
  run: () => void;
}

export interface TrackDataToolsContext {
  stopPreview: () => void;
  track: TrackDocument | null;
  trackRef: MutableRefObject<TrackDocument | null>;
  history: ReturnType<typeof useEditorHistory>;
  selection: EditorSelection;
  setStatus: Dispatch<SetStateAction<string>>;
  objFlow: CommonResourceArchive['objFlow'] | null;
  commonArchive: CommonResourceArchive | null;
  editActions: ReturnType<typeof useKmpEditActions>;
  clipboard: ReturnType<typeof useClipboard>;
  validation: TrackIssue[];
  entityLabel: (entity: KmpEntity) => string;
}

/**
 * Everything the track data (start positions, routes, checkpoints, respawns, objects, areas,
 * cannons) needs beyond the shared edit actions: the path-graph edits, the connect-groups and
 * draw gestures, framing, one-click repairs and the props for its Details panel. Always on: there
 * is no mode to enter, what is selected decides what applies.
 */
export function useTrackDataTools(ctx: TrackDataToolsContext) {
  const { track, trackRef, history, selection, setStatus, objFlow, editActions, clipboard, stopPreview } = ctx;
  const file = track?.kmpFile ?? null;
  const graph = useKmpGraphActions({ track, trackRef, history, selection, setStatus });

  const [linkSection, setLinkSection] = useState<PathLinkSection | null>(null);
  const [pathGroupColors, setPathGroupColors] = useState(true);
  const [checkpointCorridor, setCheckpointCorridor] = useState(false);
  const [frameRequest, setFrameRequest] = useState<FrameRequest | null>(null);

  // A new track never inherits an armed gesture.
  useEffect(() => setLinkSection(null), [track?.sourceId, track?.fileName]);

  const context = useMemo(() => getKmpSelectionContext(file, selection.selectedId), [file, selection.selectedId]);

  /** Focus: frames one entity, or any mix of entities, meshes and placed models. */
  const frame = useCallback((target: string | Omit<FrameRequest, 'token'>) => {
    stopPreview();
    const request = typeof target === 'string' ? { entityIds: [target] } : target;
    setFrameRequest((current) => ({ ...request, token: (current?.token ?? 0) + 1 }));
  }, [stopPreview]);

  const selectAndFrame = useCallback(
    (entityId: string) => {
      selection.selectOnly(entityId);
      frame(entityId);
    },
    [frame, selection],
  );

  /**
   * Where a new path point goes: halfway to its neighbour, dropped onto the collision mesh. A
   * checkpoint's neighbour is the one it links to that way; 3D checkpoints keep the 3D midpoint.
   */
  function insertPosition(section: PathPointSection, globalIndex: number, where: 'before' | 'after'): Vec3 | null {
    if (!file) return null;
    const points = pathPositions(file, section);
    const here = points[globalIndex];
    if (!here) return null;
    const neighbourIndex = section === 'CKPT' ? linkedCheckpoint(file.checkpoints, file.checkpointGroups, globalIndex, where) : where === 'before' ? globalIndex - 1 : globalIndex + 1;
    const neighbour = neighbourIndex === null ? undefined : points[neighbourIndex];
    const target = neighbour ? { x: (here.x + neighbour.x) / 2, y: (here.y + neighbour.y) / 2, z: (here.z + neighbour.z) / 2 } : { ...here };
    const kcl = track?.kcl;
    if (!kcl || (section === 'CKPT' && file.checkpoints3D)) return target;
    const hit = raycastDown(kcl, target.x, target.z, target.y + 10000);
    return hit ? { x: target.x, y: hit.y, z: target.z } : target;
  }

  /** Turns a whole prev/next list into the link and unlink calls that get there. */
  function changeGroupLinks(side: 'prev' | 'next', links: number[]) {
    if (!context.path) return;
    const { section, groupIndex, prevGroups, nextGroups } = context.path;
    const before = side === 'next' ? nextGroups : prevGroups;
    for (const other of links.filter((value) => !before.includes(value))) {
      if (side === 'next') graph.linkPathGroups(section, groupIndex, other);
      else graph.linkPathGroups(section, other, groupIndex);
    }
    for (const other of before.filter((value) => !links.includes(value))) {
      if (side === 'next') graph.unlinkPathGroups(section, groupIndex, other);
      else graph.unlinkPathGroups(section, other, groupIndex);
    }
  }

  /** One-click repairs for the validation issues that have an obvious fix. */
  function quickFix(issue: TrackIssue): KmpQuickFix | null {
    const entityId = issue.entityId;
    switch (issue.code) {
      case 'object.route-out-of-range':
      case 'area.route-out-of-range':
      case 'camera.route-out-of-range':
        return entityId ? { label: 'Remove the broken link', run: () => graph.clearDanglingRouteReference(entityId) } : null;
      case 'camera.next-out-of-range':
      case 'camera.next-self':
      case 'camera.opening-loop':
      case 'area.camera-out-of-range':
        return entityId ? { label: 'Remove the broken link', run: () => graph.clearDanglingCameraReference(entityId) } : null;
      case 'object.never-visible':
        return entityId ? { label: 'Show it everywhere', run: () => graph.makeObjectAlwaysPresent(indexOf(entityId)) } : null;
      case 'object.route-required':
        return entityId && entityId.startsWith('GOBJ') ? { label: 'Create a route for it', run: () => graph.createRouteForObject(indexOf(entityId)) } : null;
      case 'checkpoint.no-respawn':
      case 'checkpoint.respawn-out-of-range':
        return entityId && (trackRef.current ?? track)?.kmpFile?.respawnPoints.length
          ? { label: 'Use the nearest respawn', run: () => graph.assignNearestRespawn(indexOf(entityId)) }
          : null;
      case 'checkpoint.keys-out-of-order':
      case 'checkpoint.duplicate-key':
      case 'checkpoint.missing-key':
        return { label: 'Renumber the key checkpoints', run: graph.renumberKeyCheckpointsInOrder };
      default:
        return null;
    }
  }

  function fixAll() {
    const currentTrack = trackRef.current;
    if (!currentTrack) return;
    const before = validateTrack(currentTrack, { common: ctx.commonArchive });
    let remaining = before;
    const attempted = new Set<string>();
    history.beginEditSession();
    try {
      for (;;) {
        const issue = remaining.find((candidate) => !attempted.has(`${candidate.code}:${candidate.entityId ?? ''}`) && quickFix(candidate));
        if (!issue) break;
        attempted.add(`${issue.code}:${issue.entityId ?? ''}`);
        if (issue.code === 'checkpoint.no-respawn' || issue.code === 'checkpoint.respawn-out-of-range') graph.assignAllNearestRespawns(false);
        else quickFix(issue)!.run();
        remaining = validateTrack(trackRef.current!, { common: ctx.commonArchive });
      }
    } finally {
      history.endEditSession();
    }
    const repaired = before.filter((issue) => !remaining.some((other) => other.code === issue.code && other.entityId === issue.entityId)).length;
    const errors = remaining.filter((issue) => issue.level === 'error').length;
    const warnings = remaining.filter((issue) => issue.level === 'warning').length + (trackRef.current?.warnings.length ?? 0);
    setStatus(`Repaired ${repaired} issue${repaired === 1 ? '' : 's'}. ${errors} errors and ${warnings} warnings remain.`);
  }

  /**
   * The Draw path tool: a click on the track adds a point after the selected driver, item or
   * object route point and selects it, so a route is laid down click by click. With no route
   * point selected it starts a new driver route.
   */
  function drawPathPoint(position: Vec3) {
    if (context.path && context.path.section !== 'CKPT') {
      graph.addPathPoint(context.path.section, context.path.groupIndex, context.path.localIndex, position, 'after');
      return;
    }
    if (context.route) {
      editActions.insertRoutePoint({ section: 'POTI', routeIndex: context.route.routeIndex, afterPointIndex: context.route.pointIndex }, position);
      return;
    }
    graph.startPathGroup('ENPT', position);
  }

  /** What the Draw path tool will extend, in words, for the toolbar hint. */
  const drawPathTarget = context.path && context.path.section !== 'CKPT'
    ? `Adds ${context.path.pointLabel}s after the selected one.`
    : context.route
      ? 'Adds object route points after the selected one.'
      : 'Starts a new driver route. Select a route point first to extend that route.';

  const selectedIds = selection.selectedIds;
  const inspectorProps: Omit<KmpInspectorProps, 'entity' | 'entities' | 'selectedInspector' | 'objectOptions' | 'canBatchReplaceObjects' | 'commonArchive' | 'commonBrresSummaries' | 'onFocusSelection'> = {
    entityLabel: ctx.entityLabel,
    context,
    hasCollision: !!track?.kcl,
    onSelectEntity: selectAndFrame,
    onSelectMatchingObjects: editActions.selectMatchingObjects,
    onReplaceObjectTypes: editActions.replaceSelectedObjectTypes,
    onDeleteSelection: editActions.deleteSelectedEntity,
    onDuplicateSelection: clipboard.duplicateSelectedEntity,
    onSnapToCollision: () => graph.snapEntitiesToCollision(selectedIds.length > 0 ? selectedIds : selection.selectedId ? [selection.selectedId] : []),
    onInsertPointBefore: () => {
      const path = context.path;
      const position = path && insertPosition(path.section, path.globalIndex, 'before');
      if (path && position) graph.addPathPoint(path.section, path.groupIndex, path.localIndex, position, 'before');
    },
    onInsertPointAfter: () => {
      const path = context.path;
      const position = path && insertPosition(path.section, path.globalIndex, 'after');
      if (path && position) graph.addPathPoint(path.section, path.groupIndex, path.localIndex, position, 'after');
    },
    onDeletePoint: () => context.path && graph.deletePathPoint(context.path.section, context.path.globalIndex),
    onSplitGroup: () => context.path && graph.splitGroupHere(context.path.section, context.path.groupIndex, context.path.localIndex),
    onMergeGroup: () => context.path && graph.mergeGroupNext(context.path.section, context.path.groupIndex),
    onReverseGroup: () => context.path && graph.reversePathGroup(context.path.section, context.path.groupIndex),
    onReversePath: () => context.path && graph.reverseWholePath(context.path.section),
    onDeleteGroup: () => context.path && graph.deletePathGroup(context.path.section, context.path.groupIndex),
    onChangeGroupLinks: changeGroupLinks,
    onSetCheckpointKind: (kind) => context.checkpoint && graph.setCheckpointKind(context.checkpoint.index, kind),
    onAssignNearestRespawn: () => context.checkpoint && graph.assignNearestRespawn(context.checkpoint.index),
    onAssignAllRespawns: () => graph.assignAllNearestRespawns(false),
    onCreateRespawnHere: () => context.checkpoint && graph.createRespawnFromCheckpoint(context.checkpoint.index),
    onRenumberKeyCheckpoints: graph.renumberKeyCheckpointsInOrder,
    onAppendRoutePoint: () => {
      const route = context.route;
      if (!route || !file) return;
      const last = file.routes[route.routeIndex]?.points.at(-1);
      if (!last) return;
      graph.appendRoutePoint(route.routeIndex, { x: last.position.x + 1000, y: last.position.y, z: last.position.z });
    },
    onReverseRoute: () => context.route && graph.reverseRoute(context.route.routeIndex),
  };

  return {
    graph,
    context,
    frame,
    frameRequest,
    selectAndFrame,
    linkSection,
    setLinkSection,
    pathGroupColors,
    setPathGroupColors,
    checkpointCorridor,
    setCheckpointCorridor,
    canCreateRespawns: !!file?.checkpoints.length && !!file?.enemyPoints.length,
    createRespawnsFromDriverRoute: graph.createRespawnsFromEnemyRoute,
    drawPathPoint,
    drawPathTarget,
    quickFix,
    fixAll,
    inspectorProps,
  };
}

export type TrackDataTools = ReturnType<typeof useTrackDataTools>;

/** Point positions for a path section, in flat track order. Checkpoints use their (3D) midpoint. */
function pathPositions(file: KmpFile, section: PathPointSection): Vec3[] {
  if (section === 'ENPT') return file.enemyPoints.map((point) => point.position);
  if (section === 'ITPT') return file.itemPoints.map((point) => point.position);
  return file.checkpoints.map((checkpoint) => ({
    x: (checkpoint.x1 + checkpoint.x2) / 2,
    y: checkpoint.gate3d ? (effectiveGateHeight(checkpoint.gate3d.leftY) + effectiveGateHeight(checkpoint.gate3d.rightY)) / 2 : 0,
    z: (checkpoint.z1 + checkpoint.z2) / 2,
  }));
}

function indexOf(entityId: string): number {
  return Number(entityId.split('-')[1]);
}
