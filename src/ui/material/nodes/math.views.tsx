// Maths and colour operations (One minus, Clamp, blend modes, desaturate, constants...), editor half:
// the cards and Details panels. Nodes with nothing to set but their inputs draw nothing here.

import { GRAPH_BLEND_MODES, type GraphChannel } from '../../../lib/gxMaterial/nodes/math';
import { ColorField, Field, FieldGroup, NumberInput, SegmentedControl, Select } from '../../components';
import { colorToRgb255, rgb255ToColor } from '../materialDoc';
import { stopLeftPress as stop } from './cardParts';
import { BLEND_MODE_LABELS } from './math';
import { defineNodeViews, type NodeViewDef } from './viewTypes';

const CHANNEL_OPTIONS: Array<{ value: GraphChannel; label: string }> = [
  { value: 'r', label: 'R' },
  { value: 'g', label: 'G' },
  { value: 'b', label: 'B' },
  { value: 'a', label: 'A' },
];

const OUTPUT_LANES = ['Red', 'Green', 'Blue'] as const;

export const MATH_NODE_VIEWS: readonly NodeViewDef[] = [
  defineNodeViews({
    type: 'colorValue',
    Card: ({ node, onPatch }) => (
      <div className="graphNodeBody" onPointerDown={stop}>
        <ColorField
          label="Colour"
          value={colorToRgb255(node.color)}
          onChange={(rgb) => onPatch({ color: rgb255ToColor(rgb, node.color.a) })}
        />
      </div>
    ),
    Settings: ({ node, patch }) => (
      <FieldGroup>
        <Field label="Colour" asGroup>
          <ColorField
            label="Colour"
            value={colorToRgb255(node.color)}
            alpha={Math.round(node.color.a * 255)}
            onChange={(rgb) => patch({ color: rgb255ToColor(rgb, node.color.a) })}
            onChangeAlpha={(alpha) => patch({ color: { ...node.color, a: alpha / 255 } })}
          />
        </Field>
      </FieldGroup>
    ),
  }),
  defineNodeViews({
    type: 'power',
    Settings: ({ node, patch }) => (
      <FieldGroup>
        <Field label="Exponent" help="How many times the value is multiplied by itself. Each doubling costs one more step.">
          <NumberInput label="Exponent" value={node.exponent} min={1} max={8} step={1} onChange={(exponent) => patch({ exponent: Math.round(exponent) })} />
        </Field>
      </FieldGroup>
    ),
  }),
  defineNodeViews({
    type: 'remap',
    Settings: ({ node, patch }) => (
      <FieldGroup>
        <Field label="From min">
          <NumberInput label="From min" value={node.inMin} step={0.05} onChange={(inMin) => patch({ inMin })} />
        </Field>
        <Field label="From max">
          <NumberInput label="From max" value={node.inMax} step={0.05} onChange={(inMax) => patch({ inMax })} />
        </Field>
        <Field label="To min">
          <NumberInput label="To min" value={node.outMin} step={0.05} onChange={(outMin) => patch({ outMin })} />
        </Field>
        <Field label="To max">
          <NumberInput label="To max" value={node.outMax} step={0.05} onChange={(outMax) => patch({ outMax })} />
        </Field>
      </FieldGroup>
    ),
  }),
  defineNodeViews({
    type: 'cheapContrast',
    Settings: ({ node, patch }) => (
      <FieldGroup>
        <Field label="Contrast" help="0 leaves it alone, 1 triples the contrast. Negative values flatten it.">
          <NumberInput label="Contrast" value={node.contrast} min={-0.5} max={1.5} step={0.05} onChange={(contrast) => patch({ contrast })} />
        </Field>
      </FieldGroup>
    ),
  }),
  defineNodeViews({
    type: 'blend',
    Settings: ({ node, patch }) => (
      <FieldGroup>
        <Field label="Mode">
          <Select
            label="Mode"
            size="sm"
            value={node.mode}
            options={GRAPH_BLEND_MODES.map((mode) => ({ value: mode, label: BLEND_MODE_LABELS[mode] }))}
            onChange={(mode) => patch({ mode: mode as typeof node.mode })}
          />
        </Field>
      </FieldGroup>
    ),
  }),
  defineNodeViews({
    type: 'desaturate',
    Settings: ({ node, patch }) => (
      <FieldGroup>
        {OUTPUT_LANES.map((lane, index) => (
          <Field key={lane} label={`${lane} weight`} help="How much this channel counts towards the grey.">
            <NumberInput
              label={`${lane} weight`}
              value={node.luminance[index]}
              min={0}
              max={1}
              step={0.01}
              onChange={(value) => {
                const luminance = [...node.luminance] as [number, number, number];
                luminance[index] = value;
                patch({ luminance });
              }}
            />
          </Field>
        ))}
      </FieldGroup>
    ),
  }),
  defineNodeViews({
    type: 'swizzle',
    Settings: ({ node, patch }) => (
      <FieldGroup>
        {OUTPUT_LANES.map((lane, index) => (
          <Field key={lane} label={`${lane} reads`} asGroup>
            <SegmentedControl
              label={`${lane} reads`}
              size="sm"
              value={node.channels[index]}
              options={CHANNEL_OPTIONS}
              onChange={(value) => {
                const channels = [...node.channels] as [GraphChannel, GraphChannel, GraphChannel];
                channels[index] = value as GraphChannel;
                patch({ channels });
              }}
            />
          </Field>
        ))}
        <Field label="Alpha reads" asGroup>
          <SegmentedControl label="Alpha reads" size="sm" value={node.alpha} options={CHANNEL_OPTIONS} onChange={(value) => patch({ alpha: value as GraphChannel })} />
        </Field>
      </FieldGroup>
    ),
  }),
];
