import {
  AlertTriangle,
  Check,
  ChevronDown,
  ChevronUp,
  Gauge,
  ImageIcon,
  LayoutGrid,
  ListOrdered,
  Maximize,
  Minimize,
  Pause,
  Play,
  Redo2,
  RefreshCw,
  RotateCcw,
  Scan,
  Undo2,
  Wand2,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import type { CompiledShader, GxMaterialDoc, GxMaterialRef, GxTextureSummary, ShaderGraphPreset } from '../../lib/gxMaterial';
import { Button, EmptyState, IconButton, MenuSurface } from '../components';
import { GraphEditor, type GraphEditOptions } from './GraphEditor';
import { StagesTable } from './StagesTable';
import type { EditorShaderGraph } from './graphModel';
import type { MaterialDocChange } from './MaterialInspector';
import { describeShader } from './materialDoc';
import { nodeTitle } from './graphModel';
import { nodesOfStage, shaderStats, sortedDiagnostics, stagesOfNodes, type StatBudget } from './graphStats';
import { useArchiveTextures } from './useArchiveTextures';
import { useRemembered } from './useRemembered';

/** Whether the viewport shows what the editor holds: waiting for a pause, rebuilding, or in step. */
export type PreviewPhase = 'idle' | 'pending' | 'rebuilding';

/** Whether the compiled steps are shown beside the graph (`stages`) or not (`graph`). */
export type MaterialDockTab = 'graph' | 'stages';

export interface ShaderGraphDockProps {
  open: boolean;
  height: number;
  collapsedHeight: number;
  resizing: boolean;
  onBeginResize: (event: ReactPointerEvent<HTMLElement>) => void;
  onResetSize: () => void;
  onToggleOpen: () => void;

  /**
   * Whether the Steps table is shown beside the graph. Optional: without it the dock remembers the
   * toggle itself.
   */
  tab?: MaterialDockTab;
  onChangeTab?: (tab: MaterialDockTab) => void;
  materialRef: GxMaterialRef | null;
  doc: GxMaterialDoc | null;
  graph: EditorShaderGraph | null;
  compiled: CompiledShader | null;
  /**
   * True once the graph has been edited, at which point it — not the material's stored stages —
   * is what gets written. Until then the dock shows the material's own stages, because a freshly
   * decompiled graph is a view of them and its compile is only a round trip.
   */
  graphDrivesMaterial: boolean;
  presets: ShaderGraphPreset[];
  /** Drives the dock's own Undo and Redo buttons. Leave them out (or set `hideHistory`) when the host has its own. */
  historyState?: { undo: number; redo: number };
  textures: readonly GxTextureSummary[];
  archivePath: string;
  archiveBytes: Uint8Array | null;
  onChangeGraph: (graph: EditorShaderGraph, options?: GraphEditOptions) => void;
  /** Ctrl+Z / Ctrl+Y inside the graph, and the dock's buttons unless `hideHistory`. */
  onUndo: () => void;
  onRedo: () => void;
  /** The host shows Undo and Redo itself (one stack for material and graph), so the dock does not. */
  hideHistory?: boolean;
  /** The host has its own play button, so the dock never shows `playback`'s. */
  hidePlayback?: boolean;
  onResetFromStages: () => void;
  /** Re-reads the material's steps into a fresh graph; offered on every "Special step" card. */
  onConvertRawStages: () => void;
  /** True when that fresh read would leave fewer read-only cards than the graph on screen. */
  rawStagesConvertible: boolean;
  onApplyPreset: (presetId: string) => void;
  onAutoLayout: () => void;
  onChangeDoc: MaterialDocChange;
  /** Called whenever the graph's node selection changes, including clearing to `[]`. */
  onSelectionChange?: (nodeIds: string[]) => void;
  /** When `key` changes, the graph selects `nodeIds` and frames them. */
  selectionRequest?: { nodeIds: string[]; key: number } | null;
  /**
   * The state of the viewport preview, shown in the header. Hosts that write straight to a scene
   * of their own (the Model Studio) leave it out.
   */
  preview?: { phase: PreviewPhase; onUpdateNow?: () => void };
  /**
   * Play / pause for the material animations in the viewport — scrolls, flipbooks, colour
   * animations. They play while editing so a change is visible; pausing holds one frame.
   */
  playback?: { playing: boolean; onToggle: () => void };
  /** Shows one node's output in the viewport (right-click a node); null goes back to the material. */
  onPreviewNode?: (nodeId: string | null) => void;
  previewNodeId?: string | null;
  /** A sentence for the host's status line (what a paste had to do, a saved snippet). */
  onStatus?: (message: string) => void;
}

/**
 * The shader graph panel. The header is one row: the graph's tools (Looks, undo/redo unless the
 * host owns them, auto layout, frame, reset, node previews, the compiled-steps toggle,
 * fullscreen) and on the right the status: how many steps and textures the material draws with,
 * or the first error when the graph does not compile (the material keeps the last steps that did).
 */
export function ShaderGraphDock({
  open,
  height,
  collapsedHeight,
  resizing,
  onBeginResize,
  onResetSize,
  onToggleOpen,
  tab,
  onChangeTab,
  materialRef,
  doc,
  graph,
  compiled,
  graphDrivesMaterial,
  presets,
  historyState,
  textures,
  archivePath,
  archiveBytes,
  onChangeGraph,
  onUndo,
  onRedo,
  hideHistory = false,
  hidePlayback = false,
  onResetFromStages,
  onConvertRawStages,
  rawStagesConvertible,
  onApplyPreset,
  onAutoLayout,
  onChangeDoc,
  onSelectionChange,
  selectionRequest,
  preview,
  playback,
  onPreviewNode,
  previewNodeId,
  onStatus,
}: ShaderGraphDockProps) {
  const [fitRequest, setFitRequest] = useState(0);
  const [ownStages, setOwnStages] = useRemembered('mkw.graph.stages', false);
  const stagesShown = tab !== undefined ? tab === 'stages' : ownStages;
  const setStagesShown = useCallback(
    (shown: boolean) => {
      if (onChangeTab) onChangeTab(shown ? 'stages' : 'graph');
      else setOwnStages(shown);
    },
    [onChangeTab, setOwnStages],
  );
  const [fullscreen, setFullscreen] = useState(false);
  const [statsOpen, setStatsOpen] = useState(false);
  const [previews, setPreviews] = useRemembered('mkw.graph.previews', false);
  const textureInfos = useArchiveTextures(archiveBytes, textures);

  // The graph's selection as last reported, for the Stages tab's highlight; and the dock's own
  // selection requests (a diagnostic or a stage clicked), merged with the host's.
  const [selection, setSelection] = useState<string[]>([]);
  const [request, setRequest] = useState<{ nodeIds: string[]; key: number } | null>(null);
  const requestKeyRef = useRef(0);
  useEffect(() => {
    if (!selectionRequest) return;
    requestKeyRef.current += 1;
    setRequest({ nodeIds: selectionRequest.nodeIds, key: requestKeyRef.current });
  }, [selectionRequest]);
  const reportSelection = useCallback((nodeIds: string[]) => {
    setSelection(nodeIds);
    onSelectionChange?.(nodeIds);
  }, [onSelectionChange]);
  const selectNodes = useCallback((nodeIds: string[]) => {
    requestKeyRef.current += 1;
    setRequest({ nodeIds, key: requestKeyRef.current });
    setSelection(nodeIds);
    onSelectionChange?.(nodeIds);
  }, [onSelectionChange]);

  // Fullscreen is a view of the graph; Escape leaves it unless something inside wants the key.
  useEffect(() => {
    if (!fullscreen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      if (document.querySelector('.graphPalette, .uiMenu')) return;
      setFullscreen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [fullscreen]);

  const error = compiled?.diagnostics.find((diagnostic) => diagnostic.severity === 'error') ?? null;
  const warningCount = compiled?.diagnostics.filter((diagnostic) => diagnostic.severity === 'warning').length ?? 0;
  // Which stage list the material actually draws with right now.
  const stages = graphDrivesMaterial && compiled?.ok ? compiled.tevStages : (doc?.tevStages ?? []);
  const status = compiled && !compiled.ok && graphDrivesMaterial
    ? `Not compiling — ${error?.message ?? 'the graph is invalid'}`
    : doc
      ? describeShader(stages.length, doc.samplers.length)
      : '';
  const showGraphTools = open && materialRef;
  const showHistory = !hideHistory && historyState !== undefined;
  const stats = useMemo(() => (doc ? shaderStats(compiled, doc, graphDrivesMaterial) : []), [compiled, doc, graphDrivesMaterial]);
  const highlightedStages = useMemo(() => stagesOfNodes(compiled, selection), [compiled, selection]);
  const diagnostics = useMemo(() => sortedDiagnostics(compiled?.diagnostics ?? []), [compiled]);
  const contextKey = materialRef ? `${materialRef.archivePath}|${materialRef.modelName}|${materialRef.materialName}` : '';
  const expanded = open && fullscreen;

  return (
    <section
      className={[
        open ? 'contentBrowser' : 'contentBrowser collapsed',
        'materialDock',
        resizing && 'resizing',
        expanded && 'materialDock--fullscreen',
      ].filter(Boolean).join(' ')}
      style={expanded ? undefined : { height: `${open ? height : collapsedHeight}px` }}
      aria-label="Shader graph"
    >
      {!expanded && (
        <div
          className="contentBrowserResizeHandle"
          onPointerDown={onBeginResize}
          onDoubleClick={onResetSize}
          role="separator"
          aria-orientation="horizontal"
          aria-label="Resize the shader graph"
          title="Drag to resize · double-click to reset"
        />
      )}
      <header className="browserHeader materialDockHeader">
        <div className="materialDockTitle">
          <h2>Shader graph</h2>
        </div>

        {showGraphTools && (
          <div className="materialDockTools" role="toolbar" aria-label="Graph tools">
            {presets.length > 0 && <PresetMenu presets={presets} onApplyPreset={onApplyPreset} />}
            {showHistory && (
              <>
                <span className="materialDockDivider" aria-hidden="true" />
                <IconButton size="sm" variant="ghost" icon={<Undo2 size={14} />} tooltip="Undo" shortcut="Ctrl+Z" disabled={historyState!.undo === 0} disabledReason="Nothing to undo." onClick={onUndo} />
                <IconButton size="sm" variant="ghost" icon={<Redo2 size={14} />} tooltip="Redo" shortcut="Ctrl+Y" disabled={historyState!.redo === 0} disabledReason="Nothing to redo." onClick={onRedo} />
              </>
            )}
            <span className="materialDockDivider" aria-hidden="true" />
            <Button
              size="sm"
              variant="ghost"
              icon={<LayoutGrid size={13} />}
              tooltip="Lay the nodes out left to right, ending at the Material node"
              onClick={() => {
                onAutoLayout();
                setFitRequest((value) => value + 1);
              }}
            >
              Auto layout
            </Button>
            <IconButton size="sm" variant="ghost" icon={<Scan size={14} />} tooltip="Frame the whole graph" shortcut="Home" onClick={() => setFitRequest((value) => value + 1)} />
            <IconButton
              size="sm"
              variant="ghost"
              icon={<RotateCcw size={14} />}
              tooltip="Reset: rebuild the graph from the material's stages"
              onClick={onResetFromStages}
            />
            <span className="materialDockDivider" aria-hidden="true" />
            <IconButton
              size="sm"
              variant="ghost"
              icon={<ImageIcon size={14} />}
              tooltip={previews ? 'Hide the preview swatch on each node' : 'Show a preview swatch on each node'}
              active={previews}
              onClick={() => setPreviews(!previews)}
            />
            <IconButton
              size="sm"
              variant="ghost"
              icon={<ListOrdered size={14} />}
              tooltip={stagesShown ? 'Hide the compiled steps' : 'Show the steps the graph compiles to'}
              active={stagesShown}
              onClick={() => setStagesShown(!stagesShown)}
            />
            <IconButton
              size="sm"
              variant="ghost"
              icon={fullscreen ? <Minimize size={14} /> : <Maximize size={14} />}
              tooltip={fullscreen ? 'Leave fullscreen' : 'Fullscreen graph'}
              shortcut={fullscreen ? 'Esc' : undefined}
              active={fullscreen}
              onClick={() => {
                setFullscreen((value) => !value);
                setFitRequest((value) => value + 1);
              }}
            />
          </div>
        )}

        <div className="materialDockStatus">
          {playback && !hidePlayback && materialRef && (
            <IconButton
              size="sm"
              variant="ghost"
              icon={playback.playing ? <Pause size={14} /> : <Play size={14} />}
              tooltip={playback.playing ? 'Pause the animations in the viewport' : 'Play the animations in the viewport'}
              active={!playback.playing}
              onClick={playback.onToggle}
            />
          )}
          {preview && materialRef && <PreviewIndicator phase={preview.phase} onUpdateNow={preview.onUpdateNow} />}
          {error && graphDrivesMaterial && <AlertTriangle size={13} className="materialDockStatusIcon" aria-hidden="true" />}
          <span className={error && graphDrivesMaterial ? 'materialDockStatusText error' : 'materialDockStatusText'} title={status}>{status}</span>
          {doc && materialRef && (
            <button
              type="button"
              className={['materialStatsButton', statsOpen && 'active'].filter(Boolean).join(' ')}
              aria-expanded={statsOpen}
              title="What this shader costs, and every message about it"
              onClick={() => setStatsOpen((value) => !value)}
            >
              <Gauge size={12} aria-hidden="true" />
              {stats.filter((entry) => entry.id === 'steps' || entry.used > 0).slice(0, 3).map((entry) => (
                <StatChip key={entry.id} entry={entry} />
              ))}
              {warningCount > 0 && <span className="materialTag">{warningCount} note{warningCount === 1 ? '' : 's'}</span>}
            </button>
          )}
          {!expanded && (
            <IconButton
              size="sm"
              variant="ghost"
              icon={open ? <ChevronDown size={15} /> : <ChevronUp size={15} />}
              tooltip={open ? 'Hide the shader panel' : 'Show the shader panel'}
              onClick={onToggleOpen}
            />
          )}
        </div>
      </header>

      {open && statsOpen && doc && materialRef && (
        <StatsPopover
          stats={stats}
          diagnostics={diagnostics}
          titleOf={(nodeId) => {
            const node = graph?.nodes.find((entry) => entry.id === nodeId);
            return node ? nodeTitle(node, graph, doc) : null;
          }}
          onPick={(nodeId) => {
            selectNodes([nodeId]);
            setStatsOpen(false);
          }}
          onClose={() => setStatsOpen(false)}
        />
      )}

      {open && (
        <div className={stagesShown ? 'materialDockBody has-stages' : 'materialDockBody'}>
          {!materialRef || !doc ? (
            <EmptyState icon={<Wand2 size={22} />} title="No material selected" />
          ) : graph ? (
            <>
              <GraphEditor
                graph={graph}
                doc={doc}
                compiled={compiled}
                textures={textureInfos}
                archivePath={archivePath}
                archiveBytes={archiveBytes}
                onChangeGraph={onChangeGraph}
                onChangeDoc={onChangeDoc}
                onUndo={onUndo}
                onRedo={onRedo}
                onConvertRawStages={onConvertRawStages}
                rawStagesConvertible={rawStagesConvertible}
                fitRequest={fitRequest}
                contextKey={contextKey}
                onSelectionChange={reportSelection}
                selectionRequest={request}
                previews={previews}
                onPreviewNode={onPreviewNode}
                previewNodeId={previewNodeId}
                onStatus={onStatus}
                emptyAction={presets.length > 0 ? <PresetMenu presets={presets} onApplyPreset={onApplyPreset} variant="default" /> : undefined}
              />
              {stagesShown && (
                <aside className="materialDockStages" aria-label="Compiled steps">
                  <StagesTable
                    stages={stages}
                    highlighted={highlightedStages}
                    onPickStage={(stage) => selectNodes(nodesOfStage(compiled, stage))}
                  />
                </aside>
              )}
            </>
          ) : (
            <EmptyState icon={<Wand2 size={22} />} title="Reading the material" />
          )}
        </div>
      )}
    </section>
  );
}

/** "Steps 5/16", coloured as the budget fills. */
function StatChip({ entry }: { entry: StatBudget }) {
  return (
    <span className={`materialStatChip is-${entry.tone}`} title={entry.help}>
      {entry.label} {entry.used}/{entry.limit}
    </span>
  );
}

/**
 * Unreal's Stats panel: every budget as a bar, then every message the compiler has about the
 * graph, errors first. Clicking a message selects the node it is about.
 */
function StatsPopover({
  stats,
  diagnostics,
  titleOf,
  onPick,
  onClose,
}: {
  stats: StatBudget[];
  diagnostics: ReturnType<typeof sortedDiagnostics>;
  titleOf: (nodeId: string) => string | null;
  onPick: (nodeId: string) => void;
  onClose: () => void;
}) {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);
  return (
    <aside className="materialStats" role="dialog" aria-label="Shader stats" data-graph-overlay>
      <header className="materialStatsHeader">
        <strong>Stats</strong>
        <IconButton size="sm" variant="ghost" icon={<ChevronUp size={13} />} tooltip="Close" onClick={onClose} />
      </header>
      <ul className="materialStatsBudgets">
        {stats.map((entry) => (
          <li key={entry.id} className={`is-${entry.tone}`} title={entry.help}>
            <span>{entry.label}</span>
            <span className="materialStatsBar" aria-hidden="true">
              <i style={{ width: `${Math.min(100, (entry.used / entry.limit) * 100)}%` }} />
            </span>
            <span className="materialStatsCount">{entry.used} of {entry.limit}</span>
          </li>
        ))}
      </ul>
      <strong className="materialStatsTitle">{diagnostics.length === 0 ? 'No messages' : `Messages (${diagnostics.length})`}</strong>
      {diagnostics.length > 0 && (
        <ul className="materialStatsMessages">
          {diagnostics.map((diagnostic, index) => {
            const title = diagnostic.nodeId ? titleOf(diagnostic.nodeId) : null;
            return (
              <li key={index} className={diagnostic.severity === 'error' ? 'is-error' : 'is-warning'}>
                <AlertTriangle size={12} aria-hidden="true" />
                {diagnostic.nodeId && title ? (
                  <button type="button" onClick={() => onPick(diagnostic.nodeId!)} title="Show this node">
                    <strong>{title}</strong> {diagnostic.message}
                  </button>
                ) : (
                  <span>{diagnostic.message}</span>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </aside>
  );
}

/** "Updating preview…" while the viewport is waiting for a pause, "Preview up to date" otherwise. */
function PreviewIndicator({ phase, onUpdateNow }: { phase: PreviewPhase; onUpdateNow?: () => void }) {
  if (phase === 'idle') {
    return (
      <span className="materialPreviewState is-idle" title="The viewport shows your latest changes.">
        <Check size={12} aria-hidden="true" />
        Preview up to date
      </span>
    );
  }
  const waiting = phase === 'pending';
  return (
    <span
      className="materialPreviewState is-busy"
      role="status"
      title={waiting ? 'The viewport updates a moment after you stop changing things.' : 'Building the track again with your changes.'}
    >
      <RefreshCw size={12} className="materialPreviewSpin" aria-hidden="true" />
      {waiting ? 'Updating preview…' : 'Rebuilding preview…'}
      {waiting && onUpdateNow && (
        <button type="button" className="materialPreviewNow" onClick={onUpdateNow}>
          Now
        </button>
      )}
    </span>
  );
}

/**
 * The presets, one menu instead of a row of chips: still one click to open and one to pick, but it
 * no longer takes a strip of the graph's height. Each item says what the preset makes.
 */
function PresetMenu({
  presets,
  onApplyPreset,
  variant = 'ghost',
}: {
  presets: ShaderGraphPreset[];
  onApplyPreset: (presetId: string) => void;
  variant?: 'ghost' | 'default';
}) {
  const buttonRef = useRef<HTMLButtonElement | null>(null);
  const [anchor, setAnchor] = useState<{ top: number; left: number; bottom: number; right: number } | null>(null);
  // The menu closes on any press outside it, the button included; without this, pressing the
  // button to close the menu would close it and then open it again on the click.
  const closedAtRef = useRef(0);
  return (
    <>
      <Button
        ref={buttonRef}
        size="sm"
        variant={variant}
        icon={<Wand2 size={13} />}
        active={anchor !== null}
        tooltip="Replace this graph with one of the ready-made looks"
        aria-haspopup="menu"
        aria-expanded={anchor !== null}
        onClick={() => {
          if (performance.now() - closedAtRef.current < 250) return;
          const rect = buttonRef.current?.getBoundingClientRect();
          if (rect) setAnchor({ top: rect.top, left: rect.left, bottom: rect.bottom + 4, right: rect.right });
        }}
      >
        Looks
      </Button>
      {anchor && (
        <MenuSurface
          anchor={anchor}
          label="Looks"
          minWidth={280}
          onClose={() => {
            closedAtRef.current = performance.now();
            setAnchor(null);
          }}
          sections={[
            {
              id: 'presets',
              title: 'Start from a look',
              items: presets.map((preset) => ({
                id: preset.id,
                label: (
                  <span className="materialPresetItem">
                    <strong>{preset.title}</strong>
                    <span>{preset.description}</span>
                  </span>
                ),
                onSelect: () => onApplyPreset(preset.id),
              })),
            },
          ]}
        />
      )}
    </>
  );
}
