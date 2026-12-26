/**
 * One record per Content Browser tile, for every kind of asset: game objects, track markers,
 * the track's own models / materials / textures and the user's imported library.
 *
 * Pure so it is unit tested; the tiles, tooltip and context menu all read the same entry.
 */

import { LIBRARY_ASSET_DRAG_TYPE, describeLibraryAsset, type LibraryAsset } from '../../lib/assetLibrary';
import type { AppendableKmpSection } from '../../lib/kmp';
import { getObjFlowResourceNames, type CommonResourceArchive } from '../../lib/objflow';
import { describeObjectUsage, getObjectInfo, listObjectFamilies, type ObjectCategory } from '../objects/objectInfo';
import { assetLabel, materialLabel } from '../assetLabels';
import type { VisualArchiveInfo, VisualTextureInfo } from '../visual/visualArchive';

/** Drag payload types. The viewport handles objects, markers and library assets. */
export const OBJECT_DRAG_TYPE = 'application/mkw-object-id';
export const POINT_DRAG_TYPE = 'application/mkw-point-section';
/** JSON `MaterialDragPayload`; dropped on a track surface to give that surface this material. */
export const MATERIAL_DRAG_TYPE = 'application/mkw-material';
/** JSON `TextureDragPayload`; dropped on a track surface to use this texture on it. */
export const TEXTURE_DRAG_TYPE = 'application/mkw-texture';

export interface MaterialDragPayload {
  archivePath: string;
  modelName: string;
  materialIndex: number;
  materialName: string;
}

export interface TextureDragPayload {
  archivePath: string;
  textureName: string;
}

/** Asset types, used for the type filter and the coloured strip under each tile. */
export type AssetType = 'object' | 'marker' | 'model' | 'material' | 'texture' | 'library';

export const ASSET_TYPE_LABELS: Record<AssetType, string> = {
  object: 'Object',
  marker: 'Marker',
  model: 'Model',
  material: 'Material',
  texture: 'Texture',
  library: 'My asset',
};

export interface ObjectVariant {
  objectId: number;
  /** Label inside the family ("With collision"); the full name when the family has one member. */
  label: string;
  name: string;
}

interface EntryBase {
  /** Stable and unique across every source. */
  id: string;
  name: string;
  /** Original names stay intact for search and drag payloads. */
  displayName?: string;
  /** One plain sentence; shown in the tooltip. */
  summary: string;
}

export interface ObjectEntry extends EntryBase {
  kind: 'object';
  category: ObjectCategory | 'Other';
  family: string;
  /** Every object id this tile stands for; the first is placed by default. */
  variants: ObjectVariant[];
}

export interface MarkerEntry extends EntryBase {
  kind: 'marker';
  section: AppendableKmpSection;
}

export interface ModelEntry extends EntryBase {
  kind: 'model';
  archivePath: string;
  modelName: string;
  /** Where it lives ("Track model", "Skybox", "kuribo"). */
  archiveLabel: string;
}

export interface MaterialEntry extends EntryBase {
  kind: 'material';
  archivePath: string;
  modelName: string;
  materialIndex: number;
  textures: string[];
}

export interface TextureEntry extends EntryBase {
  kind: 'texture';
  /** The archive the preview is read from; `archives` lists every one holding this texture. */
  archivePath: string;
  archives: string[];
  texture: VisualTextureInfo;
}

export interface LibraryEntry extends EntryBase {
  kind: 'library';
  asset: LibraryAsset;
}

export type BrowserEntry = ObjectEntry | MarkerEntry | ModelEntry | MaterialEntry | TextureEntry | LibraryEntry;

export function entryAssetType(entry: BrowserEntry): AssetType {
  return entry.kind;
}

