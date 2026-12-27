import { ChevronDown, ChevronRight, Filter, FolderOpen, LayoutGrid, Library, Search, Star, Upload, X } from 'lucide-react';
import { modelFiles } from '../model/modelPort';
import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type DragEvent as ReactDragEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
} from 'react';
import { createPortal } from 'react-dom';
import type { LibraryAsset } from '../../lib/assetLibrary';
import type { AppendableKmpSection } from '../../lib/kmp';
import type { NoclipBrresSummary } from '../../lib/noclipBrres';
import { getObjFlowResourceNames, type CommonResourceArchive } from '../../lib/objflow';
import { selectThumbnailModelNames } from '../../lib/thumbnail';
import type { TrackDocument } from '../../lib/track';
import { Button } from '../components/Button';
import { EmptyState } from '../components/EmptyState';
import { ContextMenu, MenuSurface, type MenuItem, type MenuSection } from '../components/Menu';
import { TreeView, type TreeNode } from '../components/TreeView';
import { getObjectInfo } from '../objects/objectInfo';
import { ASSET_TYPE_ICONS, folderIcon } from './assetIcons';
import {
  ASSET_TYPE_LABELS,
  browserEntryDetail,
  browserEntryDrag,
  browserEntryHint,
  buildLibraryEntries,
  buildMarkerEntries,
  buildObjectEntries,
  buildPlacedOnlyObjectEntries,
  buildTrackAssetEntries,
  chosenObjectId,
  objectResourceNames,
  type AssetType,
  type BrowserEntry,
  type ObjectEntry,
  type TextureEntry,
} from './browserEntries';
import {
  buildFolderTree,
  DEFAULT_FOLDER_ID,
  findFolder,
  flattenFolderIds,
  folderPath,
  pushRecent,
  readStoredFavourites,
  readStoredRecent,
  ROOT_FOLDERS,
  storeFavourites,
  storeRecent,
  visibleEntries,
  type BrowserFolderNode,
  type BrowserSources,
} from './browserFolders';
import { EntryThumbnail } from './EntryThumbnail';
import { trackModels } from './objectPreview';
import { useTrackArchives, type TrackArchive } from './useTrackArchives';
import './contentBrowser.css';

const TILE_SIZE_KEY = 'mkw.editor.browserTileSize.v1';
const FOLDER_KEY = 'mkw.editor.browserFolder.v2';
const MIN_TILE_SIZE = 72;
const MAX_TILE_SIZE = 200;
const DEFAULT_TILE_SIZE = 96;
const TOOLTIP_DELAY_MS = 450;
const NO_ASSETS: readonly LibraryAsset[] = [];
const ALL_TYPES: AssetType[] = ['object', 'marker', 'model', 'material', 'texture', 'library'];

/** Which track material or model an action is about. */
export interface TrackMaterialRef {
  archivePath: string;
  modelName: string;
  materialIndex: number;
}

export interface TrackModelRef {
  archivePath: string;
  modelName: string;
}

/** What the browser can do beyond dragging tiles into the viewport. Optional callbacks hide their menu items. */
export interface ContentBrowserActions {
  /** Adds `.brres` files to My Assets (the drop zone and the Import button call this). */
  importLibraryFiles: (files: File[]) => void;
  removeLibraryAsset: (id: string) => void;
  renameLibraryAsset: (id: string, name: string) => void;
  /** Downloads a library archive as it was imported. */
  exportLibraryAsset: (id: string) => void;
  /** Downloads a track archive, or one of its models as a standalone `.brres` when `modelName` is set. */
  exportTrackAsset: (path: string, modelName: string | null) => void;
  /** Copies a track archive, or one of its models, into My Assets. */
  saveTrackAssetToLibrary: (path: string, modelName: string | null) => void;
  // single click chooses the brush, double click places at the requested point
  chooseObject?: (objectId: number) => void;
  placeObject?: (objectId: number) => void;
  /** Adds a track marker (start position, checkpoint, ...) at the centre of the view. */
  placeMarker?: (section: AppendableKmpSection) => void;
  /** Places a My Assets model at the centre of the view. */
  placeLibraryAsset?: (assetId: string) => void;
  /** Selects every placed object with one of these ids ("Select all placed"). */
  selectPlacedObjects?: (objectIds: number[]) => void;
  /** Opens a track material in the material editor. */
  openMaterial?: (material: TrackMaterialRef) => void;
  duplicateMaterial?: (material: { archivePath: string; modelName: string; materialName: string }) => TrackMaterialRef | null;
  /** Opens a track model in Model Studio. */
  openModel?: (model: TrackModelRef) => void;
}

export interface ContentBrowserProps {
  track: TrackDocument | null;
  commonArchive: CommonResourceArchive | null;
  commonBrresSummaries: Record<string, NoclipBrresSummary>;
  /** The user's imported `.brres` library (My Assets). */
  libraryAssets?: readonly LibraryAsset[];
  /** Import / export / place / open. Without it the browser only browses and drags. */
  actions?: ContentBrowserActions;

