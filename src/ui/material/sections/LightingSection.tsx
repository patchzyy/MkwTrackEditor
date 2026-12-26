import { AlertTriangle } from 'lucide-react';
import type { GxMaterialDoc } from '../../../lib/gxMaterial';
import { Button, ColorField, Field, FieldGroup, Select, type SelectOption } from '../../components';
import { AdvancedBlock } from '../AdvancedBlock';
import { colorToRgb255, patchChannel, rgb255ToColor } from '../materialDoc';
import type { MaterialDocChange } from '../MaterialInspector';
import {
  LIGHT_FROM_CHOICES,
  TRACK_LIGHT_COUNT,
  ambientOverridden,
  getLightFrom,
  getTrackLight,
  litWithoutTrackLight,
  setLightFrom,
  setTrackLight,
  type LightFrom,
} from '../materialSimple';
import { LightingChannelsSection } from './LightingChannelsSection';

const LIGHT_FROM_LABELS: Record<LightFrom, string> = {
  baked: 'Baked (vertex colours)',
  sceneBaked: 'Track lights × baked',
  scene: 'Track lights',
  flat: 'Flat colour',
};

const LIGHT_FROM_HELP: Record<LightFrom, string> = {
  baked: "The mesh's painted vertex colours. This is where a Mario Kart Wii course keeps its lighting.",
  sceneBaked: "The track's light, shading the mesh's vertex colours as the surface turns towards or away from it.",
  scene: "The track's light, shading one flat colour (the tint).",
  flat: 'One flat colour from the material, with no shading at all.',
};

const LIGHT_FROM_STATUS: Record<LightFrom, string> = {
  baked: 'lit by its vertex colours',
  sceneBaked: "lit by the track's lights over its vertex colours",
  scene: "lit by the track's lights",
  flat: 'a flat colour',
};

/** "Light 1".."Light 8", "None", or "Custom (20)" for a light set past the eighth. */
function trackLightOptions(current: number | null): Array<SelectOption<string>> {
  const options: Array<SelectOption<string>> = [{ value: 'none', label: 'None' }];
  for (let index = 0; index < TRACK_LIGHT_COUNT; index++) options.push({ value: String(index), label: `Light ${index + 1}` });
  if (current !== null && current >= TRACK_LIGHT_COUNT) options.push({ value: String(current), label: `Custom (${current})` });
  return options;
}

/**
 * The **Lighting** category: where the light reaching the surface comes from, in an author's
 * words, plus the two colours that mean something once that is chosen.
 *
 * On a track a surface is only lit by a light the track gives it (its *track light*); the track
 * then also supplies the ambient colour. So the panel picks Light 1 when the track's lights are
 * switched on, warns about a lit material with no track light (it draws exactly like vertex
 * colours), and shows the ambient colour as coming from the track whenever it does. Both lighting
 * channels in full, and the light switches, stay under Advanced.
 */
export function LightingSection({ doc, onChange }: { doc: GxMaterialDoc; onChange: MaterialDocChange }) {
  const lightFrom = getLightFrom(doc);
  const channel = doc.channels[0];

  if (lightFrom === null || !channel) {
    return (
      <FieldGroup>
        <p className="detailsNote" title="Its colour comes entirely from its textures and colours.">
          This material has no lighting.
        </p>
        <Button size="sm" variant="ghost" onClick={() => onChange(setLightFrom(doc, 'baked'), { status: `${doc.name} now has lighting.` })}>
          Add lighting
        </Button>
      </FieldGroup>
    );
  }

  const lit = lightFrom === 'scene' || lightFrom === 'sceneBaked';
  const tinted = lightFrom === 'scene' || lightFrom === 'flat';
  const trackLight = getTrackLight(doc);

  return (
    <>
      <FieldGroup>
        <Field label="Light from" help={LIGHT_FROM_HELP[lightFrom]}>
          <Select
            label="Light from"
            size="sm"
            value={lightFrom}
            options={LIGHT_FROM_CHOICES.map((value) => ({ value, label: LIGHT_FROM_LABELS[value] }))}
            onChange={(value) => {
              const next = value as LightFrom;
              onChange(setLightFrom(doc, next), { status: `${doc.name} is ${LIGHT_FROM_STATUS[next]}.` });
            }}
          />
        </Field>

        {lit && (
          <Field label="Track light" help="Which of the track's lights shines on this surface. Most lit objects use Light 1.">
            <Select
              label="Track light"
              size="sm"
              value={trackLight === null ? 'none' : String(trackLight)}
              options={trackLightOptions(trackLight)}
              onChange={(value) => {
                const next = value === 'none' ? null : Number(value);
                onChange(setTrackLight(doc, next), { status: next === null ? `${doc.name} has no track light.` : `${doc.name} uses track light ${next + 1}.` });
              }}
            />
          </Field>
        )}

        {litWithoutTrackLight(doc) && (
          <div className="materialLightWarning" role="status">
            <AlertTriangle size={13} aria-hidden="true" />
            <span title="On a track, a surface is only lit by a light the track gives it. Without one it draws exactly like vertex colours.">
              No track light reaches this surface.
            </span>
            <Button size="sm" variant="ghost" onClick={() => onChange(setTrackLight(doc, 0), { status: `${doc.name} uses track light 1.` })}>
              Use Light 1
            </Button>
          </div>
        )}

        {tinted && (
          <Field label="Tint" asGroup help={lit ? 'The colour of the surface the light falls on.' : 'The colour the whole surface is drawn in, before its textures.'}>
            <ColorField
              label="Tint"
              value={colorToRgb255(channel.materialColor)}
              alpha={Math.round(channel.materialColor.a * 255)}
              onChange={(rgb) => onChange(patchChannel(doc, 0, { materialColor: rgb255ToColor(rgb, channel.materialColor.a) }), { status: 'Tint changed.' })}
              onChangeAlpha={(alpha) => onChange(patchChannel(doc, 0, { materialColor: { ...channel.materialColor, a: alpha / 255 } }), { status: 'Tint changed.' })}
            />
          </Field>
        )}

        {lit && (ambientOverridden(doc) ? (
          <Field label="Ambient" help="What the surface shows where the light does not reach. The track sets it along with the light.">
            <span className="detailsNote">From the track's lighting</span>
          </Field>
        ) : (
          <Field label="Ambient" asGroup help="What the surface shows where no light reaches.">
            <ColorField
              label="Ambient"
              value={colorToRgb255(channel.ambientColor)}
              alpha={Math.round(channel.ambientColor.a * 255)}
              onChange={(rgb) => onChange(patchChannel(doc, 0, { ambientColor: rgb255ToColor(rgb, channel.ambientColor.a) }), { status: 'Ambient colour changed.' })}
              onChangeAlpha={(alpha) => onChange(patchChannel(doc, 0, { ambientColor: { ...channel.ambientColor, a: alpha / 255 } }), { status: 'Ambient colour changed.' })}
            />
          </Field>
        ))}
      </FieldGroup>

      <AdvancedBlock storageKey="lighting" title="Lighting channels" hint="Both channels, their alpha halves, falloff, attenuation and the eight light switches">
        <LightingChannelsSection doc={doc} onChange={onChange} />
      </AdvancedBlock>
    </>
  );
}
