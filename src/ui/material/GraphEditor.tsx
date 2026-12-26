import { AlignCenterHorizontal, AlignLeft, AlignStartVertical, BookmarkPlus, Copy, CopyPlus, Eye, Focus, MessageSquare, MoveHorizontal, Search, SlidersHorizontal, Trash2, Unlink, X } from 'lucide-react';
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ClipboardEvent as ReactClipboardEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from 'react';
import type { CompiledShader, GraphDiagnostic, GraphInlineLiteral, GxMaterialDoc } from '../../lib/gxMaterial';
import { ContextMenu, type MenuSection } from '../components';
import type { VisualTextureInfo } from '../visual/visualArchive';
import { GraphNodeCard } from './GraphNodeCard';
import {
  ADDABLE_NODE_TYPES,
  addNodeWired,
  canConnect,
  compatibleNodeTypes,
  connectEdge,
  connectedSockets,
  createNode,
  deleteNodes,
  duplicateNodes,
  edgesTouching,
  fitView,
  graphBounds,
  insertRecipe,
  insertReroute,
  marqueeRect,
  moveNodes,
  nodeShape,
  nodeTitle,
  nodeTypeTitle,
  paletteGroups,
  nodesInMarquee,
  parseClipboard,
  patchNode,
  removeEdges,
  setInputValue,
  socketPosition,
  socketType,
  toGraphPoint,
  wheelGesture,
  wireAtPoint,
  wirePath,
  zoomAbout,
  NODE_SUMMARY,
  type EditorGraphNode,
  type EditorGraphNodeType,
  type EditorShaderGraph,
  type SocketRef,
  type Viewport,
} from './graphModel';
import {
  alignNodes,
  copySelection as copyWithValues,
  distributeNodes,
  downstreamNodes,
  dragSet,
  findNodes,
  pasteSelection,
  straightenWires,
  upstreamNodes,
  wrapInComment,
  type AlignMode,
} from './graphTools';
import { uniqueTextureName } from './textureNames';
import type { ImportedTexture, MaterialDocChange } from './MaterialInspector';
import { encodeTex0Data, floorPowerOfTwo } from '../../lib/tex0Codec';
import { PALETTE_GROUP_ORDER, allNodeUis, allRecipes, nodeUi, socketTypeStyle, type NodeRecipe } from './nodes';
import { canExposeParameter, defaultParameterName, setNodeParameter } from './parameters';
import { COMMON_PALETTE_KEYS, loadRecent, pushRecent, saveRecent, searchPalette, type PaletteEntry } from './paletteSearch';
import { addSnippet, loadSnippets, removeSnippet, saveSnippets, snippetName, type GraphSnippet } from './snippets';
import { useNodePreviews } from './useNodePreviews';

/** What holding a key and clicking the grid places (`NodeUiDef.hotkey`, `NodeRecipe.hotkey`). */
type HotkeyTarget = { kind: 'node'; type: EditorGraphNodeType } | { kind: 'recipe'; recipe: NodeRecipe };

function hotkeyTable(): Map<string, HotkeyTarget> {
  const table = new Map<string, HotkeyTarget>();
  for (const def of allNodeUis()) if (def.hotkey && def.create) table.set(def.hotkey.toLowerCase(), { kind: 'node', type: def.type });
  for (const recipe of allRecipes()) if (recipe.hotkey) table.set(recipe.hotkey.toLowerCase(), { kind: 'recipe', recipe });
  return table;
}

/** Which side of a recipe can take a wire dragged off a pin (built once, thrown away). */
function recipeFitsPin(recipe: NodeRecipe, from: SocketRef, context: { doc: GxMaterialDoc | null; graph: EditorShaderGraph }): boolean {
  try {
    const build = recipe.build((local, x, y) => ({ id: local, x, y }), { ...context, textures: {} });
    return from.side === 'output' ? build.entry?.input !== undefined : build.entry?.output !== undefined;
  } catch {
    return false;
  }
}

export interface GraphEditOptions {
  record?: boolean;
  doc?: GxMaterialDoc;
  newTextures?: ImportedTexture[];
  status?: string;
}

export interface GraphEditorProps {
  graph: EditorShaderGraph;
  doc: GxMaterialDoc | null;
  compiled: CompiledShader | null;
  textures: VisualTextureInfo[];
  archivePath: string;
  archiveBytes: Uint8Array | null;
  onChangeGraph: (graph: EditorShaderGraph, options?: GraphEditOptions) => void;
  onChangeDoc: MaterialDocChange;
  onUndo: () => void;
  onRedo: () => void;
  /** Re-reads the material's steps and replaces the graph. Offered on every "Special step" card. */
  onConvertRawStages?: () => void;
  /** True when a fresh read of the material's steps would leave no "Special step" behind. */
  rawStagesConvertible?: boolean;
  /** Bumped by the toolbar's "frame all" button. */
  fitRequest: number;
  /**
   * Which material the graph belongs to. When it changes the selection is cleared and the new
   * graph is framed; edits to the same material keep both.
   */
  contextKey?: string;
  /** Called whenever the node selection changes, including clearing to `[]`. */
  onSelectionChange?: (nodeIds: string[]) => void;
  /** When `key` changes, selects `nodeIds` and frames them. */
  selectionRequest?: { nodeIds: string[]; key: number } | null;
  /** Offered in the empty-graph card next to "add a node", e.g. the preset menu. */
  emptyAction?: ReactNode;
  /** Draw a preview swatch on every card (the dock's Previews toggle). */
  previews?: boolean;
  /** Shows one node's output in the viewport instead of the material's, until called with null. */
  onPreviewNode?: (nodeId: string | null) => void;
  /** The node being previewed in the viewport, for the banner. */
  previewNodeId?: string | null;
  /** A short sentence for the status line (what a paste had to do). */
  onStatus?: (message: string) => void;
}

type Drag =
  /** Right-, middle- or space-drag. A right press that never moves is a click: it opens a menu. */
  | { kind: 'pan'; button: number; startX: number; startY: number; panX: number; panY: number; nodeId: string | null }
  | { kind: 'node'; ids: string[]; lastX: number; lastY: number; moved: boolean }
  | { kind: 'marquee'; x0: number; y0: number; x1: number; y1: number; additive: boolean }
  | { kind: 'wire'; from: SocketRef; x: number; y: number };

interface PaletteState {
  screenX: number;
  screenY: number;
  graphX: number;
  graphY: number;
  from: SocketRef | null;
  types: EditorGraphNodeType[];
}

interface MenuState {
  x: number;
  y: number;
  sections: MenuSection[];
}

/** How far a right press may wander and still count as a click that opens the menu. */
const CLICK_SLOP = 4;
/** After a trackpad-looking wheel event, how long the gesture is still treated as a trackpad. */
const TRACKPAD_MEMORY_MS = 400;

/**
 * Whether a wheel event belongs to something layered over the canvas — the add-node menu, a
 * text field, a dropdown, any scrolling list — rather than to the canvas itself. Such an event
 * must scroll that thing and never pan or zoom the graph underneath it.
 */
