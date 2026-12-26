import { ArrowDown, ArrowUp, Route, RotateCcw, Trash2, Wand2 } from 'lucide-react';
import type {
  getKmpCameraHeader,
  KmpAreaField,
  KmpBattleFinishField,
  KmpCameraField,
  KmpCameraHeaderField,
  KmpCannonField,
  KmpCheckpointField,
  KmpEntity,
  KmpRespawnField,
  KmpStageField,
  Vec3,
} from '../../lib/kmp';
import type { PathInfo, ReferenceCounts } from '../../lib/kmpEdit';
import { getAreaTypeInfo, type AreaInspectorResources } from '../areas/areaInspectorConfig';
import { getCameraRole } from '../camera/cameraFieldMeta';
import type { MenuItem, MenuSection } from '../components/Menu';
import type { ObjectOption } from '../objects/objectCatalog';
import type { ObjectInspectorProfile } from '../objects/objectProfiles';
import { useRegisterInspectorActions } from './InspectorActionsContext';
import { InspectorHeader } from './InspectorHeader';
import { objectIdentity } from './objectIdentity';
import { AdvancedCategory, DetailsCategory } from './PropertySheet';
import { describeKmpRecord } from './recordSummary';
import { SelectionMedia } from './selectionMedia';
import { AdvancedObjectSection } from './sections/AdvancedObjectSection';
import { AreaSection, type AreaGravityProps } from './sections/AreaSection';
import { CameraSection } from './sections/CameraSection';
import { CheckpointSection, type Checkpoint3DActions } from './sections/CheckpointSection';
import { ObjectRouteSection } from './sections/ObjectRouteSection';
import { ObjectSetupSection } from './sections/ObjectSetupSection';
import { PathGroupSection } from './sections/PathGroupSection';
import { PathSection } from './sections/PathSection';
import { TransformCategory } from './sections/PlacementSection';
import { RespawnCannonSection } from './sections/RespawnCannonSection';
import { RoutePointSection } from './sections/RoutePointSection';
import { RrConditionsSection, type RrConditionActions } from './sections/RrConditionsSection';
import { StageSection } from './sections/StageSection';
import { StartPointSection } from './sections/StartPointSection';
import './inspector.css';

const NO_ROUTE = 0xffff;

/** Name, kind and one-sentence summary for a track record's Details header. */
export function describeSelection(entity: KmpEntity, objectProfile: ObjectInspectorProfile | null): { name: string; typeName: string; summary: string } {
  const summary = describeKmpRecord(entity);
  if (summary.kind === 'object' && entity.objectId !== undefined) {
    const identity = objectIdentity(entity.objectId);
    return { name: identity.name, typeName: identity.typeName, summary: identity.summary || objectProfile?.summary || summary.description };
  }
  if (summary.kind === 'area' && entity.area) {
    const info = getAreaTypeInfo(entity.area.type);
    return { name: `${info.label} ${summary.ordinal}`, typeName: 'Area', summary: info.summary };
  }
  if (summary.kind === 'camera' && entity.camera) {
    const role = getCameraRole(entity.camera.type);
    return { name: `Camera ${entity.index}`, typeName: `Camera · ${role.label}`, summary: role.description };
  }
  if (summary.kind === 'routePoint' && entity.routePoint) {
    return { name: `Route ${entity.routePoint.routeIndex + 1}, point ${entity.routePoint.pointIndex + 1}`, typeName: summary.typeName, summary: summary.description };
  }
  if (summary.kind === 'stage') return { name: 'Track settings', typeName: 'Track', summary: summary.description };
  return { name: `${summary.typeName} ${summary.ordinal}`, typeName: summary.typeName, summary: summary.description };
}

/**
 * Details for one selected track record (object, checkpoint, route point, area, camera ...).
 *
 * Transform first, then the few things people change for that kind, by meaning, then anything
 * the selection's tools add (path editing), and one collapsed Advanced category at the bottom
 * with every raw id, flag and spare byte. Rare commands sit in the header's "⋯" menu, which the
 * surrounding panel hosts when there is one.
 */
