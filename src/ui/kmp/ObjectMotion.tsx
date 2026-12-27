import { useEffect, useState } from 'react';
import { Button } from '../components/Button';
import { DetailsCategory, PropertyRow } from '../inspector/PropertySheet';
import type { LookScene } from '../state/useSurfaceLook';

interface Props {
  scene: LookScene | null;
  index: number;
  plant: boolean;
  playing: boolean;
  frame: number | null;
  scrub: (frame: number | null) => void;
  setStatus: (message: string) => void;
}

export function ObjectMotion({ scene, index, plant, playing, frame, scrub, setStatus }: Props) {
  const [range, setRange] = useState(false);
  useEffect(() => {
    if (!plant || !range) return;
    scene?.setEditorAttackBounds?.(index);
    return () => scene?.setEditorAttackBounds?.(null);
  }, [scene, plant, range, index]);

  function attack() {
    if (!scene?.previewEditorAttack?.(index)) setStatus('Show the plant and check that its attack animation is available on this track.');
  }

  return (
    <DetailsCategory name="Motion preview" defaultOpen={plant} help="Pause and scrub the whole scene at 60 frames per second.">
      {plant && <PropertyRow label="Attack" help="Gold shows the trigger range. Red follows the bite.">
        <Button size="sm" onClick={attack}>Preview attack</Button>
        <label><input type="checkbox" checked={range} onChange={event => setRange(event.target.checked)} /> Range</label>
      </PropertyRow>}
      <PropertyRow label="Scene">
        <Button size="sm" onClick={() => scrub(playing ? Math.round(scene?.getEditorMotionFrame?.() ?? 0) : null)}>
          {playing ? 'Pause' : 'Resume'}
        </Button>
        <Button size="sm" onClick={() => scrub(0)}>Frame 0</Button>
      </PropertyRow>
      {!playing && <PropertyRow label={`Frame ${frame ?? 0}`}>
        <input aria-label="Motion frame" type="range" min={0} max={Math.max(3600, frame ?? 0)} value={frame ?? 0}
          onChange={event => scrub(event.target.valueAsNumber)} />
      </PropertyRow>}
    </DetailsCategory>
  );
}
