// The simple half of a material's Details: Look, Textures, Appearance, and one Advanced category
// holding every hardware-level section. Shared by the full material Details and the level editor's
// quick panel. Every control turns into one `MaterialEdit` through `useSimpleMaterial`.

import { AlertTriangle, Plus, RotateCcw, Spline } from 'lucide-react';
import type { InstanceControls, InstanceLink } from './instances';
import { useEffect, useRef, type ReactNode } from 'react';
import type { GraphOutputNode, GxMaterialDoc, GxMaterialSummary, MaterialIssue, ShaderGraphPreset } from '../../lib/gxMaterial';
import { Button, SegmentedControl, Select, Toggle, Tooltip, useToast } from '../components';
import { DetailsCategory } from '../inspector/PropertySheet';
import type { VisualTextureInfo } from '../visual/visualArchive';
import { AdvancedBlock } from './AdvancedBlock';
import type { EditorShaderGraph } from './graphModel';
import { LookGallery } from './LookGallery';
import { findOpacity, findTintTarget, flatParameters, isLit, litEdit, opacityEdit, readTint, tintEdit } from './looks';
import type { ImportLayer, MaterialDocChange } from './MaterialInspector';
import { addLayer, MAX_SAMPLERS } from './materialDoc';
import { getBlendMode, getClipValue, isTwoSided, setBlendMode, setClipValue, setTwoSided, type BlendModeChoice } from './materialSimple';
import { ColourControl, ParameterControl, SliderControl } from './ParameterControl';
import type { MaterialParameter } from './parameters';
import { ColorsSection } from './sections/ColorsSection';
import { AdvancedSection } from './sections/AdvancedSection';
import { TextureLayerAdvanced } from './sections/LayersSection';
import { LightingSection } from './sections/LightingSection';
import { MaterialSection } from './sections/MaterialSection';
import { TranslucencySection } from './sections/TranslucencySection';
import { TextureCard } from './TextureCard';
import type { SimpleMaterial } from './useSimpleMaterial';
import { isFogged, setFogged } from './materialSimple';

/** The four blends a modder picks from; the others (darken, a hand-set blend) live under Advanced. */
type SimpleBlend = 'opaque' | 'masked' | 'translucent' | 'additive';

const BLEND_OPTIONS: Array<{ value: SimpleBlend; label: string; tooltip: string }> = [
  { value: 'opaque', label: 'Opaque', tooltip: 'Solid.' },
  { value: 'masked', label: 'Cutout', tooltip: 'Hard see-through holes where the texture is clear: leaves, fences, hair.' },
  { value: 'translucent', label: 'See-through', tooltip: 'Blended over what is behind it: glass, ghosts, water.' },
  { value: 'additive', label: 'Additive', tooltip: 'Adds light over what is behind it: glows, flames, beams.' },
];

const BLEND_WORDS: Record<SimpleBlend, string> = { opaque: 'opaque', masked: 'a cutout', translucent: 'see-through', additive: 'additive' };

/** Parameters the Appearance rows already show on their own, so the look's list leaves them out. */
const OWN_ROWS = new Set(['Tint', 'Opacity']);

/**
 * A Details row shaped like `PropertyRow`, but a `div`: these rows hold galleries, segmented
 * choices and swatches, where a wrapping `<label>` would forward a click on the name to the first
 * button inside.
 */
export function Row({ label, help, wide = false, children }: { label: ReactNode; help?: ReactNode; wide?: boolean; children: ReactNode }) {
  const name = <span className="propRowLabelText">{label}</span>;
  return (
    <div className={['propRow', wide && 'isWide', help && 'hasHelp'].filter(Boolean).join(' ')} role="group" aria-label={typeof label === 'string' && label ? label : undefined}>
      <span className="propRowLabel">
        {help ? (
          <Tooltip label={help} side="left" className="propRowTip">
            {name}
          </Tooltip>
        ) : (
          name
        )}
      </span>
      <span className="propRowControl">
        {children}
        <span className="propRowResetSpace" aria-hidden="true" />
      </span>
    </div>
  );
}

