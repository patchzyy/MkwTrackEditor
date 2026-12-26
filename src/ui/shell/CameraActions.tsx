import { Clapperboard, Flag, Play, Square, Video } from 'lucide-react';
import { Button } from '../components/Button';

/** The camera actions shown over a camera's Details: preview it and choose what it is used for. */
export function CameraActions({
  previewing,
  onPreview,
  onStop,
  onUseForSelection,
  onUseForOpening,
  onShowTimeline,
}: {
  previewing: boolean;
  onPreview: () => void;
  onStop: () => void;
  onUseForSelection: () => void;
  onUseForOpening: () => void;
  onShowTimeline: () => void;
}) {
  return (
    <div className="shellCameraActions" role="toolbar" aria-label="Camera actions">
      {previewing ? (
        <Button size="sm" icon={<Square size={13} />} onClick={onStop} tooltip="Stop the preview" shortcut="Esc">
          Stop
        </Button>
      ) : (
        <Button size="sm" icon={<Play size={13} />} onClick={onPreview} tooltip="Play this camera in the viewport">
          Preview
        </Button>
      )}
      <Button size="sm" variant="ghost" icon={<Flag size={13} />} onClick={onUseForOpening} tooltip="Start the race intro with this camera">
        Start intro here
      </Button>
      <Button size="sm" variant="ghost" icon={<Video size={13} />} onClick={onUseForSelection} tooltip="Show this camera behind the character selection screen">
        Use for selection screen
      </Button>
      <Button size="sm" variant="ghost" icon={<Clapperboard size={13} />} onClick={onShowTimeline} tooltip="Open the Camera Timeline">
        Timeline
      </Button>
    </div>
  );
}
