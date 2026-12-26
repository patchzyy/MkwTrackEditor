import { Camera, Crosshair, RotateCcw, Undo2, Wand2, X } from 'lucide-react';
import { Button, IconButton } from '../components/Button';
import { NumberInput } from '../components/NumberInput';
import type { IntroShotSetup } from '../state/useCameraEditor';

/**
 * The three-shot intro setup, docked at the side of the Camera Timeline. Each shot gets two focal
 * points (where the camera should look, taken from where the viewport camera is) and one or more
 * captured viewpoints; Generate writes the first three opening cameras.
 */
export function IntroShotsPanel({ intro }: { intro: IntroShotSetup }) {
  return (
    <aside className="shellIntroPanel" aria-label="Intro shots">
      <header className="shellIntroHeader">
        <strong>Intro shots</strong>
        <span className="shellTabStripSpacer" />
        <IconButton size="sm" variant="ghost" icon={<X size={14} />} tooltip="Close the intro setup" onClick={intro.close} />
      </header>
      <ol className="shellIntroShots">
        {intro.shots.map((shot, index) => {
          const active = intro.activeShot === index;
          const focal = intro.focalPoints[index];
          return (
            <li key={index} className={active ? 'shellIntroShot isActive' : 'shellIntroShot'} onClick={() => intro.setActiveShot(index)}>
              <div className="shellIntroShotHead">
                <span className="shellIntroShotName">Shot {index + 1}</span>
                <span className="shellIntroShotMeta">
                  {focal.length}/2 focus · {shot.points.length} view{shot.points.length === 1 ? '' : 's'}
                </span>
                <label className="shellIntroDuration" title="How long the shot plays, in frames (60 per second)">
                  <NumberInput label={`Shot ${index + 1} length`} value={shot.time} min={1} step={1} unit="f" onChange={(value) => intro.setDuration(index, value)} />
                </label>
              </div>
              {active && (
                <div className="shellIntroShotActions">
                  <Button
                    size="sm"
                    icon={<Crosshair size={13} />}
                    tooltip="Fly the viewport camera to a spot the shot should look at, then press this. Two spots: the shot aims between them."
                    disabled={intro.busy || !intro.canEdit || focal.length >= 2}
                    onClick={() => intro.placeFocalPoint(index)}
                  >
                    Focus here
                  </Button>
                  <Button
                    size="sm"
                    icon={<Camera size={13} />}
                    tooltip="Capture where the viewport camera is as a point the shot flies through. One capture makes a still shot."
                    disabled={intro.busy || !intro.focus[index]}
                    onClick={() => intro.captureViewpoint(index)}
                  >
                    Capture view
                  </Button>
                  <IconButton size="sm" variant="ghost" icon={<Undo2 size={13} />} tooltip="Remove the last captured view" disabled={shot.points.length === 0} onClick={() => intro.removeLastViewpoint(index)} />
                  <IconButton size="sm" variant="ghost" icon={<RotateCcw size={13} />} tooltip="Clear the focus points" disabled={focal.length === 0} onClick={() => intro.resetFocalPoints(index)} />
                  {shot.points.map((_, point) => (
                    <button key={point} type="button" className="shellIntroView" disabled={intro.busy} onClick={() => intro.lookFromViewpoint(index, point)} title="Look from this view">
                      {point + 1}
                    </button>
                  ))}
                </div>
              )}
            </li>
          );
        })}
      </ol>
      <Button
        variant="primary"
        size="sm"
        icon={<Wand2 size={13} />}
        tooltip="Write the three shots as the first three opening cameras. Other cameras are kept."
        disabled={!intro.canGenerate}
        disabledReason="Every shot needs two focus points and at least one captured view"
        onClick={intro.generate}
      >
        Generate intro
      </Button>
    </aside>
  );
}
