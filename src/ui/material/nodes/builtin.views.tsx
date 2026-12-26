// The built-in node types, view half: card bodies, the comment frame, Details settings and the
// full Details categories. Moved here from `GraphNodeCard`, `GraphNodeDetails` and
// `MaterialInspector`, which now look each node up instead of switching on its type.

import { ArrowRight, RotateCw } from 'lucide-react';
import { useEffect, useState, type CSSProperties } from 'react';
import type { GraphNode, GxMaterialDoc, GxPatternKeyDoc, ShaderGraph } from '../../../lib/gxMaterial/types';
import { ColorField, Field, FieldGroup, SegmentedControl, Select, Toggle } from '../../components';
import { TexturePreview } from '../../visual/TexturePreview';
import type { VisualTextureInfo } from '../../visual/visualArchive';
import { AnimationNodeDetails } from '../AnimationNodeDetails';
import {
  FRAMES_PER_SECOND,
  UV_TRACKS,
  describeLoop,
  formatAmount,
  glyphPeriod,
  gradientCss,
  pannerAngle,
  pannerSpeedLabel,
  sampleTrack,
  sparklinePoints,
  texCoordSummary,
} from '../animationModel';
import {
  IND_TEX_BIAS_OPTIONS,
  IND_TEX_FORMAT_OPTIONS,
  IND_TEX_MATRIX_OPTIONS,
  IND_TEX_WRAP_OPTIONS,
  KONST_ALPHA_SEL_OPTIONS,
  KONST_COLOR_SEL_OPTIONS,
  RAS_CHANNEL_OPTIONS,
  STORED_SLOT_OPTIONS,
  TEV_OP_OPTIONS,
  caLabel,
  ccLabel,
  channelLabel,
  colorRegisterName,
  defaultKonstAlphaSel,
  defaultKonstColorSel,
  konstColorName,
  slotLabel,
  storedSlotName,
  tevOpLabel,
} from '../gxOptions';
import { inputSource } from '../graphModel';
import { colorToRgb255, registerToRgb255, rgb255ToColor, rgb255ToRegister, setColorRegister, setKonstColor } from '../materialDoc';
import { CoordinatesCategory } from '../sections/CoordinatesCategory';
import { TextureLayerDetails } from '../sections/LayersSection';
import { NodeMaterialField } from '../sections/NodeMaterialField';
import { InlineValueChip } from '../InlineValueEditor';
import { GRAPH_TAG_COLOURS } from './organisation';
import { stopLeftPress as stop } from './cardParts';
import { outputCardLine } from './lighting';
import { defineNodeViews, type NodeSectionsProps, type NodeShellProps, type NodeViewDef } from './viewTypes';

// ------------------------------------------------------------------------------ shared sections

/** The material value a Colour, Start colour or Vertex colour node stands for. */
function MaterialValueSections({ node, doc, onChangeDoc }: NodeSectionsProps) {
  return <NodeMaterialField node={node} doc={doc} onChange={onChangeDoc} />;
}

/** Coordinates and animation nodes: their motion in the author's units (`AnimationNodeDetails`). */
function AnimationSections({ node, graph, doc, compiled, textures, archivePath, archiveBytes, onChangeNode, onChangeDoc }: NodeSectionsProps) {
  if (!graph || !onChangeNode) return null;
  return (
    <AnimationNodeDetails
      node={node}
      graph={graph}
      doc={doc}
      compiled={compiled}
      textures={textures}
      archivePath={archivePath}
      archiveBytes={archiveBytes}
      onChangeNode={onChangeNode}
      onChangeDoc={onChangeDoc}
    />
  );
}

