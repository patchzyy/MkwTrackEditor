// The Model Studio's left panel, as pure data: the Materials tab (model, then material), the
// Textures tab (one grid of everything) and the Animations tab (skeletal clips as a radio list,
// everything else as toggles). No React here; the tab components only render what this returns.

import type { GxArchiveMaterials, GxMaterialRef, GxTextureSummary } from '../../lib/gxMaterial';
import { materialRefKey } from '../material/materialOutlinerModel';
import { materialLabel, textureOptions, uniqueAssetLabel } from '../assetLabels';

export type StudioAnimationKind = 'chr0' | 'srt0' | 'pat0' | 'clr0' | 'vis0' | 'shp0' | 'scn0';

export interface StudioAnimationSummary {
  kind: StudioAnimationKind;
  name: string;
  duration: number;
  enabled: boolean;
  supported: boolean;
}

export interface StudioModelSummary {
  modelName: string;
  visible: boolean;
  materialCount: number;
  shapeCount: number;
  nodeCount: number;
}

/** Everything the left panel knows about one open BRRES. */
export interface StudioArchiveSummary {
  archivePath: string;
  label: string;
  visible: boolean;
  models: StudioModelSummary[];
  /** Null until the material library has listed the archive. */
  materials: GxArchiveMaterials | null;
  animations: StudioAnimationSummary[];
}

export interface StudioMaterialRow {
  id: string;
  ref: GxMaterialRef;
  label: string;
  /** The texture the swatch shows: the material's first layer. */
  swatchTexture: string | null;
  /** The look it matches ("Glass", "Custom"); empty until it has been worked out. */
  badge: string;
  meshCount: number;
}

export interface StudioModelGroup {
  id: string;
  archivePath: string;
  modelName: string;
  label: string;
  /** Which file it is in, when more than one file is open. */
  detail: string | null;
  visible: boolean;
  materials: StudioMaterialRow[];
}

export interface StudioMaterialGroups {
  groups: StudioModelGroup[];
  /** Shadow and LOD helpers: in the file, never drawn with the model in the game. */
  hidden: StudioModelGroup[];
}

export interface StudioTextureEntry {
  id: string;
  label: string;
  archivePath: string;
  texture: GxTextureSummary;
  /** The materials that sample it, as refs the Materials tab can select. */
  usedBy: GxMaterialRef[];
}

export interface StudioAnimationEntry {
  id: string;
  archivePath: string;
  /** The file it is in, for a heading when several files have clips. */
  archiveLabel: string;
  kind: StudioAnimationKind;
  name: string;
  label: string;
  duration: number;
  enabled: boolean;
  supported: boolean;
}

export interface StudioAnimationGroups {
  clips: StudioAnimationEntry[];
  toggles: StudioAnimationEntry[];
}

export function studioMaterialId(ref: GxMaterialRef): string {
  return `material:${ref.archivePath}:${ref.modelName}:${ref.materialName}`;
}

export function studioModelGroupId(archivePath: string, modelName: string): string {
  return `model:${archivePath}:${modelName}`;
}

export function studioTextureId(archivePath: string, name: string): string {
  return `texture:${archivePath}:${name}`;
}

export function studioAnimationId(archivePath: string, kind: string, name: string): string {
  return `animation:${archivePath}:${kind}:${name}`;
}

export function studioMaterialRefEquals(a: GxMaterialRef | null, b: GxMaterialRef | null): boolean {
  if (a === null || b === null) return a === b;
  return a.archivePath === b.archivePath && a.modelName === b.modelName && a.materialName === b.materialName;
}

/** Shadow blobs and distant stand-ins: kept in the file, hidden in the studio until asked for. */
export function isHelperModelName(modelName: string): boolean {
  const lower = modelName.toLowerCase();
  return lower === 'shadow' || lower.endsWith('_lod');
}

/** `fk_lb_driver_model` -> `Driver`; anything unrecognised keeps its own name. */
export function friendlyArchiveName(label: string): string {
  const lower = label.toLowerCase();
  if (lower.includes('driver')) return 'Driver';
  if (lower.includes('kart')) return 'Vehicle';
  if (lower.includes('course_model')) return 'Course';
  if (lower.includes('vrcorn')) return 'Sky';
  if (lower.includes('map_model')) return 'Minimap';
  return label;
}