function wheelBelongsToOverlay(target: EventTarget | null, surface: HTMLElement): boolean {
  let element = target instanceof Element ? target : null;
  while (element && element !== surface) {
    if (element.matches('select, [role="menu"], [role="listbox"], [role="dialog"], [data-graph-overlay]')) return true;
    // A field being typed in keeps the wheel; a comment's text box sitting on the grid does not.
    if (element.matches('input, textarea') && element === document.activeElement) return true;
    if (element instanceof HTMLElement && element.scrollHeight > element.clientHeight + 1) {
      const overflow = getComputedStyle(element).overflowY;
      if (overflow === 'auto' || overflow === 'scroll') return true;
    }
    element = element.parentElement;
  }
  return false;
}

/**
 * The node editor. SVG for the wires, absolutely positioned DOM for the nodes, one transformed
 * layer for pan and zoom — no graph library, because everything a node can be is fixed by the GX
 * TEV and a general-purpose one would only get in the way.
 *
 * Controls follow Unreal's material editor: right-drag (or middle-drag) pans, the wheel zooms
 * about the cursor, a trackpad's two-finger scroll pans and a pinch zooms, left-drag on the grid
 * is a marquee, and a right-click that does not move opens the add-node menu (or, on a node or a
 * wire, that thing's menu). F frames the selection, Home frames everything.
 *
 * All the maths lives in `graphModel.ts`; this component is the pointer and keyboard shell.
 */
