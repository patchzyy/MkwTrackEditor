import { RotateCcw, Square, Zap } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { buildPlaytestHudView, playtestHudViewsEqual, type PlaytestHudView } from './playtestHudModel';
import { PLAYTEST_HUD_HINTS } from './playtestInput';
import type { PlaytestHudSample } from './usePlaytestSession';

/**
 * The race HUD, drawn over the viewport canvas.
 *
 * Deliberately small: lap, timer and item top-left, speed and mini-turbo charge bottom-left,
 * two icon buttons top-right, the countdown in the middle and one key line that fades out.
 * Only the buttons take the pointer; the rest of the layer is `pointer-events: none`.
 *
 * It reads the live sample from a ref in its own animation loop and only calls `setState` when
 * a string the user can see changes, so the editor shell never re-renders at 60 Hz.
 */
export function PlaytestHud({
  loading,
  hudRef,
  onRestart,
  onExit,
}: {
  loading: boolean;
  hudRef: { readonly current: PlaytestHudSample };
  onRestart: () => void;
  onExit: () => void;
}) {
  const [view, setView] = useState<PlaytestHudView | null>(null);
  const viewRef = useRef<PlaytestHudView | null>(null);

  useEffect(() => {
    if (loading) return;
    let frame = 0;
    let lastSampleMs = 0;
    const tick = (timeMs: number) => {
      frame = requestAnimationFrame(tick);
      // ~30 Hz is plenty for a millisecond timer nobody can read at 60.
      if (timeMs - lastSampleMs < 32) return;
      lastSampleMs = timeMs;
      const sample = hudRef.current;
      const next = buildPlaytestHudView(
        {
          stage: sample.stage,
          frame: sample.frame,
          timeMs: sample.timeMs,
          lap: sample.lap,
          maxLap: sample.maxLap,
          lapCompletion: 0,
          checkpointId: 0,
          respawnId: 0,
          lapSplitsMs: [],
        },
        { speed: sample.speed, miniTurbo: sample.miniTurbo, mushrooms: sample.mushrooms },
        undefined,
        sample.infiniteMushrooms,
      );
      if (playtestHudViewsEqual(viewRef.current, next)) return;
      viewRef.current = next;
      setView(next);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [hudRef, loading]);

  return (
    <div className="playtestHud" data-loading={loading ? 'true' : 'false'}>
      {loading ? (
        <div className="playtestHudLoading">Loading physics…</div>
      ) : (
        <>
          <div className="playtestHudCorner playtestHudTopLeft">
            <span className="playtestHudLap">Lap {view?.lap ?? '1/3'}</span>
            <span className="playtestHudTime">{view?.time ?? '0:00.000'}</span>
            <PlaytestItemSlot mushrooms={view?.mushrooms ?? 0} />
          </div>
          <div className="playtestHudCorner playtestHudTopRight">
            <button type="button" className="playtestHudButton" onClick={onRestart} title="Restart (R)" aria-label="Restart">
              <RotateCcw size={14} aria-hidden="true" />
            </button>
            <button type="button" className="playtestHudButton" onClick={onExit} title="Stop (Esc)" aria-label="Stop">
              <Square size={12} aria-hidden="true" />
            </button>
          </div>
          <div className="playtestHudCorner playtestHudBottomLeft">
            {view?.charge ? (
              <div className="playtestHudCharge" data-level={view.charge.level} data-kind={view.charge.kind}>
                <span className="playtestHudChargeLabel">{view.charge.label}</span>
                <span className="playtestHudChargeBar" aria-hidden="true">
                  <span className="playtestHudChargeFill" style={{ width: `${view.charge.percent}%` }} />
                </span>
              </div>
            ) : null}
            <span className="playtestHudSpeed" data-testid="playtest-speed">
              {view?.speed ?? '0 km/h'}
            </span>
          </div>
          <div className="playtestHudHints" aria-hidden="true">
            {PLAYTEST_HUD_HINTS.map((hint) => (
              <span key={hint.action}>
                <kbd>{hint.keys}</kbd> {hint.action}
              </span>
            ))}
          </div>
          {view?.centerText ? (
            <div className="playtestHudCenter" data-stage={view.stage}>
              {view.centerText}
              {view.finalTime && <span className="playtestHudFinalTime">{view.finalTime}</span>}
            </div>
          ) : null}
        </>
      )}
      <div
        hidden
        data-playtest-stage={view?.stage ?? 'loading'}
        data-playtest-speed={view?.speed ?? ''}
        data-playtest-time={view?.time ?? ''}
        data-playtest-mushrooms={view ? String(view.mushrooms) : ''}
        data-playtest-charge={view?.charge ? `${view.charge.kind}:${view.charge.level}:${view.charge.percent}` : ''}
      />
    </div>
  );
}

/** The item slot: mushrooms left, dimmed once it is empty. */
function PlaytestItemSlot({ mushrooms }: { mushrooms: number | '∞' }) {
  const empty = mushrooms === 0;
  return (
    <div
      className="playtestHudItem"
      data-empty={empty ? 'true' : 'false'}
      title={empty ? 'No mushrooms left' : 'Use a mushroom (C)'}
      data-testid="playtest-item"
    >
      <Zap size={13} aria-hidden="true" />
      <span className="playtestHudItemCount">{empty ? '0' : `×${mushrooms}`}</span>
      <kbd>C</kbd>
    </div>
  );
}