/** Texture and flipbook nodes pick a slot, and a UV set while nothing is wired into UV. */
function TextureSlotSettings({ node, graph, doc, patch }: { node: Extract<GraphNode, { type: 'texture' | 'flipbook' }>; graph: ShaderGraph; doc: GxMaterialDoc | null; patch: (fields: Partial<GraphNode>) => void }) {
  return (
    <FieldGroup>
      <Field label="Texture slot">
        <Select
          label="Texture slot"
          size="sm"
          value={String(node.sampler)}
          options={Array.from({ length: Math.max(doc?.samplers.length ?? 0, node.sampler + 1) }, (_, index) => ({
            value: String(index),
            label: `Texture ${index + 1} — ${doc?.samplers[index]?.texture || 'none'}`,
          }))}
          onChange={(value) => patch({ sampler: Number(value) } as Partial<GraphNode>)}
        />
      </Field>
      {/* Only the fallback: a coordinate chain wired into UV decides where the texture sits. */}
      {!inputSource(graph, node.id, 'uv') && (
        <Field label="UV set" help="The mesh's coordinates this reads while nothing is wired into its UV input.">
          <Select
            label="UV set"
            size="sm"
            value={String(node.texCoord)}
            options={Array.from({ length: Math.max(8, node.texCoord + 1) }, (_, index) => ({ value: String(index), label: `UV set ${index + 1}` }))}
            onChange={(value) => patch({ texCoord: Number(value) } as Partial<GraphNode>)}
          />
        </Field>
      )}
    </FieldGroup>
  );
}

// ------------------------------------------------------------------------------ the comment frame

/**
 * An Unreal comment box: a coloured title bar holding the comment, over a tinted frame. Dragging
 * the title bar moves the box and every node inside it (the editor's `dragSet`); the frame itself
 * lets clicks through, so the nodes in it stay as easy to reach as anywhere else.
 */
function CommentShell({ node, selected, onPatch, onPointerDownNode }: NodeShellProps<'comment'>) {
  const tint = GRAPH_TAG_COLOURS[node.color ?? 0]?.css ?? GRAPH_TAG_COLOURS[0].css;
  return (
    <div
      className={selected ? 'graphNode graphComment selected' : 'graphNode graphComment'}
      style={{ left: node.x, top: node.y, width: node.width, height: node.height, '--comment-tint': tint } as CSSProperties}
      data-node={node.id}
      data-node-type="comment"
    >
      <div className="graphCommentTitle" onPointerDown={(event) => onPointerDownNode(event, node.id)}>
        <textarea
          className="graphCommentText"
          value={node.text}
          aria-label="Comment"
          rows={1}
          onPointerDown={(event) => {
            // A press on the text edits it; a drag that starts there still moves the box.
            if (event.button === 0 && document.activeElement === event.currentTarget) event.stopPropagation();
          }}
          onDoubleClick={(event) => event.currentTarget.focus()}
          onChange={(event) => onPatch({ text: event.currentTarget.value })}
        />
      </div>
      <span
        className="graphCommentResize"
        aria-hidden="true"
        onPointerDown={(event) => {
          event.stopPropagation();
          event.preventDefault();
          const startX = event.clientX;
          const startY = event.clientY;
          const startWidth = node.width;
          const startHeight = node.height;
          const move = (moveEvent: PointerEvent) => {
            onPatch({
              width: Math.max(120, startWidth + (moveEvent.clientX - startX)),
              height: Math.max(80, startHeight + (moveEvent.clientY - startY)),
            });
          };
          const up = () => {
            window.removeEventListener('pointermove', move);
            window.removeEventListener('pointerup', up);
          };
          window.addEventListener('pointermove', move);
          window.addEventListener('pointerup', up);
        }}
      />
    </div>
  );
}

const TAG_COLOUR_OPTIONS = GRAPH_TAG_COLOURS.map((entry, index) => ({ value: String(index), label: entry.name }));

// ------------------------------------------------------------------------------ the registry

