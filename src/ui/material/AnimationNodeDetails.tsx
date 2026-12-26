import { ArrowDown, ArrowUp, Plus, Trash2, Upload } from 'lucide-react';
import { useRef, useState, type ReactNode } from 'react';
import type {
  CompiledShader,
  GraphNode,
  GraphTexCoordSource,
  GxFloatTrackDoc,
  GxMaterialDoc,
} from '../../lib/gxMaterial';
import { Button, IconButton, NumberInput, Select, SegmentedControl, Toggle, useToast } from '../components';
import { DetailsCategory, PropertyRow } from '../inspector/PropertySheet';
import { TexturePreview } from '../visual/TexturePreview';
import type { VisualTextureInfo } from '../visual/visualArchive';
import { AdvancedBlock } from './AdvancedBlock';
import { GradientEditor, KeyframeEditor } from './AnimationEditors';
import {
  FRAMES_PER_SECOND,
  UV_TRACKS,
  compiledCoordinate,
  compiledMotion,
  describeLoop,
  evaluateTrack,
  flipbookRate,
  formatAmount,
  pannerSpeedLabel,
  rescaleFrames,
  rescaleTrack,
  samplingNodes,
  secondsToFrames,
  spaceFlipbook,
  trackSpeed,
  withTangentPreset,
  type UvTrackKey,
} from './animationModel';
import {
  TEX_GEN_MATRIX_OPTIONS,
  TEX_GEN_SOURCE_OPTIONS,
  TEX_GEN_TYPE_OPTIONS,
  colorRegisterName,
  konstColorName,
  mapModeLabel,
} from './gxOptions';
import { nodeTitle, type EditorShaderGraph } from './graphModel';
import { MAX_SAMPLERS, addLayer } from './materialDoc';
import type { ImportedTexture, MaterialDocChange } from './MaterialInspector';
import { TextureSamplingFields, importImageAsTexture, textureFacts } from './sections/LayersSection';

/** One node replaced by the Details panel. A drag sends transient versions and a final commit. */
export type GraphNodeChange = (next: GraphNode, options?: { transient?: boolean; doc?: GxMaterialDoc; newTextures?: ImportedTexture[]; status?: string }) => void;

export interface AnimationNodeDetailsProps {
  node: GraphNode;
  graph: EditorShaderGraph;
  doc: GxMaterialDoc;
  /** The latest compile, for what the compiler chose: a scroll's loop length, the generator. */
  compiled: CompiledShader | null;
  textures: VisualTextureInfo[];
  archivePath: string;
  archiveBytes: Uint8Array | null;
  onChangeNode: GraphNodeChange;
  onChangeDoc: MaterialDocChange;
}

/**
 * The Details panel of a coordinate or animation node. Everything is in the author's units —
 * tiles, degrees, seconds, images per second — and the compiler turns it into texture-coordinate
 * generators and animation files. What the compiler decided (the length a scroll loops on, the
 * generator a coordinate becomes) is shown read-only next to what was asked for.
 */
export function AnimationNodeDetails(props: AnimationNodeDetailsProps) {
  const { node } = props;
  switch (node.type) {
    case 'texCoord': return <TexCoordDetails {...props} node={node} />;
    case 'panner': return <PannerDetails {...props} node={node} />;
    case 'rotator': return <RotatorDetails {...props} node={node} />;
    case 'uvAnimation': return <UvAnimationDetails {...props} node={node} />;
    case 'flipbook': return <FlipbookDetails {...props} node={node} />;
    case 'animatedColor': return <AnimatedColorDetails {...props} node={node} />;
    default: return null;
  }
}

type DetailsOf<T extends GraphNode['type']> = Omit<AnimationNodeDetailsProps, 'node'> & { node: Extract<GraphNode, { type: T }> };

/** A row whose control is a group (two fields, a switch) rather than one labelable input. */
function GroupRow({ label, help, unit, children }: { label: string; help?: string; unit?: string; children: ReactNode }) {
  return (
    <div className={help ? 'propRow hasHelp' : 'propRow'} role="group" aria-label={label}>
      <span className="propRowLabel">
        <span className="propRowLabelText" title={help ?? label}>{label}</span>
      </span>
      <span className="propRowControl">
        {children}
        {unit && <span className="propRowUnit">{unit}</span>}
      </span>
    </div>
  );
}

