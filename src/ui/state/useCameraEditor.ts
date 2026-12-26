import { useCallback, useEffect, useMemo, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import type { KmpEntity, Vec3 } from '../../lib/kmp';
import { replaceCourseKmp, type TrackDocument, type TrackIssue } from '../../lib/track';
import {
  NO_CAMERA_LINK,
  addCameraToChain,
  createDefaultCameraValues,
  findCameraEntity,
  getCameraChain,
  listCameraRows,
  type CameraChainKind,
  type CameraRow,
  type CameraValues,
  type IntroCameraShot,
} from '../camera/cameraDocument';
import type { CameraPreviewProgress, CameraPreviewRequest, CameraViewportApi } from '../Noclip3DViewport';
import type { useEditorHistory } from './useEditorHistory';
import type { useKmpEditActions } from './useKmpEditActions';
import type { EditorSelection } from './useSelection';

interface PreviewState {
  cameraIndex: number;
  playing: boolean;
  time: number;
  sequence: boolean;
  /** Bumped to restart the viewport's playback clock at `time`. */
  seek: number;
}

const DEFAULT_INTRO_SHOTS: IntroCameraShot[] = [
  { points: [], time: 220 },
  { points: [], time: 257 },
  { points: [], time: 294 },
];

export interface CameraEditorContext {
  labels: ReadonlyMap<string, string>;
  track: TrackDocument | null;
  selection: EditorSelection;
  history: ReturnType<typeof useEditorHistory>;
  editActions: ReturnType<typeof useKmpEditActions>;
  setStatus: Dispatch<SetStateAction<string>>;
  validation: TrackIssue[];
}

/**
 * The track's cameras: preview playback, the pan sequences the timeline edits, adding shots from
 * the viewport camera, and the three-shot intro setup. Always on, like everything else; the Camera
 * Timeline tab and a camera's Details are its two faces.
 */
export function useCameraEditor(ctx: CameraEditorContext) {
  const { track, selection, editActions, setStatus, history } = ctx;
  const kmp = track?.kmp ?? null;

  const viewportApiRef = useRef<CameraViewportApi | null>(null);
  const progressRef = useRef<CameraPreviewProgress | null>(null);
  const [preview, setPreview] = useState<PreviewState | null>(null);
  const stopPreview = useCallback(() => setPreview(null), []);
  const [looping, setLooping] = useState(false);
  const [chainKind, setChainKind] = useState<CameraChainKind>('opening');
  const scrubResumeRef = useRef(false);

  const [introOpen, setIntroOpen] = useState(false);
  const [introShots, setIntroShots] = useState<IntroCameraShot[]>(DEFAULT_INTRO_SHOTS);
  const [introFocalPoints, setIntroFocalPoints] = useState<Vec3[][]>([[], [], []]);
  const [activeIntroShot, setActiveIntroShot] = useState(0);
  const introFocus = introFocalPoints.map((points) =>
    points.length === 2 ? { x: (points[0].x + points[1].x) / 2, y: (points[0].y + points[1].y) / 2, z: (points[0].z + points[1].z) / 2 } : null,
  );

  useEffect(() => {
    setPreview(null);
    setIntroOpen(false);
    setIntroFocalPoints([[], [], []]);
    setActiveIntroShot(0);
    setIntroShots(DEFAULT_INTRO_SHOTS);
  }, [track?.archiveLayout, track?.sourceId, track?.fileName]);

  const rows = useMemo(() => listCameraRows(kmp).map((row) => ({
    ...row,
    name: ctx.labels.get(row.id) ?? `Camera ${row.index + 1}`,
  })), [ctx.labels, kmp]);
  const openingChain = useMemo(() => getCameraChain(kmp, 'opening'), [kmp]);
  const selectionChain = useMemo(() => getCameraChain(kmp, 'selection'), [kmp]);
  const hasOpeningChain = openingChain.order.length > 0 || openingChain.first !== NO_CAMERA_LINK;
  const hasSelectionChain = selectionChain.order.length > 0 || selectionChain.first !== NO_CAMERA_LINK;
  const activeKind: CameraChainKind = hasOpeningChain && hasSelectionChain ? chainKind : hasSelectionChain ? 'selection' : 'opening';
  const activeChain = activeKind === 'opening' ? openingChain : selectionChain;
  const otherChain = activeKind === 'opening' ? selectionChain : openingChain;
  const routePointCounts = useMemo(() => (kmp?.routes ?? []).map((route) => route.points.length), [kmp]);

  const selectedRow = useMemo(() => rows.find((row) => row.id === selection.selectedId) ?? null, [rows, selection.selectedId]);
  const selectedEntity = useMemo<KmpEntity | null>(() => (selectedRow ? findCameraEntity(kmp, selectedRow.index) : null), [kmp, selectedRow]);

  useEffect(() => {
    if (selectedRow?.openingOrder) setChainKind('opening');
    else if (selectedRow?.selectionOrder) setChainKind('selection');
  }, [selectedRow?.id, selectedRow?.openingOrder, selectedRow?.selectionOrder]);

  const describeCamera = useCallback(
    (index: number) => {
      const row = rows.find((candidate) => candidate.index === index);
      return row?.name ?? `Camera ${index + 1}`;
    },
    [rows],
  );

  // Escape stops playback.
  useEffect(() => {
    if (!preview) return;
    function onKeyDown(event: KeyboardEvent) {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      setPreview(null);
      setStatus('Stopped the camera preview.');
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [preview, setStatus]);

  // The viewport walks the chain once when a sequence preview starts, so an edit to the chain ends
  // the preview rather than letting it play a stale sequence.
  const chainSignature = `${activeKind}:${activeChain.steps.map((step) => `${step.cameraIndex}/${step.durationFrames}`).join(',')}`;
  const previewRef = useRef(preview);
  previewRef.current = preview;
  useEffect(() => {
    if (previewRef.current?.sequence) setPreview(null);
  }, [chainSignature]);

  const previewTotalFrames = useMemo(() => {
    if (!preview) return 0;
    if (preview.sequence) return activeChain.totalFrames;
    const row = rows.find((candidate) => candidate.index === preview.cameraIndex);
    return row ? (row.timeFrames > 0 ? row.timeFrames : row.animatedFrames) : 0;
  }, [activeChain.totalFrames, preview, rows]);

  function startPreview(cameraIndex: number, options: { sequence?: boolean; time?: number } = {}) {
    progressRef.current = null;
    setPreview((current) => ({ cameraIndex, playing: true, time: options.time ?? 0, sequence: options.sequence ?? false, seek: (current?.seek ?? 0) + 1 }));
  }

  function selectCamera(row: CameraRow, frameIt = true) {
    selection.selectOnly(row.id);
    if (frameIt) viewportApiRef.current?.frameCamera(row.position, row.viewStart);
  }

  function selectCameraIndex(index: number) {
    const row = rows.find((candidate) => candidate.index === index);
    if (row) selectCamera(row);
  }

  /** Frames a camera marker and its sight line. False when the id is not a camera. */
  function frameCamera(entityId: string): boolean {
    const row = rows.find((candidate) => candidate.id === entityId);
    if (!row) return false;
    return viewportApiRef.current?.frameCamera(row.position, row.viewStart) ?? false;
  }

  /** Adds a camera at the viewport camera, looking at whatever is in the middle of the view. */
  function addCameraHere() {
    const pose = viewportApiRef.current?.getFreeCameraPose();
    if (!pose) {
      setStatus('The viewport is not ready yet.');
      return;
    }
    const viewStart = viewportApiRef.current?.pickCenterPoint() ?? pose.target;
    editActions.addCameraFromPose({ position: pose.position, rotation: pose.rotation, viewStart, viewEnd: viewStart });
  }

  function updateSelectedCamera(values: Partial<CameraValues>, statusMessage?: string) {
    if (!selectedRow) return;
    editActions.updateCamera(selectedRow.id, values, statusMessage);
  }

  function lookFromSelectedCamera() {
    if (!selectedRow) return;
    if (viewportApiRef.current?.lookFrom(selectedRow.position, selectedRow.viewStart)) setStatus(`Moved the viewport to ${describeCamera(selectedRow.index)}.`);
  }

  function setSelectedCameraFromViewport() {
    if (!selectedRow) return;
    const pose = viewportApiRef.current?.getFreeCameraPose();
    if (!pose) return;
    updateSelectedCamera({ position: pose.position, rotation: pose.rotation }, `Moved ${describeCamera(selectedRow.index)} to the viewport camera.`);
  }

  function setSelectedViewPointFromViewport(which: 'start' | 'end') {
    if (!selectedRow) return;
    const point: Vec3 | null = viewportApiRef.current?.pickCenterPoint() ?? null;
    if (!point) {
      setStatus('Nothing is under the middle of the viewport.');
      return;
    }
    updateSelectedCamera(
      which === 'start' ? { viewStart: point } : { viewEnd: point },
      `Set the ${which} look-at point of ${describeCamera(selectedRow.index)}.`,
    );
  }

  /** Play / pause from wherever the playhead is; with nothing playing, starts the sequence. */
  function togglePlay() {
    if (preview?.playing) {
      setPreview((current) => (current ? { ...current, playing: false, time: progressRef.current?.frames ?? current.time } : current));
    } else if (preview) {
      setPreview((current) => (current ? { ...current, playing: true, seek: current.seek + 1 } : current));
    } else if (activeChain.order.length > 0) {
      startPreview(activeChain.order[0], { sequence: true });
    } else if (selectedRow) {
      startPreview(selectedRow.index);
    }
  }

  /** Plays the sequence from `frames`: opens paused at that time, then plays once the viewport shows it. */
  function playSequenceFrom(frames: number) {
    const first = activeChain.order[0];
    if (first === undefined) return;
    if (frames <= 0) {
      startPreview(first, { sequence: true });
      return;
    }
    progressRef.current = null;
    const time = Math.min(frames, activeChain.totalFrames - 0.5);
    setPreview((current) => ({ cameraIndex: first, playing: false, time, sequence: true, seek: (current?.seek ?? 0) + 1 }));
    const waitingSince = performance.now();
    const resume = () => {
      if (progressRef.current === null && performance.now() - waitingSince < 1500) {
        window.setTimeout(resume, 30);
        return;
      }
      setPreview((current) => (current && !current.playing && current.sequence && current.time === time ? { ...current, playing: true, seek: current.seek + 1 } : current));
    };
    window.setTimeout(resume, 30);
  }

  function beginScrub() {
    scrubResumeRef.current = preview?.playing ?? false;
    if (preview?.playing) setPreview((current) => (current ? { ...current, playing: false, time: progressRef.current?.frames ?? current.time } : current));
  }

  function scrubTo(frames: number) {
    const first = activeChain.order[0];
    if (first === undefined) return;
    // Right at the end the sequence has finished, which the viewport treats as "stop".
    const time = Math.max(0, Math.min(frames, activeChain.totalFrames - 0.5));
    setPreview((current) => ({ cameraIndex: first, playing: false, time, sequence: true, seek: (current?.seek ?? 0) + 1 }));
  }

  function endScrub() {
    if (!scrubResumeRef.current) return;
    scrubResumeRef.current = false;
    setPreview((current) => (current ? { ...current, playing: true, seek: current.seek + 1 } : current));
  }

  /** Adds a camera where the viewport camera is and plays it last in the shown sequence: one undo step. */
  function addShot() {
    if (!track?.kmp) return;
    const pose = viewportApiRef.current?.getFreeCameraPose();
    if (!pose) {
      setStatus('The viewport is not ready yet.');
      return;
    }
    const viewStart = viewportApiRef.current?.pickCenterPoint() ?? pose.target;
    try {
      const values = createDefaultCameraValues({ position: pose.position, rotation: pose.rotation, viewStart, viewEnd: viewStart });
      const result = addCameraToChain(track.kmp, activeKind, values);
      if (!result.selectedId) return;
      history.applyEditorChange(replaceCourseKmp(track, result.bytes), result.selectedId, true, [result.selectedId]);
      setStatus(`Added a shot to the end of the ${activeKind === 'opening' ? 'opening pan' : 'selection screen pan'}.`);
    } catch (error) {
      setStatus(error instanceof Error ? error.message : String(error));
    }
  }

  const cameraIssues = useMemo<TrackIssue[]>(() => {
    if (!selectedRow) return [];
    return ctx.validation.filter((issue) => issue.code.startsWith('camera.') && (issue.entityId === selectedRow.id || issue.entityId === undefined));
  }, [ctx.validation, selectedRow]);

  // --- the intro shot setup ------------------------------------------------------------------------

  const intro = {
    open: introOpen,
    shots: introShots,
    focalPoints: introFocalPoints,
    focus: introFocus,
    activeShot: activeIntroShot,
    busy: preview !== null,
    canEdit: kmp !== null,
    begin: () => {
      setIntroShots(introShots.map((shot, index) => ({ ...shot, time: openingChain.steps[index]?.durationFrames || shot.time })));
      setIntroOpen(true);
    },
    close: () => setIntroOpen(false),
    setActiveShot: setActiveIntroShot,
    placeFocalPoint: (shot: number) => {
      const point = viewportApiRef.current?.getFreeCameraPose()?.position;
      if (!point) {
        setStatus('The viewport is not ready yet.');
        return;
      }
      setIntroFocalPoints((current) => current.map((points, i) => (i === shot ? [...points, point].slice(-2) : points)));
      setStatus(`Placed a focal point for intro shot ${shot + 1}.`);
    },
    resetFocalPoints: (shot: number) => {
      setActiveIntroShot(shot);
      setIntroFocalPoints((current) => current.map((points, i) => (i === shot ? [] : points)));
    },
    setDuration: (shot: number, time: number) => setIntroShots((current) => current.map((entry, i) => (i === shot ? { ...entry, time } : entry))),
    captureViewpoint: (shot: number) => {
      const pose = viewportApiRef.current?.getFreeCameraPose();
      const focus = introFocus[shot];
      if (!pose || !focus) {
        setStatus('The viewport is not ready yet.');
        return;
      }
      setIntroShots((current) => current.map((entry, i) => (i === shot ? { ...entry, points: [...entry.points, { ...pose, target: focus }] } : entry)));
      setStatus(`Captured a viewpoint for intro shot ${shot + 1}.`);
    },
    removeLastViewpoint: (shot: number) => setIntroShots((current) => current.map((entry, i) => (i === shot ? { ...entry, points: entry.points.slice(0, -1) } : entry))),
    lookFromViewpoint: (shot: number, point: number) => {
      const viewpoint = introShots[shot]?.points[point];
      if (!viewpoint) return;
      setActiveIntroShot(shot);
      viewportApiRef.current?.lookFrom(viewpoint.position, introFocus[shot] ?? viewpoint.target);
    },
    canGenerate:
      kmp !== null &&
      preview === null &&
      introFocus.every((focus) => focus !== null) &&
      introShots.every((shot) => shot.points.length > 0 && Number.isFinite(shot.time) && shot.time > 0),
    generate: () => {
      editActions.generateIntroCameraSet(introShots.map((shot, index) => ({ ...shot, points: shot.points.map((point) => ({ ...point, target: introFocus[index]! })) })));
      setIntroOpen(false);
    },
  };

  const previewRequest: CameraPreviewRequest | null = preview
    ? { cameraId: `CAME-${preview.cameraIndex}`, playing: preview.playing, time: preview.time, sequence: preview.sequence, seek: preview.seek }
    : null;

  const viewportProps = {
    cameraPreview: previewRequest,
    cameraFocusTarget: introOpen && !preview ? introFocus[activeIntroShot] : null,
    cameraViewportApiRef: viewportApiRef,
    onCameraPreviewProgress: (progress: CameraPreviewProgress) => {
      progressRef.current = progress;
    },
    onCameraPreviewEnd: () => {
      if (looping && preview) {
        startPreview(preview.cameraIndex, { sequence: preview.sequence, time: 0 });
        return;
      }
      setPreview(null);
    },
    onMoveCameraViewPoint: (entity: KmpEntity, which: 'start' | 'end', position: Vec3) => {
      editActions.updateCamera(entity.id, which === 'start' ? { viewStart: position } : { viewEnd: position });
    },
  };

  return {
    rows,
    selectedRow,
    selectedEntity,
    viewportApiRef,
    viewportProps,
    previewing: preview !== null,
    intro,
    selectCameraIndex,
    frameCamera,
    addCameraHere,
    previewSelected: () => selectedRow && startPreview(selectedRow.index),
    previewCamera: (index: number) => startPreview(index),
    stopPreview,
    /** Plays this camera's pan behind the character-selection screen. */
    useForSelectionScreen: (index: number) => editActions.setCameraChainStart('selection', index),
    useForOpening: (index: number) => editActions.setCameraChainStart('opening', index),
    inspectorProps: {
      entity: selectedEntity,
      row: selectedRow,
      cameraCount: rows.length,
      cameraNames: rows.map((row) => row.name),
      routeCount: kmp?.routes.length ?? 0,
      routePointCounts,
      issues: cameraIssues,
      hasViewport: viewportApiRef.current !== null,
      onChange: updateSelectedCamera,
      onLookFromCamera: lookFromSelectedCamera,
      onSetFromViewport: setSelectedCameraFromViewport,
      onSetViewPointFromViewport: setSelectedViewPointFromViewport,
      onJumpToIssue: (issue: TrackIssue) => {
        if (!issue.entityId) return;
        const index = Number(issue.entityId.replace('CAME-', ''));
        if (Number.isFinite(index)) selectCameraIndex(index);
      },
      onSelectCamera: selectCameraIndex,
    },
    timelineProps: {
      chainKind: activeKind,
      showChainSwitch: hasOpeningChain && hasSelectionChain,
      onChangeChainKind: (kind: CameraChainKind) => {
        if (kind === activeKind) return;
        setPreview(null);
        setChainKind(kind);
      },
      chain: activeChain,
      otherChainOrder: otherChain.order,
      rows,
      selectedId: selection.selectedId,
      canEdit: kmp !== null,
      preview: preview ? { playing: preview.playing, sequence: preview.sequence, cameraIndex: preview.cameraIndex, time: preview.time } : null,
      previewTotalFrames,
      looping,
      progressRef,
      onSelectCamera: selectCameraIndex,
      onTogglePlay: togglePlay,
      onStop: () => setPreview(null),
      onToggleLoop: () => setLooping((value) => !value),
      onScrubStart: beginScrub,
      onScrub: scrubTo,
      onScrubEnd: endScrub,
      onPreviewFrom: playSequenceFrom,
      onPreviewCamera: (index: number) => {
        const row = rows.find((candidate) => candidate.index === index);
        if (row) selectCamera(row, false);
        startPreview(index);
      },
      onSetDuration: (cameraIndex: number, frames: number) =>
        editActions.updateCamera(`CAME-${cameraIndex}`, { time: frames }, `${describeCamera(cameraIndex)} now lasts ${(frames / 60).toFixed(1)} s.`),
      onChangeOrder: (order: number[], message: string) => {
        editActions.setCameraChainOrder(activeKind, order);
        setStatus(message);
      },
      onAddShot: addShot,
    },
  };
}

export type CameraEditor = ReturnType<typeof useCameraEditor>;
export type IntroShotSetup = CameraEditor['intro'];
