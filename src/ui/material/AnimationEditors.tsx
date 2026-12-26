import { Plus, Trash2 } from 'lucide-react';
import { useEffect, useRef, useState, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent } from 'react';
import type { GxAnimKey } from '../../lib/gxMaterial';
import { Button, ColorField, IconButton, NumberInput, SegmentedControl } from '../components';
import { PropertyRow } from '../inspector/PropertySheet';
import {
  FRAMES_PER_SECOND,
  TANGENT_PRESETS,
  addKey,
  colorAtFrame,
  detectTangentPreset,
  formatAmount,
  gradientCss,
  moveKey,
  normalizeColorKeys,
  removeKey,
  sampleTrack,
  withTangentPreset,
  type ColorKey,
  type TangentPreset,
} from './animationModel';
import { colorToRgb255, rgb255ToColor } from './materialDoc';

/** A change from one of these editors. A drag sends transient changes and one final commit. */
export type AnimationEdit<T> = (next: T, options?: { transient?: boolean }) => void;

const PLOT_HEIGHT = 92;
const PLOT_PAD = 8;

/** The width an element is drawn at, kept up to date; `fallback` until it has been measured. */
function useMeasuredWidth(fallback: number) {
  const ref = useRef<HTMLDivElement | null>(null);
  const [width, setWidth] = useState(fallback);
  useEffect(() => {
    const element = ref.current;
    if (!element || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(([entry]) => {
      const next = Math.round(entry.contentRect.width);
      if (next > 0) setWidth(next);
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  return { ref, width };
}

/**
 * A compact curve editor for one keyframed track, the way a timeline editor shows one: the curve
 * over the whole clip, a dot per key to drag (left and right is time, up and down is the value),
 * a double-click to add a key on the curve, and the three slope presets that cover what authors
 * want — a steady speed, a smooth flow, or a stop at every key.
 */
export function KeyframeEditor({
  label,
  keys,
  duration,
  unit,
  step,
  onChange,
}: {
  label: string;
  keys: GxAnimKey[];
  duration: number;
  unit: string;
  step: number;
  onChange: AnimationEdit<GxAnimKey[]>;
}) {
  const [selected, setSelected] = useState(0);
  const { ref, width } = useMeasuredWidth(260);
  const latest = useRef(keys);
  latest.current = keys;
  const drag = useRef<{ index: number; min: number; max: number; moved: boolean } | null>(null);
  const index = Math.min(selected, keys.length - 1);
  const key = keys[index];

  const samples = sampleTrack({ kind: 'keys', keys }, duration, 64);
  let min = Math.min(...samples, ...keys.map((entry) => entry.value));
  let max = Math.max(...samples, ...keys.map((entry) => entry.value));
  if (max - min < 1e-6) {
    min -= 1;
    max += 1;
  }
  const margin = (max - min) * 0.1;
  min -= margin;
  max += margin;
  const span = Math.max(1, duration);
  const toX = (frame: number) => PLOT_PAD + (Math.min(frame, span) / span) * (width - PLOT_PAD * 2);
  const toY = (value: number, range = { min, max }) => PLOT_PAD + (1 - (value - range.min) / (range.max - range.min)) * (PLOT_HEIGHT - PLOT_PAD * 2);
  const fromPointer = (event: ReactMouseEvent<SVGElement>, range: { min: number; max: number }) => {
    const rect = (event.currentTarget.ownerSVGElement ?? event.currentTarget).getBoundingClientRect();
    const x = event.clientX - rect.left;
    const y = event.clientY - rect.top;
    const frame = Math.max(0, Math.min(span, ((x - PLOT_PAD) / Math.max(1, width - PLOT_PAD * 2)) * span));
    const value = range.min + (1 - (y - PLOT_PAD) / (PLOT_HEIGHT - PLOT_PAD * 2)) * (range.max - range.min);
    return { frame, value };
  };
  const preset = detectTangentPreset(keys);
  const points = samples.map((value, sample) => `${formatAmount(toX((sample / (samples.length - 1)) * span), 1)},${formatAmount(toY(value), 1)}`).join(' ');

  return (
    <div className="animKeyEditor">
      <div ref={ref} className="animCurve">
        <svg
          width={width}
          height={PLOT_HEIGHT}
          role="img"
          aria-label={`${label} over the clip`}
          onDoubleClick={(event) => {
            const { frame } = fromPointer(event, { min, max });
            const next = addKey(keys, frame);
            onChange(next);
            setSelected(next.findIndex((entry) => entry.frame === Math.round(frame)));
          }}
          onPointerMove={(event) => {
            const state = drag.current;
            if (!state) return;
            const { frame, value } = fromPointer(event, state);
            const moved = moveKey(latest.current, state.index, frame, value);
            state.index = moved.index;
            state.moved = true;
            setSelected(moved.index);
            onChange(moved.keys, { transient: true });
          }}
          onPointerUp={() => {
            const state = drag.current;
            drag.current = null;
            if (state?.moved) onChange(latest.current);
          }}
          onPointerCancel={() => {
            drag.current = null;
          }}
        >
          <line className="animCurveAxis" x1={PLOT_PAD} x2={width - PLOT_PAD} y1={toY(0)} y2={toY(0)} />
          <polyline className="animCurveLine" points={points} />
          {keys.map((entry, keyIndex) => (
            <circle
              key={`${keyIndex}-${entry.frame}`}
              className={keyIndex === index ? 'animCurveKey selected' : 'animCurveKey'}
              cx={toX(entry.frame)}
              cy={toY(entry.value)}
              r={keyIndex === index ? 5 : 4}
              onPointerDown={(event) => {
                if (event.button !== 0) return;
                event.stopPropagation();
                (event.currentTarget.ownerSVGElement ?? event.currentTarget).setPointerCapture(event.pointerId);
                setSelected(keyIndex);
                drag.current = { index: keyIndex, min, max, moved: false };
              }}
            >
              <title>{`${formatAmount(entry.frame / FRAMES_PER_SECOND, 2)} s: ${formatAmount(entry.value)} ${unit}`}</title>
            </circle>
          ))}
        </svg>
        <span className="animCurveHint" aria-hidden="true">Drag a dot · double-click to add a key</span>
      </div>

      <div className="animKeyTools">
        <SegmentedControl
          label={`${label} curve shape`}
          size="sm"
          value={(preset ?? '') as TangentPreset}
          options={TANGENT_PRESETS}
          onChange={(value) => onChange(withTangentPreset(keys, value))}
        />
        <span className="animKeyToolsSpacer" />
        <Button
          size="sm"
          variant="ghost"
          icon={<Plus size={13} />}
          tooltip="Add a key halfway to the next one, on the curve"
          onClick={() => {
            const next = keys[index + 1];
            const frame = next ? (key.frame + next.frame) / 2 : key.frame < span ? (key.frame + span) / 2 : key.frame / 2;
            const added = addKey(keys, frame);
            onChange(added);
            setSelected(added.findIndex((entry) => entry.frame === Math.round(frame)));
          }}
        >
          Key
        </Button>
        <IconButton
          size="sm"
          variant="ghost"
          icon={<Trash2 size={13} />}
          tooltip="Delete this key"
          disabled={keys.length <= 1}
          disabledReason="A track needs at least one key."
          onClick={() => {
            onChange(removeKey(keys, index));
            setSelected(Math.max(0, index - 1));
          }}
        />
      </div>

      {key && (
        <div className="animKeyFields">
          <PropertyRow label={`Key ${index + 1} of ${keys.length}`} help="When this key is reached, from the start of the clip." unit="s">
            <NumberInput
              label="Key time"
              value={key.frame / FRAMES_PER_SECOND}
              step={1 / FRAMES_PER_SECOND}
              precision={3}
              min={0}
              onChange={(seconds) => onChange(moveKey(keys, index, seconds * FRAMES_PER_SECOND, key.value).keys, { transient: true })}
              onCommit={(seconds) => {
                const moved = moveKey(latest.current, index, seconds * FRAMES_PER_SECOND, key.value);
                setSelected(moved.index);
                onChange(moved.keys);
              }}
            />
          </PropertyRow>
          <PropertyRow label="Value" unit={unit}>
            <NumberInput
              label="Key value"
              value={key.value}
              step={step}
              precision={4}
              onChange={(value) => onChange(moveKey(keys, index, key.frame, value).keys, { transient: true })}
              onCommit={(value) => onChange(moveKey(latest.current, index, key.frame, value).keys)}
            />
          </PropertyRow>
          <PropertyRow label="Slope" help="How fast the value is changing as it passes this key. The shape buttons above set every key's slope for you." unit={`${unit}/s`}>
            <NumberInput
              label="Key slope"
              value={key.tangent * FRAMES_PER_SECOND}
              step={step}
              precision={4}
              onChange={(slope) => onChange(keys.map((entry, other) => (other === index ? { ...entry, tangent: slope / FRAMES_PER_SECOND } : entry)), { transient: true })}
              onCommit={(slope) => onChange(latest.current.map((entry, other) => (other === index ? { ...entry, tangent: slope / FRAMES_PER_SECOND } : entry)))}
            />
          </PropertyRow>
        </div>
      )}
    </div>
  );
}

/**
 * A colour over time, edited the way a gradient is: the strip is the whole clip, each stop is a
 * colour at a moment. Click the strip to add a stop there, drag a stop to retime it, and pick each
 * stop's colour below. Between stops the colour fades linearly, which is exactly what plays.
 */
export function GradientEditor({
  keys,
  duration,
  showAlpha,
  onChange,
}: {
  keys: ColorKey[];
  duration: number;
  showAlpha: boolean;
  onChange: AnimationEdit<ColorKey[]>;
}) {
  const [selected, setSelected] = useState(0);
  const latest = useRef(keys);
  latest.current = keys;
  const drag = useRef<{ index: number; moved: boolean } | null>(null);
  const span = Math.max(1, duration);
  const frameAt = (event: ReactPointerEvent<HTMLElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    return Math.max(0, Math.min(span, Math.round(((event.clientX - rect.left) / Math.max(1, rect.width)) * span)));
  };

  return (
    <div className="animGradient">
      <div
        className="animGradientStrip"
        style={{ background: gradientCss(keys, duration) }}
        title="Click to add a colour here · drag a stop to move it"
        onPointerDown={(event) => {
          if (event.button !== 0 || drag.current) return;
          const frame = frameAt(event);
          const next = normalizeColorKeys([...keys, { frame, color: colorAtFrame(keys, frame) }], span);
          onChange(next);
          setSelected(next.findIndex((entry) => entry.frame === frame));
        }}
        onPointerMove={(event) => {
          const state = drag.current;
          if (!state) return;
          state.moved = true;
          const frame = frameAt(event);
          onChange(latest.current.map((entry, index) => (index === state.index ? { ...entry, frame } : entry)), { transient: true });
        }}
        onPointerUp={() => {
          const state = drag.current;
          drag.current = null;
          if (!state?.moved) return;
          const moved = latest.current[state.index];
          const next = normalizeColorKeys(latest.current, span);
          onChange(next);
          setSelected(Math.max(0, next.findIndex((entry) => entry.frame === moved.frame)));
        }}
      >
        {keys.map((entry, index) => (
          <span
            key={index}
            className={index === selected ? 'animGradientStop selected' : 'animGradientStop'}
            style={{ left: `${(Math.min(entry.frame, span) / span) * 100}%`, background: gradientCss([entry], 1) }}
            role="slider"
            aria-label={`Colour stop ${index + 1}`}
            aria-valuemin={0}
            aria-valuemax={span}
            aria-valuenow={entry.frame}
            onPointerDown={(event) => {
              if (event.button !== 0) return;
              event.stopPropagation();
              (event.currentTarget.parentElement ?? event.currentTarget).setPointerCapture(event.pointerId);
              setSelected(index);
              drag.current = { index, moved: false };
            }}
          />
        ))}
      </div>

      <ul className="animStopList" aria-label="Colour stops">
        {keys.map((entry, index) => (
          <li key={index} className={index === selected ? 'animStop selected' : 'animStop'} onFocus={() => setSelected(index)}>
            <NumberInput
              label={`Stop ${index + 1} time`}
              value={entry.frame / FRAMES_PER_SECOND}
              step={1 / FRAMES_PER_SECOND}
              precision={2}
              min={0}
              max={span / FRAMES_PER_SECOND}
              unit="s"
              onChange={(seconds) => onChange(keys.map((other, at) => (at === index ? { ...other, frame: Math.round(seconds * FRAMES_PER_SECOND) } : other)), { transient: true })}
              onCommit={() => onChange(normalizeColorKeys(latest.current, span))}
            />
            <ColorField
              label={`Stop ${index + 1} colour`}
              value={colorToRgb255(entry.color)}
              alpha={showAlpha ? Math.round(entry.color.a * 255) : undefined}
              onChange={(rgb) => onChange(keys.map((other, at) => (at === index ? { ...other, color: rgb255ToColor(rgb, other.color.a) } : other)))}
              onChangeAlpha={showAlpha ? (alpha) => onChange(keys.map((other, at) => (at === index ? { ...other, color: { ...other.color, a: alpha / 255 } } : other))) : undefined}
            />
            <IconButton
              size="sm"
              variant="ghost"
              icon={<Trash2 size={13} />}
              tooltip="Remove this colour"
              disabled={keys.length <= 1}
              disabledReason="The animation needs at least one colour."
              onClick={() => {
                onChange(keys.filter((_, at) => at !== index));
                setSelected(Math.max(0, index - 1));
              }}
            />
          </li>
        ))}
      </ul>
    </div>
  );
}