  /**
   * Opens a folder from outside (the toolbar's Add > Object opens "Objects"). A new `token`
   * re-applies the same folder after the user has moved away.
   */
  folderRequest?: { folderId: string; token: number } | null;
}

function readNumber(key: string, fallback: number, min: number, max: number): number {
  try {
    const parsed = Number(window.localStorage.getItem(key));
    return Number.isFinite(parsed) && parsed >= min && parsed <= max ? parsed : fallback;
  } catch {
    return fallback;
  }
}

function readString(key: string, fallback: string): string {
  try {
    return window.localStorage.getItem(key) ?? fallback;
  } catch {
    return fallback;
  }
}

function writeString(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // A preference; losing it is fine.
  }
}

function dragHasFiles(event: ReactDragEvent<HTMLElement>): boolean {
  return Array.from(event.dataTransfer.types ?? []).includes('Files');
}

function entryTypeLabel(entry: BrowserEntry): string {
  return entry.kind === 'object' ? `${ASSET_TYPE_LABELS.object} · ${entry.category}` : ASSET_TYPE_LABELS[entry.kind];
}

/**
 * The Content Browser: a source tree, a breadcrumb + search + filter bar and a tile grid of
 * every asset — game objects, track markers, the track's own models, materials and textures,
 * and the user's imported models. Drag a tile into the viewport to place it, double-click to
 * place or open it, right-click for everything else.
 */
