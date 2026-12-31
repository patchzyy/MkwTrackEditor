/**
 * The playtest session: everything between pressing Start and leaving the race.
 *
 * Owns the runtime instance, the controller listeners, the HUD sample the overlay reads, and
 * the dock layout it borrows for the duration. The viewport does the per-frame work (the fixed
 * 60 Hz step loop, the camera and the kart model) through {@link PlaytestViewportSession}; this
 * hook never touches the renderer.
 *
 * `App.tsx` only wires props: everything stateful lives here.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { exportTrack, hasRrConditionFile, replaceCourseKmp, type TrackDocument } from '../../lib/track';
import { buildPublicAssetUrl } from '../../lib/assetPaths';
import type { CommonResourceArchive } from '../../lib/objflow';
import { fixPlaytestKmp } from '../../lib/playtest/courseSanitizer';
import { PlaybackClock } from '../../lib/playtest/playtestLoop';
import {
  parsePlaytestKartDisplay,
  playtestKartArchivePath,
  readPlaytestKartDisplayFiles,
  resolvePlaytestKartModel,
  type PlaytestKartDisplay,
} from '../../lib/playtest/kartAssets';
import {
  PlaytestError,
  type PlaytestCourseOptions,
  type PlaytestInput,
  type PlaytestKartState,
  type PlaytestRaceState,
  type PlaytestRuntime,
  type PlaytestMiniTurbo,
} from '../../lib/playtest/types';
import type { ToastApi } from '../components/Toast';
import {
  PLAYTEST_EXIT_CODE,
  PLAYTEST_RESTART_CODE,
  isPlaytestKeyCode,
  PlaytestControls,
  readConnectedGamepadInput,
} from './playtestInput';
import { readStoredPlaytestOptions, writeStoredPlaytestOptions } from './playtestOptions';
import { PlaytestRun } from './playtestRun';
import { playtestRuntimeFactory, warmPlaytestRuntime } from './runtimeFactory';

/** Status-bar text while a session is running. */
export const PLAYTEST_STATUS_MESSAGE = 'Playing. Esc stops.';

export type PlaytestPhase = 'idle' | 'loading' | 'running';

/** The live numbers the HUD renders. Mutated in place every frame; never a React state object. */
export interface PlaytestHudSample {
  stage: PlaytestRaceState['stage'];
  frame: number;
  timeMs: number;
  lap: number;
  maxLap: number;
  speed: number;
  miniTurbo: PlaytestMiniTurbo;
  mushrooms: number;
  item?: PlaytestKartState['item'];
  infiniteMushrooms: boolean;
}

/** The retail driver + vehicle archive the kart is drawn with, and its display parameters. */
export interface PlaytestKartModel {
  archive: Uint8Array;
  display: PlaytestKartDisplay;
  /** Kinoko vehicle of the drawn archive (may differ from the simulated one; see `resolvePlaytestKartModel`). */
  vehicle: number;
}

/** The imperative handle the viewport drives once per animation frame. */
export interface PlaytestViewportSession {
  readonly clock: PlaybackClock;
  readonly conditionalObjects: boolean;
  readonly runtime: PlaytestRuntime;
  readonly vehicle: number;
  /** The animated kart model, or null to show the static preview dummy. */
  readonly kartModel: PlaytestKartModel | null;
  /** Bumped by `restart()`. The viewport re-snaps its camera and clock when it changes. */
  readonly resetKey: number;
  /** Controller state for the frames about to be simulated. */
  getInput(): PlaytestInput;
  /** Called after stepping, with the runtime's own reused state objects. */
  onFrame(kart: PlaytestKartState, race: PlaytestRaceState): void;
  /** Anything the runtime threw, or `runtime.disposed` flipping mid-session. Ends the session. */
  onError(error: unknown): void;
}

/**
 * The subset of `usePanelLayout` the session borrows while the race is on: one switch that draws
 * every dock closed without changing (or saving) the user's own open/closed choices.
 */
export interface PlaytestLayoutControl {
  setDocksHidden: (hidden: boolean) => void;
}

