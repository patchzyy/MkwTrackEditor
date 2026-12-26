// The node registry, view half: the React components a node type draws with. Each area registers
// them in `<area>.views.tsx`; `views.ts` concatenates the arrays. All of it is optional — a node
// with no view entry is a title, its pins and its inline values, with settings only in the generic
// Details rows (inputs, "Store result in" when `stepResult`, the note).
//
// Type-only imports: the components live in the area files, and nothing here pulls them in.

import type { ComponentType, PointerEvent as ReactPointerEvent } from 'react';
import type { CompiledShader, GraphDiagnostic, GraphInlineLiteral, GraphNodeOf, GraphNodeType, GxMaterialDoc, ShaderGraph } from '../../../lib/gxMaterial/types';
import type { VisualTextureInfo } from '../../visual/visualArchive';
import type { GraphNodeChange } from '../AnimationNodeDetails';
import type { ImportLayer, MaterialDocChange, MaterialInspectorProps } from '../MaterialInspector';

/** What a card body (`Card`) gets: the node and the material, and a way to edit either. */
export interface NodeCardProps<T extends GraphNodeType = GraphNodeType> {
  node: GraphNodeOf<T>;
  graph: ShaderGraph;
  doc: GxMaterialDoc | null;
  textures: VisualTextureInfo[];
  archivePath: string;
  archiveBytes: Uint8Array | null;
  /** One graph edit: these fields replace the node's. */
  onPatch: (patch: Partial<GraphNodeOf<T>>) => void;
  /** One material edit (a Colour card's swatch edits the material's colour). */
  onChangeDoc: MaterialDocChange;
  /** Re-reads the material's steps into a fresh graph (offered on the raw-stage card). */
  onConvertRawStages?: () => void;
  rawStagesConvertible?: boolean;
}

/**
 * What a whole-node renderer (`Shell`) gets: everything a card body does, plus what the generic
 * card handles itself — selection, pins, diagnostics, dragging. Root element must carry
 * `data-node={node.id}` and call `onPointerDownNode`; a pin must carry
 * `data-socket={`${node.id}|${socket}|${side}`}` and call `onPointerDownSocket`.
 */
export interface NodeShellProps<T extends GraphNodeType = GraphNodeType> extends NodeCardProps<T> {
  selected: boolean;
  shake: boolean;
  diagnostics: GraphDiagnostic[];
  /** `node|socket|side` of every socket with a wire on it. */
  connected: ReadonlySet<string>;
  onSetInputValue: (socket: string, value: GraphInlineLiteral) => void;
  onPointerDownNode: (event: ReactPointerEvent<HTMLElement>, nodeId: string) => void;
  onPointerDownSocket: (event: ReactPointerEvent<HTMLElement>, nodeId: string, socket: string, side: 'input' | 'output') => void;
}

/** What the node's own settings (`Settings`, inside Details › Node) get. */
export interface NodeSettingsProps<T extends GraphNodeType = GraphNodeType> {
  node: GraphNodeOf<T>;
  graph: ShaderGraph;
  doc: GxMaterialDoc | null;
  /** One graph edit: these fields replace the node's. */
  patch: (fields: Partial<GraphNodeOf<T>>) => void;
  /** The whole replacement node; `transient` for the values during a drag (see `useNodeChange`). */
  onChangeNode: GraphNodeChange;
}

/**
 * What full Details categories (`Sections`, drawn above Details › Node) get: the material value a
 * node stands for (a texture's image and sampling, a colour's swatch), or an editor of its own (a
 * keyframe curve). `graph` and the graph callbacks are absent when the host has no graph.
 */
export interface NodeSectionsProps<T extends GraphNodeType = GraphNodeType> {
  node: GraphNodeOf<T>;
  graph: ShaderGraph | null;
  doc: GxMaterialDoc;
  compiled: CompiledShader | null;
  textures: VisualTextureInfo[];
  archivePath: string;
  archiveBytes: Uint8Array | null;
  onChangeDoc: MaterialDocChange;
  onImportTexture: ImportLayer;
  onReplaceTexture?: MaterialInspectorProps['onReplaceTexture'];
  onChangeNode?: GraphNodeChange;
  onChangeGraph?: (next: ShaderGraph) => void;
  onSelectNodes?: (nodeIds: string[]) => void;
}

export interface NodeViewDef<T extends GraphNodeType = GraphNodeType> {
  type: T;
  /** Draws the whole node instead of the generic card (a comment frame, a reroute dot). */
  Shell?: ComponentType<NodeShellProps<T>>;
  /** Drawn under the pin rows; its height is `NodeUiDef.bodyHeight`. Stop left presses on controls. */
  Card?: ComponentType<NodeCardProps<T>>;
  /** The node's own fields, at the top of Details › Node. */
  Settings?: ComponentType<NodeSettingsProps<T>>;
  /** Whole Details categories above Details › Node. */
  Sections?: ComponentType<NodeSectionsProps<T>>;
}

/** Erases the node type, so entries of different types fit in one array. */
export function defineNodeViews<T extends GraphNodeType>(def: NodeViewDef<T>): NodeViewDef {
  return def as unknown as NodeViewDef;
}