export const BUILTIN_NODE_VIEWS: readonly NodeViewDef[] = [
  defineNodeViews({
    type: 'output',
    Card: ({ node, doc }) => (
      <div className="graphNodeBody">
        <span className="graphNodeMeta">{outputCardLine(node, doc)}</span>
      </div>
    ),
  }),
  defineNodeViews({
    type: 'texture',
    Card: ({ node, doc, textures, archivePath, archiveBytes }) => (
      <div className="graphNodeBody graphNodeBody--texture">
        <TexturePreview
          archivePath={archivePath}
          archiveBytes={archiveBytes}
          texture={textures.find((texture) => texture.name === doc?.samplers[node.sampler]?.texture) ?? null}
          revision={0}
        />
        <span className="graphNodeMeta">UV set {node.texCoord + 1}</span>
      </div>
    ),
    Settings: ({ node, graph, doc, patch }) => <TextureSlotSettings node={node} graph={graph} doc={doc} patch={patch as (fields: Partial<GraphNode>) => void} />,
    // That one texture in full: preview, image, sampling, and where it sits.
    Sections: ({ node, graph, doc, textures, archivePath, archiveBytes, onChangeDoc, onImportTexture, onReplaceTexture, onChangeGraph, onSelectNodes }) =>
      doc.samplers[node.sampler] ? (
        <TextureLayerDetails
          key={node.sampler}
          index={node.sampler}
          doc={doc}
          textures={textures}
          archivePath={archivePath}
          archiveBytes={archiveBytes}
          onChange={onChangeDoc}
          onImportTexture={onImportTexture}
          onReplaceTexture={onReplaceTexture}
          coordinates={graph ? <CoordinatesCategory node={node} graph={graph} doc={doc} onChangeGraph={onChangeGraph} onSelectNodes={onSelectNodes} /> : null}
        />
      ) : null,
  }),
  defineNodeViews({
    type: 'flipbook',
    Card: ({ node, textures, archivePath, archiveBytes }) => (
      <div className="graphNodeBody graphNodeBody--texture">
        <FlipbookThumb frames={node.frames} duration={node.duration} loop={node.loop} textures={textures} archivePath={archivePath} archiveBytes={archiveBytes} />
        <span className="graphNodeMeta">{describeLoop(node.duration, node.loop)}</span>
      </div>
    ),
    Settings: ({ node, graph, doc, patch }) => <TextureSlotSettings node={node} graph={graph} doc={doc} patch={patch as (fields: Partial<GraphNode>) => void} />,
    Sections: (props) => (props.doc.samplers[props.node.sampler] ? <AnimationSections {...(props as NodeSectionsProps)} /> : null),
  }),
  defineNodeViews({
    type: 'vertexColor',
    Settings: ({ node, patch }) => (
      <FieldGroup>
        <Field label="Source">
          <Select label="Source" size="sm" value={String(node.channel)} options={RAS_CHANNEL_OPTIONS} onChange={(value) => patch({ channel: Number(value) })} />
        </Field>
      </FieldGroup>
    ),
    Sections: (props) => <MaterialValueSections {...(props as NodeSectionsProps)} />,
  }),
  defineNodeViews({
    type: 'constant',
    Card: ({ node, doc, onChangeDoc }) =>
      doc?.konstColors[node.slot] ? (
        <div className="graphNodeBody" onPointerDown={stop}>
          <ColorField
            label={konstColorName(node.slot)}
            value={colorToRgb255(doc.konstColors[node.slot])}
            onChange={(rgb) => onChangeDoc(setKonstColor(doc, node.slot, rgb255ToColor(rgb, doc.konstColors[node.slot].a)), { status: `${konstColorName(node.slot)} changed.` })}
          />
        </div>
      ) : null,
    Settings: ({ node, patch }) => (
      <FieldGroup>
        <Field label="Colour slot">
          <Select
            label="Colour slot"
            size="sm"
            value={String(node.slot)}
            options={[0, 1, 2, 3].map((slot) => ({ value: String(slot), label: konstColorName(slot) }))}
            // Changing the slot resets any explicit selection, so the two cannot disagree.
            onChange={(value) => patch({ slot: Number(value), colorSel: undefined, alphaSel: undefined })}
          />
        </Field>
        <Field label="Colour read" help="Which part of the colour the step reads: all of it, one channel, or one of the hardware's fixed fractions.">
          <Select
            label="Colour read"
            size="sm"
            value={String(node.colorSel ?? defaultKonstColorSel(node.slot))}
            options={KONST_COLOR_SEL_OPTIONS}
            onChange={(value) => patch({ colorSel: Number(value) })}
          />
        </Field>
        <Field label="Alpha read">
          <Select
            label="Alpha read"
            size="sm"
            value={String(node.alphaSel ?? defaultKonstAlphaSel(node.slot))}
            options={KONST_ALPHA_SEL_OPTIONS}
            onChange={(value) => patch({ alphaSel: Number(value) })}
          />
        </Field>
      </FieldGroup>
    ),
    Sections: (props) => <MaterialValueSections {...(props as NodeSectionsProps)} />,
  }),
  defineNodeViews({
    type: 'register',
    Card: ({ node, doc, onChangeDoc }) =>
      doc?.colorRegisters[node.slot] ? (
        <div className="graphNodeBody" onPointerDown={stop}>
          <ColorField
            label={colorRegisterName(node.slot)}
            value={registerToRgb255(doc.colorRegisters[node.slot])}
            onChange={(rgb) => onChangeDoc(setColorRegister(doc, node.slot, rgb255ToRegister(rgb, doc.colorRegisters[node.slot].a)), { status: `${colorRegisterName(node.slot)} changed.` })}
          />
        </div>
      ) : null,
    Settings: ({ node, patch }) => (
      <FieldGroup>
        <Field label="Slot">
          <Select
            label="Slot"
            size="sm"
            value={String(node.slot)}
            options={[0, 1, 2].map((slot) => ({ value: String(slot), label: colorRegisterName(slot) }))}
            onChange={(value) => patch({ slot: Number(value) })}
          />
        </Field>
      </FieldGroup>
    ),
    Sections: (props) => <MaterialValueSections {...(props as NodeSectionsProps)} />,
  }),
  defineNodeViews({
    type: 'storedValue',
    Settings: ({ node, patch }) => (
      <FieldGroup>
        <Field label="Reads">
          <Select
            label="Reads"
            size="sm"
            value={String(node.slot)}
            options={STORED_SLOT_OPTIONS}
            onChange={(value) => patch({ slot: value === 'prev' ? 'prev' : (Number(value) as 0 | 1 | 2) })}
          />
        </Field>
      </FieldGroup>
    ),
  }),
  defineNodeViews({
    type: 'value',
    Card: ({ node, onPatch }) => (
      <div className="graphNodeBody" onPointerDown={stop}>
        {/* Any number now, not only 0 / ½ / 1 (a non-free one costs a colour lane: Area 1's chip says so). */}
        <InlineValueChip label="Value" value={node.value} onChange={(value) => { if (typeof value === 'number') onPatch({ value }); }} />
      </div>
    ),
    Settings: ({ node, patch }) => (
      <FieldGroup>
        <Field label="Value" asGroup>
          <InlineValueChip label="Value" value={node.value} onChange={(value) => { if (typeof value === 'number') patch({ value }); }} />
        </Field>
      </FieldGroup>
    ),
  }),
  defineNodeViews({
    type: 'scale',
    Settings: ({ node, patch }) => (
      <FieldGroup>
        <Field label="Multiply by" asGroup>
          <SegmentedControl
            label="Multiply by"
            size="sm"
            value={String(node.scale)}
            options={[0.5, 1, 2, 4].map((value) => ({ value: String(value), label: `×${value === 0.5 ? '½' : value}` }))}
            onChange={(value) => patch({ scale: Number(value) as 0.5 | 1 | 2 | 4 })}
          />
        </Field>
        <Field label="Then add" asGroup>
          <SegmentedControl
            label="Then add"
            size="sm"
            value={String(node.bias)}
            options={[-0.5, 0, 0.5].map((value) => ({ value: String(value), label: value === 0 ? '0' : value > 0 ? '+½' : '−½' }))}
            onChange={(value) => patch({ bias: Number(value) as -0.5 | 0 | 0.5 })}
          />
        </Field>
        <Field label="Clamp" asGroup>
          <Toggle label="Keep the result between 0 and 1" variant="checkbox" checked={node.clamp} onChange={(clamp) => patch({ clamp })} />
        </Field>
      </FieldGroup>
    ),
  }),
  defineNodeViews({
    type: 'compare',
    Settings: ({ node, patch }) => (
      <FieldGroup>
        <Field label="Comparison" help="If A compares to B this way, the result is “If true”, otherwise 0 — plus “Plus” either way.">
          <Select
            label="Comparison"
            size="sm"
            value={String(node.op)}
            options={TEV_OP_OPTIONS.filter((option) => option.numeric >= 8)}
            onChange={(value) => patch({ op: Number(value) })}
          />
        </Field>
      </FieldGroup>
    ),
  }),
  defineNodeViews({
    type: 'indirectWarp',
    Settings: ({ node, patch }) => (
      <FieldGroup>
        <Field label="Warp stage">
          <Select
            label="Warp stage"
            size="sm"
            value={String(node.indStage)}
            options={[0, 1, 2, 3].map((slot) => ({ value: String(slot), label: `Stage ${slot + 1}` }))}
            onChange={(value) => patch({ indStage: Number(value) })}
          />
        </Field>
        <Field label="Matrix">
          <Select label="Matrix" size="sm" value={String(node.matrix)} options={IND_TEX_MATRIX_OPTIONS} onChange={(value) => patch({ matrix: Number(value) })} />
        </Field>
        <Field label="Format">
          <Select label="Format" size="sm" value={String(node.format)} options={IND_TEX_FORMAT_OPTIONS} onChange={(value) => patch({ format: Number(value) })} />
        </Field>
        <Field label="Bias">
          <Select label="Bias" size="sm" value={String(node.bias)} options={IND_TEX_BIAS_OPTIONS} onChange={(value) => patch({ bias: Number(value) })} />
        </Field>
        <Field label="Wrap across">
          <Select label="Wrap across" size="sm" value={String(node.wrapS)} options={IND_TEX_WRAP_OPTIONS} onChange={(value) => patch({ wrapS: Number(value) })} />
        </Field>
        <Field label="Wrap down">
          <Select label="Wrap down" size="sm" value={String(node.wrapT)} options={IND_TEX_WRAP_OPTIONS} onChange={(value) => patch({ wrapT: Number(value) })} />
        </Field>
        <Field label="Accumulate" asGroup>
          <Toggle label="Add the previous warp" variant="checkbox" checked={node.addPrevious} onChange={(addPrevious) => patch({ addPrevious })} />
        </Field>
      </FieldGroup>
    ),
  }),
  defineNodeViews({
    type: 'rawStage',
    // Read-only on purpose: a stage the graph cannot express, kept exactly as the file had it.
    // Never a dead end: the card says in one sentence what it is that cannot be drawn, and offers
    // to redraw the whole graph. Every field of it is in the Details panel.
    Card: ({ node, onConvertRawStages, rawStagesConvertible }) => (
      <div className="graphNodeBody graphNodeBody--raw" onPointerDown={stop}>
        <p className="graphRawStageNote">
          {node.reason ?? 'This step does something the node editor cannot draw.'}
          {' '}Kept exactly as the file had it; the <strong>Stages</strong> tab shows every field.
        </p>
        {onConvertRawStages && (
          <button
            type="button"
            className="graphRawStageConvert"
            onClick={onConvertRawStages}
            title={rawStagesConvertible
              ? 'This editor can draw this step now. Rebuild the graph from the material\'s steps.'
              : 'Rebuild the graph from the material\'s steps.'}
          >
            {rawStagesConvertible ? 'Convert to nodes' : 'Rebuild from steps'}
          </button>
        )}
      </div>
    ),
    Settings: ({ node }) => {
      const stage = node.stage;
      return (
        <>
          <p className="graphDetailsNote">
            {node.reason ?? 'This step does something the node editor cannot draw.'} It is kept exactly as the file had it
            and written back untouched.
          </p>
          <dl className="graphDetailsStage">
            <dt>Texture</dt>
            <dd>{`${slotLabel(stage.texMap)} · ${channelLabel(stage.channelId)}`}</dd>
            <dt>Colour</dt>
            <dd>{`${ccLabel(stage.colorInA)}, ${ccLabel(stage.colorInB)}, ${ccLabel(stage.colorInC)}, ${ccLabel(stage.colorInD)}`}</dd>
            <dt>Alpha</dt>
            <dd>{`${caLabel(stage.alphaInA)}, ${caLabel(stage.alphaInB)}, ${caLabel(stage.alphaInC)}, ${caLabel(stage.alphaInD)}`}</dd>
            <dt>Operation</dt>
            <dd>{`${tevOpLabel(stage.colorOp)} → ${storedSlotName(stage.colorRegId === 0 ? 'prev' : ((stage.colorRegId - 1) as 0 | 1 | 2))}`}</dd>
          </dl>
        </>
      );
    },
  }),
  defineNodeViews({
    type: 'comment',
    Shell: CommentShell,
    Settings: ({ node, patch }) => (
      <FieldGroup>
        <Field label="Text">
          <textarea
            className="materialTextInput graphDetailsText"
            value={node.text}
            rows={4}
            onChange={(event) => patch({ text: event.currentTarget.value })}
          />
        </Field>
        <Field label="Colour">
          <Select label="Colour" size="sm" value={String(node.color ?? 0)} options={TAG_COLOUR_OPTIONS} onChange={(value) => patch({ color: Number(value) })} />
        </Field>
      </FieldGroup>
    ),
  }),
  defineNodeViews({
    type: 'texCoord',
    Card: ({ node }) => (
      <div className="graphNodeBody">
        <span className="graphNodeMeta" title={texCoordSummary(node)}>{texCoordSummary(node)}</span>
      </div>
    ),
    Sections: (props) => <AnimationSections {...(props as NodeSectionsProps)} />,
  }),
  defineNodeViews({
    type: 'panner',
    Card: ({ node }) => (
      <div className="graphNodeBody graphNodeBody--motion">
        <PannerGlyph speedU={node.speedU} speedV={node.speedV} />
        <span className="graphNodeMeta">{pannerSpeedLabel(node.speedU, node.speedV)}</span>
      </div>
    ),
    Sections: (props) => <AnimationSections {...(props as NodeSectionsProps)} />,
  }),
  defineNodeViews({
    type: 'rotator',
    Card: ({ node }) => (
      <div className="graphNodeBody graphNodeBody--motion">
        <span
          className={node.speed === 0 ? 'graphMotionGlyph' : 'graphMotionGlyph graphRotatorGlyph'}
          style={{ '--glyph-period': `${glyphPeriod(node.speed, 360)}s`, animationDirection: node.speed < 0 ? 'reverse' : undefined } as CSSProperties}
          aria-hidden="true"
        >
          <RotateCw size={12} />
        </span>
        <span className="graphNodeMeta">{node.speed === 0 ? 'still' : `${formatAmount(node.speed, 1)}°/s`}</span>
      </div>
    ),
    Sections: (props) => <AnimationSections {...(props as NodeSectionsProps)} />,
  }),
  defineNodeViews({
    type: 'uvAnimation',
    Card: ({ node }) => (
      <div className="graphNodeBody graphNodeBody--motion" title={describeLoop(node.duration, node.loop)}>
        <UvSparkline node={node} />
        <span className="graphNodeMeta">{node.loop ? 'loops' : 'once'}</span>
      </div>
    ),
    Sections: (props) => <AnimationSections {...(props as NodeSectionsProps)} />,
  }),
  defineNodeViews({
    type: 'animatedColor',
    Card: ({ node }) => (
      <div className="graphNodeBody graphNodeBody--motion" title={describeLoop(node.duration, node.loop)}>
        <span className="graphGradientStrip" style={{ background: gradientCss(node.keys, node.duration) }} aria-hidden="true" />
        <span className="graphNodeMeta">{node.loop ? 'loops' : 'once'}</span>
      </div>
    ),
    Sections: (props) => <AnimationSections {...(props as NodeSectionsProps)} />,
  }),
];

