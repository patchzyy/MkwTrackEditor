import { AlertTriangle, ArrowLeft, ChevronRight, Copy, Palette, Plus, RotateCcw, Waypoints } from 'lucide-react';
import { useMemo } from 'react';
import type { CompiledShader, GxMaterialAnimDoc, GxMaterialDoc, GxMaterialRef, GxMaterialSummary, GxTextureSummary, MaterialIssue } from '../../lib/gxMaterial';
import type { VisualTextureInfo } from '../visual/visualArchive';
import { Button } from '../components';
import { InspectorHeader } from '../inspector/InspectorHeader';
import { materialLabel } from '../assetLabels';
import { DetailsCategory, DetailsEmpty, DetailsSheet } from '../inspector/PropertySheet';
import { TexturePreview } from '../visual/TexturePreview';
import type { GraphNodeChange } from './AnimationNodeDetails';
import { GraphNodeDetails } from './GraphNodeDetails';
import { NODE_SUMMARY, nodeCaption, nodeTitle, type EditorGraphNode, type EditorShaderGraph } from './graphModel';
import type { MaterialEdit } from './looks';
import type { InstanceControls } from './instances';
import { MaterialPreview, MaterialSwatch } from './MaterialPreview';
import { addLayer, MAX_SAMPLERS, patchSampler } from './materialDoc';
import { nodeViews } from './nodes/views';
import { AppearanceCategory, BlockedLine, InstanceRows, LookCategory, MaterialAdvancedCategory, materialFacts, TexturesCategory } from './SimpleMaterialSections';
import { useArchiveTextures } from './useArchiveTextures';
import { useSimpleMaterial } from './useSimpleMaterial';
import './details.css';

export type MaterialDocChange = (next: GxMaterialDoc, options?: { transient?: boolean; status?: string }) => void;

export type ImportLayer = (texture: ImportedTexture, index: number) => boolean;

export interface ImportedTexture {
  name: string;
  format: number;
  width: number;
  height: number;
  mipCount: number;
  data: Uint8Array;
}

export interface MaterialInspectorProps {
  instance?: InstanceControls;
  onFrameGeometry?: () => void;
  materialRef: GxMaterialRef | null;
  displayName?: string;
  onSurface?: boolean;
  doc: GxMaterialDoc | null;
  /**
   * What is wrong with `doc` right now (`collectMaterialIssues`). Retail materials really do ship
   * with defects, so these are listed under Advanced, not blocked.
   */
  issues: readonly MaterialIssue[];
  summary: GxMaterialSummary | null;
  textures: readonly GxTextureSummary[];
  archivePath: string;
  archiveBytes: Uint8Array | null;
  meshCount: number;
  onChange: MaterialDocChange;
  onImportTexture?: (texture: ImportedTexture) => boolean;
  hasTrack: boolean;
  /** The shader graph on screen. Without one the material's steps are read back into a graph here. */
  graph?: EditorShaderGraph | null;
  /** The material's animations, so a look can tell a moving material and write its motion. */
  animations?: GxMaterialAnimDoc | null;
  /** What is selected in the graph; one node shows that node's details. */
  selectedNodeIds?: readonly string[];
  /** Selects these nodes in the graph (and frames them). An empty list goes back to the material. */
  onSelectNodes?: (nodeIds: string[]) => void;
  /** Replaces one node in the graph, as one undoable graph edit (a drag sends transient versions first). */
  onChangeNode?: GraphNodeChange;
  /** Replaces the whole graph, as one undoable edit. */
  onChangeGraph?: (next: EditorShaderGraph) => void;
  /** The latest compile, for what the compiler chose and its messages. */
  compiled?: CompiledShader | null;
  /**
   * Writes a compound edit (a look, a tint splice, an added scroll) as one undo step: new textures
   * into the archive, then the graph, then the material and its animations. Without it the edit
   * is written through `onImportTexture`, `onChangeGraph` and `onChange`, which may record several.
   */
  onEdit?: (edit: MaterialEdit) => boolean | void;
  /** Opens the shader graph on this material. */
  onEditShaderGraph?: () => void;
  /** Writes an image over a texture in place (same size, format and mips). */
  onReplaceTexture?: (textureName: string, file: File) => Promise<boolean> | boolean;
  /** Saves a texture as a PNG. */
  onSaveTexture?: (textureName: string) => void;
  /** Bumped when texture pixels change, so the thumbnails redraw. */
  textureRevision?: number;
  /** "Reset to original" in the header menu: the material as it was when the file was opened. */
  onResetMaterial?: () => void;
  /** "Copy look to other materials" in the header menu. */
  onCopyLook?: () => void;
}

