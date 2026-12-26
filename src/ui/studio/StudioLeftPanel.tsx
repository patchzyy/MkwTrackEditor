import { ChevronDown, ChevronRight, Download, Eye, EyeOff, PanelLeftClose, Search, Upload, X } from 'lucide-react';
import { useMemo, useRef, useState, type DragEvent as ReactDragEvent } from 'react';
import type { GxMaterialRef } from '../../lib/gxMaterial';
import { IconButton, Tabs, Toggle, Tooltip } from '../components';
import {
  animationKindLabel,
  buildStudioAnimationGroups,
  buildStudioMaterialGroups,
  buildStudioTextureList,
  studioMaterialRefEquals,
  type StudioAnimationEntry,
  type StudioArchiveSummary,
  type StudioModelGroup,
} from './studioOutlinerModel';
import { StudioTextureThumb, type StudioTextureSources } from './StudioTextureThumb';
import { formatTextureSize, isImageFile } from './studioTextures';
import { studioMaterialMime } from './studioGeometry';
import type { StudioTextureRef } from './useStudioSession';

export type StudioLeftTab = 'materials' | 'textures' | 'animations';

export interface StudioLeftPanelProps {
  tab: StudioLeftTab;
  onChangeTab: (tab: StudioLeftTab) => void;
  onCollapse: () => void;
  archives: StudioArchiveSummary[];
  materialLabels: ReadonlyMap<string, string>;
  sources: StudioTextureSources;
  /** Each material's look, by `materialRefKey`. */
  lookBadges: Readonly<Record<string, string>>;
  selectedMaterial: GxMaterialRef | null;
  selectedTexture: StudioTextureRef | null;
  onSelectMaterial: (ref: GxMaterialRef) => void;
  onFrameMaterial: (ref: GxMaterialRef) => void;
  onSelectTexture: (ref: StudioTextureRef) => void;
  onToggleModel: (archivePath: string, modelName: string, visible: boolean) => void;
  onReplaceTexture: (archivePath: string, textureName: string, file: File) => void;
  onSaveTexture: (archivePath: string, textureName: string) => void;
  onPlayClip: (archivePath: string, name: string) => void;
  onToggleAnimation: (archivePath: string, kind: string, name: string, enabled: boolean) => void;
}

/** The studio's left panel: Materials, Textures and (when there are any) Animations. */
export function StudioLeftPanel(props: StudioLeftPanelProps) {
  const { tab, onChangeTab, onCollapse, archives } = props;
  const animations = useMemo(() => buildStudioAnimationGroups(archives), [archives]);
  const hasAnimations = animations.clips.length + animations.toggles.length > 0;
  const shownTab = tab === 'animations' && !hasAnimations ? 'materials' : tab;
  const textureCount = archives.reduce((sum, archive) => sum + (archive.materials?.textures.length ?? 0), 0);

  return (
    <aside className="studioLeft" aria-label="Model contents">
      <Tabs
        label="Model contents"
        variant="dock"
        value={shownTab}
        onChange={onChangeTab}
        options={[
          { value: 'materials', label: 'Materials' },
          { value: 'textures', label: 'Textures', badge: textureCount || undefined },
          ...(hasAnimations ? [{ value: 'animations' as const, label: 'Animations' }] : []),
        ]}
        actions={<IconButton size="sm" variant="ghost" tooltip="Hide this panel" icon={<PanelLeftClose size={14} />} onClick={onCollapse} />}
      />
      <div className="studioLeftBody" role="tabpanel">
        {shownTab === 'materials' && <MaterialsTab {...props} />}
        {shownTab === 'textures' && <TexturesTab {...props} />}
        {shownTab === 'animations' && (
          <AnimationsTab clips={animations.clips} toggles={animations.toggles} onPlayClip={props.onPlayClip} onToggleAnimation={props.onToggleAnimation} />
        )}
      </div>
    </aside>
  );
}

function SearchBox({ value, onChange, placeholder }: { value: string; onChange: (value: string) => void; placeholder: string }) {
  return (
    <div className="studioSearch">
      <Search size={13} aria-hidden="true" />
      <input type="search" value={value} placeholder={placeholder} aria-label={placeholder} onChange={(event) => onChange(event.currentTarget.value)} />
      {value !== '' && <IconButton tooltip="Clear the search" size="sm" variant="ghost" icon={<X size={12} />} onClick={() => onChange('')} />}
    </div>
  );
}

// ---------------------------------------------------------------------------- Materials