export function Inspector({
  entity,
  pathInfo,
  cameraHeader,
  referenceCounts,
  areaInspectorResources,
  objectProfile,
  objectOptions,
  objectVariantOptions,
  onChangePosition,
  onDelete,
  onMoveEarlier,
  onMoveLater,
  onChangeCheckpointEndpoint,
  onChangeCheckpointField,
  checkpoint3D,
  onChangePointDeviation,
  onChangePathGroupLinks,
  onSplitPathGroup,
  onMergePathGroup,
  onChangePointSetting,
  onChangePotiRouteSetting,
  onChangePotiPointSetting,
  onAddPotiNode,
  onCreateObjectRoute,
  onResetObjectBehavior,
  onClearObjectRoute,
  onSelectObjectRoute,
  onApplySafeFallingRockDefaults,
  onCreateCannonPointFromObject,
  onApplyRoulettePlatformDefaults,
  onChangeAreaField,
  onChangeCameraField,
  onChangeCameraHeaderField,
  onChangeCameraViewPosition,
  onChangeRespawnField,
  onChangeCannonField,
  onChangeBattleFinishField,
  onChangeStageField,
  onChangeStageFlareColor,
  onChangeStartPlayerIndex,
  onChangeRotation,
  onChangeScale,
  onChangeObjectId,
  onChangeRouteIndex,
  onChangeObjectSetting,
  onChangePresenceFlags,
  onChangeObjectCondition,
  onChangeRouteCondition,
  gravityRecords,
  onApplyAreaPatches,
  onExtendGravityChain,
  onSelectArea,
}: {
  entity: KmpEntity;
  pathInfo: PathInfo | null;
  cameraHeader: ReturnType<typeof getKmpCameraHeader> | null;
  referenceCounts: ReferenceCounts;
  areaInspectorResources: AreaInspectorResources;
  objectProfile: ObjectInspectorProfile | null;
  objectOptions: ObjectOption[];
  objectVariantOptions: ObjectOption[];
  onChangePosition: (position: Vec3) => void;
  onDelete?: () => void;
  onMoveEarlier?: () => void;
  onMoveLater?: () => void;
  onChangeCheckpointEndpoint: (side: 'left' | 'right', position: Vec3) => void;
  onChangeCheckpointField: (field: KmpCheckpointField, value: number) => void;
  /** Retro Rewind 3D checkpoint controls; omitted where they don't apply. */
  checkpoint3D?: Checkpoint3DActions;
  onChangePointDeviation: (value: number) => void;
  onChangePathGroupLinks: (side: 'prev' | 'next', links: number[]) => void;
  onSplitPathGroup?: () => void;
  onMergePathGroup?: () => void;
  onChangePointSetting: (settingIndex: number, value: number) => void;
  onChangePotiRouteSetting: (settingIndex: number, value: number) => void;
  onChangePotiPointSetting: (settingIndex: number, value: number) => void;
  onAddPotiNode: () => void;
  onCreateObjectRoute?: () => void;
  onResetObjectBehavior?: () => void;
  onClearObjectRoute?: () => void;
  onSelectObjectRoute?: () => void;
  onApplySafeFallingRockDefaults?: () => void;
  onCreateCannonPointFromObject?: () => void;
  onApplyRoulettePlatformDefaults?: () => void;
  onChangeAreaField: (field: KmpAreaField, value: number) => void;
  onChangeCameraField: (field: KmpCameraField, value: number) => void;
  onChangeCameraHeaderField: (field: KmpCameraHeaderField, value: number) => void;
  onChangeCameraViewPosition: (side: 'start' | 'end', position: Vec3) => void;
  onChangeRespawnField: (field: KmpRespawnField, value: number) => void;
  onChangeCannonField: (field: KmpCannonField, value: number) => void;
  onChangeBattleFinishField: (field: KmpBattleFinishField, value: number) => void;
  onChangeStageField: (field: KmpStageField, value: number) => void;
  onChangeStageFlareColor: (channelIndex: number, value: number) => void;
  onChangeStartPlayerIndex: (playerIndex: number) => void;
  onChangeRotation: (rotation: Vec3) => void;
  onChangeScale: (scale: Vec3) => void;
  onChangeObjectId: (objectId: number) => void;
  onChangeRouteIndex: (routeIndex: number) => void;
  onChangeObjectSetting: (settingIndex: number, value: number) => void;
  onChangePresenceFlags: (value: number, mask?: number) => void;
} & AreaGravityProps & RrConditionActions) {
  const summary = describeKmpRecord(entity);
  const areaGravityProps: AreaGravityProps = { gravityRecords, onApplyAreaPatches, onExtendGravityChain, onSelectArea };
  const isObject = summary.kind === 'object';
  const hasRoute = entity.routeIndex !== undefined && entity.routeIndex !== NO_ROUTE;

  const actionSections: MenuSection[] = [];
  const recordItems: MenuItem[] = [];
  if (onMoveEarlier) recordItems.push({ id: 'move-earlier', label: 'Move up in the list', icon: <ArrowUp size={14} />, onSelect: onMoveEarlier });
  if (onMoveLater) recordItems.push({ id: 'move-later', label: 'Move down in the list', icon: <ArrowDown size={14} />, onSelect: onMoveLater });
  if (entity.routePoint) recordItems.push({ id: 'add-node', label: 'Add a point to this route', icon: <Route size={14} />, onSelect: onAddPotiNode });
  if (onSplitPathGroup) recordItems.push({ id: 'split-group', label: 'Start a new group here', onSelect: onSplitPathGroup });
  if (onMergePathGroup) recordItems.push({ id: 'merge-group', label: 'Join this group with the next', onSelect: onMergePathGroup });
  if (recordItems.length > 0) actionSections.push({ id: 'record', items: recordItems });

  if (isObject) {
    const objectItems: MenuItem[] = [];
    if (onSelectObjectRoute && hasRoute) objectItems.push({ id: 'select-route', label: 'Select its route', icon: <Route size={14} />, onSelect: onSelectObjectRoute });
    if (onCreateObjectRoute && !hasRoute) objectItems.push({ id: 'create-route', label: 'Make a route for it', icon: <Route size={14} />, onSelect: onCreateObjectRoute });
    if (onClearObjectRoute && hasRoute) objectItems.push({ id: 'clear-route', label: 'Stop following its route', onSelect: onClearObjectRoute });
    if (onResetObjectBehavior) objectItems.push({ id: 'reset', label: 'Reset settings to defaults', icon: <RotateCcw size={14} />, onSelect: onResetObjectBehavior });
    if (objectProfile?.title === 'Falling Rock' && onApplySafeFallingRockDefaults) {
      objectItems.push({ id: 'safe-rock', label: 'Apply safe defaults', icon: <Wand2 size={14} />, onSelect: onApplySafeFallingRockDefaults });
    }
    if (objectProfile?.title === 'Cannon Object' && onCreateCannonPointFromObject) {
      objectItems.push({ id: 'cannon-point', label: 'Make a cannon target for it', icon: <Wand2 size={14} />, onSelect: onCreateCannonPointFromObject });
    }
    if (objectProfile?.title === 'Roulette Platform' && onApplyRoulettePlatformDefaults) {
      objectItems.push({ id: 'roulette', label: 'Apply required defaults', icon: <Wand2 size={14} />, onSelect: onApplyRoulettePlatformDefaults });
    }
    if (objectItems.length > 0) actionSections.push({ id: 'object', items: objectItems });
  }

  if (onDelete) actionSections.push({ id: 'danger', items: [{ id: 'delete', label: 'Delete', icon: <Trash2 size={14} />, danger: true, onSelect: onDelete }] });

  const hosted = useRegisterInspectorActions('record-properties', actionSections);
  const identity = describeSelection(entity, objectProfile);
  const isCheckpoint = summary.kind === 'checkpoint';
  const isCamera = summary.kind === 'camera';
  const cameraUsesRotation = isCamera && entity.camera ? [4, 5, 6].includes(entity.camera.type) : true;

  return (
    <div className="inspectorSheet">
      {!hosted && (
        <InspectorHeader
          media={<SelectionMedia entity={entity} />}
          title={identity.name}
          typeName={identity.typeName}
          description={identity.summary}
          sections={actionSections}
        />
      )}

      {!isCheckpoint && (
        <TransformCategory
          entity={entity}
          showRotation={cameraUsesRotation}
          onChangePosition={onChangePosition}
          onChangeRotation={onChangeRotation}
          onChangeScale={onChangeScale}
        />
      )}

      {isObject && (
        <>
          <DetailsCategory name="Object">
            <ObjectSetupSection
              entity={entity}
              objectProfile={objectProfile}
              objectVariantOptions={objectVariantOptions}
              onChangeObjectId={onChangeObjectId}
              onChangePresenceFlags={onChangePresenceFlags}
              onChangeObjectSetting={onChangeObjectSetting}
            />
            <ObjectRouteSection
              entity={entity}
              objectProfile={objectProfile}
              referenceCounts={referenceCounts}
              onChangeRouteIndex={onChangeRouteIndex}
              onCreateObjectRoute={onCreateObjectRoute}
              onSelectObjectRoute={onSelectObjectRoute}
            />
          </DetailsCategory>
          <DetailsCategory name="Appears in" help="The game modes this object is loaded in.">
            <ObjectSetupSection
              part="presence"
              entity={entity}
              objectProfile={objectProfile}
              objectVariantOptions={objectVariantOptions}
              onChangeObjectId={onChangeObjectId}
              onChangePresenceFlags={onChangePresenceFlags}
              onChangeObjectSetting={onChangeObjectSetting}
            />
          </DetailsCategory>
        </>
      )}

      <CheckpointSection
        scope="essentials"
        entity={entity}
        referenceCounts={referenceCounts}
        onChangeCheckpointEndpoint={onChangeCheckpointEndpoint}
        onChangeCheckpointField={onChangeCheckpointField}
        checkpoint3D={checkpoint3D}
      />
      <RoutePointSection
        scope="essentials"
        entity={entity}
        onChangePointDeviation={onChangePointDeviation}
        onChangePointSetting={onChangePointSetting}
        onChangePotiRouteSetting={onChangePotiRouteSetting}
        onChangePotiPointSetting={onChangePotiPointSetting}
      />
      <PathSection />
      <RrConditionsSection entity={entity} onChangeObjectCondition={onChangeObjectCondition} onChangeRouteCondition={onChangeRouteCondition} />
      <AreaSection scope="essentials" entity={entity} referenceCounts={referenceCounts} areaInspectorResources={areaInspectorResources} onChangeAreaField={onChangeAreaField} {...areaGravityProps} />
      {isCamera && (
        <CameraSection
          scope="essentials"
          entity={entity}
          cameraHeader={cameraHeader}
          referenceCounts={referenceCounts}
          onChangeCameraField={onChangeCameraField}
          onChangeCameraHeaderField={onChangeCameraHeaderField}
          onChangeCameraViewPosition={onChangeCameraViewPosition}
        />
      )}
      <RespawnCannonSection
        scope="essentials"
        entity={entity}
        onChangeRespawnField={onChangeRespawnField}
        onChangeCannonField={onChangeCannonField}
        onChangeBattleFinishField={onChangeBattleFinishField}
      />
      <StartPointSection entity={entity} onChangePlayerIndex={onChangeStartPlayerIndex} />
      <StageSection scope="essentials" entity={entity} onChangeStageField={onChangeStageField} onChangeStageFlareColor={onChangeStageFlareColor} />

      <AdvancedCategory>
        {isObject && (
          <AdvancedObjectSection
            entity={entity}
            objectProfile={objectProfile}
            objectOptions={objectOptions}
            onChangeObjectId={onChangeObjectId}
            onChangeObjectSetting={onChangeObjectSetting}
            onChangePresenceFlags={onChangePresenceFlags}
          />
        )}
        {isCheckpoint && (
          <CheckpointSection scope="advanced" entity={entity} referenceCounts={referenceCounts} onChangeCheckpointEndpoint={onChangeCheckpointEndpoint} onChangeCheckpointField={onChangeCheckpointField} />
        )}
        <RoutePointSection
          scope="advanced"
          entity={entity}
          onChangePointDeviation={onChangePointDeviation}
          onChangePointSetting={onChangePointSetting}
          onChangePotiRouteSetting={onChangePotiRouteSetting}
          onChangePotiPointSetting={onChangePotiPointSetting}
        />
        <AreaSection scope="advanced" entity={entity} referenceCounts={referenceCounts} areaInspectorResources={areaInspectorResources} onChangeAreaField={onChangeAreaField} {...areaGravityProps} />
        {isCamera && (
          <CameraSection
            scope="advanced"
            entity={entity}
            cameraHeader={cameraHeader}
            referenceCounts={referenceCounts}
            onChangeCameraField={onChangeCameraField}
            onChangeCameraHeaderField={onChangeCameraHeaderField}
            onChangeCameraViewPosition={onChangeCameraViewPosition}
          />
        )}
        <RespawnCannonSection
          scope="advanced"
          entity={entity}
          onChangeRespawnField={onChangeRespawnField}
          onChangeCannonField={onChangeCannonField}
          onChangeBattleFinishField={onChangeBattleFinishField}
        />
        <StageSection scope="advanced" entity={entity} onChangeStageField={onChangeStageField} onChangeStageFlareColor={onChangeStageFlareColor} />
        <PathGroupSection pathInfo={pathInfo} onChangePathGroupLinks={onChangePathGroupLinks} />
      </AdvancedCategory>
    </div>
  );
}
