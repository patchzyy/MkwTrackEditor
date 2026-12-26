import { ArrowUpRight } from 'lucide-react';
import type { ReactNode } from 'react';
import type { Vec3 } from '../../../lib/kmp';
import { NumberInput } from '../../components/NumberInput';
import { SegmentedControl } from '../../components/SegmentedControl';
import { Select } from '../../components/Select';
import { Toggle } from '../../components/Toggle';
import { VectorInput } from '../../components/VectorInput';
import { PropertyRow } from '../PropertySheet';

/**
 * Ready-made Details rows: a label, one friendly control, the unit and a reset arrow. Every
 * inspector builds its categories out of these so a number, a choice or an on/off switch looks
 * and behaves the same whatever is selected.
 */

export interface ChoiceOption {
  value: number;
  label: string;
}

interface RowBase {
  label: string;
  help?: ReactNode;
  /** The selected things disagree on this value. */
  mixed?: boolean;
  disabled?: boolean;
}

export function NumberRow({
  label,
  help,
  mixed,
  disabled,
  value,
  onChange,
  unit,
  min,
  max,
  step = 1,
  precision,
  integer,
  defaultValue,
}: RowBase & {
  value: number;
  onChange: (value: number) => void;
  unit?: string;
  min?: number;
  max?: number;
  step?: number;
  precision?: number;
  integer?: boolean;
  /** Shows the reset arrow while the value differs from this. */
  defaultValue?: number;
}) {
  const safe = Number.isFinite(value) ? value : 0;
  return (
    <PropertyRow label={label} help={help} unit={unit} mixed={mixed} onReset={defaultValue !== undefined && safe !== defaultValue ? () => onChange(defaultValue) : undefined}>
      <NumberInput label={label} value={safe} step={step} min={min} max={max} precision={precision} integer={integer} disabled={disabled} onChange={onChange} />
    </PropertyRow>
  );
}

/** A dropdown over named values. A value the table does not know shows as "Other (n)". */
export function ChoiceRow({
  label,
  help,
  mixed,
  disabled,
  value,
  options,
  onChange,
  unit,
  defaultValue,
  noneLabel,
  noneValue,
}: RowBase & {
  value: number;
  options: ReadonlyArray<ChoiceOption>;
  onChange: (value: number) => void;
  unit?: string;
  defaultValue?: number;
  /** An extra first entry for "nothing", e.g. "None". */
  noneLabel?: string;
  noneValue?: number;
}) {
  const known = options.some((option) => option.value === value) || (noneValue !== undefined && value === noneValue);
  return (
    <PropertyRow label={label} help={help} unit={unit} mixed={mixed} onReset={defaultValue !== undefined && value !== defaultValue ? () => onChange(defaultValue) : undefined}>
      <Select label={label} value={mixed ? '__mixed' : value} disabled={disabled} onChange={(next) => next !== '__mixed' && onChange(Number(next))}>
        {mixed && (
          <option value="__mixed" disabled>
            Mixed
          </option>
        )}
        {noneLabel !== undefined && noneValue !== undefined && <option value={noneValue}>{noneLabel}</option>}
        {!known && <option value={value}>Other ({value})</option>}
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </Select>
    </PropertyRow>
  );
}

export function ToggleRow({
  label,
  help,
  mixed,
  disabled,
  checked,
  onChange,
  defaultValue,
}: RowBase & { checked: boolean; onChange: (checked: boolean) => void; defaultValue?: boolean }) {
  return (
    <PropertyRow label={label} help={help} mixed={mixed} onReset={defaultValue !== undefined && checked !== defaultValue ? () => onChange(defaultValue) : undefined}>
      <Toggle variant="checkbox" label={label} hideLabel checked={checked} indeterminate={mixed} disabled={disabled} onChange={onChange} />
    </PropertyRow>
  );
}

/** Two to four named choices side by side; quicker than a dropdown when the options are short. */
export function SegmentRow<T extends string>({
  label,
  help,
  mixed,
  value,
  options,
  onChange,
}: RowBase & { value: T; options: ReadonlyArray<{ value: T; label: string; tooltip?: string }>; onChange: (value: T) => void }) {
  return (
    <PropertyRow label={label} help={help} mixed={mixed}>
      <SegmentedControl label={label} size="sm" value={mixed ? ('' as T) : value} options={options} onChange={onChange} className="propSegment" />
    </PropertyRow>
  );
}

/** Longer names do not fit beside three inputs, so their row puts the name above. */
const INLINE_VECTOR_LABEL = 10;

/** X / Y / Z with red / green / blue axis tags. */
export function VectorRow({
  label,
  help,
  mixed,
  disabled,
  value,
  onChange,
  step = 1,
  precision,
  unit,
  defaultValue,
}: RowBase & { value: Vec3; onChange: (value: Vec3) => void; step?: number; precision?: number; unit?: string; defaultValue?: Vec3 }) {
  const isDefault = !defaultValue || (value.x === defaultValue.x && value.y === defaultValue.y && value.z === defaultValue.z);
  return (
    <PropertyRow
      label={label}
      help={help}
      unit={unit}
      mixed={mixed}
      className={label.length <= INLINE_VECTOR_LABEL && !mixed ? 'isVector' : 'isWide'}
      onReset={isDefault || !defaultValue ? undefined : () => onChange(defaultValue)}
    >
      <VectorInput label={label} value={value} step={step} precision={precision ?? 2} disabled={disabled} onChange={onChange} />
    </PropertyRow>
  );
}

/**
 * A read-only value that names something else in the track, with a link that selects it
 * ("Route 3 ↗"). `action` is the button for when there is nothing to link to yet.
 */
export function LinkRow({
  label,
  help,
  text,
  onOpen,
  openLabel,
  action,
}: {
  label: string;
  help?: ReactNode;
  text: ReactNode;
  onOpen?: () => void;
  openLabel?: string;
  action?: { label: string; onClick: () => void };
}) {
  return (
    <PropertyRow label={label} help={help}>
      <span className="propLink">
        {onOpen ? (
          <button
            type="button"
            className="propLinkTarget"
            aria-label={openLabel}
            onClick={(event) => {
              event.preventDefault();
              onOpen();
            }}
          >
            <span>{text}</span>
            <ArrowUpRight size={12} aria-hidden="true" />
          </button>
        ) : (
          <span className="propLinkText">{text}</span>
        )}
        {action && (
          <button
            type="button"
            className="propLinkAction"
            onClick={(event) => {
              event.preventDefault();
              action.onClick();
            }}
          >
            {action.label}
          </button>
        )}
      </span>
    </PropertyRow>
  );
}

/** A plain read-only value. */
export function ValueRow({ label, help, children }: { label: string; help?: ReactNode; children: ReactNode }) {
  return (
    <PropertyRow label={label} help={help}>
      <span className="propRowValue">{children}</span>
    </PropertyRow>
  );
}

/** A row of small buttons spanning the value column, for actions that belong to a category. */
export function ActionsRow({ children }: { children: ReactNode }) {
  return <div className="propActions">{children}</div>;
}