/**
 * The Details panel for a material, simple first: a header saying what it is, the Look gallery,
 * one card per texture, Appearance (tint, blend, two-sided, lit and the look's own controls), and
 * one collapsed Advanced category with every hardware-level section. With the shader graph open, a
 * selected node shows that node's details instead, with a way back to the material.
 *
 * Every control writes a whole new `GxMaterialDoc` (or one `MaterialEdit`); nothing here knows
 * what a byte is.
 */
export function MaterialInspector(props: MaterialInspectorProps) {
  const {
    materialRef,
    doc,
    textures,
    archivePath,
    archiveBytes,
    onChange,
    onImportTexture,
    hasTrack,
    graph = null,
    selectedNodeIds = [],
    onSelectNodes,
    onChangeNode,
    onChangeGraph,
    compiled = null,
  } = props;
  const textureInfos = useArchiveTextures(archiveBytes, textures);

  if (!hasTrack || !materialRef || !doc) {
    return <DetailsEmpty icon={<Palette size={14} />}>{hasTrack ? 'No material selected' : 'No file open'}</DetailsEmpty>;
  }

  const importLayer: ImportLayer = (texture, index) => {
    const next = patchSampler(doc, index, { texture: texture.name });
    const status = `Layer ${index + 1} is now ${texture.name}.`;
    if (props.onEdit) return props.onEdit({ doc: next, newTextures: [texture], status }) !== false;
    if (!onImportTexture?.(texture)) return false;
    onChange(next, { status });
    return true;
  };
  const selectedNodes = graph ? graph.nodes.filter((node) => selectedNodeIds.includes(node.id)) : [];
  const single = selectedNodes.length === 1 ? selectedNodes[0] : null;
  // The output node *is* the material, so selecting it shows the material, as in Unreal.
  const focusNode = single && single.type !== 'output' ? single : null;
  const backToMaterial = onSelectNodes ? () => onSelectNodes([]) : undefined;
  const displayName = props.displayName ?? materialLabel(doc.name, doc.samplers.map((sampler) => sampler.texture), props.summary?.index ?? 0);

  if (focusNode) {
    return (
      <DetailsSheet className="materialInspector" header={<BackBar name={displayName} onBack={backToMaterial} />}>
        <NodeDetails
          node={focusNode}
          graph={graph}
          doc={doc}
          textureInfos={textureInfos}
          archivePath={archivePath}
          archiveBytes={archiveBytes}
          onChange={onChange}
          onImportTexture={importLayer}
          onReplaceTexture={props.onReplaceTexture}
          onChangeNode={onChangeNode}
          onChangeGraph={onChangeGraph}
          onSelectNodes={onSelectNodes}
          compiled={compiled}
        />
      </DetailsSheet>
    );
  }
  if (selectedNodes.length > 1) {
    return (
      <DetailsSheet className="materialInspector" header={<BackBar name={displayName} onBack={backToMaterial} />}>
        <MultiSelection nodes={selectedNodes} doc={doc} onSelectNodes={onSelectNodes} />
      </DetailsSheet>
    );
  }
  return <MaterialOverview {...props} displayName={displayName} importLayer={importLayer} doc={doc} materialRef={materialRef} textureInfos={textureInfos} />;
}

/** "← body": back from a node to the material it belongs to. */
function BackBar({ name, onBack }: { name: string; onBack?: () => void }) {
  return (
    <div className="materialBackBar">
      <Button size="sm" variant="ghost" icon={<ArrowLeft size={13} />} disabled={!onBack} onClick={onBack} tooltip="Back to the material">
        {name}
      </Button>
    </div>
  );
}

