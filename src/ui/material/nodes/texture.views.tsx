// Texture, UV, time and procedural nodes, editor half: the Details panels.

import type { WaveShape } from '../../../lib/gxMaterial/graphWave';
import type { GxMaterialDoc } from '../../../lib/gxMaterial/types';
import { Field, FieldGroup, NumberInput, Select, Toggle } from '../../components';
import { inputSource } from '../graphModel';
import { WAVE_SHAPE_LABELS } from './texture';
import { defineNodeViews, type NodeViewDef } from './viewTypes';

function samplerOptions(doc: GxMaterialDoc | null, current: number) {
  return Array.from({ length: Math.max(doc?.samplers.length ?? 0, current + 1) }, (_, index) => ({
    value: String(index),
    label: `Texture ${index + 1} — ${doc?.samplers[index]?.texture || 'none'}`,
  }));
}

export const TEXTURE_NODE_VIEWS: readonly NodeViewDef[] = [
  defineNodeViews({
    type: 'wave',
    Settings: ({ node, patch }) => (
      <FieldGroup>
        <Field label="Shape">
          <Select
            label="Shape"
            size="sm"
            value={node.shape}
            options={(Object.keys(WAVE_SHAPE_LABELS) as WaveShape[]).map((shape) => ({ value: shape, label: WAVE_SHAPE_LABELS[shape] }))}
            onChange={(shape) => patch({ shape: shape as WaveShape })}
          />
        </Field>
        <Field label="Period" help="How long one full swing takes.">
          <NumberInput label="Period" value={node.period} min={0.05} step={0.1} unit="s" onChange={(period) => patch({ period: Math.max(0.05, period) })} />
        </Field>
        <Field label="Phase" help="Where in its swing the wave starts: 0.5 starts it half a cycle later.">
          <NumberInput label="Phase" value={node.phase} min={0} max={1} step={0.05} onChange={(phase) => patch({ phase })} />
        </Field>
        {node.shape === 'square' && (
          <Field label="Time high" help="The share of each cycle the wave spends at its high value.">
            <NumberInput label="Time high" value={node.duty ?? 0.5} min={0} max={1} step={0.05} onChange={(duty) => patch({ duty })} />
          </Field>
        )}
        <Field label="Low">
          <NumberInput label="Low" value={node.min} step={0.05} onChange={(min) => patch({ min })} />
        </Field>
        <Field label="High">
          <NumberInput label="High" value={node.max} step={0.05} onChange={(max) => patch({ max })} />
        </Field>
      </FieldGroup>
    ),
  }),
  defineNodeViews({
    type: 'distortion',
    Settings: ({ node, graph, doc, patch }) => (
      <FieldGroup>
        <Field label="Distortion map" help="The texture layer whose colours push the coordinates about.">
          <Select label="Distortion map" size="sm" value={String(node.sampler)} options={samplerOptions(doc, node.sampler)} onChange={(value) => patch({ sampler: Number(value) })} />
        </Field>
        {!inputSource(graph, node.id, 'mapUv') && (
          <Field label="Map UV set" help="The mesh's coordinates the map reads while nothing is wired into Map UV.">
            <Select
              label="Map UV set"
              size="sm"
              value={String(node.texCoord)}
              options={Array.from({ length: Math.max(8, node.texCoord + 1) }, (_, index) => ({ value: String(index), label: `UV set ${index + 1}` }))}
              onChange={(value) => patch({ texCoord: Number(value) })}
            />
          </Field>
        )}
        <Field label="Strength across" help="The largest push sideways, in pixels of the distorted texture.">
          <NumberInput label="Strength across" value={node.strengthU} step={0.5} unit="px" onChange={(strengthU) => patch({ strengthU })} />
        </Field>
        <Field label="Strength down" help="The largest push up or down, in pixels.">
          <NumberInput label="Strength down" value={node.strengthV} step={0.5} unit="px" onChange={(strengthV) => patch({ strengthV })} />
        </Field>
        <Field label="Angle" help="Turns the direction of both pushes.">
          <NumberInput label="Angle" value={node.angle} step={5} unit="°" onChange={(angle) => patch({ angle })} />
        </Field>
        <Field label="Centred" asGroup>
          <Toggle label="Mid-grey means no push (normal and DuDv maps)" variant="checkbox" checked={node.centered} onChange={(centered) => patch({ centered })} />
        </Field>
      </FieldGroup>
    ),
  }),
  defineNodeViews({
    type: 'flipbookSheet',
    Settings: ({ node, patch }) => (
      <FieldGroup>
        <Field label="Columns">
          <NumberInput label="Columns" value={node.columns} min={1} max={64} step={1} onChange={(columns) => patch({ columns: Math.max(1, Math.round(columns)) })} />
        </Field>
        <Field label="Rows">
          <NumberInput label="Rows" value={node.rows} min={1} max={64} step={1} onChange={(rows) => patch({ rows: Math.max(1, Math.round(rows)) })} />
        </Field>
        <Field label="Frames" help="How many cells are played, row by row.">
          <NumberInput label="Frames" value={node.frameCount} min={1} step={1} onChange={(frameCount) => patch({ frameCount: Math.max(1, Math.round(frameCount)) })} />
        </Field>
        <Field label="First cell" help="The cell playback starts on, counting from 0 at the top left.">
          <NumberInput label="First cell" value={node.startCell} min={0} step={1} onChange={(startCell) => patch({ startCell: Math.max(0, Math.round(startCell)) })} />
        </Field>
        <Field label="Speed">
          <NumberInput label="Speed" value={node.framesPerSecond} min={0.1} step={1} unit="fps" onChange={(framesPerSecond) => patch({ framesPerSecond: Math.max(0.1, framesPerSecond) })} />
        </Field>
        <Field label="Loop" asGroup>
          <Toggle label="Start again after the last frame" variant="checkbox" checked={node.loop} onChange={(loop) => patch({ loop })} />
        </Field>
      </FieldGroup>
    ),
  }),
];