export const markerCatalog: ReadonlyArray<{ section: AppendableKmpSection; name: string; summary: string }> = [
  { section: 'KTPT', name: 'Start position', summary: 'Where racers line up at the start of the race.' },
  { section: 'ENPT', name: 'CPU route point', summary: 'A point on the route CPU racers drive along.' },
  { section: 'ITPT', name: 'Item route point', summary: 'A point on the route homing items such as red shells follow.' },
  { section: 'CKPT', name: 'Checkpoint', summary: 'A gate racers must cross in order for the lap to count.' },
  { section: 'POTI', name: 'Object route', summary: 'A path that moving objects and cameras follow.' },
  { section: 'CAME', name: 'Camera', summary: 'A camera for the opening flyover, replays or the finish.' },
  { section: 'AREA', name: 'Area', summary: 'A box that changes something inside it, such as the camera, fog or gravity.' },
  { section: 'JGPT', name: 'Respawn point', summary: 'Where a racer is put back after falling off the course.' },
  { section: 'CNPT', name: 'Cannon target', summary: 'Where a cannon launches racers to.' },
  { section: 'MSPT', name: 'Battle end position', summary: 'Where racers stand when a battle ends.' },
];

/**
 * One tile per object family. Ids the table does not describe but ObjFlow.bin lists (a
 * modded Common.szs) get a tile each so they stay placeable.
 */
export function buildObjectEntries(objFlow: CommonResourceArchive['objFlow'] | null): ObjectEntry[] {
  const entries: ObjectEntry[] = listObjectFamilies().map((family) => ({
    kind: 'object',
    id: `object:${family.key}`,
    name: family.name,
    summary: family.summary,
    category: family.category,
    family: family.key,
    variants: family.members.map((member) => ({
      objectId: member.id,
      label: family.members.length > 1 ? (member.variant ?? member.name) : member.name,
      name: member.name,
    })),
  }));
  for (const flow of objFlow?.byId.values() ?? []) {
    const info = getObjectInfo(flow.objectId);
    if (info.known) continue;
    entries.push({
      kind: 'object',
      id: `object:${info.family}`,
      name: info.name,
      summary: info.summary,
      category: info.category,
      family: info.family,
      variants: [{ objectId: flow.objectId, label: info.name, name: info.name }],
    });
  }
  return entries;
}

/** A tile for an object id placed in the track that no other tile covers (custom ids). */
export function buildPlacedOnlyObjectEntries(placedObjectIds: Iterable<number>, known: readonly ObjectEntry[]): ObjectEntry[] {
  const covered = new Set(known.flatMap((entry) => entry.variants.map((variant) => variant.objectId)));
  const out: ObjectEntry[] = [];
  for (const objectId of new Set(placedObjectIds)) {
    if (covered.has(objectId)) continue;
    const info = getObjectInfo(objectId);
    out.push({
      kind: 'object',
      id: `object:${info.family}`,
      name: info.name,
      summary: info.summary,
      category: info.category,
      family: info.family,
      variants: [{ objectId, label: info.name, name: info.name }],
    });
  }
  return out;
}

export function buildMarkerEntries(): MarkerEntry[] {
  return markerCatalog.map((marker) => ({ kind: 'marker', id: `marker:${marker.section}`, name: marker.name, summary: marker.summary, section: marker.section }));
}

/** Prefer the object named after the resource over one that only borrows it. */
export function objectResourceNames(objFlow: CommonResourceArchive['objFlow'] | null) {
  const names = new Map<string, string>();
  for (const entry of objFlow?.byId.values() ?? []) {
    for (const resource of getObjFlowResourceNames(entry)) {
      if (!/\.brres$/i.test(resource)) continue;
      const key = resource.replace(/\.brres$/i, '').toLowerCase();
      if (!names.has(key) || key === entry.name.toLowerCase()) names.set(key, getObjectInfo(entry.objectId).name);
    }
  }
  return (baseName: string) => names.get(baseName.toLowerCase()) ?? null;
}

/** Player-facing name for an archive's model: object models get the object's name. */
function modelDisplayName(archive: VisualArchiveInfo, modelName: string, objectNameForResource: (baseName: string) => string | null): string {
  if (archive.role === 'course') return archive.models.length > 1 ? `Track model (${modelName})` : 'Track model';
  if (archive.role === 'skybox') return archive.models.length > 1 ? `Skybox (${modelName})` : 'Skybox';
  if (archive.role === 'minimap') return 'Minimap';
  const objectName = objectNameForResource(archive.label);
  if (objectName) return archive.models.length > 1 ? `${objectName} (${modelName})` : objectName;
  return assetLabel(modelName) ?? assetLabel(archive.label) ?? 'Model';
}