export function InstanceRows({ doc, link, textureNames, openParent, change }: InstanceControls & { doc: GxMaterialDoc; link: InstanceLink; textureNames: string[] }) {
  const params = flatParameters({ graph: link.graph, doc });
  return (
    <>
      <Row label="Parent" help="Follows this material except for your overrides. Links are saved in this browser. The Wii receives a regular material.">
        {openParent ? <Button variant="ghost" size="sm" onClick={openParent} tooltip="Edit parent material">{link.parent}</Button> : link.parent}
      </Row>
      {params.map(parameter => {
        const own = link.overrides[parameter.name];
        return (
          <Row key={parameter.name} label={parameter.name} help={parameter.description}>
            <ParameterControl parameter={own ? { ...parameter, value: own } : parameter} textureNames={textureNames}
              onWrite={(entry, value) => change?.(entry.name, value)} />
            {own && <Button size="sm" variant="ghost" icon={<RotateCcw size={12} />} aria-label={'Reset ' + parameter.name}
              tooltip="Use parent value" onClick={() => change?.(parameter.name, null)} />}
          </Row>
        );
      })}
      {!params.length && <div className="detailsNote">Choose a look or expose parameters on the parent to edit them here.</div>}
    </>
  );
}

/** "Opaque · Lit · 2 textures": what a material is, in a line. */
export function materialFacts(doc: GxMaterialDoc, graph: EditorShaderGraph | null): string {
  const blend = getBlendMode(doc);
  const blendWord = blend === 'masked' ? 'Cutout' : blend === 'translucent' ? 'See-through' : blend === 'additive' ? 'Additive' : blend === 'modulate' ? 'Darken' : blend === 'custom' ? 'Custom blend' : 'Opaque';
  const lit = graph ? (isLit(graph) ? 'Lit' : 'Unlit') : null;
  const count = doc.samplers.length;
  const textures = count === 0 ? 'No texture' : count === 1 ? '1 texture' : `${count} textures`;
  return [blendWord, lit, textures].filter(Boolean).join(' · ');
}

/** What each texture layer is called: the look's name for it ("Base", "Reflection"), else "Texture 2". */
export function layerTitles(material: SimpleMaterial, doc: GxMaterialDoc): string[] {
  const graph = material.ctx?.graph ?? null;
  const names = new Map<number, string>();
  if (graph && material.ctx) {
    for (const parameter of flatParameters(material.ctx)) {
      if (parameter.kind !== 'texture') continue;
      for (const id of parameter.nodeIds) {
        const node = graph.nodes.find((entry) => entry.id === id);
        if (node && (node.type === 'texture' || node.type === 'flipbook') && !names.has(node.sampler)) names.set(node.sampler, parameter.name);
      }
    }
  }
  const counts = new Map<string, number>();
  return doc.samplers.map((_, index) => {
    const base = names.get(index) ?? (index === 0 ? 'Texture' : `Texture ${index + 1}`);
    const seen = (counts.get(base) ?? 0) + 1;
    counts.set(base, seen);
    return seen === 1 ? base : `${base} ${seen}`;
  });
}

/** One line when a simple control could not do its job, with the way into the graph. */
export function BlockedLine({ material, onEditShaderGraph }: { material: SimpleMaterial; onEditShaderGraph?: () => void }) {
  const line = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (material.blocked) line.current?.scrollIntoView({ block: 'nearest' });
  }, [material.blocked]);
  if (!material.blocked) return null;
  return (
    <div ref={line} className="materialBlocked" role="alert">
      <AlertTriangle size={13} aria-hidden="true" />
      <span>{material.blocked}</span>
      {onEditShaderGraph && (
        <Button size="sm" variant="ghost" onClick={onEditShaderGraph}>
          Edit shader graph
        </Button>
      )}
    </div>
  );
}

