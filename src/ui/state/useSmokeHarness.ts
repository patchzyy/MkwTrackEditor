import { useEffect, useRef, useState, type MutableRefObject } from 'react';
import { countSectionEntities } from '../../lib/kmpEdit';
import type { KmpEntity } from '../../lib/kmp';
import type { NoclipBrresSummary } from '../../lib/noclipBrres';
import type { CommonResourceArchive } from '../../lib/objflow';
import type { CourseAssetDatabase } from '../../lib/courseAssets';
import type { TrackDocument } from '../../lib/track';

/**
 * Instrumentation used by `scripts/browser-smoke*.mjs`. It only runs when the page was opened with
 * `?smokeTrack=` / `?smokeCallback=`; the plain `?track=` parameter never enables any of this.
 */
export function useSmokeHarness({
  smokeMode,
  smokeCallbackUrl,
  status,
  commonLoadStatus,
  track,
  trackRef,
  selected,
  commonArchive,
  commonBrresSummaries,
  courseAssetDb,
  copySelectedEntity,
  duplicateSelectedEntity,
  undoEdit,
  redoEdit,
}: {
  smokeMode: boolean;
  smokeCallbackUrl: string | null;
  status: string;
  commonLoadStatus: string;
  track: TrackDocument | null;
  trackRef: MutableRefObject<TrackDocument | null>;
  selected: KmpEntity | null;
  commonArchive: CommonResourceArchive | null;
  commonBrresSummaries: Record<string, NoclipBrresSummary>;
  courseAssetDb: CourseAssetDatabase | null;
  copySelectedEntity: () => void;
  duplicateSelectedEntity: () => void;
  undoEdit: () => void;
  redoEdit: () => void;
}) {
  const [smokeUndoRedoWorked, setSmokeUndoRedoWorked] = useState<'pending' | 'yes' | 'no'>('pending');
  const smokeReportRef = useRef<string | null>(null);
  const smokeUndoRedoStartedRef = useRef(false);

  useEffect(() => {
    if (!smokeCallbackUrl || typeof document === 'undefined') return;
    let cancelled = false;
    const sendReport = () => {
      const rendererStatus = document.querySelector('.rendererStatus')?.textContent?.trim() ?? '';
      const report = {
        status,
        commonLoadStatus,
        rendererStatus,
        loaded: track !== null,
        rendered: document.querySelector('.rendererStatus[data-ready="true"]') !== null,
        hasCommonArchiveLoaded: commonArchive !== null,
        commonObjectCount: commonArchive?.objFlow.entries.length ?? 0,
        commonSummaryCount: Object.keys(commonBrresSummaries).length,
        hasCourseAssetDb: courseAssetDb !== null,
        hasViewportCanvas: document.querySelector('canvas.noclipCanvas') !== null,
        hasLegacyPointHandles: document.querySelector('.kmp3dHandle') !== null,
        hasNonblankViewportProbe: document.querySelector('[data-viewport-sample="nonblank"]') !== null,
        hasSmokeSelectedGobjRendered: document.querySelector('[data-smoke-selected-gobj-rendered="yes"]') !== null,
        hasSmokeSelectedGobjSnapped: document.querySelector('[data-smoke-selected-gobj-snapped="yes"]') !== null,
        hasSmokeMouseLook: document.querySelector('[data-smoke-mouselook="yes"]') !== null,
        hasSmokeUndoRedo: smokeUndoRedoWorked === 'yes',
        hasAvailableObjectResource: document.querySelector('.cbTile[data-type="object"] .cbThumb:is([data-state="pending"], [data-state="image"])') !== null,
        hasObjectThumbnailImage: document.querySelector('.cbTile[data-type="object"] .cbThumb[data-state="image"] img[src^="data:image/png;base64,"]') !== null,
        hasInspectorToggle: document.querySelector('button[aria-label="Hide the side panels"]') !== null,
        hasContentBrowserToggle: document.querySelector('button[role="tab"][data-drawer-tab="content"]') !== null,
      };
      const ready =
        report.loaded &&
        report.rendered &&
        report.hasViewportCanvas &&
        !report.hasLegacyPointHandles &&
        report.hasNonblankViewportProbe &&
        report.hasSmokeSelectedGobjRendered &&
        report.hasSmokeSelectedGobjSnapped &&
        report.hasSmokeMouseLook &&
        report.hasSmokeUndoRedo &&
        report.hasAvailableObjectResource &&
        report.hasObjectThumbnailImage &&
        report.hasInspectorToggle &&
        report.hasContentBrowserToggle;
      const payload = JSON.stringify({ ...report, ready });
      if (payload === smokeReportRef.current) return;
      smokeReportRef.current = payload;
      const blob = new Blob([payload], { type: 'text/plain;charset=UTF-8' });
      if (!navigator.sendBeacon?.(smokeCallbackUrl, blob)) {
        void fetch(smokeCallbackUrl, { method: 'POST', mode: 'no-cors', body: blob });
      }
    };
    sendReport();
    const interval = window.setInterval(() => {
      if (cancelled) return;
      sendReport();
    }, 1000);
    return () => {
      cancelled = true;
      window.clearInterval(interval);
    };
  }, [smokeCallbackUrl, status, commonLoadStatus, track, commonArchive, commonBrresSummaries, courseAssetDb, smokeUndoRedoWorked]);

  // The undo/redo self-test edits the track, so it only runs for the automated smoke run that
  // reports it, never for someone just viewing a `?smokeTrack=` page.
  useEffect(() => {
    if (!smokeMode || !smokeCallbackUrl || smokeUndoRedoStartedRef.current || !track?.kmp || !selected || selected.section !== 'GOBJ') return;
    const beforeCount = countSectionEntities(track.kmp.entities, 'GOBJ');
    if (beforeCount === 0) return;
    smokeUndoRedoStartedRef.current = true;
    // History updates trackRef synchronously. A track change would cancel a scheduled frame.
    const objectCount = () => countSectionEntities(trackRef.current?.kmp?.entities ?? [], 'GOBJ');
    copySelectedEntity();
    duplicateSelectedEntity();
    if (objectCount() !== beforeCount + 1) {
      setSmokeUndoRedoWorked('no');
      return;
    }
    undoEdit();
    const restored = objectCount() === beforeCount;
    redoEdit();
    setSmokeUndoRedoWorked(restored && objectCount() === beforeCount + 1 ? 'yes' : 'no');
  }, [smokeMode, smokeCallbackUrl, selected, track, trackRef, copySelectedEntity, duplicateSelectedEntity, undoEdit, redoEdit]);
}
