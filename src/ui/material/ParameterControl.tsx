// The control for one exposed value: a swatch, a texture pick, a slider, a number or two, a choice.
// Shared by the material's Appearance rows and anything else that lists parameters.

import { useEffect, useState } from 'react';
import { ColorField, NumberInput, SegmentedControl, Select } from '../components';
import type { ParameterValue } from './nodes';
import type { MaterialParameter } from './parameters';

type Color01 = { r: number; g: number; b: number; a: number };

const to255 = (channel: number) => Math.round(Math.max(0, Math.min(1, channel)) * 255);

/** A colour swatch over 0..1 channels; `alpha` adds the alpha field. */
export function ColourControl({ label, color, alpha = false, onChange }: { label: string; color: Color01; alpha?: boolean; onChange: (color: Color01) => void }) {
  return (
    <ColorField
      label={label}
      value={[to255(color.r), to255(color.g), to255(color.b)]}
      {...(alpha ? { alpha: to255(color.a), onChangeAlpha: (value: number) => onChange({ ...color, a: value / 255 }) } : {})}
      onChange={([r, g, b]) => onChange({ r: r / 255, g: g / 255, b: b / 255, a: color.a })}
    />
  );
}

/** A 0..1 slider with the value beside it; the drag previews nothing and writes once, on release. */
export function SliderControl({ label, value, onCommit, min = 0, max = 1, step = 0.01 }: { label: string; value: number; onCommit: (value: number) => void; min?: number; max?: number; step?: number }) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  const commit = (next: number) => {
    if (next !== value) onCommit(next);
  };
  return (
    <span className="materialSlider">
      <input
        type="range"
        className="materialSliderRange"
        aria-label={label}
        min={min}
        max={max}
        step={step}
        value={draft}
        style={{ '--slider-fill': `${((draft - min) / (max - min || 1)) * 100}%` } as React.CSSProperties}
        onChange={(event) => setDraft(Number(event.currentTarget.value))}
        onPointerUp={(event) => commit(Number(event.currentTarget.value))}
        onKeyUp={(event) => commit(Number(event.currentTarget.value))}
      />
      <span className="materialSliderValue">{Math.round(draft * 100)}%</span>
    </span>
  );
}

/** A number that scrubs freely and writes once, on release, so a drag is one undo step. */
export function DraftNumber({ label, value, step, unit, min, max, axis, onCommit }: { label: string; value: number; step?: number; unit?: string; min?: number; max?: number; axis?: string; onCommit: (value: number) => void }) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  return (
    <NumberInput
      label={label}
      axis={axis}
      value={draft}
      step={step}
      unit={unit}
      min={min}
      max={max}
      onChange={setDraft}
      onCommit={(next) => {
        setDraft(next);
        if (next !== value) onCommit(next);
      }}
    />
  );
}

export function ParameterControl({
  parameter,
  textureNames,
  onWrite,
}: {
  parameter: MaterialParameter;
  textureNames: readonly string[];
  onWrite: (parameter: MaterialParameter, value: ParameterValue) => void;
}) {
  const value = parameter.value;
  const binding = parameter.binding;
  if (!value) return <span className="detailsNote">Not available</span>;
  switch (value.kind) {
    case 'colour':
      return (
        <ColourControl
          label={parameter.name}
          color={value.color}
          alpha={binding.alpha !== false}
          onChange={(color) => onWrite(parameter, { kind: 'colour', color })}
        />
      );
    case 'colourPair':
      return (
        <span className="materialColourPair">
          <ColourControl label={`${parameter.name} 1`} color={value.first} onChange={(first) => onWrite(parameter, { ...value, first })} />
          <ColourControl label={`${parameter.name} 2`} color={value.second} onChange={(second) => onWrite(parameter, { ...value, second })} />
        </span>
      );
    case 'texture': {
      const names = [...textureNames];
      if (!names.includes(value.texture)) names.unshift(value.texture);
      return (
        <Select
          label={parameter.name}
          size="sm"
          value={value.texture}
          options={names.map((name) => ({ value: name, label: name || 'None' }))}
          onChange={(texture) => onWrite(parameter, { kind: 'texture', texture })}
        />
      );
    }
    case 'choice':
      return (
        <SegmentedControl
          label={parameter.name}
          size="sm"
          value={String(value.value)}
          options={(binding.options ?? []).map((option) => ({ value: String(option.value), label: option.label }))}
          onChange={(next) => onWrite(parameter, { kind: 'choice', value: Number(next) })}
        />
      );
    case 'scalar':
      return binding.slider ? (
        <SliderControl label={parameter.name} value={value.value} min={binding.min} max={binding.max} step={binding.step} onCommit={(next) => onWrite(parameter, { kind: 'scalar', value: next })} />
      ) : (
        <DraftNumber label={parameter.name} value={value.value} step={binding.step} unit={binding.unit} min={binding.min} max={binding.max} onCommit={(next) => onWrite(parameter, { kind: 'scalar', value: next })} />
      );
    case 'vector2': {
      const [xLabel, yLabel] = binding.axes ?? ['X', 'Y'];
      return (
        <span className="materialVector">
          <DraftNumber label={`${parameter.name} ${xLabel}`} axis={xLabel.charAt(0)} value={value.x} step={binding.step} onCommit={(x) => onWrite(parameter, { kind: 'vector2', x, y: value.y })} />
          <DraftNumber label={`${parameter.name} ${yLabel}`} axis={yLabel.charAt(0)} value={value.y} step={binding.step} onCommit={(y) => onWrite(parameter, { kind: 'vector2', x: value.x, y })} />
        </span>
      );
    }
  }
}