/** Applies a look and says so, with the way back. */
export function useApplyLook(material: SimpleMaterial): (look: ShaderGraphPreset) => void {
  const toast = useToast();
  return (look) => {
    if (material.run(material.applyLook(look))) toast.showToast({ tone: 'info', title: `Applied the ${look.title} look`, detail: 'Ctrl+Z puts it back.' });
  };
}

export function LookCategory({ material, onEditShaderGraph, swatch }: { material: SimpleMaterial; onEditShaderGraph?: () => void; swatch?: (look: ShaderGraphPreset) => ReactNode }) {
  const { library, ctx, looks, current } = material;
  const ready = library !== null && ctx !== null;
  const apply = useApplyLook(material);
  return (
    <DetailsCategory name="Look" badge={current ? current.title : 'Custom'}>
      <LookGallery looks={looks} current={current} disabled={!ready} onApply={apply} swatch={swatch} />
      {onEditShaderGraph && !material.blocked && (
        <div className="lookActions">
          <Button size="sm" icon={<Spline size={13} />} onClick={onEditShaderGraph}>
            Edit shader graph
          </Button>
        </div>
      )}
    </DetailsCategory>
  );
}

export interface TexturesCategoryProps {
  material: SimpleMaterial;
  doc: GxMaterialDoc;
  textures: VisualTextureInfo[];
  archivePath: string;
  archiveBytes: Uint8Array | null;
  onChange: MaterialDocChange;
  onReplaceTexture?: (textureName: string, file: File) => Promise<boolean> | boolean;
  onSaveTexture?: (textureName: string) => void;
  textureRevision?: number;
}

export function TexturesCategory({ material, doc, textures, archivePath, archiveBytes, onChange, onReplaceTexture, onSaveTexture, textureRevision }: TexturesCategoryProps) {
  const titles = layerTitles(material, doc);
  return (
    <DetailsCategory name="Textures" badge={doc.samplers.length || undefined}>
      {doc.samplers.length > 0 && <div className="textureCards">
        {doc.samplers.map((_, index) => (
          <TextureCard
            key={index}
            index={index}
            title={titles[index]}
            doc={doc}
            textures={textures}
            archivePath={archivePath}
            archiveBytes={archiveBytes}
            material={material}
            onChange={onChange}
            onReplaceTexture={onReplaceTexture}
            onSaveTexture={onSaveTexture}
            textureRevision={textureRevision}
          />
        ))}
      </div>}
      {doc.samplers.length < MAX_SAMPLERS && (
        <div className="lookActions">
          <Button
            size="sm"
            variant="ghost"
            icon={<Plus size={13} />}
            onClick={() => onChange(addLayer(doc, doc.samplers[0]?.texture || textures[0]?.name || ''), { status: `Added texture ${doc.samplers.length + 1}.` })}
          >
            Add texture layer
          </Button>
        </div>
      )}
    </DetailsCategory>
  );
}

/** Tint, whatever holds it: an exposed colour, a colour the last step multiplies by, or a new one. */
export function TintRow({ material }: { material: SimpleMaterial }) {
  const { library, ctx, run } = material;
  if (!ctx) return null;
  const target = findTintTarget(ctx);
  const color = readTint(ctx, target);
  return (
    <Row label="Tint" help="Multiplies the whole surface by a colour. White leaves it as it is.">
      <ColourControl label="Tint" color={color} onChange={(next) => library && run(tintEdit(library, ctx, next))} />
    </Row>
  );
}