function MaterialOverview({
  instance,
  onFrameGeometry,
  importLayer,
  displayName,
  onSurface = false,
  doc,
  issues,
  summary,
  textureInfos,
  archivePath,
  archiveBytes,
  meshCount,
  onChange,
  onImportTexture,
  graph = null,
  animations = null,
  onChangeGraph,
  onEdit,
  onEditShaderGraph,
  onReplaceTexture,
  onSaveTexture,
  textureRevision = 0,
  onResetMaterial,
  onCopyLook,
}: MaterialInspectorProps & { importLayer: ImportLayer; materialRef: GxMaterialRef; doc: GxMaterialDoc; textureInfos: VisualTextureInfo[] }) {
  const textureNames = useMemo(() => textureInfos.map((texture) => texture.name), [textureInfos]);
  const material = useSimpleMaterial({
    doc,
    graph,
    animations,
    archivePath,
    archiveBytes,
    textureNames,
    onEdit,
    onChange,
    onChangeGraph,
    onImportTexture,
  });
  const main = textureInfos.find((entry) => entry.name === doc.samplers[0]?.texture) ?? null;
  const preview = material.library && material.ctx ? { library: material.library, ctx: material.ctx, textures: textureInfos, bytes: archiveBytes } : null;
  const link = instance?.link;
  const menu = [
    ...(onResetMaterial && !link ? [{ id: 'reset', label: 'Reset to original', icon: <RotateCcw size={14} />, onSelect: onResetMaterial }] : []),
    ...(onCopyLook ? [{ id: 'copy', label: 'Copy look to other materials', icon: <Copy size={14} />, onSelect: onCopyLook }] : []),
  ];
  return (
    <DetailsSheet
      className="materialInspector"
      header={
        <InspectorHeader
          title={onSurface ? displayName ?? doc.name : doc.name}
          displayName={displayName}
          onRename={onSurface ? undefined : (name) => onChange({ ...doc, name }, { status: `Renamed the material to ${name}.` })}
          typeName={link ? 'Material instance' : materialFacts(doc, material.ctx?.graph ?? null)}
          badge={meshCount > 1 ? `${meshCount} meshes` : undefined}
          description={material.current ? `${material.current.title} look. ${material.current.description}` : undefined}
          media={main ? <TexturePreview archivePath={archivePath} archiveBytes={archiveBytes} texture={main} revision={textureRevision} /> : <Palette size={18} aria-hidden="true" />}
          sections={[{ id: 'material', items: menu }]}
        />
      }
    >
      {preview && !onSurface && <MaterialPreview {...preview} onFrameGeometry={onFrameGeometry} />}
      {link ? (
        <DetailsCategory name="Instance parameters" badge={String(Object.keys(link.overrides).length) + ' overrides'}>
          <InstanceRows {...instance} link={link} doc={doc} textureNames={textureNames} />
        </DetailsCategory>
      ) : (
        <>
          {instance && <div className="materialInstanceActions">
            <Button size="sm" icon={<Copy size={12} />} disabled={!instance.create} onClick={instance.create}
              tooltip="Link a new material to this one. Links stay in this browser. Each copy exports as a Wii material.">Make instance</Button>
            {!!instance.count && <span>{instance.count} linked</span>}
          </div>}
          <BlockedLine material={material} onEditShaderGraph={onEditShaderGraph} />
          <LookCategory material={material} onEditShaderGraph={onEditShaderGraph}
            swatch={preview ? preset => <MaterialSwatch {...preview} preset={preset} /> : undefined} />
          <TexturesCategory
            material={material}
            doc={doc}
            textures={textureInfos}
            archivePath={archivePath}
            archiveBytes={archiveBytes}
            onChange={onChange}
            onReplaceTexture={onReplaceTexture}
            onSaveTexture={onSaveTexture}
            textureRevision={textureRevision}
          />
          <AppearanceCategory material={material} doc={doc} textures={textureInfos} onChange={onChange} />
          <MaterialAdvancedCategory
            doc={doc}
            graph={material.ctx?.graph ?? null}
            issues={issues}
            summary={summary}
            textures={textureInfos}
            onChange={onChange}
            onImportTexture={importLayer}
            onChangeGraph={graph ? onChangeGraph : undefined}
          />
        </>
      )}
    </DetailsSheet>
  );
}

/** "Texture 1 · road_tex", "Colour 2", "Multiply": what the node is, in the graph's own words. */
function nodeHeading(node: EditorGraphNode, doc: GxMaterialDoc): string {
  const caption = nodeCaption(node, doc);
  return caption ? `${nodeTitle(node, null, doc)} · ${caption}` : nodeTitle(node, null, doc);
}