export function GraphEditor({
  graph,
  doc,
  compiled,
  textures,
  archivePath,
  archiveBytes,
  onChangeGraph,
  onChangeDoc,
  onUndo,
  onRedo,
  onConvertRawStages,
  rawStagesConvertible,
  fitRequest,
  contextKey = '',
  onSelectionChange,
  selectionRequest,
  emptyAction,
  previews = false,
  onPreviewNode,
  previewNodeId = null,
  onStatus,
}: GraphEditorProps) {
  const surfaceRef = useRef<HTMLDivElement | null>(null);
  const [view, setView] = useState<Viewport>({ panX: -80, panY: -160, zoom: 1 });
  const [selectedNodes, setSelectedNodes] = useState<string[]>([]);
  const [selectedEdges, setSelectedEdges] = useState<string[]>([]);
  const [drag, setDrag] = useState<Drag | null>(null);
  const [palette, setPalette] = useState<PaletteState | null>(null);
  const [paletteQuery, setPaletteQuery] = useState('');
  const [paletteIndex, setPaletteIndex] = useState(0);
  const [menu, setMenu] = useState<MenuState | null>(null);
  const [shakeNode, setShakeNode] = useState<string | null>(null);
  const [rejectMessage, setRejectMessage] = useState<string | null>(null);
  const spaceRef = useRef(false);
  const clipboardRef = useRef<string | null>(null);
  const panMovedRef = useRef(false);
  const trackpadUntilRef = useRef(0);
  /** Last pointer position over the grid, in graph space: where a paste lands. */
  const pointerRef = useRef<{ x: number; y: number } | null>(null);
  /** A letter held down over the grid: hold it and click to place that node (Unreal's hotkeys). */
  const heldKeyRef = useRef<string | null>(null);
  const hotkeys = useMemo(() => hotkeyTable(), []);
  const [recent, setRecent] = useState<string[]>(() => loadRecent());
  const [snippets, setSnippets] = useState<GraphSnippet[]>(() => loadSnippets());
  const [find, setFind] = useState<{ query: string; index: number } | null>(null);
  const swatches = useNodePreviews(previews, graph, doc, textures, archiveBytes);

  const graphRef = useRef(graph);
  graphRef.current = graph;
  const viewRef = useRef(view);
  viewRef.current = view;

  const diagnosticsByNode = useMemo(() => {
    const map = new Map<string, GraphDiagnostic[]>();
    for (const diagnostic of compiled?.diagnostics ?? []) {
      if (!diagnostic.nodeId) continue;
      map.set(diagnostic.nodeId, [...(map.get(diagnostic.nodeId) ?? []), diagnostic]);
    }
    return map;
  }, [compiled]);
  const diagnosticEdges = useMemo(
    () => new Set((compiled?.diagnostics ?? []).map((diagnostic) => diagnostic.edgeId).filter(Boolean) as string[]),
    [compiled],
  );
  const connected = useMemo(() => connectedSockets(graph), [graph]);

  // ------------------------------------------------------------------ framing

  /** Frames `ids`, or the whole graph. Never zooms past 100%: one small node should not fill the screen. */
  const frame = useCallback((ids?: readonly string[]) => {
    const rect = surfaceRef.current?.getBoundingClientRect();
    if (!rect || rect.width === 0 || rect.height === 0) return;
    const bounds = graphBounds(graphRef.current, ids && ids.length > 0 ? ids : undefined);
    setView(fitView(bounds, rect.width, rect.height, 24, 1));
  }, []);

  // Frame on open, material switches and explicit requests. Edits keep the user's view.
  useLayoutEffect(() => {
    frame();
  }, [contextKey, fitRequest, frame]);

  // A newly opened material starts framed and unselected rather than wherever the last one was.
  useEffect(() => {
    setSelectedNodes([]);
    setSelectedEdges([]);
    setPalette(null);
    setMenu(null);
  }, [contextKey]);

  // Undo, a preset or "Reset" can take selected nodes away; the selection follows.
  useEffect(() => {
    const nodeIds = new Set(graph.nodes.map((node) => node.id));
    const edgeIds = new Set(graph.edges.map((edge) => edge.id));
    setSelectedNodes((current) => (current.every((id) => nodeIds.has(id)) ? current : current.filter((id) => nodeIds.has(id))));
    setSelectedEdges((current) => (current.every((id) => edgeIds.has(id)) ? current : current.filter((id) => edgeIds.has(id))));
  }, [graph]);

  const requestKey = selectionRequest?.key;
  useEffect(() => {
    if (!selectionRequest) return;
    const known = new Set(graphRef.current.nodes.map((node) => node.id));
    const ids = selectionRequest.nodeIds.filter((id) => known.has(id));
    setSelectedNodes(ids);
    setSelectedEdges([]);
    if (ids.length > 0) frame(ids);
    // Only a new key is a new request; the ids ride along with it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [requestKey, frame]);

  const reportedRef = useRef('');
  useEffect(() => {
    const key = selectedNodes.join('|');
    if (key === reportedRef.current) return;
    reportedRef.current = key;
    onSelectionChange?.(selectedNodes);
  }, [onSelectionChange, selectedNodes]);

  useEffect(() => {
    // Space is a pan modifier too, but it is also the playtest's drift button, so the listener
    // stands down while a race is running.
    const playtesting = () => document.documentElement.dataset.playtest === 'active';
    const down = (event: KeyboardEvent) => { if (event.code === 'Space' && !playtesting()) spaceRef.current = true; };
    const up = (event: KeyboardEvent) => { if (event.code === 'Space') spaceRef.current = false; };
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    return () => {
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
    };
  }, []);

  useEffect(() => {
    const release = (event: KeyboardEvent) => {
      if (heldKeyRef.current === event.key.toLowerCase()) heldKeyRef.current = null;
    };
    const forget = () => { heldKeyRef.current = null; };
    window.addEventListener('keyup', release);
    window.addEventListener('blur', forget);
    return () => {
      window.removeEventListener('keyup', release);
      window.removeEventListener('blur', forget);
    };
  }, []);

  useEffect(() => {
    if (!rejectMessage) return;
    const timer = window.setTimeout(() => setRejectMessage(null), 2200);
    return () => window.clearTimeout(timer);
  }, [rejectMessage]);

  const pointToGraph = useCallback((clientX: number, clientY: number) => {
    const rect = surfaceRef.current?.getBoundingClientRect();
    if (!rect) return { x: 0, y: 0 };
    return toGraphPoint(viewRef.current, clientX - rect.left, clientY - rect.top);
  }, []);

  // ------------------------------------------------------------------ wheel

  // A native listener, not React's: React's wheel handler is passive, so it could not stop the
  // page from scrolling or the browser from zooming on a pinch.
  useEffect(() => {
    const surface = surfaceRef.current;
    if (!surface) return;
    const onWheel = (event: WheelEvent) => {
      if (wheelBelongsToOverlay(event.target, surface)) return;
      event.preventDefault();
      const now = performance.now();
      const gesture = wheelGesture(event, now < trackpadUntilRef.current);
      if (gesture.kind === 'pan') {
        trackpadUntilRef.current = now + TRACKPAD_MEMORY_MS;
        setView((current) => ({ ...current, panX: current.panX + gesture.dx / current.zoom, panY: current.panY + gesture.dy / current.zoom }));
        return;
      }
      if (event.ctrlKey) trackpadUntilRef.current = now + TRACKPAD_MEMORY_MS;
      const rect = surface.getBoundingClientRect();
      setView((current) => zoomAbout(current, gesture.factor, event.clientX - rect.left, event.clientY - rect.top));
    };
    surface.addEventListener('wheel', onWheel, { passive: false });
    return () => surface.removeEventListener('wheel', onWheel);
  }, []);

  // ------------------------------------------------------------------ edits shared by keys and menus

  const deleteSelection = useCallback((nodeIds: readonly string[], edgeIds: readonly string[]) => {
    let next = graphRef.current;
    if (edgeIds.length > 0) next = removeEdges(next, edgeIds);
    if (nodeIds.length > 0) next = deleteNodes(next, nodeIds);
    if (next !== graphRef.current) onChangeGraph(next);
    setSelectedNodes([]);
    setSelectedEdges([]);
  }, [onChangeGraph]);

  const duplicateSelection = useCallback((nodeIds: readonly string[]) => {
    const result = duplicateNodes(graphRef.current, nodeIds);
    if (result.newIds.length === 0) return;
    onChangeGraph(result.graph);
    setSelectedNodes(result.newIds);
  }, [onChangeGraph]);

  const copySelection = useCallback((nodeIds: readonly string[]) => {
    // The values travel too (a Colour node's colour, a Texture node's image), for another material.
    const payload = JSON.stringify(copyWithValues(graphRef.current, nodeIds, doc));
    clipboardRef.current = payload;
    return payload;
  }, [doc]);

  /** Pastes a clipboard at a graph point, bringing its values into this material where needed. */
  const pasteAt = useCallback((text: string, x: number, y: number) => {
    const clipboard = parseClipboard(text);
    if (!clipboard) return false;
    const result = pasteSelection(graphRef.current, clipboard, x, y, doc);
    if (result.newIds.length === 0) return true;
    onChangeGraph(result.graph, { doc: result.doc ?? undefined, status: result.notes[0] ?? 'Pasted nodes.' });
    setSelectedNodes(result.newIds);
    return true;
  }, [doc, onChangeGraph]);

  /** Pass the recipe, generated images and layer changes to the host as one edit. */
  const insertRecipeAt = useCallback((recipe: NodeRecipe, x: number, y: number, from: SocketRef | null) => {
    const current = graphRef.current;
    const names: Record<string, string> = {};
    const generated = recipe.textures?.({ doc, graph: current }) ?? [];
    const newTextures: ImportedTexture[] = [];
    if (generated.length > 0) {
      const taken = new Set(textures.map((texture) => texture.name));
      for (const image of generated) {
        const name = uniqueTextureName(image.name || 'generated', [...taken]);
        const width = Math.min(1024, Math.max(1, floorPowerOfTwo(image.width)));
        const height = Math.min(1024, Math.max(1, floorPowerOfTwo(image.height)));
        const format = image.format ?? 0x5;
        const data = encodeTex0Data({ width: image.width, height: image.height, pixels: new Uint8Array(image.pixels) }, format, width, height, 1);
        newTextures.push({ name, format, width, height, mipCount: 1, data });
        names[image.name] = name;
        taken.add(name);
      }
    }
    const context = { doc, graph: graphRef.current, textures: names };
    const result = insertRecipe(graphRef.current, recipe, x, y, context, from);
    onChangeGraph(result.graph, {
      doc: doc ? recipe.prepareDoc?.(doc, context) : undefined,
      newTextures,
      status: `Added "${recipe.title}".`,
    });
    return result.newIds;
  }, [doc, onChangeGraph, textures]);

  const applyLayout = useCallback((next: EditorShaderGraph) => {
    if (next !== graphRef.current) onChangeGraph(next);
  }, [onChangeGraph]);

  const wrapSelection = useCallback((nodeIds: readonly string[]) => {
    const result = wrapInComment(graphRef.current, nodeIds);
    if (!result.commentId) return;
    onChangeGraph(result.graph);
    setSelectedNodes([result.commentId]);
  }, [onChangeGraph]);

  const saveSnippet = useCallback((nodeIds: readonly string[]) => {
    const current = graphRef.current;
    const clipboard = copyWithValues(current, nodeIds, doc);
    if (clipboard.nodes.length === 0) return;
    const titles = clipboard.nodes.map((node) => nodeTitle(node, current));
    setSnippets((list) => {
      const next = addSnippet(list, snippetName(titles, list), clipboard);
      saveSnippets(next);
      onStatus?.(`Saved "${next[0].name}" to My nodes. It is in the add-node menu.`);
      return next;
    });
  }, [doc, onStatus]);

  // ------------------------------------------------------------------ palette and menus

  const openPalette = useCallback(
    (clientX: number, clientY: number, from: SocketRef | null = null) => {
      const rect = surfaceRef.current?.getBoundingClientRect();
      const point = pointToGraph(clientX, clientY);
      setMenu(null);
      setPaletteQuery('');
      setPaletteIndex(0);
      setPalette({
        screenX: rect ? clientX - rect.left : 0,
        screenY: rect ? clientY - rect.top : 0,
        graphX: point.x,
        graphY: point.y,
        from,
        types: from ? compatibleNodeTypes(graphRef.current, from) : ADDABLE_NODE_TYPES,
      });
    },
    [pointToGraph],
  );

  /** The node menu's middle section: parameters, My nodes, preview in the viewport. */
  const nodeMenuExtras = (ids: string[]): MenuSection => {
    const current = graphRef.current;
    const single = ids.length === 1 ? current.nodes.find((node) => node.id === ids[0]) : undefined;
    const exposable = single !== undefined && canExposeParameter(single);
    const exposed = single?.parameter !== undefined;
    const onlyOutput = ids.every((id) => current.nodes.find((node) => node.id === id)?.type === 'output');
    return {
      id: 'extras',
      items: [
        {
          id: 'parameter',
          label: exposed ? 'Stop exposing as a parameter' : 'Expose as a parameter',
          icon: <SlidersHorizontal size={14} />,
          disabled: !exposable,
          disabledReason: ids.length !== 1 ? 'Pick one node.' : 'This node has no value to expose: a colour, a texture or a speed can be.',
          onSelect: () => {
            if (!single) return;
            onChangeGraph(setNodeParameter(graphRef.current, single.id, exposed ? null : { name: defaultParameterName(graphRef.current, single) }));
            setSelectedNodes([single.id]);
            if (!exposed) onStatus?.('Exposed as a parameter. Rename it in Details; it is listed at the top of the material.');
          },
        },
        { id: 'snippet', label: 'Save to My nodes', icon: <BookmarkPlus size={14} />, disabled: onlyOutput, disabledReason: 'The Material node is the result; there is only ever one.', onSelect: () => saveSnippet(ids) },
        ...(onPreviewNode
          ? [{
              id: 'preview',
              label: previewNodeId === ids[0] ? 'Stop previewing in the viewport' : 'Preview this node in the viewport',
              icon: <Eye size={14} />,
              disabled: !single || single.type === 'output' || single.type === 'comment',
              disabledReason: 'Pick one node with an output.',
              onSelect: () => onPreviewNode(previewNodeId === ids[0] ? null : ids[0]),
            }]
          : []),
      ],
    };
  };

  /** A right-click that did not drag: the node's menu, the wire's, or "add a node" on empty grid. */
  const openContextMenu = useCallback(
    (clientX: number, clientY: number, nodeId: string | null) => {
      const current = graphRef.current;
      if (nodeId) {
        const ids = selectedNodes.includes(nodeId) ? selectedNodes : [nodeId];
        setSelectedNodes(ids);
        setSelectedEdges([]);
        setPalette(null);
        const onlyOutput = ids.every((id) => current.nodes.find((node) => node.id === id)?.type === 'output');
        const wires = edgesTouching(current, ids);
        const outputReason = 'The Material node is the result; there is only ever one.';
        setMenu({
          x: clientX,
          y: clientY,
          sections: [
            {
              id: 'edit',
              title: ids.length === 1 ? 'Node' : `${ids.length} nodes`,
              items: [
                { id: 'duplicate', label: 'Duplicate', icon: <CopyPlus size={14} />, shortcut: 'Ctrl+D', disabled: onlyOutput, disabledReason: outputReason, onSelect: () => duplicateSelection(ids) },
                {
                  id: 'copy',
                  label: 'Copy',
                  icon: <Copy size={14} />,
                  shortcut: 'Ctrl+C',
                  disabled: onlyOutput,
                  disabledReason: outputReason,
                  onSelect: () => { void navigator.clipboard?.writeText(copySelection(ids)).catch(() => undefined); },
                },
                { id: 'disconnect', label: 'Break all wires', icon: <Unlink size={14} />, disabled: wires.length === 0, disabledReason: 'Nothing is wired to it.', onSelect: () => onChangeGraph(removeEdges(graphRef.current, wires)) },
                { id: 'frame', label: 'Frame', icon: <Focus size={14} />, shortcut: 'F', onSelect: () => frame(ids) },
              ],
            },
            nodeMenuExtras(ids),
            {
              id: 'arrange',
              title: 'Arrange',
              items: [
                ...(['left', 'center', 'right', 'top', 'middle', 'bottom'] as AlignMode[]).map((mode) => ({
                  id: `align-${mode}`,
                  label: `Align ${mode === 'center' ? 'centres' : mode === 'middle' ? 'middles' : `${mode} edges`}`,
                  icon: mode === 'left' ? <AlignLeft size={14} /> : mode === 'center' ? <AlignCenterHorizontal size={14} /> : mode === 'top' ? <AlignStartVertical size={14} /> : undefined,
                  disabled: ids.length < 2,
                  disabledReason: 'Select two or more nodes.',
                  onSelect: () => applyLayout(alignNodes(graphRef.current, ids, mode)),
                })),
                { id: 'distribute-h', label: 'Space evenly across', icon: <MoveHorizontal size={14} />, disabled: ids.length < 3, disabledReason: 'Select three or more nodes.', onSelect: () => applyLayout(distributeNodes(graphRef.current, ids, 'horizontal')) },
                { id: 'distribute-v', label: 'Space evenly down', disabled: ids.length < 3, disabledReason: 'Select three or more nodes.', onSelect: () => applyLayout(distributeNodes(graphRef.current, ids, 'vertical')) },
                { id: 'straighten', label: 'Straighten wires', shortcut: 'Q', onSelect: () => applyLayout(straightenWires(graphRef.current, ids)) },
                { id: 'comment', label: 'Wrap in a comment', icon: <MessageSquare size={14} />, shortcut: 'C', onSelect: () => wrapSelection(ids) },
              ],
            },
            {
              id: 'select',
              title: 'Select',
              items: [
                { id: 'upstream', label: 'Everything feeding this', onSelect: () => setSelectedNodes([...new Set([...ids, ...upstreamNodes(graphRef.current, ids)])]) },
                { id: 'downstream', label: 'Everything this feeds', onSelect: () => setSelectedNodes([...new Set([...ids, ...downstreamNodes(graphRef.current, ids)])]) },
              ],
            },
            {
              id: 'delete',
              items: [
                { id: 'delete', label: 'Delete', icon: <Trash2 size={14} />, shortcut: 'Delete', danger: true, disabled: onlyOutput, disabledReason: outputReason, onSelect: () => deleteSelection(ids, []) },
              ],
            },
          ],
        });
        return;
      }
      const point = pointToGraph(clientX, clientY);
      const wire = wireAtPoint(current, point.x, point.y, 8 / viewRef.current.zoom);
      if (wire) {
        setSelectedEdges([wire.id]);
        setSelectedNodes([]);
        setPalette(null);
        setMenu({
          x: clientX,
          y: clientY,
          sections: [{ id: 'wire', title: 'Wire', items: [{ id: 'delete', label: 'Delete wire', icon: <Trash2 size={14} />, shortcut: 'Delete', danger: true, onSelect: () => deleteSelection([], [wire.id]) }] }],
        });
        return;
      }
      openPalette(clientX, clientY);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [applyLayout, copySelection, deleteSelection, duplicateSelection, frame, onChangeGraph, openPalette, pointToGraph, selectedNodes, wrapSelection, saveSnippet, onPreviewNode],
  );

  // ------------------------------------------------------------------ dragging

  const finishWire = useCallback(
    (from: SocketRef, clientX: number, clientY: number) => {
      const target = document.elementFromPoint(clientX, clientY)?.closest('[data-socket]') as HTMLElement | null;
      if (!target) {
        // Released over nothing: offer the nodes that could legally be wired here.
        openPalette(clientX, clientY, from);
        return;
      }
      let [nodeId, socket, side] = (target.dataset.socket ?? '').split('|');
      if (!nodeId) return;
      if (side === from.side) {
        // A reroute dot is one target: dropped on its "wrong" half, a wire takes the other pin.
        const dot = graphRef.current.nodes.find((node) => node.id === nodeId);
        if (!dot || nodeShape(dot) !== 'dot') return;
        side = from.side === 'output' ? 'input' : 'output';
        socket = side === 'input' ? 'in' : 'out';
      }
      const to: SocketRef = { node: nodeId, socket, side: side as 'input' | 'output' };
      const [output, input] = from.side === 'output' ? [from, to] : [to, from];
      const verdict = canConnect(graphRef.current, output, input);
      if (!verdict.ok) {
        setShakeNode(input.node);
        setRejectMessage(verdict.reason ?? 'Those sockets cannot be connected.');
        window.setTimeout(() => setShakeNode(null), 400);
        return;
      }
      onChangeGraph(connectEdge(graphRef.current, output, input));
    },
    [onChangeGraph, openPalette],
  );

  useEffect(() => {
    if (!drag) return;

    const move = (event: PointerEvent) => {
      if (drag.kind === 'pan') {
        const dx = event.clientX - drag.startX;
        const dy = event.clientY - drag.startY;
        if (!panMovedRef.current && Math.hypot(dx, dy) < CLICK_SLOP) return;
        panMovedRef.current = true;
        setView((current) => ({ ...current, panX: drag.panX - dx / current.zoom, panY: drag.panY - dy / current.zoom }));
        return;
      }
      const point = pointToGraph(event.clientX, event.clientY);
      if (drag.kind === 'node') {
        const snap = event.ctrlKey || event.metaKey;
        const dx = point.x - drag.lastX;
        const dy = point.y - drag.lastY;
        if (dx === 0 && dy === 0) return;
        onChangeGraph(moveNodes(graphRef.current, drag.ids, dx, dy, snap), { record: false });
        setDrag({ ...drag, lastX: point.x, lastY: point.y, moved: true });
        return;
      }
      if (drag.kind === 'marquee') {
        setDrag({ ...drag, x1: point.x, y1: point.y });
        return;
      }
      setDrag({ ...drag, x: point.x, y: point.y });
    };

    const up = (event: PointerEvent) => {
      if (drag.kind === 'pan') {
        if (drag.button === 2 && !panMovedRef.current && event.type === 'pointerup') openContextMenu(event.clientX, event.clientY, drag.nodeId);
      } else if (drag.kind === 'marquee') {
        const rect = marqueeRect(drag.x0, drag.y0, drag.x1, drag.y1);
        const hits = nodesInMarquee(graphRef.current, rect);
        setSelectedNodes((current) => (drag.additive ? [...new Set([...current, ...hits])] : hits));
        setSelectedEdges([]);
      } else if (drag.kind === 'node' && drag.moved) {
        onChangeGraph(graphRef.current);
      } else if (drag.kind === 'wire') {
        finishWire(drag.from, event.clientX, event.clientY);
      }
      setDrag(null);
    };

    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
    return () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
    };
  }, [drag, finishWire, onChangeGraph, openContextMenu, pointToGraph]);

  // ------------------------------------------------------------------ pointer entry points

  const onSurfacePointerDown = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      surfaceRef.current?.focus({ preventScroll: true });
      setPalette(null);
      setMenu(null);
      if (event.button === 2 || event.button === 1 || (event.button === 0 && spaceRef.current)) {
        event.preventDefault();
        panMovedRef.current = false;
        const nodeId = (event.target as Element).closest('[data-node]')?.getAttribute('data-node') ?? null;
        setDrag({ kind: 'pan', button: event.button, startX: event.clientX, startY: event.clientY, panX: view.panX, panY: view.panY, nodeId });
        return;
      }
      if (event.button !== 0) return;
      const point = pointToGraph(event.clientX, event.clientY);
      // Holding a letter and clicking the grid places that node, as in Unreal (hold M, click: Multiply).
      const held = heldKeyRef.current ? hotkeys.get(heldKeyRef.current) : undefined;
      if (held) {
        event.preventDefault();
        if (held.kind === 'node') {
          const node = createNode(held.type, point.x, point.y, { doc, graph: graphRef.current });
          onChangeGraph(addNodeWired(graphRef.current, node, null).graph);
          setSelectedNodes([node.id]);
        } else {
          setSelectedNodes(insertRecipeAt(held.recipe, point.x, point.y, null));
        }
        setSelectedEdges([]);
        return;
      }
      const wire = wireAtPoint(graph, point.x, point.y, 8 / view.zoom);
      if (wire) {
        setSelectedEdges([wire.id]);
        setSelectedNodes([]);
        return;
      }
      if (!event.shiftKey && !event.ctrlKey) {
        setSelectedNodes([]);
        setSelectedEdges([]);
      }
      setDrag({ kind: 'marquee', x0: point.x, y0: point.y, x1: point.x, y1: point.y, additive: event.shiftKey || event.ctrlKey });
    },
    [doc, graph, hotkeys, insertRecipeAt, onChangeGraph, pointToGraph, view.panX, view.panY, view.zoom],
  );

  const onPointerDownNode = useCallback(
    (event: ReactPointerEvent<HTMLElement>, nodeId: string) => {
      // Right and middle presses fall through to the surface, which pans or opens the node menu.
      if (event.button !== 0 || spaceRef.current) return;
      event.stopPropagation();
      surfaceRef.current?.focus({ preventScroll: true });
      setPalette(null);
      setMenu(null);
      const toggle = event.shiftKey || event.ctrlKey;
      const next = toggle
        ? selectedNodes.includes(nodeId)
          ? selectedNodes.filter((id) => id !== nodeId)
          : [...selectedNodes, nodeId]
        : selectedNodes.includes(nodeId)
          ? selectedNodes
          : [nodeId];
      setSelectedNodes(next);
      setSelectedEdges([]);
      const point = pointToGraph(event.clientX, event.clientY);
      // A comment box carries the nodes inside it along.
      const ids = dragSet(graphRef.current, next.length > 0 ? next : [nodeId]);
      setDrag({ kind: 'node', ids, lastX: point.x, lastY: point.y, moved: false });
    },
    [pointToGraph, selectedNodes],
  );

  const onPointerDownSocket = useCallback(
    (event: ReactPointerEvent<HTMLElement>, nodeId: string, socket: string, side: 'input' | 'output') => {
      if (event.button !== 0 || spaceRef.current) return;
      event.stopPropagation();
      event.preventDefault();
      surfaceRef.current?.focus({ preventScroll: true });
      // Alt+click breaks every wire on a pin, as in Unreal.
      if (event.altKey) {
        const wires = graphRef.current.edges
          .filter((edge) => (side === 'input' ? edge.to : edge.from).node === nodeId && (side === 'input' ? edge.to : edge.from).socket === socket)
          .map((edge) => edge.id);
        if (wires.length > 0) onChangeGraph(removeEdges(graphRef.current, wires));
        return;
      }
      const point = pointToGraph(event.clientX, event.clientY);
      setDrag({ kind: 'wire', from: { node: nodeId, socket, side }, x: point.x, y: point.y });
    },
    [onChangeGraph, pointToGraph],
  );

  const addFromPalette = useCallback(
    (entry: PaletteEntry) => {
      if (!palette) return;
      const current = graphRef.current;
      if (entry.kind === 'recipe') {
        const recipe = allRecipes().find((candidate) => candidate.id === entry.ref);
        if (!recipe) return;
        setSelectedNodes(insertRecipeAt(recipe, palette.graphX, palette.graphY, palette.from));
      } else if (entry.kind === 'snippet') {
        const snippet = snippets.find((candidate) => candidate.id === entry.ref);
        if (snippet) pasteAt(JSON.stringify(snippet.clipboard), palette.graphX, palette.graphY);
      } else {
        const node = createNode(entry.ref as EditorGraphNodeType, palette.graphX, palette.graphY, { doc, graph: current });
        // Wired to the pin it was dragged from; a coordinate node dropped on a texture's UV input is
        // inserted into the chain rather than replacing it.
        const result = addNodeWired(current, node, palette.from);
        onChangeGraph(result.graph);
        setSelectedNodes([node.id]);
      }
      setRecent((list) => {
        const next = pushRecent(list, entry.key);
        saveRecent(next);
        return next;
      });
      setPalette(null);
      surfaceRef.current?.focus({ preventScroll: true });
    },
    [doc, insertRecipeAt, onChangeGraph, palette, pasteAt, snippets],
  );

  // ------------------------------------------------------------------ keyboard

  const onKeyDown = useCallback(
    (event: ReactKeyboardEvent<HTMLDivElement>) => {
      const target = event.target as HTMLElement;
      if (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT') return;
      const ctrl = event.ctrlKey || event.metaKey;
      const key = event.key.toLowerCase();
      const handled = () => {
        event.preventDefault();
        event.stopPropagation();
      };

      if (event.key === 'Delete' || event.key === 'Backspace') {
        handled();
        deleteSelection(selectedNodes, selectedEdges);
        return;
      }
      if (ctrl && key === 'd') {
        handled();
        duplicateSelection(selectedNodes);
        return;
      }
      if (ctrl && key === 'z' && !event.shiftKey) {
        handled();
        onUndo();
        return;
      }
      if (ctrl && (key === 'y' || (key === 'z' && event.shiftKey))) {
        handled();
        onRedo();
        return;
      }
      if (ctrl && key === 'a') {
        handled();
        setSelectedNodes(graph.nodes.map((node) => node.id));
        return;
      }
      if (ctrl && key === 'f') {
        handled();
        setFind((current) => current ?? { query: '', index: 0 });
        return;
      }
      if (!ctrl && !event.altKey && key === 'q') {
        handled();
        applyLayout(straightenWires(graphRef.current, selectedNodes));
        return;
      }
      if (!ctrl && !event.altKey && key === 'c' && selectedNodes.length > 0) {
        handled();
        wrapSelection(selectedNodes);
        return;
      }
      // Any other letter is remembered while held: hold it and click the grid to place its node.
      if (!ctrl && !event.altKey && event.key.length === 1 && hotkeys.has(key)) heldKeyRef.current = key;
      if (!ctrl && !event.altKey && key === 'f') {
        handled();
        frame(selectedNodes);
        return;
      }
      if (event.key === 'Home') {
        handled();
        frame();
        return;
      }
      if (event.key === 'Escape') {
        setPalette(null);
        setMenu(null);
        setFind(null);
        setSelectedNodes([]);
        setSelectedEdges([]);
        if (previewNodeId) onPreviewNode?.(null);
      }
    },
    [applyLayout, deleteSelection, duplicateSelection, frame, graph.nodes, hotkeys, onPreviewNode, onRedo, onUndo, previewNodeId, selectedEdges, selectedNodes, wrapSelection],
  );

  const onCopy = useCallback(
    (event: ReactClipboardEvent<HTMLDivElement>) => {
      if (selectedNodes.length === 0) return;
      event.clipboardData.setData('text/plain', copySelection(selectedNodes));
      event.preventDefault();
    },
    [copySelection, selectedNodes],
  );

  const onPaste = useCallback(
    (event: ReactClipboardEvent<HTMLDivElement>) => {
      const text = event.clipboardData.getData('text/plain') || clipboardRef.current || '';
      // Pasted where the pointer is, as Unreal does; with no pointer over the grid, near the top left.
      const at = pointerRef.current ?? { x: view.panX + 60, y: view.panY + 60 };
      if (pasteAt(text, at.x, at.y)) event.preventDefault();
    },
    [pasteAt, view.panX, view.panY],
  );

  // ------------------------------------------------------------------ render

  const wires = graph.edges.flatMap((edge) => {
    const fromNode = graph.nodes.find((node) => node.id === edge.from.node);
    const toNode = graph.nodes.find((node) => node.id === edge.to.node);
    if (!fromNode || !toNode) return [];
    const start = socketPosition(fromNode, edge.from.socket, 'output');
    const end = socketPosition(toNode, edge.to.socket, 'input');
    if (!start || !end) return [];
    return [{ edge, start, end, type: socketType(graph, fromNode.id, edge.from.socket, 'output') }];
  });

  const dragWire = drag?.kind === 'wire'
    ? (() => {
        const node = graph.nodes.find((entry) => entry.id === drag.from.node);
        if (!node) return null;
        const anchor = socketPosition(node, drag.from.socket, drag.from.side);
        if (!anchor) return null;
        return drag.from.side === 'output'
          ? { start: anchor, end: { x: drag.x, y: drag.y } }
          : { start: { x: drag.x, y: drag.y }, end: anchor };
      })()
    : null;

  const marquee = drag?.kind === 'marquee' ? marqueeRect(drag.x0, drag.y0, drag.x1, drag.y1) : null;
  const paletteEntries: PaletteEntry[] = palette
    ? [
        ...paletteGroups().flatMap((group) => [
          ...group.types
            .filter((type) => palette.types.includes(type))
            .map((type): PaletteEntry => {
              const ui = nodeUi(type);
              return {
                key: `node:${type}`, kind: 'node', ref: type, title: nodeTypeTitle(type), summary: NODE_SUMMARY[type] ?? '',
                description: ui?.description, keywords: ui?.keywords ?? [], group: group.id, groupTitle: group.title, order: ui?.palette?.order ?? 0,
              };
            }),
          ...group.recipes
            .filter((recipe) => !palette.from || recipeFitsPin(recipe, palette.from, { doc, graph }))
            .map((recipe): PaletteEntry => ({
              key: `recipe:${recipe.id}`, kind: 'recipe', ref: recipe.id, title: recipe.title, summary: recipe.summary,
              description: recipe.description, keywords: recipe.keywords ?? [], group: group.id, groupTitle: group.title, order: recipe.palette.order,
            })),
        ]),
        ...(palette.from ? [] : snippets.map((snippet, index): PaletteEntry => ({
          key: `snippet:${snippet.id}`, kind: 'snippet', ref: snippet.id, title: snippet.name,
          summary: `${snippet.clipboard.nodes.length} node${snippet.clipboard.nodes.length === 1 ? '' : 's'} you saved.`,
          keywords: ['my nodes', 'snippet'], group: 'mine', groupTitle: 'My nodes', order: index,
        }))),
      ]
    : [];
  const paletteSections = palette ? searchPalette(paletteEntries, paletteQuery, recent, [...PALETTE_GROUP_ORDER.map((group) => group.id), 'mine'], palette.from ? [] : COMMON_PALETTE_KEYS) : [];
  const paletteItems = paletteSections.flatMap((section) => section.entries.map((entry) => ({ section: section.title, entry })));
  const activeItem = paletteItems[Math.min(paletteIndex, paletteItems.length - 1)];
  const activeEntry = activeItem?.entry;
  const activeHotkey = activeEntry?.kind === 'node' ? nodeUi(activeEntry.ref)?.hotkey : activeEntry?.kind === 'recipe' ? allRecipes().find((recipe) => recipe.id === activeEntry.ref)?.hotkey : undefined;
  const findMatches = find ? findNodes(graph, find.query, doc) : [];
  const previewTitle = previewNodeId ? graph.nodes.find((node) => node.id === previewNodeId) : undefined;
  const isEmpty = !graph.nodes.some((node) => node.type !== 'output' && node.type !== 'comment');

  const onPatchNode = (nodeId: string, patch: Partial<EditorGraphNode>) => onChangeGraph(patchNode(graph, nodeId, patch));
  const onSetInputValue = (nodeId: string, socket: string, value: GraphInlineLiteral) => onChangeGraph(setInputValue(graph, nodeId, socket, value));

  return (
    <div
      ref={surfaceRef}
      className={drag?.kind === 'pan' && panMovedRef.current ? 'graphSurface panning' : 'graphSurface'}
      tabIndex={0}
      role="application"
      aria-label="Shader graph"
      aria-roledescription="node graph"
      // Read by the probes; also the zoom readout in the corner.
      data-zoom={view.zoom.toFixed(3)}
      data-pan={`${Math.round(view.panX)},${Math.round(view.panY)}`}
      onPointerDown={onSurfacePointerDown}
      onPointerMove={(event) => { pointerRef.current = pointToGraph(event.clientX, event.clientY); }}
      onPointerLeave={() => { pointerRef.current = null; }}
      onDoubleClick={(event) => {
        if ((event.target as Element).closest('[data-node], [data-graph-overlay]')) return;
        // On a wire: bend it with a reroute dot, as in Unreal. On empty grid: add a node.
        const point = pointToGraph(event.clientX, event.clientY);
        const wire = wireAtPoint(graphRef.current, point.x, point.y, 8 / viewRef.current.zoom);
        if (wire) {
          const result = insertReroute(graphRef.current, wire.id, point.x, point.y);
          if (result.rerouteId) {
            onChangeGraph(result.graph);
            setSelectedNodes([result.rerouteId]);
            setSelectedEdges([]);
          }
          return;
        }
        openPalette(event.clientX, event.clientY);
      }}
      // The right button is handled on release (see the pan drag); the browser's own menu never shows.
      onContextMenu={(event) => event.preventDefault()}
      onKeyDown={onKeyDown}
      onCopy={onCopy}
      onPaste={onPaste}
    >
      <div
        className="graphViewport"
        style={{ transform: `translate(${-view.panX * view.zoom}px, ${-view.panY * view.zoom}px) scale(${view.zoom})` }}
      >
        <svg className="graphWires" width="1" height="1" aria-hidden="true">
          {wires.map(({ edge, start, end, type }) => (
            <path
              key={edge.id}
              style={{ '--pin': socketTypeStyle(type).colour, '--pin-mix': `${socketTypeStyle(type).wireMix}%` } as CSSProperties}
              className={[
                'graphWire',
                type === 'alpha' && 'graphWire--alpha',
                type === 'uv' && 'graphWire--uv',
                (selectedEdges.includes(edge.id) || selectedNodes.includes(edge.from.node) || selectedNodes.includes(edge.to.node)) && 'selected',
                diagnosticEdges.has(edge.id) && 'invalid',
              ].filter(Boolean).join(' ')}
              d={wirePath(start.x, start.y, end.x, end.y)}
            />
          ))}
          {dragWire && <path className="graphWire dragging" d={wirePath(dragWire.start.x, dragWire.start.y, dragWire.end.x, dragWire.end.y)} />}
        </svg>

        {marquee && (
          <div className="graphMarquee" style={{ left: marquee.x, top: marquee.y, width: marquee.width, height: marquee.height }} />
        )}

        {/* Comment boxes first, so they sit behind the nodes they hold. */}
        {[...graph.nodes.filter((node) => node.type === 'comment'), ...graph.nodes.filter((node) => node.type !== 'comment')].map((node) => (
          <GraphNodeCard
            key={node.id}
            cost={compiled?.nodeStages?.[node.id]}
            swatch={swatches.get(node.id)}
            previewing={node.id === previewNodeId}
            graph={graph}
            node={node}
            doc={doc}
            textures={textures}
            archivePath={archivePath}
            archiveBytes={archiveBytes}
            selected={selectedNodes.includes(node.id)}
            shake={shakeNode === node.id}
            diagnostics={diagnosticsByNode.get(node.id) ?? []}
            connected={connected}
            onPatch={(patch) => onPatchNode(node.id, patch)}
            onSetInputValue={(socket, value) => onSetInputValue(node.id, socket, value)}
            onChangeDoc={onChangeDoc}
            onConvertRawStages={onConvertRawStages}
            rawStagesConvertible={rawStagesConvertible}
            onPointerDownNode={onPointerDownNode}
            onPointerDownSocket={onPointerDownSocket}
          />
        ))}
      </div>

      {isEmpty && !palette && (
        <div className="graphEmpty" data-graph-overlay onPointerDown={(event) => event.stopPropagation()}>
          <strong>Empty graph</strong>
          <div className="graphEmptyActions">
            <button
              type="button"
              className="graphEmptyButton"
              onClick={() => {
                const rect = surfaceRef.current?.getBoundingClientRect();
                if (rect) openPalette(rect.left + rect.width * 0.3, rect.top + rect.height * 0.35);
              }}
            >
              Add a node
            </button>
            {emptyAction}
          </div>
        </div>
      )}

      <p className="graphZoom" aria-live="off">{Math.round(view.zoom * 100)}%</p>

      {rejectMessage && <p className="graphReject" role="status">{rejectMessage}</p>}

      {previewTitle && onPreviewNode && (
        <div className="graphPreviewBanner" data-graph-overlay role="status" onPointerDown={(event) => event.stopPropagation()}>
          <Eye size={13} aria-hidden="true" />
          <span>The viewport shows <strong>{nodeTitle(previewTitle, graph)}</strong> only.</span>
          <button type="button" onClick={() => onPreviewNode(null)}>Stop</button>
        </div>
      )}

      {find && (
        <div className="graphFind" data-graph-overlay role="search" onPointerDown={(event) => event.stopPropagation()}>
          <Search size={13} aria-hidden="true" />
          <input
            autoFocus
            type="search"
            placeholder="Find a node…"
            aria-label="Find a node"
            value={find.query}
            onChange={(event) => {
              const query = event.currentTarget.value;
              setFind({ query, index: 0 });
              const first = findNodes(graphRef.current, query, doc)[0];
              if (first) {
                setSelectedNodes([first]);
                frame([first]);
              }
            }}
            onKeyDown={(event) => {
              if (event.key === 'Escape') {
                event.stopPropagation();
                setFind(null);
                surfaceRef.current?.focus({ preventScroll: true });
              }
              if (event.key === 'Enter' && findMatches.length > 0) {
                const index = (find.index + (event.shiftKey ? findMatches.length - 1 : 1)) % findMatches.length;
                setFind({ ...find, index });
                setSelectedNodes([findMatches[index]]);
                frame([findMatches[index]]);
              }
            }}
          />
          <span className="graphFindCount">{find.query.trim() ? (findMatches.length === 0 ? 'none' : `${Math.min(find.index, findMatches.length - 1) + 1} of ${findMatches.length}`) : ''}</span>
          <button type="button" aria-label="Close" onClick={() => { setFind(null); surfaceRef.current?.focus({ preventScroll: true }); }}><X size={12} /></button>
        </div>
      )}

      {palette && (
        <div
          className="graphPalette"
          data-graph-overlay
          // Kept inside the surface: opened near the bottom or the right edge it would otherwise
          // hang off the dock, where the shell clips it.
          style={{
            left: Math.max(4, Math.min(palette.screenX, (surfaceRef.current?.clientWidth ?? 0) - 484)),
            top: Math.max(4, Math.min(palette.screenY, (surfaceRef.current?.clientHeight ?? 0) - 344)),
          }}
          role="dialog"
          aria-label="Add node"
          onPointerDown={(event) => event.stopPropagation()}
          onDoubleClick={(event) => event.stopPropagation()}
        >
          <input
            autoFocus
            type="search"
            className="graphPaletteSearch"
            placeholder={palette.from ? 'Add a node wired to this pin…' : 'Search nodes — try "lerp", "1-x", "scroll"…'}
            aria-label="Search node types"
            value={paletteQuery}
            onChange={(event) => {
              setPaletteQuery(event.currentTarget.value);
              setPaletteIndex(0);
            }}
            onKeyDown={(event) => {
              if (event.key === 'Escape') {
                setPalette(null);
                surfaceRef.current?.focus({ preventScroll: true });
              }
              if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
                event.preventDefault();
                const delta = event.key === 'ArrowDown' ? 1 : -1;
                setPaletteIndex((index) => (Math.min(index, paletteItems.length - 1) + delta + paletteItems.length) % Math.max(1, paletteItems.length));
              }
              if (event.key === 'Enter' && activeEntry) addFromPalette(activeEntry);
            }}
          />
          <div className="graphPaletteBody">
            {/* Grouped like Unreal's menu when nothing is typed (Recent first); one ranked list as
                soon as something is. Every heading is a signpost, not a disclosure. */}
            <ul className="graphPaletteList" role="listbox" aria-label="Node types">
              {paletteSections.map((section) => (
                <li key={section.title} className="graphPaletteGroup">
                  <span className="graphPaletteHeading">{section.title}</span>
                  <ul>
                    {section.entries.map((entry) => {
                      const flatIndex = paletteItems.findIndex((item) => item.section === section.title && item.entry.key === entry.key);
                      const active = flatIndex === Math.min(paletteIndex, paletteItems.length - 1);
                      return (
                        <li key={entry.key}>
                          <button
                            type="button"
                            role="option"
                            aria-selected={active}
                            className={active ? 'active' : undefined}
                            onPointerEnter={() => setPaletteIndex(flatIndex)}
                            onClick={() => addFromPalette(entry)}
                          >
                            <strong>{entry.title}</strong>
                            {paletteQuery.trim() && <em className="graphPaletteWhere">{entry.groupTitle}</em>}
                            <span>{entry.summary}</span>
                          </button>
                          {entry.kind === 'snippet' && (
                            <button
                              type="button"
                              className="graphPaletteRemove"
                              aria-label={`Remove ${entry.title} from My nodes`}
                              title="Remove from My nodes"
                              onClick={() => setSnippets((list) => {
                                const next = removeSnippet(list, entry.ref);
                                saveSnippets(next);
                                return next;
                              })}
                            >
                              <X size={11} />
                            </button>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                </li>
              ))}
              {paletteItems.length === 0 && <li className="graphPaletteEmpty">No node matches that.</li>}
            </ul>
            {activeEntry && (
              <aside className="graphPaletteDetail" aria-live="polite">
                <strong>{activeEntry.title}</strong>
                <p>{activeEntry.description ?? activeEntry.summary}</p>
                {activeEntry.keywords.length > 0 && <p className="graphPaletteAlso">Also found as: {activeEntry.keywords.slice(0, 6).join(', ')}</p>}
                {activeHotkey && <p className="graphPaletteAlso">Hold <kbd>{activeHotkey}</kbd> and click the grid to place one.</p>}
                {activeEntry.kind === 'recipe' && <p className="graphPaletteAlso">Adds several nodes, already wired.</p>}
              </aside>
            )}
          </div>
        </div>
      )}

      {/* The menu is portalled to the body, but React still bubbles its events up through here;
          without this a click on an item would reach the canvas first and close the menu. */}
      {menu && (
        <div
          className="graphMenuHost"
          onPointerDown={(event) => event.stopPropagation()}
          onKeyDown={(event) => event.stopPropagation()}
          onDoubleClick={(event) => event.stopPropagation()}
        >
          <ContextMenu x={menu.x} y={menu.y} sections={menu.sections} onClose={() => setMenu(null)} label="Graph menu" />
        </div>
      )}
    </div>
  );
}