/** A value the compiler chose, shown as text. */
function Readout({ children }: { children: ReactNode }) {
  return <span className="propRowValue" title={typeof children === 'string' ? children : undefined}>{children}</span>;
}

/** Two numbers side by side, U and V, each a scrub field. */
function PairInputs({
  label,
  values,
  step,
  precision,
  onChange,
}: {
  label: string;
  values: [number, number];
  step: number;
  precision: number;
  onChange: (values: [number, number], transient: boolean) => void;
}) {
  return (
    <span className="materialPairRow">
      <NumberInput
        label={`${label} across`}
        axis="U"
        value={values[0]}
        step={step}
        precision={precision}
        onChange={(value) => onChange([value, values[1]], true)}
        onCommit={(value) => onChange([value, values[1]], false)}
      />
      <NumberInput
        label={`${label} down`}
        axis="V"
        value={values[1]}
        step={step}
        precision={precision}
        onChange={(value) => onChange([values[0], value], true)}
        onCommit={(value) => onChange([values[0], value], false)}
      />
    </span>
  );
}

/** A clip's length in seconds, and whether it loops. A new length keeps the animation's shape. */
function TimingCategory({
  duration,
  loop,
  onChange,
}: {
  duration: number;
  loop: boolean;
  onChange: (duration: number, loop: boolean, transient: boolean) => void;
}) {
  return (
    <DetailsCategory name="Timing" badge={describeLoop(duration, loop)}>
      <PropertyRow label="Length" help="How long one pass takes. Changing it stretches the animation to fit, so it plays faster or slower." unit="s">
        <NumberInput
          label="Animation length"
          value={duration / FRAMES_PER_SECOND}
          step={0.1}
          precision={2}
          min={1 / FRAMES_PER_SECOND}
          onChange={(seconds) => onChange(secondsToFrames(seconds), loop, true)}
          onCommit={(seconds) => onChange(secondsToFrames(seconds), loop, false)}
        />
      </PropertyRow>
      <GroupRow label="Repeat" help="A looping animation starts again from the beginning; one that does not stops on its last frame.">
        <Toggle label={loop ? 'Loops' : 'Plays once'} checked={loop} onChange={(next) => onChange(duration, next, false)} />
      </GroupRow>
    </DetailsCategory>
  );
}

/**
 * "Loop length": normally the compiler's choice (a length on which the motion comes back exactly
 * to where it started, preferring one the track already plays), or pinned by the author.
 */
function LoopLengthRow({ loopFrames, chosen, onChange }: { loopFrames: number | undefined; chosen: number | null; onChange: (loopFrames: number | undefined, transient: boolean) => void }) {
  const fixed = loopFrames !== undefined;
  return (
    <GroupRow
      label="Loop length"
      help="Automatic picks a length on which the motion repeats seamlessly, using one the track already plays when it can. Fixed uses yours, and adjusts the speed a little so it still repeats seamlessly."
    >
      <SegmentedControl
        label="Loop length"
        size="sm"
        value={fixed ? 'fixed' : 'auto'}
        options={[
          { value: 'auto', label: 'Automatic' },
          { value: 'fixed', label: 'Fixed' },
        ]}
        onChange={(value) => onChange(value === 'fixed' ? (chosen ?? 600) : undefined, false)}
      />
      {fixed && (
        <NumberInput
          label="Loop length in seconds"
          value={loopFrames / FRAMES_PER_SECOND}
          step={0.5}
          precision={2}
          min={1 / FRAMES_PER_SECOND}
          unit="s"
          onChange={(seconds) => onChange(secondsToFrames(seconds), true)}
          onCommit={(seconds) => onChange(secondsToFrames(seconds), false)}
        />
      )}
    </GroupRow>
  );
}

/**
 * Which textures a coordinate node places or moves. Several cards can share one chain (a texture
 * sampled by two steps is drawn as two cards on the same Panner), and an edit here moves them all.
 */