function modelSummary(archive: VisualArchiveInfo, modelName: string): string {
  const model = archive.models.find((candidate) => candidate.name === modelName);
  const what =
    archive.role === 'course'
      ? 'The track itself'
      : archive.role === 'skybox'
        ? 'The sky drawn around the track'
        : archive.role === 'minimap'
          ? 'The minimap shown during the race'
          : `Model from ${archive.label}`;
  if (!model) return `${what}.`;
  return `${what}: ${model.triangleCount.toLocaleString()} triangles, ${model.materialCount} materials.`;
}

type ArchiveBytes = ReadonlyMap<string, { bytes: Uint8Array }>;

/** Same-sized textures can have different artwork, particularly in custom tracks. */
function sameTexture(entry: TextureEntry, path: string, texture: VisualTextureInfo, archives?: ArchiveBytes): boolean {
  const original = entry.texture;
  if (original.width !== texture.width || original.height !== texture.height || original.format !== texture.format ||
      original.mipCount !== texture.mipCount || original.byteLength !== texture.byteLength) return false;
  if (!archives) return true;
  const a = archives.get(entry.archivePath)?.bytes;
  const b = archives.get(path)?.bytes;
  const size = texture.byteLength;
  // Indexed formats also depend on a separate palette.
  if (!a || !b || [8, 9, 10].includes(texture.format) || !size || original.dataOffset < 0 || texture.dataOffset < 0 ||
      original.dataOffset + size > a.length || texture.dataOffset + size > b.length) return false;
  for (let i = 0; i < size; i++) {
    if (a[original.dataOffset + i] !== b[texture.dataOffset + i]) return false;
  }
  return true;
}

/** Preserve every editable slot, even if several of them share a name or texture. */
function uniqueLabel(used: Set<string>, label: string, owner: string): string {
  const base = used.has(label.toLowerCase()) ? `${label} (${owner})` : label;
  let name = base;
  for (let i = 2; used.has(name.toLowerCase()); i++) name = `${base} ${i}`;
  used.add(name.toLowerCase());
  return name;
}

export function buildTrackAssetEntries(
  archives: readonly VisualArchiveInfo[],
  objectNameForResource: (baseName: string) => string | null = () => null,
  archiveBytes?: ArchiveBytes,
): { models: ModelEntry[]; materials: MaterialEntry[]; textures: TextureEntry[] } {
  const models: ModelEntry[] = [];
  const materials: MaterialEntry[] = [];
  const textures: TextureEntry[] = [];
  const texturesByName = new Map<string, TextureEntry[]>();
  const materialLabels = new Set<string>();
  const textureLabels = new Set<string>();
  const paths = new Set<string>();
  for (const archive of archives) {
    if (archive.error || paths.has(archive.path)) continue;
    paths.add(archive.path);
    const objectModel = archive.role === 'object' && objectNameForResource(archive.label) !== null;
    for (const model of archive.models) {
      const displayName = modelDisplayName(archive, model.name, objectNameForResource);
      if (!objectModel) models.push({
        kind: 'model',
        id: `model:${archive.path}:${model.name}`,
        name: displayName,
        summary: modelSummary(archive, model.name),
        archivePath: archive.path,
        modelName: model.name,
        archiveLabel: archive.label,
      });
      for (const material of model.materials) {
        const textureLabel = material.textures.map(assetLabel).find(Boolean);
        const label = materialLabel(material.name, material.textures, material.index);
        materials.push({
          kind: 'material',
          id: `material:${archive.path}:${model.name}:${material.index}`,
          name: material.name,
          displayName: uniqueLabel(materialLabels, label, displayName),
          summary: `Material on ${displayName}${material.textures.length ? (textureLabel ? `, using ${textureLabel}` : '') : ', a flat colour'}.`,
          archivePath: archive.path,
          modelName: model.name,
          materialIndex: material.index,
          textures: material.textures,
        });
      }
    }
    const owner = objectNameForResource(archive.label) ?? assetLabel(archive.label) ?? 'Track';
    for (const [index, texture] of archive.textures.entries()) {
      const matches = texturesByName.get(texture.name) ?? [];
      const existing = matches.find((entry) => sameTexture(entry, archive.path, texture, archiveBytes));
      if (existing) {
        if (!existing.archives.includes(archive.path)) existing.archives.push(archive.path);
        continue;
      }
      const entry: TextureEntry = {
        kind: 'texture',
        id: `texture:${archive.path}:${texture.name}`,
        name: texture.name,
        displayName: uniqueLabel(textureLabels, assetLabel(texture.name) ?? `${owner} texture ${index + 1}`, owner),
        summary: `${texture.width}x${texture.height} texture from ${owner}.`,
        archivePath: archive.path,
        archives: [archive.path],
        texture,
      };
      matches.push(entry);
      texturesByName.set(texture.name, matches);
      textures.push(entry);
    }
  }
  return { models, materials, textures };
}