/** Blend, and the edge or opacity it brings with it. */
export function BlendRows({ material, doc, onChange }: { material: SimpleMaterial; doc: GxMaterialDoc; onChange: MaterialDocChange }) {
  const { library, ctx, run } = material;
  const mode = getBlendMode(doc);
  const simple = BLEND_OPTIONS.some((option) => option.value === mode) ? (mode as SimpleBlend) : null;
  const opacity = ctx ? findOpacity(ctx) : null;
  const opacityValue = opacity?.value?.kind === 'scalar' ? opacity.value.value : 1;
  return (
    <>
      <Row label="Blend" help={simple ? BLEND_OPTIONS.find((option) => option.value === simple)?.tooltip : 'Set by hand under Advanced. Pick one to replace it.'}>
        <Select
          label="Blend"
          size="sm"
          value={simple ?? 'custom'}
          options={[
            ...BLEND_OPTIONS.map((option) => ({ value: option.value, label: option.label })),
            ...(simple ? [] : [{ value: 'custom', label: mode === 'modulate' ? 'Darken' : 'Custom', disabled: true }]),
          ]}
          onChange={(next) => {
            if (next === 'custom') return;
            onChange(setBlendMode(doc, next as BlendModeChoice), { status: `${doc.name} is ${BLEND_WORDS[next as SimpleBlend]} now.` });
          }}
        />
      </Row>
      {mode === 'masked' && (
        <Row label="Edge" help="How clear a pixel has to be before it becomes a hole. Raise it to eat soft edges.">
          <SliderControl label="Edge" value={getClipValue(doc)} onCommit={(value) => onChange(setClipValue(doc, value), { status: `Edge ${Math.round(value * 100)}%.` })} />
        </Row>
      )}
      {(mode === 'translucent' || mode === 'additive') && ctx && library && (
        <Row label="Opacity">
          <SliderControl label="Opacity" value={opacityValue} onCommit={(value) => run(opacityEdit(library, ctx, value))} />
        </Row>
      )}
    </>
  );
}

export function AppearanceCategory({
  material,
  doc,
  textures,
  onChange,
}: {
  material: SimpleMaterial;
  doc: GxMaterialDoc;
  textures: VisualTextureInfo[];
  onChange: MaterialDocChange;
}) {
  const { library, ctx, run } = material;
  const graph = ctx?.graph ?? null;
  const twoSided = isTwoSided(doc);
  const lit = isLit(graph);
  const extras: MaterialParameter[] = ctx ? flatParameters(ctx).filter((parameter) => parameter.kind !== 'texture' && !OWN_ROWS.has(parameter.name)) : [];
  const names = textures.map((texture) => texture.name);
  return (
    <DetailsCategory name="Appearance">
      <TintRow material={material} />
      <BlendRows material={material} doc={doc} onChange={onChange} />
      <Row label="Two-sided" help="Draws the back of each face too: banners, leaves, thin sheets.">
        <Toggle label={twoSided ? 'Both sides' : 'Front only'} checked={twoSided} onChange={(checked) => onChange(setTwoSided(doc, checked), { status: `${doc.name} draws ${checked ? 'both sides' : 'its front only'}.` })} />
      </Row>
      <Row label="Lit" help="Shaded by the track's light. Off: full-bright, as painted.">
        <Toggle label={lit ? 'Lit' : 'Full-bright'} checked={lit} disabled={!graph || !library} onChange={(checked) => library && ctx && run(litEdit(library, ctx, checked))} />
      </Row>
      {extras.map((parameter) => (
        <Row key={parameter.name} label={parameter.name} help={parameter.description}>
          <ParameterControl parameter={parameter} textureNames={names} onWrite={(entry, value) => library && run(material.writeParameter(entry, value))} />
        </Row>
      ))}
    </DetailsCategory>
  );
}

/** The Material node's light boost, the one hardware choice a Lit material adds. */
function LightBoostRow({ graph, onChangeGraph }: { graph: EditorShaderGraph | null; onChangeGraph?: (graph: EditorShaderGraph) => void }) {
  const output = graph?.nodes.find((node): node is GraphOutputNode => node.type === 'output');
  if (!graph || !output || output.shadingModel !== 'lit' || !onChangeGraph) return null;
  const value = String(output.lightingScale ?? 1);
  return (
    <Row label="Light boost" help="Brightens the lit result. ×2 is how most Mario Kart Wii surfaces are set up.">
      <SegmentedControl
        label="Light boost"
        size="sm"
        value={value}
        options={[
          { value: '0.5', label: '×½' },
          { value: '1', label: '×1' },
          { value: '2', label: '×2' },
          { value: '4', label: '×4' },
        ]}
        onChange={(next) => {
          const patched: GraphOutputNode = { ...output, lightingScale: Number(next) as GraphOutputNode['lightingScale'] };
          if (patched.lightingScale === 1) delete patched.lightingScale;
          onChangeGraph({ ...graph, nodes: graph.nodes.map((node) => (node.id === output.id ? patched : node)) });
        }}
      />
    </Row>
  );
}