function UsedByRow({ graph, nodeId }: { graph: EditorShaderGraph; nodeId: string }) {
  const users = samplingNodes(graph, nodeId);
  const names = [...new Set(users.map((user) => nodeTitle(user)))];
  return (
    <PropertyRow label="Used by" help={users.length > 1 ? 'Every one of these reads its coordinates through this node, so changing it changes them all.' : 'The texture whose coordinates this node sets.'}>
      <Readout>{names.length === 0 ? 'Nothing yet — wire it into a texture' : names.join(', ')}</Readout>
    </PropertyRow>
  );
}

// ---------------------------------------------------------------------------- texture coordinate

const SOURCE_KINDS: Array<{ value: string; label: string; source: GraphTexCoordSource }> = [
  ...Array.from({ length: 8 }, (_, set) => ({ value: `uv:${set}`, label: `UV set ${set + 1}`, source: { kind: 'uvSet', set } as GraphTexCoordSource })),
  { value: 'reflection', label: 'Reflection (shiny)', source: { kind: 'reflection' } },
  { value: 'lightReflection', label: 'Light reflection', source: { kind: 'lightReflection' } },
  { value: 'specular', label: 'Specular highlight', source: { kind: 'specular' } },
  { value: 'projection', label: 'Projected', source: { kind: 'projection' } },
];

function sourceValue(source: GraphTexCoordSource): string {
  return source.kind === 'uvSet' ? `uv:${source.set}` : source.kind;
}

function optionLabel(options: ReadonlyArray<{ value: string | number; label: ReactNode }>, value: number): string {
  const option = options.find((entry) => Number(entry.value) === value);
  return option ? String(option.label) : String(value);
}

function TexCoordDetails({ node, graph, compiled, onChangeNode }: DetailsOf<'texCoord'>) {
  const patch = (fields: Partial<typeof node>, transient = false) => onChangeNode({ ...node, ...fields }, { transient });
  const options = node.source.kind === 'raw'
    ? [{ value: 'raw', label: 'Custom (kept from the file)' }, ...SOURCE_KINDS]
    : SOURCE_KINDS;
  const coordinate = compiledCoordinate(graph, node.id, compiled);
  const texGen = node.source.kind === 'raw' ? node.source.texGen : coordinate?.texGen ?? null;
  const mapMode = node.source.kind === 'raw' ? node.source.mapMode : coordinate?.mapMode ?? null;

  return (
    <>
      <DetailsCategory name="Coordinates">
        <PropertyRow
          label="Comes from"
          help="UV sets are the coordinates painted onto the mesh. Reflection makes the texture slide over the surface like a shiny mirror; Projected throws it onto the model from a camera."
        >
          <Select
            label="Coordinate source"
            size="sm"
            value={sourceValue(node.source)}
            options={options}
            onChange={(value) => {
              const picked = SOURCE_KINDS.find((entry) => entry.value === value);
              if (picked) patch({ source: picked.source });
            }}
          />
        </PropertyRow>
        <GroupRow label="Tiling" help="How many times the texture repeats across (U) and down (V). 2 makes it twice as small." unit="×">
          <PairInputs label="Tiling" values={[node.tilingU, node.tilingV]} step={0.05} precision={4} onChange={([tilingU, tilingV], transient) => patch({ tilingU, tilingV }, transient)} />
        </GroupRow>
        <GroupRow label="Offset" help="Slides the texture across (U) and down (V), in whole textures: 0.5 is half a texture." unit="tiles">
          <PairInputs label="Offset" values={[node.offsetU, node.offsetV]} step={0.01} precision={4} onChange={([offsetU, offsetV], transient) => patch({ offsetU, offsetV }, transient)} />
        </GroupRow>
        <PropertyRow label="Rotation" help="Turns the texture around its centre." unit="°">
          <NumberInput
            label="Rotation"
            value={node.rotation}
            step={1}
            precision={2}
            onChange={(rotation) => patch({ rotation }, true)}
            onCommit={(rotation) => patch({ rotation })}
          />
        </PropertyRow>
        <UsedByRow graph={graph} nodeId={node.id} />
      </DetailsCategory>

      <AdvancedBlock storageKey="node.texCoord" hint="The coordinate generator this becomes in the material">
        {texGen ? (
          <dl className="graphDetailsStage">
            <dt>Generated as</dt>
            <dd>{optionLabel(TEX_GEN_TYPE_OPTIONS, texGen.type)}</dd>
            <dt>From</dt>
            <dd>{optionLabel(TEX_GEN_SOURCE_OPTIONS, texGen.source)}{texGen.normalize ? ', normalised' : ''}</dd>
            <dt>Through</dt>
            <dd>{optionLabel(TEX_GEN_MATRIX_OPTIONS, texGen.matrix)}</dd>
            {mapMode && (
              <>
                <dt>Mapped from</dt>
                <dd>{mapModeLabel(mapMode)}</dd>
              </>
            )}
          </dl>
        ) : (
          <p className="detailsNote">Wire this into a texture that is drawn to see what it becomes.</p>
        )}
      </AdvancedBlock>
    </>
  );
}

