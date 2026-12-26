import { AlertTriangle } from 'lucide-react';
import type { CSSProperties, PointerEvent as ReactPointerEvent } from 'react';
import type { GraphDiagnostic, GraphInlineLiteral, GraphSocketType, GxMaterialDoc } from '../../lib/gxMaterial';
import { inlineLiteralRange } from '../../lib/gxMaterial/graphLiterals';
import { Tooltip } from '../components';
import type { VisualTextureInfo } from '../visual/visualArchive';
import {
  NODE_CATEGORY,
  NODE_SUMMARY,
  inlineValue,
  isSocketDimmed,
  nodeCaption,
  nodeSize,
  nodeSocketLabel,
  nodeSpec,
  nodeTitle,
  socketType,
  unusedNote,
  type EditorGraphNode,
  type EditorShaderGraph,
} from './graphModel';
import type { MaterialDocChange } from './MaterialInspector';
import { InlineValueChip } from './InlineValueEditor';
import { costLabel } from './graphStats';
import { socketTypeStyle } from './nodes/uiRegistry';
import { nodeViews } from './nodes/views';

export interface GraphNodeCardProps {
  graph: EditorShaderGraph;
  node: EditorGraphNode;
  doc: GxMaterialDoc | null;
  textures: VisualTextureInfo[];
  archivePath: string;
  archiveBytes: Uint8Array | null;
  selected: boolean;
  shake: boolean;
  diagnostics: GraphDiagnostic[];
  /** `node|socket|side` of every socket with a wire on it. */
  connected: ReadonlySet<string>;
  onPatch: (patch: Partial<EditorGraphNode>) => void;
  onSetInputValue: (socket: string, value: GraphInlineLiteral) => void;
  onChangeDoc: MaterialDocChange;
  /**
   * Re-reads the material's stages and rebuilds the graph. Offered on a "Special step" card,
   * because a graph saved before the editor learned a node still holds the read-only version.
   */
  onConvertRawStages?: () => void;
  /** True when a fresh read of this material's stages would draw every step as nodes. */
  rawStagesConvertible?: boolean;
  onPointerDownNode: (event: ReactPointerEvent<HTMLElement>, nodeId: string) => void;
  onPointerDownSocket: (event: ReactPointerEvent<HTMLElement>, nodeId: string, socket: string, side: 'input' | 'output') => void;
  /** The stages this node's work landed on (`CompiledShader.nodeStages`), for its cost chip. */
  cost?: readonly number[];
  /** A preview swatch of the node's output, as a data URL (the dock's Previews toggle). */
  swatch?: string;
  /** This node is what the viewport shows right now ("Preview this node"). */
  previewing?: boolean;
}

/**
 * One node in the shader graph, drawn the way Unreal draws a material node: a header strip
 * coloured by what kind of node it is, then one tight row per pin — inputs on the left, outputs on
 * the right — and an unwired input shows its value inline, so a literal never needs a node and a
 * wire of its own. Settings live in the Details panel (`GraphNodeDetails`); the card keeps only
 * what is worth reading at a glance: a texture's thumbnail, a colour's swatch, a value.
 *
 * What a particular node type draws comes from the node registry (`nodes/views.ts`): a `Shell`
 * replaces the whole card (a comment frame, a reroute dot), a `Card` is the body under the pins.
 *
 * The card is drawn at exactly `nodeSize`, which is what the wires and the layout assume.
 */