export interface PlaytestSession {
  phase: PlaytestPhase;
  /** True from Start until the session has fully torn down. */
  active: boolean;
  /** True while the runtime is being created and the course packed. */
  loading: boolean;
  options: PlaytestCourseOptions;
  setOptions: (options: PlaytestCourseOptions) => void;
  /** False when the loaded track cannot be driven; `disabledReason` says why. */
  canPlaytest: boolean;
  disabledReason: string | null;
  start: (startAt?: PlaytestCourseOptions['startAt']) => void;
  stop: () => void;
  restart: () => void;
  viewportSession: PlaytestViewportSession | null;
  /** Read by `PlaytestHud` in its own animation loop, so the shell does not re-render at 60 Hz. */
  hudRef: { readonly current: PlaytestHudSample };
}

function initialHudSample(infiniteMushrooms: boolean): PlaytestHudSample {
  return { stage: 'intro', frame: 0, timeMs: 0, lap: 1, maxLap: 3, speed: 0, miniTurbo: { kind: 'none', level: 0, charge: 0 }, mushrooms: 3, infiniteMushrooms };
}

/** One sentence for the toast; the engine's own log lines go to the console. */
export function describePlaytestError(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  if (error instanceof PlaytestError && message.startsWith('Kinoko trapped')) {
    return message.includes('load the course')
      ? 'The game physics could not load this track: it uses route or object data the playtest does not support yet.'
      : 'The game physics stopped on route or object data in this track that the playtest does not support yet.';
  }
  return message.split('\n')[0];
}

/** Why this track cannot be driven, or `null` when it can. */
export function playtestDisabledReason(track: TrackDocument | null): string | null {
  if (!track) return 'Playtest needs a loaded track';
  if (!track.kmp) return 'Playtest needs a track with a KMP';
  if (!track.kcl) return 'Playtest needs a track with a collision mesh';
  return null;
}

