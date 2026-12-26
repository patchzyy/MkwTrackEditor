import { ChevronsLeft, ChevronsRight, Pause, Play, Repeat, SkipBack } from 'lucide-react';
import { Button, IconButton, Select } from '../components';
import {
  clampFrame,
  formatTransportPosition,
  formatTransportSpeed,
  scrubTransport,
  seekTransport,
  stepTransport,
  toggleTransportPlaying,
  STUDIO_TRANSPORT_SPEEDS,
  type StudioTransport,
} from './animationTransport';
import type { StudioAnimationEntry } from './studioOutlinerModel';

export interface StudioTransportBarProps {
  transport: StudioTransport;
  onChange: (next: StudioTransport) => void;
  duration: number;
  /** Skeletal clips; the dropdown picks which one plays. */
  clips: readonly StudioAnimationEntry[];
  onPlayClip: (archivePath: string, name: string) => void;
  keysOpen?: boolean;
  onToggleKeys?: () => void;
}

/**
 * The animation transport under the viewport: which clip, play, scrub, speed, loop. One clock
 * runs everything that is on, because the game plays a driver's skeleton and its kart's texture
 * motion together. The host hides the bar when nothing in the file animates.
 */
export function StudioTransportBar({ transport, onChange, duration, clips, onPlayClip, keysOpen, onToggleKeys }: StudioTransportBarProps) {
  const disabled = duration <= 0;
  const frame = clampFrame(transport.frame, duration);
  const files = new Set(clips.map((clip) => clip.archivePath));
  const active = clips.find((clip) => clip.enabled) ?? null;
  const clipKey = (clip: StudioAnimationEntry) => `${clip.archivePath}|${clip.name}`;
  const clipValue = active ? clipKey(active) : '';

  return (
    <div className="studioTransport" role="group" aria-label="Animation">
      {clips.length > 0 && (
        <Select
          label="Clip"
          size="sm"
          className="studioTransportClip"
          value={clipValue}
          onChange={(value) => {
            const clip = clips.find((entry) => clipKey(entry) === value);
            if (clip) onPlayClip(clip.archivePath, clip.name);
          }}
        >
          {!active && <option value="">No clip</option>}
          {clips.map((clip) => (
            <option key={clip.id} value={clipKey(clip)}>
              {files.size > 1 ? `${clip.archiveLabel}: ${clip.label}` : clip.label}
            </option>
          ))}
        </Select>
      )}
      {active && onToggleKeys && <Button size="sm" active={keysOpen} aria-pressed={keysOpen} onClick={onToggleKeys}
        tooltip="Edit position, rotation and scale keyframes for this clip">Bone keys</Button>}
      <IconButton
        tooltip="Back to the start"
        tooltipSide="top"
        size="sm"
        variant="ghost"
        icon={<SkipBack size={13} />}
        disabled={disabled}
        onClick={() => onChange(seekTransport({ ...transport, playing: false }, 0, duration))}
      />
      <IconButton
        tooltip="Back one frame"
        tooltipSide="top"
        size="sm"
        variant="ghost"
        icon={<ChevronsLeft size={13} />}
        disabled={disabled}
        onClick={() => onChange(stepTransport(transport, -1, duration))}
      />
      <IconButton
        tooltip={transport.playing ? 'Pause' : 'Play'}
        tooltipSide="top"
        shortcut="Space"
        size="sm"
        variant="ghost"
        active={transport.playing}
        icon={transport.playing ? <Pause size={14} /> : <Play size={14} />}
        disabled={disabled}
        onClick={() => onChange(toggleTransportPlaying(transport, duration))}
      />
      <IconButton
        tooltip="Forward one frame"
        tooltipSide="top"
        size="sm"
        variant="ghost"
        icon={<ChevronsRight size={13} />}
        disabled={disabled}
        onClick={() => onChange(stepTransport(transport, 1, duration))}
      />
      <input
        className="studioTransportScrubber"
        type="range"
        min={0}
        max={Math.max(1, Math.round(duration))}
        step={1}
        value={Math.round(frame)}
        disabled={disabled}
        aria-label="Animation frame"
        onChange={(event) => onChange(scrubTransport(transport, Number(event.currentTarget.value), duration))}
      />
      <span className="studioTransportReadout" aria-live="off">
        {formatTransportPosition(transport, duration)}
      </span>
      <Select
        label="Playback speed"
        size="sm"
        className="studioTransportSpeed"
        value={String(transport.speed)}
        options={STUDIO_TRANSPORT_SPEEDS.map((speed) => ({ value: String(speed), label: formatTransportSpeed(speed) }))}
        onChange={(value) => onChange({ ...transport, speed: Number(value) })}
      />
      <IconButton
        tooltip={transport.loop ? 'Loop: on' : 'Loop: off (stops on the last frame)'}
        tooltipSide="top"
        size="sm"
        variant="ghost"
        icon={<Repeat size={13} />}
        active={transport.loop}
        onClick={() => onChange({ ...transport, loop: !transport.loop })}
      />
    </div>
  );
}