export function GraphNodeCard(props: GraphNodeCardProps) {
  const {
    graph,
    node,
    doc,
    textures,
    archivePath,
    archiveBytes,
    selected,
    shake,
    diagnostics,
    connected,
    onPatch,
    onSetInputValue,
    onChangeDoc,
    onConvertRawStages,
    rawStagesConvertible,
    onPointerDownNode,
    onPointerDownSocket,
    cost,
    swatch,
    previewing = false,
  } = props;
  const views = nodeViews(node.type);
  if (views?.Shell) {
    const Shell = views.Shell;
    return <Shell {...props} />;
  }

  const spec = nodeSpec(node.type);
  const size = nodeSize(node);
  const category = NODE_CATEGORY[node.type] ?? 'math';
  // An exposed node goes by its parameter name, Unreal-style, with what it is as the caption.
  const kind = nodeTitle(node, graph, doc);
  const title = node.parameter?.name || kind;
  const caption = node.parameter?.name ? kind : nodeCaption(node, doc);
  const error = diagnostics.find((entry) => entry.severity === 'error');
  const warning = diagnostics.find((entry) => entry.severity === 'warning');
  const rows = Math.max(spec.inputs.length, spec.outputs.length);
  const unused = node.unusedResult === true;
  const Body = views?.Card;

  const tooltip = (
    <span className="graphNodeTip">
      <strong>{title}{caption ? ` · ${caption}` : ''}</strong>
      <span>{NODE_SUMMARY[node.type] ?? ''}</span>
      {unused && <span>{unusedNote(node)}</span>}
    </span>
  );

  return (
    <div
      className={[
        'graphNode',
        `graphNode--${category}`,
        node.type === 'output' && 'graphNode--result',
        unused && 'unused',
        selected && 'selected',
        shake && 'shake',
        previewing && 'previewing',
        node.parameter && 'graphNode--parameter',
      ].filter(Boolean).join(' ')}
      style={{ left: node.x, top: node.y, width: size.width, height: size.height }}
      data-node={node.id}
      data-node-type={node.type}
      onPointerDown={(event) => onPointerDownNode(event, node.id)}
    >
      <header className="graphNodeHeader">
        <Tooltip label={tooltip} side="top" className="graphNodeTitleAnchor">
          <span className="graphNodeTitle">
            {title}
            {caption && <span className="graphNodeCaption"> · {caption}</span>}
          </span>
        </Tooltip>
        {cost && cost.length > 0 && (
          <span className="graphNodeCost" title={`Takes ${costLabel(cost)} of 16: step ${cost.map((stage) => stage + 1).join(', ')}.`}>
            {cost.length}
          </span>
        )}
        {swatch && <img className="graphNodeSwatch" src={swatch} alt="" title="What this node outputs" draggable={false} />}
        {(error || warning) && (
          <Tooltip label={(error ?? warning)!.message} side="top">
            <span className={error ? 'graphNodeBadge error' : 'graphNodeBadge warning'}>
              <AlertTriangle size={11} />
            </span>
          </Tooltip>
        )}
      </header>

      <div className="graphNodeRows">
        {Array.from({ length: rows }, (_, index) => {
          const input = spec.inputs[index];
          const output = spec.outputs[index];
          const outputType = output ? socketType(graph, node.id, output.name, 'output') : 'rgb';
          return (
            <div className="graphRow" key={index}>
              {input ? (
                <InputPin
                  node={node}
                  graph={graph}
                  doc={doc}
                  name={input.name}
                  label={nodeSocketLabel(node, input.name, doc)}
                  dimmed={isSocketDimmed(node, input.name, doc)}
                  type={socketType(graph, node.id, input.name, 'input')}
                  wired={connected.has(`${node.id}|${input.name}|input`)}
                  onPointerDownSocket={onPointerDownSocket}
                  onSetInputValue={onSetInputValue}
                />
              ) : <span />}
              {output && (
                <span
                  className={[
                    'graphSocket',
                    'graphSocket--out',
                    pinClass(outputType),
                    connected.has(`${node.id}|${output.name}|output`) && 'wired',
                    isSocketDimmed(node, output.name, doc) && 'dimmed',
                  ].filter(Boolean).join(' ')}
                  style={pinStyle(outputType)}
                  data-socket={`${node.id}|${output.name}|output`}
                  title={outputPinHint(graph, node, output.name, nodeSocketLabel(node, output.name, doc), outputType, doc)}
                  onPointerDown={(event) => onPointerDownSocket(event, node.id, output.name, 'output')}
                >
                  <span className="graphSocketLabel">{nodeSocketLabel(node, output.name, doc)}</span>
                  <i />
                </span>
              )}
            </div>
          );
        })}
      </div>

      {Body && (
        <Body
          node={node}
          graph={graph}
          doc={doc}
          textures={textures}
          archivePath={archivePath}
          archiveBytes={archiveBytes}
          onPatch={onPatch}
          onChangeDoc={onChangeDoc}
          onConvertRawStages={onConvertRawStages}
          rawStagesConvertible={rawStagesConvertible}
        />
      )}

      {node.label && <p className="graphNodeLabel">{node.label}</p>}
    </div>
  );
}