export function ContentBrowser(props: ContentBrowserProps) {
  const { track, commonArchive, commonBrresSummaries, actions } = props;
  const libraryAssets = props.libraryAssets ?? NO_ASSETS;

  const gridRef = useRef<HTMLDivElement | null>(null);
  const searchRef = useRef<HTMLInputElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const filterButtonRef = useRef<HTMLButtonElement | null>(null);
  const tooltipTimer = useRef<number | null>(null);

  const [folderId, setFolderId] = useState(() => readString(FOLDER_KEY, DEFAULT_FOLDER_ID));
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set([ROOT_FOLDERS.objects, ROOT_FOLDERS.track]));
  const [search, setQuery] = useState<string | TextureEntry>('');
  const query = typeof search === 'string' ? search : (search.displayName ?? search.name);
  const [types, setTypes] = useState<Set<AssetType>>(() => new Set());
  const [tileSize, setTileSize] = useState(() => readNumber(TILE_SIZE_KEY, DEFAULT_TILE_SIZE, MIN_TILE_SIZE, MAX_TILE_SIZE));
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const revealCopy = useRef<string | null>(null);
  const [chosenVariants, setChosenVariants] = useState<Map<string, number>>(() => new Map());
  const [favourites, setFavourites] = useState<Set<string>>(() => new Set(readStoredFavourites()));
  const [recent, setRecent] = useState<string[]>(readStoredRecent);
  const [contextMenu, setContextMenu] = useState<{ x: number; y: number; entryId: string } | null>(null);
  const [variantMenu, setVariantMenu] = useState<{ rect: DOMRect; entryId: string } | null>(null);
  const [filterMenuOpen, setFilterMenuOpen] = useState(false);
  const [tooltip, setTooltip] = useState<{ entryId: string; rect: DOMRect } | null>(null);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [dropping, setDropping] = useState(false);

  useEffect(() => writeString(TILE_SIZE_KEY, String(tileSize)), [tileSize]);
  useEffect(() => writeString(FOLDER_KEY, folderId), [folderId]);
  useEffect(() => storeFavourites(favourites), [favourites]);
  useEffect(() => storeRecent(recent), [recent]);

  function openFolder(id: string) {
    setFolderId(id);
    setQuery('');
    setTypes(new Set());
  }

  const requestToken = props.folderRequest?.token;
  useEffect(() => {
    if (!props.folderRequest) return;
    openFolder(props.folderRequest.folderId);
    setExpanded((current) => new Set([...current, props.folderRequest!.folderId.split('/')[0]]));
    // Only a new request moves the browser.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [requestToken]);

  // Freshly imported models: show them.
  const libraryCount = useRef(libraryAssets.length);
  useEffect(() => {
    if (libraryAssets.length > libraryCount.current) {
      openFolder(ROOT_FOLDERS.library);
    }
    libraryCount.current = libraryAssets.length;
  }, [libraryAssets.length]);

  const objFlow = commonArchive?.objFlow ?? null;
  const placedObjectIds = useMemo(
    () => new Set((track?.kmp?.entities ?? []).filter((entity) => entity.section === 'GOBJ' && entity.objectId !== undefined).map((entity) => entity.objectId!)),
    [track?.kmp],
  );
  const objects = useMemo(() => {
    const known = buildObjectEntries(objFlow);
    return [...known, ...buildPlacedOnlyObjectEntries(placedObjectIds, known)];
  }, [objFlow, placedObjectIds]);
  const markers = useMemo(() => buildMarkerEntries(), []);

  const includesTrack = types.size === 0 || types.has('model') || types.has('material') || types.has('texture');
  const wantsTrackAssets = includesTrack && (folderId === 'all' || folderId.startsWith(ROOT_FOLDERS.track) || query.trim().length > 0);
  const { archives, loading: archivesLoading } = useTrackArchives(track, wantsTrackAssets);
  const archivesByPath = useMemo(() => new Map<string, TrackArchive>(archives.map((archive) => [archive.info.path, archive])), [archives]);
  const objectNameForResource = useMemo(() => objectResourceNames(objFlow), [objFlow]);
  const trackAssets = useMemo(
    () => buildTrackAssetEntries(archives.map((archive) => archive.info), objectNameForResource, archivesByPath),
    [archives, archivesByPath, objectNameForResource],
  );
  /** The track's own copy of an object's model, which Model Studio can open. */
  const trackModelForObject = (objectId: number): TrackModelRef | null => {
    const flow = objFlow?.byId.get(objectId);
    if (!flow || !track) return null;
    const files = trackModels(track);
    const path = getObjFlowResourceNames(flow)
      .map((resource) => files?.get(resource.toLowerCase())?.path)
      .find((candidate) => candidate && track.brresSummaries[candidate]?.models.length !== 0);
    if (!path) return null;
    const base = (path.split('/').pop() ?? path).replace(/\.brres$/i, '');
    const names = track.brresSummaries[path]?.models.map((model) => model.name) ?? [];
    const modelName = selectThumbnailModelNames(names, base)[0] ?? base;
    return { archivePath: path, modelName };
  };
  const library = useMemo(() => buildLibraryEntries(libraryAssets), [libraryAssets]);

  const sources = useMemo<BrowserSources>(
    () => ({
      objects,
      markers,
      ...trackAssets,
      library,
      favourites,
      recent,
      placedObjectIds,
      hasTrack: track !== null,
    }),
    [favourites, library, markers, objects, placedObjectIds, recent, track, trackAssets],
  );
  const tree = useMemo(() => buildFolderTree(sources), [sources]);
  const activeFolderId = (folderId === 'all' || findFolder(tree, folderId)) ? folderId : DEFAULT_FOLDER_ID;
  const entries = useMemo(() => visibleEntries(activeFolderId, sources, search, types), [activeFolderId, search, sources, types]);
  const entriesById = useMemo(() => new Map(entries.map((entry) => [entry.id, entry])), [entries]);
  const searching = query.trim().length > 0;

  useLayoutEffect(() => {
    const id = revealCopy.current;
    if (!id) return;
    if (entriesById.has(id)) {
      const tile = tileElements().find((element) => element.dataset.entryId === id);
      tile?.focus({ preventScroll: true });
      tile?.scrollIntoView({ block: 'nearest' });
    }
    if (!archivesLoading || entriesById.has(id)) revealCopy.current = null;
  }, [entriesById, archivesLoading]);

  useLayoutEffect(() => {
    if (gridRef.current) gridRef.current.scrollTop = 0;
    hideTooltip();
    setRenamingId(null);
  }, [activeFolderId, search, types, track?.sourceId]);

  const treeNodes = useMemo(() => {
    const toNode = (node: BrowserFolderNode): TreeNode<string> => {
      const Icon = folderIcon(node.icon, node.category);
      return {
        id: node.id,
        label: node.label,
        detail: archivesLoading && node.id.startsWith(ROOT_FOLDERS.track) ? '…' : String(node.count),
        icon: <Icon size={14} aria-hidden="true" />,
        data: node.id,
        children: node.children?.map(toNode),
      };
    };
    return tree.map(toNode);
  }, [tree, archivesLoading]);

  // ----- Actions -----

  function rememberUse(entry: BrowserEntry) {
    if (entry.kind === 'object') setRecent((current) => pushRecent(current, entry.family));
  }

  function toggleFavourite(entry: ObjectEntry) {
    setFavourites((current) => {
      const next = new Set(current);
      if (next.has(entry.family)) next.delete(entry.family);
      else next.add(entry.family);
      return next;
    });
  }

  function canActivate(entry: BrowserEntry): boolean {
    switch (entry.kind) {
      case 'object':
        return Boolean(actions?.placeObject);
      case 'marker':
        return Boolean(actions?.placeMarker);
      case 'library':
        return Boolean(actions?.placeLibraryAsset) && entry.asset.models.length > 0;
      case 'material':
        return Boolean(actions?.openMaterial);
      case 'model':
        return Boolean(actions?.openModel);
      case 'texture':
        return false;
    }
  }

  function activate(entry: BrowserEntry) {
    hideTooltip();
    switch (entry.kind) {
      case 'object':
        actions?.placeObject?.(chosenObjectId(entry, chosenVariants));
        rememberUse(entry);
        return;
      case 'marker':
        actions?.placeMarker?.(entry.section);
        return;
      case 'library':
        if (entry.asset.models.length > 0) actions?.placeLibraryAsset?.(entry.asset.id);
        return;
      case 'material':
        actions?.openMaterial?.({ archivePath: entry.archivePath, modelName: entry.modelName, materialIndex: entry.materialIndex });
        return;
      case 'model':
        actions?.openModel?.({ archivePath: entry.archivePath, modelName: entry.modelName });
        return;
      case 'texture':
        return;
    }
  }

  function contextSections(entry: BrowserEntry): MenuSection[] {
    const sections: MenuSection[] = [];
    const activateItem = (label: string): MenuItem => ({ id: 'activate', label, disabled: !canActivate(entry), onSelect: () => activate(entry) });
    switch (entry.kind) {
      case 'object': {
        const placed = entry.variants.filter((variant) => placedObjectIds.has(variant.objectId)).map((variant) => variant.objectId);
        sections.push({
          id: 'main',
          items: [
            activateItem('Place at view centre'),
            {
              id: 'favourite',
              label: favourites.has(entry.family) ? 'Remove from Favourites' : 'Add to Favourites',
              icon: <Star size={14} />,
              onSelect: () => toggleFavourite(entry),
            },
            {
              id: 'select-placed',
              label: placed.length > 0 ? `Select all placed in this track` : 'Not placed in this track',
              disabled: placed.length === 0 || !actions?.selectPlacedObjects,
              onSelect: () => actions?.selectPlacedObjects?.(placed),
            },
          ],
        });
        const trackModel = trackModelForObject(chosenObjectId(entry, chosenVariants));
        if (trackModel && actions) {
          sections.push({
            id: 'model',
            items: [
              { id: 'open-model', label: 'Open model in Model Studio', disabled: !actions.openModel, onSelect: () => actions.openModel?.(trackModel) },
              { id: 'export-model', label: 'Export model as .brres', onSelect: () => actions.exportTrackAsset(trackModel.archivePath, trackModel.modelName) },
            ],
          });
        }
        if (entry.variants.length > 1) {
          const current = chosenObjectId(entry, chosenVariants);
          sections.push({
            id: 'variants',
            title: 'Variant',
            items: entry.variants.map((variant) => ({
              id: `variant-${variant.objectId}`,
              label: variant.label,
              checked: variant.objectId === current,
              onSelect: () => {
                setChosenVariants((map) => new Map(map).set(entry.family, variant.objectId));
                actions?.chooseObject?.(variant.objectId);
              },
            })),
          });
        }
        break;
      }
      case 'marker':
        sections.push({ id: 'main', items: [activateItem('Add at view centre')] });
        break;
      case 'model':
        sections.push({
          id: 'main',
          items: [
            activateItem('Open in Model Studio'),
            { id: 'export', label: 'Export as .brres', disabled: !actions, onSelect: () => actions?.exportTrackAsset(entry.archivePath, entry.modelName) },
            { id: 'save', label: 'Save to My Assets', disabled: !actions, onSelect: () => actions?.saveTrackAssetToLibrary(entry.archivePath, entry.modelName) },
          ],
        });
        break;
      case 'material': {
        const items = [activateItem('Open in Model Studio')];
        const duplicate = actions?.duplicateMaterial;
        if (duplicate) items.push({
          id: 'duplicate-material',
          label: 'Duplicate material',
          onSelect: () => {
            const copy = duplicate({ archivePath: entry.archivePath, modelName: entry.modelName, materialName: entry.name });
            if (!copy) return;
            openFolder('track/materials');
            revealCopy.current = `material:${entry.archivePath}:${copy.modelName}:${copy.materialIndex}`;
            setSelectedId(revealCopy.current);
          },
        });
        sections.push({ id: 'main', items });
        break;
      }
      case 'texture':
        sections.push({
          id: 'main',
          items: [
            {
              id: 'users',
              label: 'Show materials that use it',
              onSelect: () => {
                setTypes(new Set());
                setQuery(entry);
              },
            },
          ],
        });
        break;
      case 'library':
        sections.push({
          id: 'main',
          items: [
            activateItem('Place at view centre'),
            { id: 'rename', label: 'Rename', shortcut: 'F2', disabled: !actions, onSelect: () => setRenamingId(entry.id) },
            { id: 'export', label: 'Export .brres', disabled: !actions, onSelect: () => actions?.exportLibraryAsset(entry.asset.id) },
          ],
        });
        sections.push({
          id: 'danger',
          items: [{ id: 'remove', label: 'Remove from My Assets', shortcut: 'Delete', danger: true, disabled: !actions, onSelect: () => actions?.removeLibraryAsset(entry.asset.id) }],
        });
        break;
    }
    return sections;
  }

  // ----- Tooltip -----

  function hideTooltip() {
    if (tooltipTimer.current !== null) window.clearTimeout(tooltipTimer.current);
    tooltipTimer.current = null;
    setTooltip(null);
  }

  function scheduleTooltip(entry: BrowserEntry, element: HTMLElement) {
    if (tooltipTimer.current !== null) window.clearTimeout(tooltipTimer.current);
    tooltipTimer.current = window.setTimeout(() => setTooltip({ entryId: entry.id, rect: element.getBoundingClientRect() }), TOOLTIP_DELAY_MS);
  }

  useEffect(() => () => {
    if (tooltipTimer.current !== null) window.clearTimeout(tooltipTimer.current);
  }, []);

  // ----- Keyboard -----

  function tileElements(): HTMLElement[] {
    return Array.from(gridRef.current?.querySelectorAll<HTMLElement>('.cbTile') ?? []);
  }

  function handleGridKeyDown(event: ReactKeyboardEvent<HTMLDivElement>) {
    if (renamingId) return;
    const tiles = tileElements();
    if (tiles.length === 0) return;
    const current = tiles.indexOf(event.target as HTMLElement);
    if (current < 0) return;
    const entry = entriesById.get(tiles[current]?.dataset.entryId ?? '');
    if (event.key === 'Enter' && entry) {
      event.preventDefault();
      activate(entry);
      return;
    }
    if ((event.key === 'ContextMenu' || (event.key === 'F10' && event.shiftKey)) && entry) {
      event.preventDefault();
      const rect = tiles[current].getBoundingClientRect();
      setContextMenu({ x: rect.left + rect.width / 2, y: rect.top + rect.height / 2, entryId: entry.id });
      return;
    }
    if (entry?.kind === 'library' && actions) {
      if (event.key === 'F2') {
        event.preventDefault();
        setRenamingId(entry.id);
        return;
      }
      if (event.key === 'Delete') {
        event.preventDefault();
        actions.removeLibraryAsset(entry.asset.id);
        return;
      }
    }
    if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return;
    const firstTop = tiles[0].offsetTop;
    const secondRow = tiles.findIndex((tile) => tile.offsetTop !== firstTop);
    const columns = secondRow === -1 ? tiles.length : secondRow;
    let next = current;
    if (event.key === 'ArrowRight') next = current + 1;
    else if (event.key === 'ArrowLeft') next = current - 1;
    else if (event.key === 'ArrowDown') next = current + columns;
    else if (event.key === 'ArrowUp') next = current - columns;
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = tiles.length - 1;
    if (next < 0 || next >= tiles.length) return;
    event.preventDefault();
    tiles[next].focus();
    tiles[next].scrollIntoView({ block: 'nearest' });
  }

  // ----- Files dropped from the desktop land in My Assets -----

  function handleFileDragOver(event: ReactDragEvent<HTMLElement>) {
    if (!actions || !dragHasFiles(event)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'copy';
    if (!dropping) setDropping(true);
  }
  function handleFileDragLeave(event: ReactDragEvent<HTMLElement>) {
    if (!dropping) return;
    const next = event.relatedTarget as Node | null;
    if (next && event.currentTarget.contains(next)) return;
    setDropping(false);
  }
  function handleFileDrop(event: ReactDragEvent<HTMLElement>) {
    if (!actions || !dragHasFiles(event)) return;
    event.preventDefault();
    event.stopPropagation();
    setDropping(false);
    const files = Array.from(event.dataTransfer.files);
    if (files.length > 0) actions.importLibraryFiles(files);
  }

  // ----- Rendering -----

  const breadcrumb = searching ? [] : folderPath(tree, activeFolderId);

  function renderTile(entry: BrowserEntry) {
    const drag = browserEntryDrag(entry, chosenVariants);
    const selected = entry.id === selectedId;
    const label = entry.displayName ?? entry.name;
    const variantId = entry.kind === 'object' ? chosenObjectId(entry, chosenVariants) : undefined;
    const variant = entry.kind === 'object' && entry.variants.length > 1 ? entry.variants.find((item) => item.objectId === variantId) : undefined;
    const variantCount = entry.kind === 'object' ? entry.variants.length : 0;
    const favourite = entry.kind === 'object' && favourites.has(entry.family);
    return (
      <div
        key={entry.id}
        className="cbTile"
        data-type={entry.kind}
        data-entry-id={entry.id}
        role="gridcell"
        aria-selected={selected}
        aria-label={`${label}, ${entryTypeLabel(entry)}`}
        tabIndex={selected || ((!selectedId || !entriesById.has(selectedId)) && entry === entries[0]) ? 0 : -1}
        draggable={drag !== null && renamingId !== entry.id}
        onFocus={() => setSelectedId(entry.id)}
        onClick={() => {
          setSelectedId(entry.id);
          if (variantId !== undefined) actions?.chooseObject?.(variantId);
        }}
        onDoubleClick={() => activate(entry)}
        onContextMenu={(event: ReactMouseEvent) => {
          event.preventDefault();
          hideTooltip();
          setSelectedId(entry.id);
          setContextMenu({ x: event.clientX, y: event.clientY, entryId: entry.id });
        }}
        onMouseEnter={(event) => scheduleTooltip(entry, event.currentTarget)}
        onMouseLeave={hideTooltip}
        onDragStart={(event) => {
          hideTooltip();
          if (!drag) return;
          event.dataTransfer.setData(drag.type, drag.value);
          if (variantId !== undefined) {
            actions?.chooseObject?.(variantId);
            event.dataTransfer.setData('application/mkw-preview-' + variantId, String(variantId));
          }
          event.dataTransfer.effectAllowed = 'copy';
          rememberUse(entry);
        }}
      >
        <div className="cbTileThumb">
          <EntryThumbnail entry={entry} chosenVariants={chosenVariants} common={commonArchive} summaries={commonBrresSummaries} track={track} archives={archivesByPath} />
          {favourite && <Star className="cbTileFavourite" size={12} aria-label="Favourite" />}
          {variantCount > 1 && (
            <button
              type="button"
              className="cbTileVariants"
              tabIndex={selected ? 0 : -1}
              aria-label={`${label}, ${variant?.label}, choose from ${variantCount} variants`}
              title={variant?.label}
              onClick={(event) => {
                event.stopPropagation();
                hideTooltip();
                setSelectedId(entry.id);
                setVariantMenu({ rect: event.currentTarget.getBoundingClientRect(), entryId: entry.id });
              }}
              onDoubleClick={(event) => event.stopPropagation()}
            >
              {variantCount}
              <ChevronDown size={10} aria-hidden="true" />
            </button>
          )}
        </div>
        {renamingId === entry.id && entry.kind === 'library' && actions ? (
          <input
            className="cbTileRename"
            defaultValue={entry.name}
            autoFocus
            aria-label="New name"
            onFocus={(event) => event.currentTarget.select()}
            onClick={(event) => event.stopPropagation()}
            onKeyDown={(event) => {
              event.stopPropagation();
              if (event.key === 'Enter') event.currentTarget.blur();
              if (event.key === 'Escape') setRenamingId(null);
            }}
            onBlur={(event) => {
              if (renamingId === entry.id) actions.renameLibraryAsset(entry.asset.id, event.currentTarget.value);
              setRenamingId(null);
            }}
          />
        ) : (
          <span className="cbTileName">{label}</span>
        )}
        <span className="cbTileType">{variant?.label ?? ASSET_TYPE_LABELS[entry.kind]}</span>
      </div>
    );
  }

  const contextEntry = contextMenu ? entriesById.get(contextMenu.entryId) : undefined;
  const variantEntry = variantMenu ? entriesById.get(variantMenu.entryId) : undefined;
  const tooltipEntry = tooltip ? entriesById.get(tooltip.entryId) : undefined;
  const activeFolder = findFolder(tree, activeFolderId);
  const isLibraryFolder = activeFolderId === ROOT_FOLDERS.library && !searching;
  const isTrackFolder = activeFolderId.startsWith(ROOT_FOLDERS.track) && !searching;

  return (
    <div
      className={`cb${dropping ? ' cbDropping' : ''}`}
      style={{ '--cb-tile': `${tileSize}px` } as CSSProperties}
      onDragOver={handleFileDragOver}
      onDragLeave={handleFileDragLeave}
      onDrop={handleFileDrop}
    >
      {actions && (
        <input
          ref={fileInputRef}
          type="file"
          accept={'.brres,' + modelFiles}
          multiple
          hidden
          aria-label="Import models"
          onChange={(event) => {
            const files = Array.from(event.currentTarget.files ?? []);
            event.currentTarget.value = '';
            if (files.length > 0) actions.importLibraryFiles(files);
          }}
        />
      )}
      {dropping && (
        <div className="cbDropOverlay" aria-hidden="true">
          <Upload size={22} />
          <strong>Drop models and their textures to import</strong>
        </div>
      )}

      <nav className="cbSources" aria-label="Content folders">
        <TreeView
          className="cbTree"
          label="Content folders"
          nodes={treeNodes}
          selectedId={searching ? null : activeFolderId}
          expandedIds={expanded}
          onChangeExpanded={setExpanded}
          onSelect={openFolder}
        />
      </nav>

      <div className="cbMain">
        <div className="cbBar">
          {actions && (
            <Button size="sm" className="cbImport" aria-label="Import" icon={<Upload size={14} />} onClick={() => fileInputRef.current?.click()} tooltip="Import GLB, glTF, OBJ, FBX or BRRES. Include textures and companion files." tooltipSide="top">
              Import
            </Button>
          )}
          <label className="cbFolderPicker">
            <FolderOpen size={14} aria-hidden="true" />
            <select aria-label="Content folder" value={searching ? '' : activeFolderId} onChange={(event) => openFolder(event.currentTarget.value)}>
              {searching && <option value="" disabled>Search results</option>}
              <option value="all">All content</option>
              {flattenFolderIds(tree).map((id) => (
                <option key={id} value={id}>{folderPath(tree, id).map((node) => node.label).join(' / ')}</option>
              ))}
            </select>
          </label>
          <ol className="cbCrumbs" aria-label="Folder path">
            <li>
              <button type="button" className="cbCrumb" onClick={() => openFolder('all')}>
                <FolderOpen size={13} aria-hidden="true" />
                All
              </button>
            </li>
            {searching ? (
              <li className="cbCrumbCurrent">
                <ChevronRight size={12} aria-hidden="true" />
                <span>Search results</span>
              </li>
            ) : (
              breadcrumb.map((node, index) => (
                <li key={node.id} className={index === breadcrumb.length - 1 ? 'cbCrumbCurrent' : undefined}>
                  <ChevronRight size={12} aria-hidden="true" />
                  <button type="button" className="cbCrumb" onClick={() => openFolder(node.id)} disabled={index === breadcrumb.length - 1}>
                    {node.label}
                  </button>
                </li>
              ))
            )}
          </ol>
          <button
            ref={filterButtonRef}
            type="button"
            className={`cbFilterButton${types.size > 0 ? ' isActive' : ''}`}
            aria-label="Filter by type"
            aria-haspopup="menu"
            aria-expanded={filterMenuOpen}
            onClick={() => setFilterMenuOpen((value) => !value)}
          >
            <Filter size={13} aria-hidden="true" />
            <span>{types.size === 0 ? 'Filters' : types.size === 1 ? ASSET_TYPE_LABELS[[...types][0]] : `${types.size} types`}</span>
            <ChevronDown size={12} aria-hidden="true" />
          </button>
          <div className="cbSearch">
            <Search size={13} aria-hidden="true" />
            <input
              ref={searchRef}
              type="search"
              placeholder="Search all content"
              value={query}
              aria-label="Search all content"
              onChange={(event) => setQuery(event.currentTarget.value)}
              onKeyDown={(event) => {
                if (event.key === 'Escape' && query) {
                  event.preventDefault();
                  event.stopPropagation();
                  setQuery('');
                }
                if (event.key === 'ArrowDown') {
                  event.preventDefault();
                  tileElements()[0]?.focus();
                }
              }}
            />
            {query && (
              <button
                type="button"
                className="cbSearchClear"
                aria-label="Clear search"
                onClick={() => {
                  setQuery('');
                  searchRef.current?.focus();
                }}
              >
                <X size={12} />
              </button>
            )}
          </div>
        </div>

        <div
          ref={gridRef}
          className="cbGrid"
          role="grid"
          aria-label={searching ? 'Search results' : (activeFolder?.label ?? 'Assets')}
          onKeyDown={handleGridKeyDown}
          onScroll={hideTooltip}
        >
          {entries.map(renderTile)}

          {entries.length === 0 && isLibraryFolder && types.size === 0 && (
            <div className="cbEmpty">
              <EmptyState
                size="sm"
                icon={<Library size={18} />}
                title="No models of your own yet"
                description="Drop GLB, glTF, OBJ, FBX or BRRES here with their textures. Models stay in this browser."
                action={
                  actions ? (
                    <Button size="sm" icon={<Upload size={14} />} onClick={() => fileInputRef.current?.click()}>
                      Import models
                    </Button>
                  ) : undefined
                }
              />
            </div>
          )}
          {entries.length === 0 && isTrackFolder && archivesLoading && (
            <div className="cbEmpty">
              <EmptyState size="sm" icon={<FolderOpen size={18} />} title="Reading the track…" description="Models, materials and textures appear as each file is read." />
            </div>
          )}
          {entries.length === 0 && !(isLibraryFolder && types.size === 0) && !(isTrackFolder && archivesLoading) && (
            <div className="cbEmpty">
              <EmptyState
                size="sm"
                icon={<Search size={18} />}
                title={searching || types.size > 0 ? 'No matches' : activeFolderId === 'objects/favourites' ? 'No favourites yet' : 'Nothing here'}
                description={
                  searching
                    ? `Nothing matches "${query.trim()}".`
                    : activeFolderId === 'objects/favourites'
                      ? 'Right-click an object and add it to Favourites.'
                      : activeFolderId === 'objects/recent'
                        ? 'Objects you place show up here.'
                        : undefined
                }
              />
            </div>
          )}
        </div>
        <div className="cbFooter">
          <span>
            {entries.length.toLocaleString()} {entries.length === 1 ? 'item' : 'items'}
            {selectedId && entriesById.has(selectedId) ? ' (1 selected)' : ''}
          </span>
          {actions?.chooseObject && activeFolderId.startsWith('objects') && (
            <span className="cbFooterBusy">Drag onto the track or select and Alt-click to place</span>
          )}
          {wantsTrackAssets && archivesLoading && <span className="cbFooterBusy">Reading track files…</span>}
          <label className="cbTileSize" title="Tile size (double-click to reset)">
            <LayoutGrid size={13} aria-hidden="true" />
            <input
              type="range"
              min={MIN_TILE_SIZE}
              max={MAX_TILE_SIZE}
              step={4}
              value={tileSize}
              aria-label="Tile size"
              onChange={(event) => setTileSize(Number(event.currentTarget.value))}
              onDoubleClick={() => setTileSize(DEFAULT_TILE_SIZE)}
            />
          </label>
        </div>
      </div>

      {contextMenu && contextEntry && (
        <ContextMenu x={contextMenu.x} y={contextMenu.y} sections={contextSections(contextEntry)} onClose={() => setContextMenu(null)} label={`${contextEntry.displayName ?? contextEntry.name} actions`} />
      )}
      {variantMenu && variantEntry?.kind === 'object' && (
        <MenuSurface
          anchor={{ top: variantMenu.rect.top, left: variantMenu.rect.left, bottom: variantMenu.rect.bottom, right: variantMenu.rect.right }}
          align="end"
          label={`${variantEntry.name} variants`}
          minWidth={180}
          onClose={() => setVariantMenu(null)}
          sections={[
            {
              id: 'variants',
              title: 'Variant',
              items: variantEntry.variants.map((variant) => ({
                id: String(variant.objectId),
                label: variant.label,
                checked: variant.objectId === chosenObjectId(variantEntry, chosenVariants),
                onSelect: () => {
                  setChosenVariants((map) => new Map(map).set(variantEntry.family, variant.objectId));
                  actions?.chooseObject?.(variant.objectId);
                },
              })),
            },
          ]}
        />
      )}
      {filterMenuOpen && filterButtonRef.current && (
        <MenuSurface
          anchor={(() => {
            const rect = filterButtonRef.current!.getBoundingClientRect();
            return { top: rect.top, left: rect.left, bottom: rect.bottom, right: rect.right };
          })()}
          label="Filter by type"
          minWidth={180}
          onClose={() => setFilterMenuOpen(false)}
          sections={[
            {
              id: 'types',
              title: 'Show only',
              items: ALL_TYPES.map((type) => {
                const Icon = ASSET_TYPE_ICONS[type];
                return {
                  id: type,
                  label: ASSET_TYPE_LABELS[type] === 'My asset' ? 'My Assets' : `${ASSET_TYPE_LABELS[type]}s`,
                  icon: <Icon size={14} />,
                  checked: types.has(type),
                  onSelect: () => {
                    if (typeof search !== 'string') setQuery('');
                    if (!searching || typeof search !== 'string') setFolderId('all');
                    setTypes((current) => {
                      const next = new Set(current);
                      if (next.has(type)) next.delete(type);
                      else next.add(type);
                      return next;
                    });
                  },
                };
              }),
            },
            { id: 'clear', items: [{ id: 'clear', label: 'Clear filters', disabled: types.size === 0, onSelect: () => setTypes(new Set()) }] },
          ]}
        />
      )}
      {tooltip && tooltipEntry && (
        <TileTooltip
          entry={tooltipEntry}
          rect={tooltip.rect}
          objectId={tooltipEntry.kind === 'object' ? chosenObjectId(tooltipEntry, chosenVariants) : undefined}
          hint={canActivate(tooltipEntry) || tooltipEntry.kind === 'texture' ? browserEntryHint(tooltipEntry) : null}
        />
      )}
    </div>
  );
}

/** Hover card: what the asset is, what it does and where it is used. */
function TileTooltip({ entry, rect, objectId, hint }: { entry: BrowserEntry; rect: DOMRect; objectId?: number; hint: string | null }) {
  const ref = useRef<HTMLDivElement | null>(null);
  const [position, setPosition] = useState<{ left: number; top: number }>({ left: rect.right + 8, top: rect.top });
  useLayoutEffect(() => {
    const card = ref.current;
    if (!card) return;
    const { width, height } = card.getBoundingClientRect();
    let left = rect.right + 8;
    if (left + width > window.innerWidth - 8) left = Math.max(8, rect.left - width - 8);
    const top = Math.max(8, Math.min(rect.top, window.innerHeight - height - 8));
    setPosition({ left, top });
  }, [rect]);
  const object = objectId !== undefined ? getObjectInfo(objectId) : null;
  const detail = browserEntryDetail(entry);
  const TypeIcon = ASSET_TYPE_ICONS[entry.kind];
  return createPortal(
    <div ref={ref} className="cbTooltip" role="tooltip" data-type={entry.kind} style={{ left: position.left, top: position.top }}>
      <strong className="cbTooltipName">{object?.name ?? entry.displayName ?? entry.name}</strong>
      <span className="cbTooltipType">
        <TypeIcon size={12} aria-hidden="true" />
        {entryTypeLabel(entry)}
      </span>
      <p className="cbTooltipSummary">{object?.summary ?? entry.summary}</p>
      {entry.displayName && entry.displayName !== entry.name && <p className="cbTooltipMeta">{entry.name}</p>}
      {entry.kind === 'object' && entry.variants.length > 1 && (
        <p className="cbTooltipMeta">
          {entry.variants.length} variants: {entry.variants.map((variant) => variant.label).join(', ')}
        </p>
      )}
      {detail && <p className="cbTooltipMeta">{detail}</p>}
      {hint && <p className="cbTooltipHint">{hint}</p>}
    </div>,
    document.body,
  );
}