// ---------------------------------------------------------------------------- panner and rotator

function PannerDetails({ node, graph, compiled, onChangeNode }: DetailsOf<'panner'>) {
  const patch = (fields: Partial<typeof node>, transient = false) => onChangeNode({ ...node, ...fields }, { transient });
  const motion = compiledMotion(graph, node.id, compiled);
  return (
    <DetailsCategory name="Scroll">
      <GroupRow label="Speed" help="How far the texture moves each second, across (U) and down (V). 1 is one whole texture per second; a negative speed goes the other way." unit="tiles/s">
        <PairInputs label="Speed" values={[node.speedU, node.speedV]} step={0.01} precision={4} onChange={([speedU, speedV], transient) => patch({ speedU, speedV }, transient)} />
      </GroupRow>
      <PropertyRow label="Plays" help="What the game plays: the scroll is one animation that starts again when it ends.">
        <Readout>{motion ? describeLoop(motion.duration, motion.loop) : 'Not drawn yet — wire it into a texture'}</Readout>
      </PropertyRow>
      {motion && (
        <PropertyRow label="Actual speed" help="The loop has to end exactly where it started, so the speed can be rounded a little to fit the loop length.">
          <Readout>{pannerSpeedLabel(trackSpeed(motion.translateS, motion.duration), trackSpeed(motion.translateT, motion.duration))}</Readout>
        </PropertyRow>
      )}
      <LoopLengthRow loopFrames={node.loopFrames} chosen={motion?.duration ?? null} onChange={(loopFrames, transient) => patch({ loopFrames }, transient)} />
      <UsedByRow graph={graph} nodeId={node.id} />
    </DetailsCategory>
  );
}

function RotatorDetails({ node, graph, compiled, onChangeNode }: DetailsOf<'rotator'>) {
  const patch = (fields: Partial<typeof node>, transient = false) => onChangeNode({ ...node, ...fields }, { transient });
  const motion = compiledMotion(graph, node.id, compiled);
  return (
    <DetailsCategory name="Spin">
      <PropertyRow label="Speed" help="How far the texture turns each second, around its centre. Negative turns the other way." unit="°/s">
        <NumberInput
          label="Spin speed"
          value={node.speed}
          step={1}
          precision={3}
          onChange={(speed) => patch({ speed }, true)}
          onCommit={(speed) => patch({ speed })}
        />
      </PropertyRow>
      <PropertyRow label="Plays" help="What the game plays: the spin is one animation that starts again when it ends.">
        <Readout>{motion ? describeLoop(motion.duration, motion.loop) : 'Not drawn yet — wire it into a texture'}</Readout>
      </PropertyRow>
      {motion && (
        <PropertyRow label="Actual speed" help="The loop has to end on a whole turn, so the speed can be rounded a little to fit the loop length.">
          <Readout>{`${formatAmount(trackSpeed(motion.rotation, motion.duration), 2)}°/s`}</Readout>
        </PropertyRow>
      )}
      <LoopLengthRow loopFrames={node.loopFrames} chosen={motion?.duration ?? null} onChange={(loopFrames, transient) => patch({ loopFrames }, transient)} />
      <UsedByRow graph={graph} nodeId={node.id} />
    </DetailsCategory>
  );
}