function NodeDetails({
  node,
  graph,
  doc,
  textureInfos,
  archivePath,
  archiveBytes,
  onChange,
  onImportTexture,
  onReplaceTexture,
  onChangeNode,
  onChangeGraph,
  onSelectNodes,
  compiled,
}: {
  node: EditorGraphNode;
  graph: EditorShaderGraph | null;
  doc: GxMaterialDoc;
  textureInfos: VisualTextureInfo[];
  archivePath: string;
  archiveBytes: Uint8Array | null;
  onChange: MaterialDocChange;
  onImportTexture: ImportLayer;
  onReplaceTexture?: MaterialInspectorProps['onReplaceTexture'];
  onChangeNode?: GraphNodeChange;
  onChangeGraph?: (next: EditorShaderGraph) => void;
  onSelectNodes?: (nodeIds: string[]) => void;
  compiled: CompiledShader | null;
}) {
  const textureIndex = node.type === 'texture' || node.type === 'flipbook' ? node.sampler : null;
  const missingLayer = textureIndex !== null && !doc.samplers[textureIndex];
  const messages = (compiled?.diagnostics ?? []).filter((diagnostic) => diagnostic.nodeId === node.id);
  // Whole categories the node type draws for itself (a texture's image, a colour's swatch, a
  // scroll's speed): the node registry's `Sections`, from the type's area file.
  const Sections = nodeViews(node.type)?.Sections;

  return (
    <>
      <InspectorHeader
        title={nodeTitle(node, graph, doc)}
        typeName={nodeCaption(node, doc) || undefined}
        description={NODE_SUMMARY[node.type]}
        media={<Waypoints size={18} aria-hidden="true" />}
        sections={[]}
      />

      {messages.length > 0 && (
        <div className="materialIssues" role="status">
          <AlertTriangle size={13} aria-hidden="true" />
          <ul>
            {messages.map((diagnostic, index) => (
              <li key={index}>{diagnostic.message}</li>
            ))}
          </ul>
        </div>
      )}

      {Sections && !missingLayer && (
        <Sections
          node={node}
          graph={graph}
          doc={doc}
          compiled={compiled}
          textures={textureInfos}
          archivePath={archivePath}
          archiveBytes={archiveBytes}
          onChangeDoc={onChange}
          onImportTexture={onImportTexture}
          onReplaceTexture={onReplaceTexture}
          onChangeNode={onChangeNode}
          onChangeGraph={onChangeGraph}
          onSelectNodes={onSelectNodes}
        />
      )}
      {textureIndex !== null && missingLayer && (
        <div className="detailsMissingLayer">
          <p className="detailsNote">
            This node samples texture {textureIndex + 1}, but the material only has {doc.samplers.length}. Add textures until
            there is one in that slot, or point the node at another one below.
          </p>
          <Button
            size="sm"
            icon={<Plus size={13} />}
            disabled={doc.samplers.length >= MAX_SAMPLERS}
            disabledReason={`A GX material can have at most ${MAX_SAMPLERS} textures.`}
            onClick={() => onChange(addLayer(doc, textureInfos[0]?.name ?? ''), { status: `Added texture ${doc.samplers.length + 1}.` })}
          >
            Add texture {doc.samplers.length + 1}
          </Button>
        </div>
      )}

      {graph && onChangeNode && (
        <DetailsCategory name="Node">
          <GraphNodeDetails node={node} graph={graph} doc={doc} onChangeNode={onChangeNode} showHeader={false} />
        </DetailsCategory>
      )}
    </>
  );
}

function MultiSelection({
  nodes,
  doc,
  onSelectNodes,
}: {
  nodes: readonly EditorGraphNode[];
  doc: GxMaterialDoc;
  onSelectNodes?: (nodeIds: string[]) => void;
}) {
  return (
    <div className="detailsMulti">
      <InspectorHeader
        title={`${nodes.length} nodes selected`}
        typeName="Pick one"
        media={<Waypoints size={18} aria-hidden="true" />}
        sections={[]}
      />
      <ul className="detailsMultiList">
        {nodes.map((node) => (
          <li key={node.id}>
            <button type="button" className="detailsMultiItem" disabled={!onSelectNodes} onClick={() => onSelectNodes?.([node.id])}>
              {nodeHeading(node, doc)}
              <ChevronRight size={12} aria-hidden="true" />
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