const vehicleParts = new Map([
  ['f_sus', 'Front suspension'], ['r_sus', 'Rear suspension'], ['handle', 'Handlebars'],
  ['tire_f', 'Front tire'], ['tire_r', 'Rear tire'],
]);

function humanize(name: string): string {
  const spaced = name.replace(/[_-]+/g, ' ').trim();
  return spaced.length === 0 ? name : spaced.charAt(0).toUpperCase() + spaced.slice(1);
}

/** The friendly name of an animation kind, in the words the rest of the editor uses. */
export function animationKindLabel(kind: StudioAnimationKind): string {
  switch (kind) {
    case 'chr0':
      return 'Skeletal';
    case 'srt0':
      return 'Texture motion';
    case 'pat0':
      return 'Texture swap';
    case 'clr0':
      return 'Colour';
    case 'vis0':
      return 'Visibility';
    case 'shp0':
      return 'Shape morph';
    case 'scn0':
      return 'Scene lighting';
  }
}

function matches(query: string, ...values: Array<string | undefined>): boolean {
  if (query === '') return true;
  return values.some((value) => value !== undefined && value.toLowerCase().includes(query));
}

export function studioMaterialLabels(archives: readonly StudioArchiveSummary[]): ReadonlyMap<string, string> {
  const labels = new Map<string, string>();
  for (const archive of archives) {
    for (const model of archive.materials?.models ?? []) {
      const used = new Set<string>();
      for (const material of model.materials) {
        const base = materialLabel(material.materialName, material.textures, material.index);
        labels.set(materialRefKey(material), uniqueAssetLabel(base, used));
      }
    }
  }
  return labels;
}

/**
 * The Materials tab: one group per model, its materials under it. `query` keeps the materials
 * whose name, textures or meshes match, and a model whose own name matches keeps all of them.
 */
export function buildStudioMaterialGroups(archives: readonly StudioArchiveSummary[], query = '', badges: Readonly<Record<string, string>> = {}, labels = studioMaterialLabels(archives)): StudioMaterialGroups {
  const needle = query.trim().toLowerCase();
  const groups: StudioModelGroup[] = [];
  const hidden: StudioModelGroup[] = [];
  const severalFiles = archives.length > 1;

  for (const archive of archives) {
    const drawable = archive.models.filter((model) => !isHelperModelName(model.modelName));
    const friendly = friendlyArchiveName(archive.label);
    for (const model of archive.models) {
      const helper = isHelperModelName(model.modelName);
      const all = archive.materials?.models.find((entry) => entry.modelName === model.modelName)?.materials ?? [];
      const part = friendly === 'Vehicle' ? vehicleParts.get(model.modelName) : undefined;
      const modelMatches = matches(needle, model.modelName, friendly, part);
      const materials = all
        .filter((material) => modelMatches || matches(needle, material.materialName, labels.get(materialRefKey(material)), ...material.textures, ...material.meshes))
        .map((material) => {
          const ref = { archivePath: material.archivePath, modelName: material.modelName, materialName: material.materialName };
          return {
            id: studioMaterialId(material),
            ref,
            label: labels.get(materialRefKey(ref)) ?? material.materialName,
            swatchTexture: material.textures[0] ?? null,
            badge: badges[materialRefKey(ref)] ?? '',
            meshCount: material.meshes.length,
          };
        });
      if (needle !== '' && materials.length === 0 && !modelMatches) continue;
      // A file with one real model ("model") reads better under the file's own name.
      const generic = model.modelName.toLowerCase() === 'model' || (!helper && drawable.length === 1);
      const group: StudioModelGroup = {
        id: studioModelGroupId(archive.archivePath, model.modelName),
        archivePath: archive.archivePath,
        modelName: model.modelName,
          label: generic && !helper ? friendly : part ?? humanize(model.modelName),
        detail: severalFiles && !(generic && !helper) ? friendly : null,
        visible: model.visible,
        materials,
      };
      (helper ? hidden : groups).push(group);
    }
  }
  return { groups, hidden };
}