// ---------------------------------------------------------------------------- UV animation

type TrackMode = 'off' | 'constant' | 'keys';

function trackMode(track: GxFloatTrackDoc | undefined): TrackMode {
  return track === undefined ? 'off' : track.kind;
}

function UvAnimationDetails({ node, graph, onChangeNode }: DetailsOf<'uvAnimation'>) {
  const firstDriven = UV_TRACKS.find((entry) => node.tracks[entry.key]?.kind === 'keys')?.key ?? 'offsetU';
  const [editing, setEditing] = useState<UvTrackKey>(firstDriven);
  const patch = (fields: Partial<typeof node>, transient = false) => onChangeNode({ ...node, ...fields }, { transient });
  const setTrack = (key: UvTrackKey, track: GxFloatTrackDoc | undefined, transient = false) => {
    const tracks = { ...node.tracks };
    if (track) tracks[key] = track;
    else delete tracks[key];
    patch({ tracks }, transient);
  };
  const spec = UV_TRACKS.find((entry) => entry.key === editing) ?? UV_TRACKS[0];
  const track = node.tracks[spec.key];

  return (
    <>
      <DetailsCategory name="Motion">
        <ul className="animTrackList" aria-label="What this animation moves">
          {UV_TRACKS.map((entry) => {
            const current = node.tracks[entry.key];
            const mode = trackMode(current);
            return (
              <li key={entry.key} className={entry.key === editing ? 'animTrack selected' : 'animTrack'}>
                <button type="button" className="animTrackName" onClick={() => setEditing(entry.key)} aria-pressed={entry.key === editing}>
                  {entry.label}
                  <span>{mode === 'keys' && current?.kind === 'keys' ? `${current.keys.length} keys` : mode === 'constant' && current?.kind === 'constant' ? `${formatAmount(current.value)} ${entry.unit}` : 'not moved'}</span>
                </button>
                <Select
                  label={`${entry.label} animation`}
                  size="sm"
                  value={mode}
                  options={[
                    { value: 'off', label: 'Not animated' },
                    { value: 'constant', label: 'Fixed value' },
                    { value: 'keys', label: 'Keyframes' },
                  ]}
                  onChange={(value) => {
                    setEditing(entry.key);
                    const now = evaluateTrack(current, 0, entry.rest);
                    if (value === 'off') setTrack(entry.key, undefined);
                    else if (value === 'constant') setTrack(entry.key, { kind: 'constant', value: now });
                    else setTrack(entry.key, { kind: 'keys', keys: withTangentPreset([{ frame: 0, value: now, tangent: 0 }, { frame: node.duration, value: now + 1, tangent: 0 }], 'linear') });
                  }}
                />
              </li>
            );
          })}
        </ul>

        {track?.kind === 'keys' && (
          <KeyframeEditor
            key={spec.key}
            label={spec.label}
            keys={track.keys}
            duration={node.duration}
            unit={spec.unit}
            step={spec.key === 'rotation' ? 1 : 0.01}
            onChange={(keys, options) => setTrack(spec.key, { kind: 'keys', keys }, options?.transient)}
          />
        )}
        {track?.kind === 'constant' && (
          <PropertyRow label={spec.label} help="Held at this value for the whole clip." unit={spec.unit}>
            <NumberInput
              label={`${spec.label} value`}
              value={track.value}
              step={spec.key === 'rotation' ? 1 : 0.01}
              precision={4}
              onChange={(value) => setTrack(spec.key, { kind: 'constant', value }, true)}
              onCommit={(value) => setTrack(spec.key, { kind: 'constant', value })}
            />
          </PropertyRow>
        )}
        {!track && <p className="detailsNote">{spec.label} is not moved by this node. Pick “Keyframes” to animate it.</p>}
        <UsedByRow graph={graph} nodeId={node.id} />
      </DetailsCategory>

      <TimingCategory
        duration={node.duration}
        loop={node.loop}
        onChange={(duration, loop, transient) => {
          const factor = duration / node.duration;
          const tracks = Object.fromEntries(Object.entries(node.tracks).map(([key, value]) => [key, value ? rescaleTrack(value, factor) : value]));
          patch({ duration, loop, tracks }, transient);
        }}
      />
    </>
  );
}