function MaterialsTab({ archives, sources, lookBadges, materialLabels, selectedMaterial, selectedTexture, onSelectMaterial, onFrameMaterial, onToggleModel }: StudioLeftPanelProps) {
  const [query, setQuery] = useState('');
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set());
  const [hiddenOpen, setHiddenOpen] = useState(false);
  const { groups, hidden } = useMemo(() => buildStudioMaterialGroups(archives, query, lookBadges, materialLabels), [archives, lookBadges, materialLabels, query]);
  const searching = query.trim() !== '';
  const toggle = (id: string) =>
    setCollapsed((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const renderGroup = (group: StudioModelGroup) => {
    const open = searching || !collapsed.has(group.id);
    return (
      <li key={group.id} className="studioGroup">
        <div className={`studioGroupHeader${group.visible ? '' : ' is-hidden'}`} onClick={() => toggle(group.id)}>
          <span className="studioTwisty">{open ? <ChevronDown size={12} /> : <ChevronRight size={12} />}</span>
          <span className="studioGroupLabel" title={group.modelName}>
            {group.label}
          </span>
          {group.detail && <span className="studioGroupDetail">{group.detail}</span>}
          <VisibilityButton label={group.label} visible={group.visible} onToggle={(visible) => onToggleModel(group.archivePath, group.modelName, visible)} />
        </div>
        {open && (
          <ul className="studioRows" role="group">
            {group.materials.map((material) => {
              const selected = selectedTexture === null && studioMaterialRefEquals(selectedMaterial, material.ref);
              return (
                <li
                  key={material.id}
                  role="treeitem"
                  aria-selected={selected}
                  className={`studioRow${selected ? ' is-selected' : ''}`}
                  title={`${material.ref.materialName} · ${material.meshCount} mesh${material.meshCount === 1 ? '' : 'es'} · Drag onto a mesh to assign`}
                  draggable
                  onDragStart={event => {
                    event.dataTransfer.effectAllowed = 'copy';
                    event.dataTransfer.setData(studioMaterialMime, JSON.stringify(material.ref));
                  }}
                  onClick={() => onSelectMaterial(material.ref)}
                  onDoubleClick={() => onFrameMaterial(material.ref)}
                >
                  <StudioTextureThumb sources={sources} archivePath={material.ref.archivePath} textureName={material.swatchTexture} className="studioSwatch" />
                  <span className="studioRowLabel">{material.label}</span>
                  {material.badge && <span className="studioBadge">{material.badge}</span>}
                </li>
              );
            })}
          </ul>
        )}
      </li>
    );
  };

  return (
    <>
      <SearchBox value={query} onChange={setQuery} placeholder="Search materials" />
      <div className="studioScroll">
        {groups.length === 0 && hidden.length === 0 ? (
          <p className="studioEmpty">{searching ? 'No material matches.' : 'Nothing open.'}</p>
        ) : (
          <ul className="studioGroups" role="tree" aria-label="Materials">
            {groups.map(renderGroup)}
          </ul>
        )}
      </div>
      {hidden.length > 0 && (
        <div className={`studioHiddenParts${hiddenOpen || searching ? ' is-open' : ''}`}>
          <button type="button" className="studioHiddenToggle" aria-expanded={hiddenOpen} onClick={() => setHiddenOpen((value) => !value)}>
            {hiddenOpen || searching ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
            <Tooltip label="Shadow and low-detail stand-ins. They are in the file but the game never draws them with the model." side="right">
              <span>Hidden parts ({hidden.length})</span>
            </Tooltip>
          </button>
          {(hiddenOpen || searching) && <ul className="studioGroups">{hidden.map(renderGroup)}</ul>}
        </div>
      )}
    </>
  );
}

function VisibilityButton({ label, visible, onToggle }: { label: string; visible: boolean; onToggle: (visible: boolean) => void }) {
  return (
    <button
      type="button"
      className={`studioEye${visible ? '' : ' is-off'}`}
      aria-label={visible ? `Hide ${label}` : `Show ${label}`}
      title={visible ? `Hide ${label}` : `Show ${label}`}
      onClick={(event) => {
        event.stopPropagation();
        onToggle(!visible);
      }}
    >
      {visible ? <Eye size={13} /> : <EyeOff size={13} />}
    </button>
  );
}

// ---------------------------------------------------------------------------- Textures

function TexturesTab({ archives, sources, selectedTexture, onSelectTexture, onReplaceTexture, onSaveTexture }: StudioLeftPanelProps) {
  const [query, setQuery] = useState('');
  const textures = useMemo(() => buildStudioTextureList(archives, query), [archives, query]);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const replaceTarget = useRef<StudioTextureRef | null>(null);
  const [dropTarget, setDropTarget] = useState<string | null>(null);

  const pickFile = (target: StudioTextureRef) => {
    replaceTarget.current = target;
    inputRef.current?.click();
  };

  const onDrop = (event: ReactDragEvent<HTMLElement>, target: StudioTextureRef) => {
    const file = Array.from(event.dataTransfer?.files ?? []).find(isImageFile);
    setDropTarget(null);
    if (!file) return;
    event.preventDefault();
    event.stopPropagation();
    onReplaceTexture(target.archivePath, target.name, file);
  };

  return (
    <>
      <SearchBox value={query} onChange={setQuery} placeholder="Search textures" />
      <div className="studioScroll">
        {textures.length === 0 ? (
          <p className="studioEmpty">{query ? 'No texture matches.' : 'This model has no textures.'}</p>
        ) : (
          <ul className="studioTextureGrid" aria-label="Textures">
            {textures.map((entry) => {
              const ref = { archivePath: entry.archivePath, name: entry.texture.name };
              const selected = selectedTexture?.archivePath === entry.archivePath && selectedTexture.name === entry.texture.name;
              return (
                <li
                  key={entry.id}
                  className={`studioTextureCard${selected ? ' is-selected' : ''}${dropTarget === entry.id ? ' is-dropTarget' : ''}`}
                  onClick={() => onSelectTexture(ref)}
                  onDragOver={(event) => {
                    if (!Array.from(event.dataTransfer?.items ?? []).some((item) => item.kind === 'file')) return;
                    event.preventDefault();
                    event.stopPropagation();
                    setDropTarget(entry.id);
                  }}
                  onDragLeave={() => setDropTarget((current) => (current === entry.id ? null : current))}
                  onDrop={(event) => onDrop(event, ref)}
                >
                  <StudioTextureThumb sources={sources} archivePath={entry.archivePath} textureName={entry.texture.name} className="studioTextureCardThumb" />
                  <span className="studioTextureCardName" title={entry.texture.name}>
                    {entry.label}
                  </span>
                  <span className="studioTextureCardSize">{formatTextureSize(entry.texture)}</span>
                  <span className="studioTextureCardActions">
                    <IconButton
                      size="sm"
                      tooltip="Replace with an image"
                      icon={<Upload size={13} />}
                      onClick={(event) => {
                        event.stopPropagation();
                        pickFile(ref);
                      }}
                    />
                    <IconButton
                      size="sm"
                      tooltip="Save as PNG"
                      icon={<Download size={13} />}
                      onClick={(event) => {
                        event.stopPropagation();
                        onSaveTexture(entry.archivePath, entry.texture.name);
                      }}
                    />
                  </span>
                </li>
              );
            })}
          </ul>
        )}
      </div>
      <input
        ref={inputRef}
        type="file"
        accept="image/*"
        className="studioFileInput"
        aria-label="Pick a replacement image"
        onChange={(event) => {
          const file = event.currentTarget.files?.[0];
          const target = replaceTarget.current;
          event.currentTarget.value = '';
          if (file && target) onReplaceTexture(target.archivePath, target.name, file);
        }}
      />
    </>
  );
}

// ---------------------------------------------------------------------------- Animations

function AnimationsTab({
  clips,
  toggles,
  onPlayClip,
  onToggleAnimation,
}: {
  clips: StudioAnimationEntry[];
  toggles: StudioAnimationEntry[];
  onPlayClip: (archivePath: string, name: string) => void;
  onToggleAnimation: (archivePath: string, kind: string, name: string, enabled: boolean) => void;
}) {
  const clipFiles = [...new Set(clips.map((clip) => clip.archivePath))];
  return (
    <div className="studioScroll studioAnimations">
      {clips.length > 0 && (
        <section role="radiogroup" aria-label="Skeletal clips">
          <h3 className="studioSectionTitle">Clips</h3>
          {clipFiles.map((archivePath) => {
            const ofFile = clips.filter((clip) => clip.archivePath === archivePath);
            return (
              <div key={archivePath} role="group" aria-label={`${ofFile[0].archiveLabel} clips`} className="studioClipGroup">
                {clipFiles.length > 1 && <h4 className="studioClipFile">{ofFile[0].archiveLabel}</h4>}
                {ofFile.map((clip) => (
                  <label key={clip.id} className={`studioClip${clip.enabled ? ' is-on' : ''}`}>
                    <input type="radio" name="studioClip" checked={clip.enabled} onChange={() => onPlayClip(clip.archivePath, clip.name)} />
                    <span className="studioRowLabel" title={clip.name}>
                      {clip.label}
                    </span>
                    <span className="studioRowDetail">{(clip.duration / 60).toFixed(1)}s</span>
                  </label>
                ))}
              </div>
            );
          })}
        </section>
      )}
      {toggles.length > 0 && (
        <section>
          <h3 className="studioSectionTitle">Other animations</h3>
          {toggles.map((entry) => (
            <div key={entry.id} className="studioAnimToggle">
              <span className="studioRowLabel" title={entry.name}>
                {entry.label}
              </span>
              <span className="studioRowDetail">{animationKindLabel(entry.kind)}</span>
              <Toggle
                label={entry.supported ? `Play ${entry.label}` : `${entry.label} cannot be previewed`}
                hideLabel
                checked={entry.enabled}
                disabled={!entry.supported}
                onChange={(enabled) => onToggleAnimation(entry.archivePath, entry.kind, entry.name, enabled)}
              />
            </div>
          ))}
        </section>
      )}
    </div>
  );
}
