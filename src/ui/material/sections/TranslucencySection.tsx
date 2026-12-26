import type { GxMaterialDoc } from '../../../lib/gxMaterial';
import { Field, FieldGroup, Toggle } from '../../components';
import { AdvancedBlock } from '../AdvancedBlock';
import { patchDepth } from '../materialDoc';
import type { MaterialDocChange } from '../MaterialInspector';
import { getBlendMode, getWritesDepth, isBlendedMode, setWritesDepth } from '../materialSimple';
import { BlendSection } from './BlendSection';
import { DepthSection } from './DepthSection';

/**
 * The **Translucency** category: how a surface sits among the others, in words — whether it hides
 * what is drawn after it, whether walls hide it, and whether it waits for the solid surfaces. The
 * three simple rows only show for a blended material (Translucent, Additive, Modulate, or a custom
 * blend), where they are the decisions that matter; the blend factors, the two-part alpha test and
 * the depth comparison are under Advanced for every material.
 */
export function TranslucencySection({ doc, onChange }: { doc: GxMaterialDoc; onChange: MaterialDocChange }) {
  const mode = getBlendMode(doc);
  const blended = isBlendedMode(mode) || mode === 'custom';
  const writes = getWritesDepth(doc);

  return (
    <>
      {blended && (
        <FieldGroup>
          <Field label="Hides what is behind" help="Turn this off for glass, decals and effects that must not hide each other.">
            <Toggle
              label={writes ? 'Yes' : 'No'}
              checked={writes}
              onChange={(checked) => onChange(setWritesDepth(doc, checked), { status: `${doc.name} ${checked ? 'hides' : 'no longer hides'} what is behind it.` })}
            />
          </Field>
          <Field label="Shows through walls" help="Drawn on top of everything, even surfaces in front of it. For effects that must always be seen.">
            <Toggle
              label={doc.depth.test ? 'No' : 'Yes'}
              checked={!doc.depth.test}
              onChange={(checked) => onChange(patchDepth(doc, { test: !checked }), { status: `${doc.name} ${checked ? 'shows through' : 'is hidden by'} walls.` })}
            />
          </Field>
          <Field label="Draw after solid surfaces" help="Waits until the solid parts of the course are drawn, so it blends over them. Almost every blended surface wants this.">
            <Toggle
              label={doc.translucent ? 'Yes' : 'No'}
              checked={doc.translucent}
              onChange={(checked) => onChange({ ...doc, translucent: checked }, { status: `${doc.name} draws ${checked ? 'after' : 'with'} the solid surfaces.` })}
            />
          </Field>
        </FieldGroup>
      )}

      <AdvancedBlock storageKey="transparency" title="Blending and depth" hint="Blend factors, the logic operation, the two-part alpha test and the depth comparison">
        <BlendSection doc={doc} onChange={onChange} />
        <DepthSection doc={doc} onChange={onChange} />
      </AdvancedBlock>
    </>
  );
}