// ---------------------------------------------------------------------------- flipbook

function FlipbookDetails({ node, graph, doc, textures, archivePath, archiveBytes, onChangeNode, onChangeDoc }: DetailsOf<'flipbook'>) {
  const toast = useToast();
  const fileRef = useRef<HTMLInputElement | null>(null);
  const [busy, setBusy] = useState(false);
  const patch = (fields: Partial<typeof node>, transient = false) => onChangeNode({ ...node, ...fields }, { transient });
  const rate = flipbookRate(node.frames, node.duration);
  const textureOptions = textures.map((entry) => ({ value: entry.name, label: entry.name }));
  const first = textures.find((entry) => entry.name === node.frames[0]?.texture) ?? null;
  const setFrames = (frames: typeof node.frames, transient = false) => patch({ frames }, transient);
  // A layer pages through one set of images. Another flipbook on the same layer that pages
  // differently cannot compile; the way out is one click: this one gets a layer of its own.
  const rival = graph.nodes.find((other) => other.id !== node.id && other.type === 'flipbook' && other.sampler === node.sampler
    && JSON.stringify([other.frames, other.duration, other.loop]) !== JSON.stringify([node.frames, node.duration, node.loop]));
  const canAddLayer = doc.samplers.length < MAX_SAMPLERS;
  const appendImage = (texture: string, imported?: ImportedTexture) => {
    const last = node.frames[node.frames.length - 1];
    const step = rate ? Math.round(FRAMES_PER_SECOND / rate) : Math.max(1, Math.round(node.duration / Math.max(1, node.frames.length)));
    const frame = last ? last.frame + step : 0;
    onChangeNode(
      { ...node, frames: [...node.frames, { frame, texture, palette: last?.palette ?? '' }], duration: Math.max(node.duration, frame + step) },
      imported ? { newTextures: [imported], status: `Imported ${texture} into the flipbook.` } : undefined,
    );
  };

  return (
    <>
      {rival && (
        <div className="detailsMissingLayer">
          <p className="detailsNote">
            Another flipbook also pages texture {node.sampler + 1}, with different images. A texture can only flip one way, so
            give this one a texture of its own.
          </p>
          <Button
            size="sm"
            icon={<Plus size={13} />}
            disabled={!canAddLayer}
            disabledReason={`A material can have at most ${MAX_SAMPLERS} textures.`}
            onClick={() => {
              const sampler = doc.samplers.length;
              const layered = addLayer(doc, node.frames[0]?.texture ?? doc.samplers[node.sampler]?.texture ?? '');
              // The new layer samples like the one it leaves.
              const source = doc.samplers[node.sampler];
              onChangeNode({ ...node, sampler }, {
                doc: source ? { ...layered, samplers: layered.samplers.map((entry, index) => (index === sampler ? { ...source } : entry)) } : layered,
                status: `${nodeTitle(node)} now has texture ${sampler + 1} to itself.`,
              });
            }}
          >
            Use texture {doc.samplers.length + 1}
          </Button>
        </div>
      )}

      <DetailsCategory name="Images" badge={node.frames.length}>
        <ul className="animFrameList" aria-label="Flipbook images">
          {node.frames.map((entry, index) => {
            const texture = textures.find((candidate) => candidate.name === entry.texture) ?? null;
            return (
              <li key={index} className="animFrame">
                <span className="detailsTextureThumb">
                  <TexturePreview archivePath={archivePath} archiveBytes={archiveBytes} texture={texture} revision={0} />
                </span>
                <span className="animFrameFields">
                  <Select
                    label={`Image ${index + 1}`}
                    size="sm"
                    value={entry.texture}
                    options={textureOptions.some((option) => option.value === entry.texture) ? textureOptions : [{ value: entry.texture, label: entry.texture || 'None' }, ...textureOptions]}
                    onChange={(value) => setFrames(node.frames.map((other, at) => (at === index ? { ...other, texture: value } : other)))}
                  />
                  <NumberInput
                    label={`Image ${index + 1} starts at`}
                    value={entry.frame / FRAMES_PER_SECOND}
                    step={1 / FRAMES_PER_SECOND}
                    precision={2}
                    min={0}
                    unit="s"
                    onChange={(seconds) => setFrames(node.frames.map((other, at) => (at === index ? { ...other, frame: Math.round(seconds * FRAMES_PER_SECOND) } : other)), true)}
                    onCommit={(seconds) => setFrames([...node.frames.map((other, at) => (at === index ? { ...other, frame: Math.round(seconds * FRAMES_PER_SECOND) } : other))].sort((a, b) => a.frame - b.frame))}
                  />
                </span>
                <span className="animFrameActions">
                  <IconButton
                    size="sm"
                    variant="ghost"
                    icon={<ArrowUp size={13} />}
                    tooltip="Show this image earlier"
                    disabled={index === 0}
                    disabledReason="This is already the first image."
                    onClick={() => setFrames(swapImages(node.frames, index, index - 1))}
                  />
                  <IconButton
                    size="sm"
                    variant="ghost"
                    icon={<ArrowDown size={13} />}
                    tooltip="Show this image later"
                    disabled={index >= node.frames.length - 1}
                    disabledReason="This is already the last image."
                    onClick={() => setFrames(swapImages(node.frames, index, index + 1))}
                  />
                  <IconButton
                    size="sm"
                    variant="ghost"
                    icon={<Trash2 size={13} />}
                    tooltip="Remove this image"
                    disabled={node.frames.length <= 1}
                    disabledReason="A flipbook needs at least one image."
                    onClick={() => setFrames(node.frames.filter((_, at) => at !== index))}
                  />
                </span>
              </li>
            );
          })}
        </ul>
        <div className="detailsTextureAdd">
          <Button size="sm" variant="ghost" icon={<Plus size={13} />} tooltip="Add another image after the last one" onClick={() => appendImage(node.frames[node.frames.length - 1]?.texture ?? textures[0]?.name ?? '')}>
            Add image
          </Button>
          <Button
            size="sm"
            variant="ghost"
            icon={<Upload size={13} />}
            disabled={busy}
            disabledReason="Still encoding the last image."
            tooltip={first ? `Import a PNG as the next image, encoded like the first one (${textureFacts(first)})` : 'Import a PNG as the next image'}
            onClick={() => fileRef.current?.click()}
          >
            {busy ? 'Encoding…' : 'Import…'}
          </Button>
          <input
            ref={fileRef}
            type="file"
            accept="image/*"
            className="materialFileInput"
            aria-label="Import an image into the flipbook"
            onChange={(event) => {
              const file = event.currentTarget.files?.[0];
              event.currentTarget.value = '';
              if (!file) return;
              setBusy(true);
              // Pages of one flipbook should match, so a new one takes the first page's encoding.
              const encoding = first
                ? { format: first.format, width: first.width, height: first.height, mipCount: first.mipCount }
                : { format: 0xe, width: 256, height: 256, mipCount: 1 };
              void importImageAsTexture(file, encoding, textures)
                .then((stored) => {
                  appendImage(stored.name, stored);
                })
                .catch((error: unknown) => toast.showToast({ tone: 'error', title: 'Could not import that image', detail: error instanceof Error ? error.message : String(error) }))
                .finally(() => setBusy(false));
            }}
          />
        </div>
      </DetailsCategory>

      <DetailsCategory name="Timing" badge={describeLoop(node.duration, node.loop)}>
        <PropertyRow label="Images per second" help="Spaces the images evenly at this rate, and the animation becomes exactly one pass through them. Images timed by hand show their average rate until this is changed.">
          <NumberInput
            label="Images per second"
            value={rate ?? Math.round(((node.frames.length * FRAMES_PER_SECOND) / Math.max(1, node.duration)) * 100) / 100}
            step={1}
            precision={2}
            min={0.1}
            max={FRAMES_PER_SECOND}
            scrub={false}
            onChange={(fps) => {
              const spaced = spaceFlipbook(node.frames, fps);
              patch({ frames: spaced.frames, duration: spaced.duration });
            }}
          />
        </PropertyRow>
        <PropertyRow label="Length" help="How long one pass takes. Changing it keeps each image's share of the time." unit="s">
          <NumberInput
            label="Flipbook length"
            value={node.duration / FRAMES_PER_SECOND}
            step={0.1}
            precision={2}
            min={1 / FRAMES_PER_SECOND}
            onChange={(seconds) => {
              const duration = secondsToFrames(seconds);
              patch({ duration, frames: rescaleFrames(node.frames, duration / node.duration) }, true);
            }}
            onCommit={(seconds) => {
              const duration = secondsToFrames(seconds);
              patch({ duration, frames: rescaleFrames(node.frames, duration / node.duration) });
            }}
          />
        </PropertyRow>
        <GroupRow label="Repeat" help="A looping flipbook starts again from its first image; one that does not stays on its last.">
          <Toggle label={node.loop ? 'Loops' : 'Plays once'} checked={node.loop} onChange={(loop) => patch({ loop })} />
        </GroupRow>
      </DetailsCategory>

      {doc.samplers[node.sampler] && (
        <DetailsCategory name="Sampling">
          <TextureSamplingFields index={node.sampler} doc={doc} onChange={onChangeDoc} />
        </DetailsCategory>
      )}
    </>
  );
}