/** Pin colour per socket type: colour pins blue, alpha grey, coordinates green. */
function pinClass(type: GraphSocketType): string | false {
  return type === 'alpha' ? 'graphSocket--alpha' : type === 'uv' ? 'graphSocket--uv' : false;
}

/** The pin's colour from the socket-type table (`SOCKET_TYPE_STYLES`), as a custom property. */
function pinStyle(type: GraphSocketType): CSSProperties {
  return { '--pin': socketTypeStyle(type).colour } as CSSProperties;
}

/** "Colour — gives a colour. Feeds Multiply · A. Drag to wire it." */
function outputPinHint(graph: EditorShaderGraph, node: EditorGraphNode, socket: string, label: string, type: GraphSocketType, doc: GxMaterialDoc | null): string {
  const readers = graph.edges.filter((edge) => edge.from.node === node.id && edge.from.socket === socket);
  const names = readers.slice(0, 3).map((edge) => {
    const reader = graph.nodes.find((entry) => entry.id === edge.to.node);
    return reader ? `${nodeTitle(reader, graph, doc)} · ${nodeSocketLabel(reader, edge.to.socket, doc)}` : '';
  }).filter(Boolean);
  const feeds = names.length === 0 ? '' : ` Feeds ${names.join(', ')}${readers.length > names.length ? ` and ${readers.length - names.length} more` : ''}.`;
  return `${label} — gives ${socketTypeStyle(type).words}.${feeds} Drag to wire it.`;
}

/** "Mix — takes a colour. Wired from Texture 1 · Alpha." / "… Unwired: reads ½." */
function inputPinHint(graph: EditorShaderGraph, node: EditorGraphNode, socket: string, label: string, type: GraphSocketType, value: unknown, doc: GxMaterialDoc | null): string {
  const edge = graph.edges.find((entry) => entry.to.node === node.id && entry.to.socket === socket);
  const source = edge ? graph.nodes.find((entry) => entry.id === edge.from.node) : undefined;
  const takes = `${label} — takes ${socketTypeStyle(type).words}.`;
  if (edge && source) return `${takes} Wired from ${nodeTitle(source, graph, doc)} · ${nodeSocketLabel(source, edge.from.socket, doc)}.`;
  if (value !== null && value !== undefined) return `${takes} Unwired: reads ${describeLiteral(value)}. Wire something in, or set a value here.`;
  if (type === 'uv') return `${takes} Nothing wired: the mesh's own UVs.`;
  return `${takes} Wire something in.`;
}

function describeLiteral(value: unknown): string {
  if (typeof value === 'number') return value === 0.5 ? '½' : String(Math.round(value * 1000) / 1000);
  if (value && typeof value === 'object' && 'r' in value) {
    const color = value as { r: number; g: number; b: number };
    const hex = (channel: number) => Math.round(Math.max(0, Math.min(1, channel)) * 255).toString(16).padStart(2, '0');
    return `#${hex(color.r)}${hex(color.g)}${hex(color.b)}`;
  }
  return 'a value';
}

function InputPin({
  node,
  graph,
  doc,
  name,
  label,
  dimmed,
  type,
  wired,
  onPointerDownSocket,
  onSetInputValue,
}: {
  node: EditorGraphNode;
  graph: EditorShaderGraph;
  doc: GxMaterialDoc | null;
  name: string;
  label: string;
  dimmed: boolean;
  type: GraphSocketType;
  wired: boolean;
  onPointerDownSocket: GraphNodeCardProps['onPointerDownSocket'];
  onSetInputValue: GraphNodeCardProps['onSetInputValue'];
}) {
  const value = wired ? null : inlineValue(node, name);
  return (
    <span className="graphRowIn">
      <span
        className={['graphSocket', 'graphSocket--in', pinClass(type), wired && 'wired', dimmed && 'dimmed'].filter(Boolean).join(' ')}
        style={pinStyle(type)}
        data-socket={`${node.id}|${name}|input`}
        title={inputPinHint(graph, node, name, label, type, value, doc)}
        onPointerDown={(event) => onPointerDownSocket(event, node.id, name, 'input')}
      >
        <i />
        <span className="graphSocketLabel">{label}</span>
      </span>
      {value !== null && (
        <InlineValueChip
          label={label}
          value={value}
          allowColor={type === 'rgb'}
          {...inlineLiteralRange(node, name)}
          onChange={(next) => onSetInputValue(name, next)}
        />
      )}
    </span>
  );
}