// ------------------------------------------------------------------------------ card glyphs

/**
 * A small arrow sliding the way the panner scrolls, faster for a faster scroll. Purely a glyph:
 * it moves on its own clock and says nothing the label beside it does not.
 */
function PannerGlyph({ speedU, speedV }: { speedU: number; speedV: number }) {
  const speed = Math.hypot(speedU, speedV);
  return (
    <span className="graphMotionGlyph graphPannerGlyph" style={{ transform: `rotate(${pannerAngle(speedU, speedV)}deg)` }} aria-hidden="true">
      <span
        className={speed === 0 ? 'graphPannerArrow' : 'graphPannerArrow moving'}
        style={{ '--glyph-period': `${glyphPeriod(speed, 0.5)}s` } as CSSProperties}
      >
        <ArrowRight size={12} />
      </span>
    </span>
  );
}

/** The first track the node drives, drawn as a tiny line over the whole clip. */
function UvSparkline({ node }: { node: Extract<GraphNode, { type: 'uvAnimation' }> }) {
  const track = UV_TRACKS.map((entry) => node.tracks[entry.key]).find((entry) => entry !== undefined);
  return (
    <svg className="graphSparkline" width="64" height="16" viewBox="-1 -1 66 18" aria-hidden="true">
      <polyline points={sparklinePoints(sampleTrack(track, node.duration, 32), 64, 16)} />
    </svg>
  );
}