/** The first material on a model that is drawn: what Details shows the moment a file opens. */
export function firstVisibleStudioMaterial(archives: readonly StudioArchiveSummary[]): GxMaterialRef | null {
  const { groups, hidden } = buildStudioMaterialGroups(archives);
  const pick = groups.find((group) => group.visible && group.materials.length > 0) ?? groups.find((group) => group.materials.length > 0) ?? hidden.find((group) => group.materials.length > 0);
  return pick?.materials[0]?.ref ?? null;
}

/** Finds a material by name, for "open this track material": the named model first, then any. */
export function findStudioMaterial(
  archives: readonly StudioArchiveSummary[],
  wanted: { modelName?: string; materialName: string },
): GxMaterialRef | null {
  const candidates = archives.flatMap((archive) => (archive.materials?.models ?? []).flatMap((model) => model.materials));
  const hit =
    candidates.find((material) => material.materialName === wanted.materialName && (wanted.modelName === undefined || material.modelName === wanted.modelName)) ??
    candidates.find((material) => material.materialName === wanted.materialName);
  return hit ? { archivePath: hit.archivePath, modelName: hit.modelName, materialName: hit.materialName } : null;
}

/** The Textures tab: every texture of every file, filtered by name or by a material using it. */
export function buildStudioTextureList(archives: readonly StudioArchiveSummary[], query = ''): StudioTextureEntry[] {
  const needle = query.trim().toLowerCase();
  const out: StudioTextureEntry[] = [];
  for (const archive of archives) {
    const materials = (archive.materials?.models ?? []).flatMap((model) => model.materials);
    const textures = archive.materials?.textures ?? [];
    const options = textureOptions(textures.map((texture) => texture.name));
    for (const [index, texture] of textures.entries()) {
      const label = options[index].label;
      if (!matches(needle, label, texture.name, ...texture.usedBy)) continue;
      const usedBy = materials
        .filter((material) => material.textures.includes(texture.name))
        .map((material) => ({ archivePath: material.archivePath, modelName: material.modelName, materialName: material.materialName }));
      out.push({ id: studioTextureId(archive.archivePath, texture.name), archivePath: archive.archivePath, label, texture, usedBy });
    }
  }
  return out;
}

const TOGGLE_KIND_ORDER: StudioAnimationKind[] = ['srt0', 'pat0', 'clr0', 'vis0', 'shp0', 'scn0'];

/** The Animations tab: skeletal clips (one plays at a time) and the rest (each on or off). */
export function buildStudioAnimationGroups(archives: readonly StudioArchiveSummary[]): StudioAnimationGroups {
  const clips: StudioAnimationEntry[] = [];
  const toggles: StudioAnimationEntry[] = [];
  for (const archive of archives) {
    const archiveLabel = friendlyArchiveName(archive.label);
    const entry = (animation: StudioAnimationSummary): StudioAnimationEntry => ({
      id: studioAnimationId(archive.archivePath, animation.kind, animation.name),
      archivePath: archive.archivePath,
      archiveLabel,
      kind: animation.kind,
      name: animation.name,
      label: humanize(animation.name),
      duration: animation.duration,
      enabled: animation.enabled,
      supported: animation.supported,
    });
    for (const animation of archive.animations) if (animation.kind === 'chr0') clips.push(entry(animation));
    for (const kind of TOGGLE_KIND_ORDER)
      for (const animation of archive.animations) if (animation.kind === kind) toggles.push(entry(animation));
  }
  return { clips, toggles };
}

/** Every enabled, playable animation across all archives: what the transport is running. */
export function activeStudioAnimations(archives: readonly StudioArchiveSummary[]): Array<{ archivePath: string; kind: StudioAnimationKind; name: string; duration: number }> {
  const out: Array<{ archivePath: string; kind: StudioAnimationKind; name: string; duration: number }> = [];
  for (const archive of archives)
    for (const animation of archive.animations)
      if (animation.enabled && animation.supported)
        out.push({ archivePath: archive.archivePath, kind: animation.kind, name: animation.name, duration: animation.duration });
  return out;
}

/** The timeline's length: the longest enabled animation. */
export function studioTimelineDuration(archives: readonly StudioArchiveSummary[]): number {
  return activeStudioAnimations(archives).reduce((longest, animation) => Math.max(longest, animation.duration), 0);
}