export interface MaterialAdvancedProps {
  doc: GxMaterialDoc;
  graph: EditorShaderGraph | null;
  issues: readonly MaterialIssue[];
  summary: GxMaterialSummary | null;
  textures: VisualTextureInfo[];
  onChange: MaterialDocChange;
  onImportTexture: ImportLayer;
  onChangeGraph?: (graph: EditorShaderGraph) => void;
}

/** Every hardware-level section, behind one collapsed, remembered category. */
export function MaterialAdvancedCategory({ doc, graph, issues, summary, textures, onChange, onImportTexture, onChangeGraph }: MaterialAdvancedProps) {
  const fogged = isFogged(doc);
  const shared = summary?.sharedShaderWith ?? [];
  const notes: ReactNode[] = [];
  if (shared.length > 0) {
    notes.push(
      <li key="shared" title={`Shared with ${shared.join(', ')}. Editing gives this material its own copy.`}>
        Shader shared with {shared.length} other material{shared.length === 1 ? '' : 's'}
      </li>,
    );
  }
  for (const issue of issues) notes.push(<li key={issue.code}>{issue.message}</li>);
  return (
    <DetailsCategory name="Advanced" defaultOpen={false} className="isAdvanced" badge={issues.length > 0 ? `${issues.length} note${issues.length === 1 ? '' : 's'}` : undefined}>
      {notes.length > 0 && <ul className="materialNotes">{notes}</ul>}
      <Row label="Fog" help="Fades into the track's fog with distance.">
        <Toggle label={fogged ? 'Fades into fog' : 'Ignores fog'} checked={fogged} onChange={(checked) => onChange(setFogged(doc, checked, Math.max(0, doc.fogIndex)), { status: `${doc.name} ${checked ? 'fades into' : 'ignores'} the fog.` })} />
      </Row>
      <LightBoostRow graph={graph} onChangeGraph={onChangeGraph} />
      <Row label="Darken" help="Multiplies what is behind it: shadows and stains painted on the road.">
        <Toggle label={getBlendMode(doc) === 'modulate' ? 'On' : 'Off'} checked={getBlendMode(doc) === 'modulate'} onChange={(checked) => onChange(setBlendMode(doc, checked ? 'modulate' : 'opaque'), { status: `${doc.name} ${checked ? 'darkens what is behind it' : 'is opaque'} now.` })} />
      </Row>
      <AdvancedBlock storageKey="adv.lighting" title="Lighting" hint="Where the light comes from, the track light, both lighting channels">
        <LightingSection doc={doc} onChange={onChange} />
      </AdvancedBlock>
      <TranslucencySection doc={doc} onChange={onChange} />
      <AdvancedBlock storageKey="adv.colours" title="Hardware colours" hint="Constants K0-K3, registers C0-C2 and the swap tables">
        <ColorsSection doc={doc} onChange={onChange} />
      </AdvancedBlock>
      {doc.samplers.map((_, index) => (
        <TextureLayerAdvanced key={index} index={index} doc={doc} textures={textures} onChange={onChange} onImportTexture={onImportTexture} title={`Texture ${index + 1} sampling`} />
      ))}
      <AdvancedBlock storageKey="adv.indirect" title="Indirect texturing" hint="Coordinate warping: heat haze, some water">
        <AdvancedSection doc={doc} onChange={onChange} />
      </AdvancedBlock>
      <AdvancedBlock storageKey="adv.material" title="Material flags" hint="Draw pass, culling, light and fog set indices, texture matrix style">
        <MaterialSection doc={doc} onChange={onChange} />
      </AdvancedBlock>
    </DetailsCategory>
  );
}