/**
 * Pages through a flipbook's images on the card at the speed the game will, so the card shows
 * what the node does rather than describing it.
 */
function FlipbookThumb({
  frames,
  duration,
  loop,
  textures,
  archivePath,
  archiveBytes,
}: {
  frames: GxPatternKeyDoc[];
  duration: number;
  loop: boolean;
  textures: VisualTextureInfo[];
  archivePath: string;
  archiveBytes: Uint8Array | null;
}) {
  const [page, setPage] = useState(0);
  const timing = frames.map((entry) => entry.frame).join(',');
  useEffect(() => {
    setPage(0);
    if (frames.length < 2 || duration <= 0) return;
    let index = 0;
    let timer = 0;
    const schedule = () => {
      const next = index + 1;
      const end = next < frames.length ? frames[next].frame : duration;
      const wait = Math.max(16, ((end - frames[index].frame) * 1000) / FRAMES_PER_SECOND);
      timer = window.setTimeout(() => {
        if (next < frames.length) index = next;
        else if (loop) index = 0;
        else return;
        setPage(index);
        schedule();
      }, wait);
    };
    schedule();
    return () => window.clearTimeout(timer);
    // `timing` stands for the frame numbers; the pages themselves are read on each tick.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [timing, duration, loop, frames.length]);
  const name = frames[Math.min(page, frames.length - 1)]?.texture;
  return (
    <TexturePreview
      archivePath={archivePath}
      archiveBytes={archiveBytes}
      texture={textures.find((texture) => texture.name === name) ?? null}
      revision={0}
    />
  );
}
