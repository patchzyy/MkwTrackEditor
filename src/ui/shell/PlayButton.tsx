import { ChevronDown, Play, Square } from 'lucide-react';
import { useState } from 'react';
import type { PlaytestCourseOptions } from '../../lib/playtest/types';
import { Button } from '../components/Button';
import { Field } from '../components/Field';
import { Popover } from '../components/Popover';
import { SegmentedControl } from '../components/SegmentedControl';
import { Select } from '../components/Select';
import { PLAYTEST_BIKE_CHOICES, PLAYTEST_CHARACTER_CHOICES, PLAYTEST_KART_CHOICES } from '../playtest/playtestOptions';

/**
 * Unreal's Play split button: the main half starts driving at once (Alt+P), the arrow holds the
 * driver, vehicle and drift settings. While driving it turns into Stop (Esc).
 */
export function PlayButton({
  playing,
  loading,
  disabledReason,
  options,
  onChangeOptions,
  onPlay,
  onStop,
}: {
  playing: boolean;
  loading: boolean;
  disabledReason: string | null;
  options: PlaytestCourseOptions;
  onChangeOptions: (options: PlaytestCourseOptions) => void;
  onPlay: () => void;
  onStop: () => void;
}) {
  const [open, setOpen] = useState(false);

  if (playing) {
    return (
      <Button variant="danger" icon={<Square size={13} />} tooltip="Stop driving and go back to editing" shortcut="Esc" onClick={onStop} className="shellPlayButton">
        {loading ? 'Starting…' : 'Stop'}
      </Button>
    );
  }

  return (
    <div className="shellSplitButton">
      <Button
        icon={<Play size={14} className="shellPlayIcon" />}
        tooltip="Drive the track from the start line"
        shortcut="Alt+P"
        disabled={disabledReason !== null}
        disabledReason={disabledReason ?? undefined}
        onClick={onPlay}
        className="shellPlayButton"
      >
        Play
      </Button>
      <Popover
        open={open}
        onOpenChange={setOpen}
        align="start"
        label="Play settings"
        className="shellPlayMenu"
        trigger={({ toggle, open: isOpen }) => (
          <Button
            icon={<ChevronDown size={12} />}
            active={isOpen}
            tooltip="Driver, vehicle and drift"
            aria-label="Play settings"
            className="shellSplitArrow"
            onClick={toggle}
          />
        )}
      >
        <div className="shellPlayMenuBody">
          <Field label="Driver">
            <Select
              label="Driver"
              size="sm"
              value={options.character}
              options={PLAYTEST_CHARACTER_CHOICES.map((choice) => ({ value: choice.value, label: choice.label }))}
              onChange={(value) => onChangeOptions({ ...options, character: Number(value) as PlaytestCourseOptions['character'] })}
            />
          </Field>
          <Field label="Vehicle">
            <Select
              label="Vehicle"
              size="sm"
              value={options.vehicle}
              onChange={(value) => onChangeOptions({ ...options, vehicle: Number(value) as PlaytestCourseOptions['vehicle'] })}
            >
              <optgroup label="Karts">
                {PLAYTEST_KART_CHOICES.map((choice) => (
                  <option key={choice.value} value={choice.value}>
                    {choice.label}
                  </option>
                ))}
              </optgroup>
              <optgroup label="Bikes">
                {PLAYTEST_BIKE_CHOICES.map((choice) => (
                  <option key={choice.value} value={choice.value}>
                    {choice.label}
                  </option>
                ))}
              </optgroup>
            </Select>
          </Field>
          <Field label="Drift" asGroup>
            <SegmentedControl
              label="Drift"
              size="sm"
              value={options.driftIsAuto ? 'auto' : 'manual'}
              options={[
                { value: 'manual', label: 'Manual' },
                { value: 'auto', label: 'Auto' },
              ]}
              onChange={(value) => onChangeOptions({ ...options, driftIsAuto: value === 'auto' })}
            />
          </Field>
          <Field
            label="Mushrooms"
            asGroup
            help="Use a mushroom with C or the left bumper. Press M or any D-pad direction to refill to three. The D-pad still controls tricks and wheelies. Infinite mode refills automatically."
          >
            <SegmentedControl
              label="Mushrooms"
              size="sm"
              value={options.infiniteMushrooms ? 'infinite' : 'three'}
              options={[
                { value: 'three', label: 'Three' },
                { value: 'infinite', label: 'Infinite' },
              ]}
              onChange={(value) => onChangeOptions({ ...options, infiniteMushrooms: value === 'infinite' })}
            />
          </Field>
        </div>
      </Popover>
    </div>
  );
}