/** Swaps which image shows in two slots, keeping the slots' times. */
function swapImages<T extends { frame: number; texture: string; palette: string }>(frames: readonly T[], a: number, b: number): T[] {
  return frames.map((entry, index) => {
    if (index === a) return { ...entry, texture: frames[b].texture, palette: frames[b].palette };
    if (index === b) return { ...entry, texture: frames[a].texture, palette: frames[a].palette };
    return { ...entry };
  });
}

// ---------------------------------------------------------------------------- animated colour

const COLOR_TARGETS = [
  ...[0, 1, 2, 3].map((slot) => ({ value: `konst:${slot}`, label: konstColorName(slot) })),
  ...[0, 1, 2].map((slot) => ({ value: `register:${slot}`, label: colorRegisterName(slot) })),
];

function AnimatedColorDetails({ node, onChangeNode }: DetailsOf<'animatedColor'>) {
  const patch = (fields: Partial<typeof node>, transient = false) => onChangeNode({ ...node, ...fields }, { transient });
  return (
    <>
      <DetailsCategory name="Colour">
        <PropertyRow label="Drives" help="Which of the material's colours changes over time. Every node reading that colour changes with it.">
          <Select
            label="Colour this animates"
            size="sm"
            value={`${node.target.kind}:${node.target.slot}`}
            options={COLOR_TARGETS}
            onChange={(value) => {
              const [kind, slot] = value.split(':');
              patch({ target: { kind: kind as 'konst' | 'register', slot: Number(slot) } });
            }}
          />
        </PropertyRow>
        <GroupRow label="Animates" help="Which part of the colour changes. The rest keeps the material's own value.">
          <Toggle label="Colour" variant="checkbox" checked={node.animateRgb} onChange={(animateRgb) => patch({ animateRgb })} />
          <Toggle label="Alpha" variant="checkbox" checked={node.animateAlpha} onChange={(animateAlpha) => patch({ animateAlpha })} />
        </GroupRow>
      </DetailsCategory>

      <DetailsCategory name="Gradient" badge={node.keys.length}>
        <GradientEditor
          keys={node.keys}
          duration={node.duration}
          showAlpha={node.animateAlpha}
          onChange={(keys, options) => patch({ keys }, options?.transient)}
        />
      </DetailsCategory>

      <TimingCategory
        duration={node.duration}
        loop={node.loop}
        onChange={(duration, loop, transient) => patch({ duration, loop, keys: rescaleFrames(node.keys, duration / node.duration) }, transient)}
      />
    </>
  );
}