export function buildLibraryEntries(assets: readonly LibraryAsset[]): LibraryEntry[] {
  return assets.map((asset) => ({
    kind: 'library',
    id: `library:${asset.id}`,
    name: asset.name,
    summary: `Imported model: ${describeLibraryAsset(asset)}.`,
    asset,
  }));
}

/** The object id a tile places right now: its chosen variant, or the family's first member. */
export function chosenObjectId(entry: ObjectEntry, chosen: ReadonlyMap<string, number>): number {
  const pick = chosen.get(entry.family);
  return entry.variants.some((variant) => variant.objectId === pick) ? pick! : entry.variants[0].objectId;
}

/** What a drag of this tile puts on the data transfer, or `null` when it cannot be dragged anywhere. */
export function browserEntryDrag(entry: BrowserEntry, chosen: ReadonlyMap<string, number> = new Map()): { type: string; value: string } | null {
  switch (entry.kind) {
    case 'object':
      return { type: OBJECT_DRAG_TYPE, value: String(chosenObjectId(entry, chosen)) };
    case 'marker':
      return { type: POINT_DRAG_TYPE, value: entry.section };
    case 'library':
      return entry.asset.models.length > 0 ? { type: LIBRARY_ASSET_DRAG_TYPE, value: entry.asset.id } : null;
    case 'material': {
      const payload: MaterialDragPayload = { archivePath: entry.archivePath, modelName: entry.modelName, materialIndex: entry.materialIndex, materialName: entry.name };
      return { type: MATERIAL_DRAG_TYPE, value: JSON.stringify(payload) };
    }
    case 'texture': {
      const payload: TextureDragPayload = { archivePath: entry.archivePath, textureName: entry.name };
      return { type: TEXTURE_DRAG_TYPE, value: JSON.stringify(payload) };
    }
    case 'model':
      return null;
  }
}

/** Second tooltip line: where the thing is used or what it contains. */
export function browserEntryDetail(entry: BrowserEntry): string | null {
  switch (entry.kind) {
    case 'object':
      return describeObjectUsage(entry.variants.map((variant) => variant.objectId)) ?? 'Not used on any retail track';
    case 'texture':
      return entry.archives.length > 1 ? `In ${entry.archives.length} files of this track` : null;
    case 'library':
      return entry.asset.fileName;
    default:
      return null;
  }
}

/** What a double-click does, for the tooltip. */
export function browserEntryHint(entry: BrowserEntry): string {
  switch (entry.kind) {
    case 'object':
    case 'marker':
      return 'Drag into the viewport or double-click to place';
    case 'library':
      return entry.asset.models.length > 0 ? 'Drag into the viewport or double-click to place' : 'This file has no model to place';
    case 'material':
      return 'Double-click to edit, drag onto a surface to use it';
    case 'texture':
      return 'Drag onto a surface to use it';
    case 'model':
      return 'Double-click to open in Model Studio';
  }
}

/** Names only: matching descriptions made "tree" find Wigglers from Maple Treeway. */
export function entrySearchText(entry: BrowserEntry): string {
  const parts: string[] = [entry.name];
  if (entry.displayName) parts.push(entry.displayName);
  if (entry.kind === 'object') parts.push(entry.category, ...entry.variants.map((variant) => `${variant.name} ${variant.label}`));
  if (entry.kind === 'model') parts.push(entry.modelName, entry.archiveLabel);
  if (entry.kind === 'material') parts.push(entry.modelName, ...entry.textures);
  if (entry.kind === 'library') parts.push(entry.asset.fileName, ...entry.asset.models);
  return parts.join(' ').toLowerCase();
}

/** Every whitespace-separated word of the query must appear somewhere in the entry. */
export function matchesQuery(entry: BrowserEntry, query: string): boolean {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return true;
  const text = entrySearchText(entry);
  return words.every((word) => text.includes(word));
}
