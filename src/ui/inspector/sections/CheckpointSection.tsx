import { ArrowUpRight, LocateFixed, Plus, TriangleAlert } from 'lucide-react';
import type { CheckpointGate3D } from '../../../lib/checkpoint3d';
import type { KmpCheckpointField, KmpEntity, Vec3 } from '../../../lib/kmp';
import type { ReferenceCounts } from '../../../lib/kmpEdit';
import { Button, IconButton } from '../../components/Button';
import { Select } from '../../components/Select';
import { ActionsRow, ChoiceRow, NumberRow, SegmentRow, ToggleRow, VectorRow } from '../fields/rows';
import { useRrFeatures } from '../../rrFeatures';
import { DetailsCategory, PropertyRow } from '../PropertySheet';
import { useRecordTools } from '../recordToolsContext';
import { useMixed } from '../selectionContext';
import type { InspectorScope } from './scope';

/** Retro Rewind 3D checkpoint controls. The toggle is track-wide; the fields edit the selection. */
export interface Checkpoint3DActions {
  onToggle3D: (enabled: boolean) => void;
  onChangeMusic: (field: 'action' | 'jingle', value: number) => void;
  onChangeGate: (patch: Partial<CheckpointGate3D>) => void;
  onUpFromGravity: () => void;
  onSnapHeights?: () => void;
  /** Names of the checkpoints this one links to where the game can lose drivers (checkpointLinkWarnings). */
  badLinks?: readonly string[];
}

type CheckpointKind = 'lap' | 'key' | 'normal';

/** Reads what kind of checkpoint a raw type byte makes: 0 is the finish line, 1+ a key, 255 ordinary. */
export function checkpointKindOf(type: number): CheckpointKind {
  if (type === 0) return 'lap';
  if (type === 0xff) return 'normal';
  return 'key';
}

/**
 * Checkpoints. Up front: what kind it is (ordinary, key, finish line), the respawn a driver who
 * falls here comes back at, and the two ends of the line. The raw type byte and the
 * previous/next chain are Advanced.
 */
export function CheckpointSection({
  entity,
  scope,
  referenceCounts,
  onChangeCheckpointEndpoint,
  onChangeCheckpointField,
  checkpoint3D,
}: {
  entity: KmpEntity;
  scope: InspectorScope;
  referenceCounts: ReferenceCounts;
  onChangeCheckpointEndpoint: (side: 'left' | 'right', position: Vec3) => void;
  onChangeCheckpointField: (field: KmpCheckpointField, value: number) => void;
  checkpoint3D?: Checkpoint3DActions;
}) {
  const tools = useRecordTools();
  const rrFeatures = useRrFeatures();
  const mixed = useMixed(entity);
  const checkpoint = entity.checkpoint;
  if (!checkpoint) return null;

  if (scope === 'advanced') {
    return (
      <>
        <NumberRow
          label="Type byte"
          help="255 is an ordinary checkpoint, 0 the finish line, 1 and up key checkpoints."
          value={checkpoint.type}
          min={0}
          max={255}
          integer
          onChange={(next) => onChangeCheckpointField('type', Math.max(0, Math.min(0xff, Math.trunc(next))))}
        />
        <CheckpointLinkRow label="Previous checkpoint" value={checkpoint.prev} count={referenceCounts.checkpoints} onChange={(next) => onChangeCheckpointField('prev', next)} />
        <CheckpointLinkRow label="Next checkpoint" value={checkpoint.next} count={referenceCounts.checkpoints} onChange={(next) => onChangeCheckpointField('next', next)} />
      </>
    );
  }

  const kind = tools?.context.checkpoint?.kind ?? checkpointKindOf(checkpoint.type);
  const keyNumber = tools?.context.checkpoint?.keyNumber ?? (kind === 'key' ? checkpoint.type : null);
  const respawnIndex = checkpoint.respawnIndex;
  const respawnMissing = respawnIndex !== 0xff && respawnIndex >= referenceCounts.respawns;

  return (
    <>
      <DetailsCategory name="Checkpoint">
        <SegmentRow
          label="Kind"
          help={
            kind === 'lap'
              ? 'The finish line: crossing it counts a lap. A track has exactly one.'
              : kind === 'key'
                ? `Key checkpoint ${keyNumber}. Drivers must pass every key checkpoint in order for a lap to count.`
                : 'Tracks race position but does not gate the lap.'
          }
          value={kind}
          mixed={mixed((candidate) => checkpointKindOf(candidate.checkpoint?.type ?? 0xff))}
          options={[
            { value: 'normal', label: 'Ordinary' },
            { value: 'key', label: keyNumber !== null ? `Key ${keyNumber}` : 'Key' },
            { value: 'lap', label: 'Finish line' },
          ]}
          onChange={(next) => {
            if (tools) tools.onSetCheckpointKind(next);
            else onChangeCheckpointField('type', next === 'lap' ? 0 : next === 'normal' ? 0xff : 1);
          }}
        />
        <PropertyRow label="Respawn" help="Where Lakitu puts back a driver who falls off after passing this checkpoint." mixed={mixed((candidate) => candidate.checkpoint?.respawnIndex)}>
          <span className="propLink">
            <Select label="Respawn" value={respawnIndex} onChange={(next) => onChangeCheckpointField('respawnIndex', Number(next))}>
              <option value={0xff}>None</option>
              {respawnMissing && <option value={respawnIndex}>Respawn {respawnIndex + 1} (missing)</option>}
              {Array.from({ length: referenceCounts.respawns }, (_, index) => (
                <option key={index} value={index}>
                  Respawn {index + 1}
                </option>
              ))}
            </Select>
            {tools && respawnIndex !== 0xff && !respawnMissing && (
              <IconButton size="sm" variant="ghost" icon={<ArrowUpRight size={13} />} tooltip={`Select respawn ${respawnIndex + 1}`} onClick={() => tools.onSelectEntity(`JGPT-${respawnIndex}`)} />
            )}
            {tools && (
              <IconButton
                size="sm"
                variant="ghost"
                icon={<LocateFixed size={13} />}
                tooltip="Use the nearest respawn"
                disabled={referenceCounts.respawns === 0}
                disabledReason="This track has no respawn points yet"
                onClick={tools.onAssignNearestRespawn}
              />
            )}
            {tools && <IconButton size="sm" variant="ghost" icon={<Plus size={13} />} tooltip="Make a new respawn here" onClick={tools.onCreateRespawnHere} />}
          </span>
        </PropertyRow>
        <VectorRow label="Left end" value={checkpoint.left} step={10} onChange={(position) => onChangeCheckpointEndpoint('left', position)} />
        <VectorRow label="Right end" value={checkpoint.right} step={10} onChange={(position) => onChangeCheckpointEndpoint('right', position)} />
      </DetailsCategory>
      {checkpoint3D && (rrFeatures || checkpoint.up) && <Checkpoint3DCategory checkpoint={checkpoint} actions={checkpoint3D} />}
      {rrFeatures && checkpoint3D && (
        <DetailsCategory name="Checkpoint music" help="Change the soundtrack when a driver crosses this checkpoint.">
          <ChoiceRow
            label="Music action"
            value={(checkpoint.music ?? 0) & 3}
            mixed={mixed((candidate) => (candidate.checkpoint?.music ?? 0) & 3)}
            options={[{ value: 0, label: 'No change' }, { value: 1, label: 'Next BRSTM' }, { value: 2, label: 'Final lap BRSTM' }]}
            onChange={(value) => checkpoint3D.onChangeMusic('action', value)}
          />
          <ToggleRow
            label="Lap jingle"
            checked={!!((checkpoint.music ?? 0) & 4)}
            mixed={mixed((candidate) => (candidate.checkpoint?.music ?? 0) & 4)}
            onChange={(enabled) => checkpoint3D.onChangeMusic('jingle', Number(enabled))}
          />
        </DetailsCategory>
      )}
    </>
  );
}