export function usePlaytestSession({
  track,
  retroRewind,
  commonArchive,
  commonArchiveUrl,
  layout,
  showToast,
}: {
  track: TrackDocument | null;
  retroRewind: boolean;
  commonArchive: CommonResourceArchive | null;
  commonArchiveUrl: string | null;
  layout: PlaytestLayoutControl;
  showToast: ToastApi['showToast'];
}): PlaytestSession {
  const [phase, setPhase] = useState<PlaytestPhase>('idle');
  const [options, setOptionsState] = useState<PlaytestCourseOptions>(readStoredPlaytestOptions);
  const [viewportSession, setViewportSession] = useState<PlaytestViewportSession | null>(null);

  const hudRef = useRef(initialHudSample(options.infiniteMushrooms));
  /** Mirrors `phase` synchronously, so two Starts in the same tick cannot both go through. */
  const phaseRef = useRef<PlaytestPhase>('idle');
  const [controls] = useState(() => new PlaytestControls());
  const [run] = useState(() => new PlaytestRun());
  const layoutRef = useRef(layout);
  layoutRef.current = layout;
  const trackRef = useRef(track);
  trackRef.current = track;
  const commonArchiveRef = useRef(commonArchive);
  commonArchiveRef.current = commonArchive;
  const commonArchiveUrlRef = useRef(commonArchiveUrl);
  commonArchiveUrlRef.current = commonArchiveUrl;
  const showToastRef = useRef(showToast);
  showToastRef.current = showToast;

  const disabledReason = playtestDisabledReason(track);
  const canPlaytest = disabledReason === null;

  const setOptions = useCallback((next: PlaytestCourseOptions) => {
    setOptionsState(next);
    writeStoredPlaytestOptions(next);
  }, []);

  /** Puts the docks back exactly as the user had them. Safe to call when nothing was borrowed. */
  const restoreLayout = useCallback(() => {
    layoutRef.current.setDocksHidden(false);
  }, []);

  const stop = useCallback(() => {
    run.stop();
    setViewportSession(null);
    phaseRef.current = 'idle';
    setPhase('idle');
    controls.clear();
    restoreLayout();
  }, [controls, restoreLayout, run]);

  /** Ends the session and tells the user why, for anything the runtime throws. */
  const failSession = useCallback(
    (error: unknown) => {
      stop();
      console.warn('[playtest]', error);
      showToastRef.current({ tone: 'error', title: 'Playtest stopped', detail: describePlaytestError(error) });
    },
    [stop],
  );
  const failSessionRef = useRef(failSession);
  failSessionRef.current = failSession;

  const start = useCallback((startAt?: PlaytestCourseOptions['startAt']) => {
    const currentTrack = trackRef.current;
    const reason = playtestDisabledReason(currentTrack);
    if (!currentTrack || reason) {
      showToastRef.current({ tone: 'warning', title: 'Cannot playtest', detail: reason ?? 'No track loaded' });
      return;
    }
    // A second Start while one is loading or running (F5 pressed twice, a double click) is ignored.
    if (phaseRef.current !== 'idle') return;
    const isCurrent = run.begin();
    layoutRef.current.setDocksHidden(true);
    controls.clear();
    hudRef.current = initialHudSample(options.infiniteMushrooms);
    phaseRef.current = 'loading';
    setPhase('loading');

    void (async () => {
      try {
        // The course the user is driving is the one on screen, unsaved edits included.
        // Uncompressed: the runtime unpacks it straight away and Yaz0 would cost a second.
        const commonUrl = commonArchiveUrlRef.current ?? buildPublicAssetUrl('data/MarioKartWii/Race/Common.szs');
        const kartChoice = resolvePlaytestKartModel(options.character, options.vehicle);
        const kartArchivePromise = fetchCachedBytes(buildPublicAssetUrl(playtestKartArchivePath(kartChoice.name)));
        const commonPromise = fetchCachedBytes(commonUrl);
        const courseBytes = exportTrack(playableTrack(currentTrack), { common: commonArchiveRef.current, compress: false });
        const commonBytes = await commonPromise;
        if (!commonBytes) throw new PlaytestError('Could not load the shared game data (Race/Common.szs).');
        const kartArchive = await kartArchivePromise;
        let kartModel: PlaytestKartModel | null = null;
        if (kartArchive) {
          try {
            const display = parsePlaytestKartDisplay(readPlaytestKartDisplayFiles(commonBytes), kartChoice.character, kartChoice.vehicle);
            kartModel = { archive: kartArchive, display, vehicle: kartChoice.vehicle };
          } catch (error) {
            console.warn('[playtest] kart display parameters could not be read; using the preview dummy.', error);
          }
        }
        if (!isCurrent()) return;

        const runtime = await playtestRuntimeFactory({
          commonArchive: commonBytes,
          onLog: (line) => console.warn(`[playtest] ${line}`),
        });
        if (!isCurrent()) {
          runtime.dispose();
          return;
        }
        run.attach(runtime);
        runtime.loadCourse(courseBytes, { ...options, retroRewind, startAt });
        setViewportSession({
          clock: new PlaybackClock(),
          conditionalObjects: retroRewind && hasRrConditionFile(currentTrack, 'enable.cobj'),
          runtime,
          vehicle: options.vehicle,
          kartModel,
          get resetKey() { return run.resetKey; },
          getInput: () => controls.read(readConnectedGamepadInput()),
          onFrame: (kart, race) => {
            if (!isCurrent()) return;
            const hud = hudRef.current;
            if (race.frame !== hud.frame) controls.consume();
            hud.stage = race.stage;
            hud.frame = race.frame;
            hud.timeMs = race.timeMs;
            hud.lap = race.lap;
            hud.maxLap = race.maxLap;
            hud.speed = kart.speed;
            hud.miniTurbo.kind = kart.miniTurbo.kind;
            hud.miniTurbo.level = kart.miniTurbo.level;
            hud.miniTurbo.charge = kart.miniTurbo.charge;
            hud.mushrooms = kart.mushrooms;
            hud.item = kart.item;
            hud.infiniteMushrooms = options.infiniteMushrooms;
          },
          onError: (error) => {
            if (isCurrent()) failSessionRef.current(error);
          },
        });
        phaseRef.current = 'running';
        setPhase('running');
      } catch (error) {
        if (!isCurrent()) return;
        failSessionRef.current(error);
      }
    })();
  }, [controls, options, retroRewind, run]);

  const restart = useCallback(() => {
    try {
      if (!run.restart()) return;
      viewportSession?.clock.reset();
    } catch (error) {
      failSessionRef.current(error);
      return;
    }
    controls.consume();
    hudRef.current = initialHudSample(options.infiniteMushrooms);
  }, [controls, options.infiniteMushrooms, run, viewportSession]);

  const active = phase !== 'idle';

  // Fetch the shared game data and the kart model while the user is still editing, so Play starts at once.
  const { character, vehicle } = options;
  useEffect(() => {
    if (!canPlaytest) return;
    const handle = window.setTimeout(() => {
      void fetchCachedBytes(commonArchiveUrlRef.current ?? buildPublicAssetUrl('data/MarioKartWii/Race/Common.szs'));
      void fetchCachedBytes(buildPublicAssetUrl(playtestKartArchivePath(resolvePlaytestKartModel(character, vehicle).name)));
      warmPlaytestRuntime();
    }, 1500);
    return () => window.clearTimeout(handle);
  }, [canPlaytest, character, vehicle]);

  // Controller listeners. They run from `loading` onwards so a key pressed while the runtime is
  // still starting cannot reach the editor's shortcuts.
  useEffect(() => {
    if (!active) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      if (viewportSession && (event.code === 'KeyP' || event.code === 'Period')) {
        event.preventDefault();
        event.stopPropagation();
        if (event.code === 'Period') viewportSession.clock.step();
        else if (!event.repeat) viewportSession.clock.toggle();
        return;
      }
      if (!isPlaytestKeyCode(event.code)) return;
      event.preventDefault();
      event.stopPropagation();
      if (event.repeat) return;
      if (event.code === PLAYTEST_EXIT_CODE) {
        stop();
        return;
      }
      if (event.code === PLAYTEST_RESTART_CODE) {
        restart();
        return;
      }
      controls.press(event.code);
    };
    const onKeyUp = (event: KeyboardEvent) => {
      if (!isPlaytestKeyCode(event.code)) return;
      event.preventDefault();
      event.stopPropagation();
      controls.release(event.code);
    };
    // A blurred window never sends the matching keyup, which would leave the throttle stuck on.
    const onBlur = () => controls.clear();
    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('keyup', onKeyUp, true);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('keyup', onKeyUp, true);
      window.removeEventListener('blur', onBlur);
    };
  }, [active, controls, restart, stop, viewportSession]);

  // The editor's own shortcut handlers and the viewport's pointer handlers check this flag, the
  // same way they check `viewportCameraLook`.
  useEffect(() => {
    if (typeof document === 'undefined') return;
    document.documentElement.dataset.playtest = active ? 'active' : 'inactive';
    return () => {
      document.documentElement.dataset.playtest = 'inactive';
    };
  }, [active]);

  useEffect(() => run.mount(), [run]);

  const trackKey = track?.sourceId ?? track?.fileName ?? null;
  const previousTrackKey = useRef(trackKey);
  useEffect(() => {
    if (previousTrackKey.current !== trackKey && phaseRef.current !== 'idle') stop();
    previousTrackKey.current = trackKey;
  }, [trackKey, stop]);

  return useMemo(
    () => ({
      phase,
      active,
      loading: phase === 'loading',
      options,
      setOptions,
      canPlaytest,
      disabledReason,
      start,
      stop,
      restart,
      viewportSession,
      hudRef,
    }),
    [active, canPlaytest, disabledReason, options, phase, restart, setOptions, start, stop, viewportSession],
  );
}

/** The track as the physics runtime gets it: KMP data the game tolerates but Kinoko does not is smoothed over. */
function playableTrack(track: TrackDocument): TrackDocument {
  if (!track.kmp) return track;
  const fixes = fixPlaytestKmp(track.kmp);
  if (!fixes.data) return track;
  for (const change of fixes.changes) console.info(`[playtest] ${change}`);
  return replaceCourseKmp(track, fixes.data);
}

const byteCache = new Map<string, Promise<Uint8Array | null>>();

/** Fetches an asset once per page; a missing file or network error is `null` and is retried next time. */
function fetchCachedBytes(url: string): Promise<Uint8Array | null> {
  let pending = byteCache.get(url);
  if (!pending) {
    pending = fetch(url)
      .then(async (response) => (response.ok ? new Uint8Array(await response.arrayBuffer()) : null))
      .catch(() => null)
      .then((bytes) => {
        if (!bytes) byteCache.delete(url);
        return bytes;
      });
    byteCache.set(url, pending);
  }
  return pending;
}
