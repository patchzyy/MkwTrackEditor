import { Pause, Play, RotateCcw, Square, StepForward, Zap } from 'lucide-react';
import type { PlaybackClock } from '../../lib/playtest/playtestLoop';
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
  clock,
  onRestart,
  onExit,
}: {
  loading: boolean;
  clock?: PlaybackClock;
  hudRef: { readonly current: PlaytestHudSample };
  onRestart: () => void;
  onExit: () => void;
}) {
  const [view, setView] = useState<PlaytestHudView | null>(null);
  const viewRef = useRef<PlaytestHudView | null>(null);
  const [pausedAt, setPausedAt] = useState<number | null>(null);
  const [rate, setRate] = useState(1);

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
      setPausedAt(clock?.paused ? sample.frame : null);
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
        { speed: sample.speed, miniTurbo: sample.miniTurbo, mushrooms: sample.mushrooms, item: sample.item },
        undefined,
        sample.infiniteMushrooms,
      );
      if (playtestHudViewsEqual(viewRef.current, next)) return;
      viewRef.current = next;
      setView(next);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [hudRef, loading, clock]);

  return (
    <div className="playtestHud" data-loading={loading ? 'true' : 'false'}>
      {loading ? (
        <div className="playtestHudLoading">Loading physics…</div>
      ) : (
        <>
          <div className="playtestHudCorner playtestHudTopLeft">
            <span className="playtestHudLap">Lap {view?.lap ?? '1/3'}</span>
            <span className="playtestHudTime">{view?.time ?? '0:00.000'}</span>
            <PlaytestItemSlot mushrooms={view?.mushrooms ?? 0} held={view?.held} />
            {view?.active && <span className="playtestHudFrame">{view.active}</span>}
          </div>
          <div className="playtestHudCorner playtestHudTopRight">
            {clock && <>
              {pausedAt !== null && <span className="playtestHudFrame">Frame {pausedAt}</span>}
              <button type="button" className="playtestHudButton playtestHudRate" title="Simulation speed" aria-label="Simulation speed" onClick={() => {
                clock.rate = clock.rate === 1 ? 0.5 : clock.rate === 0.5 ? 0.25 : 1;
                setRate(clock.rate);
              }}>{rate}×</button>
              <button type="button" className="playtestHudButton" title={pausedAt === null ? 'Pause (P)' : 'Resume (P)'} aria-label={pausedAt === null ? 'Pause' : 'Resume'} onClick={() => clock.toggle()}>
                {pausedAt === null ? <Pause size={14} /> : <Play size={14} />}
              </button>
              <button type="button" className="playtestHudButton" title="Next frame (.)" aria-label="Next frame" onClick={() => clock.step()}><StepForward size={14} /></button>
            </>}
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

function PlaytestItemSlot({ mushrooms, held }: { mushrooms: number | '∞'; held?: string }) {
  const empty = !held && mushrooms === 0;
  return (
    <div
      className="playtestHudItem"
      data-empty={empty ? 'true' : 'false'}
      title={empty ? 'Empty item slot' : held ? 'Use ' + held + ' (C)' : 'Use a mushroom (C)'}
      data-testid="playtest-item"
    >
      <Zap size={13} aria-hidden="true" />
      <span className="playtestHudItemCount">{held ?? (empty ? '0' : `×${mushrooms}`)}</span>
      <kbd>C</kbd>
    </div>
  );
}