function CheckpointLinkRow({ label, value, count, onChange }: { label: string; value: number; count: number; onChange: (value: number) => void }) {
  return (
    <PropertyRow label={label}>
      <Select label={label} value={value} onChange={(next) => onChange(Number(next))}>
        <option value={0xff}>None</option>
        {value !== 0xff && value >= count && <option value={value}>Checkpoint {value + 1} (missing)</option>}
        {Array.from({ length: count }, (_, index) => (
          <option key={index} value={index}>
            Checkpoint {index + 1}
          </option>
        ))}
      </Select>
    </PropertyRow>
  );
}

function Checkpoint3DCategory({ checkpoint, actions }: { checkpoint: NonNullable<KmpEntity['checkpoint']>; actions: Checkpoint3DActions }) {
  const { up, heightAbove, heightBelow } = checkpoint;
  const enabled = !!up && heightAbove !== undefined && heightBelow !== undefined;
  return (
    <DetailsCategory name="3D gate" help="Retro Rewind. Every checkpoint on the track becomes a gate with real heights and an up direction, so checkpoints work on walls, loops and stacked roads.">
      <ToggleRow label="3D checkpoints" help="Applies to every checkpoint on this track." checked={enabled} onChange={actions.onToggle3D} />
      {enabled && up && (
        <>
          <NumberRow label="Left height" value={checkpoint.left.y} step={10} onChange={(value) => actions.onChangeGate({ leftY: value })} />
          <NumberRow label="Right height" value={checkpoint.right.y} step={10} onChange={(value) => actions.onChangeGate({ rightY: value })} />
          <VectorRow label="Up direction" help="Away from the road surface. Drivers whose gravity points the other way never pass this checkpoint." value={up} step={0.05} onChange={(next) => actions.onChangeGate({ up: next })} />
          <NumberRow label="Reach above" help="How far above the line, along up, a driver still counts. 0 means no limit." value={heightAbove!} min={0} step={100} defaultValue={0} onChange={(value) => actions.onChangeGate({ heightAbove: Math.max(0, value) })} />
          <NumberRow label="Reach below" help="How far below the line, along up, a driver still counts. 0 means no limit." value={heightBelow!} min={0} step={100} defaultValue={0} onChange={(value) => actions.onChangeGate({ heightBelow: Math.max(0, value) })} />
          {actions.badLinks && actions.badLinks.length > 0 && (
            <p className="detailsWarning">
              <TriangleAlert size={12} aria-hidden="true" />
              <span>Drivers can be lost between here and {actions.badLinks.join(', ')}. Add a checkpoint in between.</span>
            </p>
          )}
          <ActionsRow>
            <Button size="sm" tooltip="Point up along the gravity field here (straight up outside fields)" onClick={actions.onUpFromGravity}>
              Up from gravity
            </Button>
            <Button size="sm" disabled={!actions.onSnapHeights} disabledReason="This track has no collision" tooltip="Move each end onto the nearest road surface" onClick={actions.onSnapHeights}>
              Snap to road
            </Button>
          </ActionsRow>
        </>
      )}
    </DetailsCategory>
  );
}
