// The value typed into an unwired input, Unreal-style: on a card, a chip; in Details, a row.
//
// 0, ½ and 1 are free on the hardware, so they stay one click away as quick picks. Anything else
// — 0.3, a colour — is typed or picked in a small popover and costs one of the material's constant
// slots, which the popover says in plain words. The compile pipeline places it (`graphConstants.ts`).

import { useEffect, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from 'react';
import type { GraphInlineLiteral, GraphInlineValue } from '../../lib/gxMaterial/types';
import { isFreeInlineValue } from '../../lib/gxMaterial/graphLiterals';
import { ColorField } from '../components/ColorField';
import { NumberInput } from '../components/NumberInput';
import { Popover } from '../components/Popover';
import { INLINE_VALUES, inlineValueLabel } from './graphModel';

const stopLeftPress = (event: ReactPointerEvent) => {
  if (event.button === 0) event.stopPropagation();
};

const toRgb255 = (value: GraphInlineLiteral): [number, number, number] => {
  const colour = typeof value === 'number' ? { r: value, g: value, b: value } : value;
  return [colour.r, colour.g, colour.b].map((channel) => Math.max(0, Math.min(255, Math.round(channel * 255)))) as [number, number, number];
};

const swatchCss = (value: GraphInlineLiteral): string => {
  const [r, g, b] = toRgb255(value);
  return `rgb(${r} ${g} ${b})`;
};

export interface InlineValueEditorProps {
  /** The socket's name as the card shows it, for labels and tooltips. */
  label: string;
  value: GraphInlineLiteral;
  onChange: (value: GraphInlineLiteral) => void;
  /** Offer a colour as well as a number (a colour input). */
  allowColor?: boolean;
  /** Largest number the input means anything for (a Multiply input goes up to 4). Default 1. */
  max?: number;
  min?: number;
}

/** What the popover says a value costs, in plain words. */
export function inlineValueCost(value: GraphInlineLiteral): string {
  if (isFreeInlineValue(value)) return 'Free: every step has 0, ½ and 1 built in.';
  if (typeof value !== 'number') return 'Uses one of the material\'s four constant colours.';
  return 'Uses one lane of the material\'s constant colours (they hold sixteen numbers in all).';
}

/** The popover body shared by the chip and the Details row. */
function InlineValuePopoverBody({ label, value, onChange, allowColor, max = 1, min = 0 }: InlineValueEditorProps) {
  const [draft, setDraft] = useState(typeof value === 'number' ? value : 0);
  useEffect(() => {
    if (typeof value === 'number') setDraft(value);
  }, [value]);
  return (
    <div className="graphInlinePopover" onPointerDown={stopLeftPress}>
      <div className="graphInlinePopoverRow">
        <span className="graphInlinePopoverLabel">Quick</span>
        <span className="graphInline" role="radiogroup" aria-label={`${label} quick values`}>
          {INLINE_VALUES.map((option) => (
            <button
              key={option}
              type="button"
              role="radio"
              aria-checked={value === option}
              className={value === option ? 'active' : undefined}
              onClick={() => onChange(option)}
            >
              {inlineValueLabel(option)}
            </button>
          ))}
        </span>
      </div>
      <div className="graphInlinePopoverRow">
        <span className="graphInlinePopoverLabel">Number</span>
        <NumberInput
          label={`${label} number`}
          value={draft}
          min={min}
          max={max}
          step={0.01}
          precision={3}
          onChange={setDraft}
          onCommit={(next) => onChange(next)}
        />
      </div>
      {allowColor && (
        <div className="graphInlinePopoverRow">
          <span className="graphInlinePopoverLabel">Colour</span>
          <ColorField
            label={`${label} colour`}
            value={toRgb255(value)}
            onChange={([r, g, b]) => onChange({ r: r / 255, g: g / 255, b: b / 255 })}
          />
        </div>
      )}
      <p className="graphInlinePopoverNote">{inlineValueCost(value)}</p>
    </div>
  );
}

/**
 * The card's inline value. A free value shows the familiar 0 / ½ / 1 switch with a "more" button;
 * anything else shows itself (a number, or a swatch) and opens the same popover when clicked.
 */
export function InlineValueChip(props: InlineValueEditorProps) {
  const { label, value, onChange } = props;
  const free = isFreeInlineValue(value);
  return (
    <span className="graphInlineChipRoot" onPointerDown={stopLeftPress}>
      {free && (
        <span className="graphInline" role="radiogroup" aria-label={`${label} value`}>
          {INLINE_VALUES.map((option) => (
            <button
              key={option}
              type="button"
              role="radio"
              aria-checked={value === option}
              className={value === option ? 'active' : undefined}
              title={`${label} = ${option}`}
              onClick={() => onChange(option as GraphInlineValue)}
            >
              {inlineValueLabel(option)}
            </button>
          ))}
        </span>
      )}
      <Popover
        label={`${label} value`}
        align="start"
        className="graphInlinePopoverRoot"
        trigger={({ open, toggle }) => (free ? (
          <button
            type="button"
            className={open ? 'graphInlineMore active' : 'graphInlineMore'}
            aria-label={`Type another value for ${label}`}
            title="Another number or a colour"
            onClick={toggle}
          >
            …
          </button>
        ) : (
          <button
            type="button"
            className={open ? 'graphInlineChip active' : 'graphInlineChip'}
            aria-label={`${label} value ${inlineValueLabel(value)}`}
            title={`${label} = ${inlineValueLabel(value)}. Click to change.`}
            onClick={toggle}
          >
            {typeof value !== 'number' && <i className="graphInlineSwatch" style={{ '--graph-inline-swatch': swatchCss(value) } as CSSProperties} />}
            {inlineValueLabel(value)}
          </button>
        ))}
      >
        <InlineValuePopoverBody {...props} />
      </Popover>
    </span>
  );
}

/** The Details panel's inline value: the same choices, laid out in full. */
export function InlineValueField(props: InlineValueEditorProps) {
  return (
    <div className="graphInlineField">
      <InlineValuePopoverBody {...props} />
    </div>
  );
}
