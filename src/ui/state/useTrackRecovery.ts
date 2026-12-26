import { useCallback, useEffect, useRef, useState } from 'react';
import { discardDraft, listDrafts, writeDraft, type DraftKey } from '../../lib/trackRecovery';
import type { TrackDocument } from '../../lib/track';
import type { ToastApi } from '../components/Toast';
import { hasTrackChanges } from './useTrackExport';

export function useTrackRecovery(track: TrackDocument | null, saved: TrackDocument | null, smokeMode: boolean, notify: ToastApi['showToast']) {
  const [drafts, setDrafts] = useState<DraftKey[]>([]);
  const [status, setStatus] = useState<'idle' | 'pending' | 'saved' | 'error'>('idle');
  const [open, setOpen] = useState(false);
  const session = useRef('');
  const queue = useRef(Promise.resolve());
  const pending = useRef<TrackDocument | null>(null);
  const timer = useRef<number | null>(null);
  const last = useRef<TrackDocument | null>(null);
  const warned = useRef(false);
  const refresh = useCallback(async () => {
    try {
      setDrafts(await listDrafts());
    } catch {
      setStatus('error');
    }
  }, []);

  const flush = useCallback(() => {
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = null;
    const snapshot = pending.current;
    pending.current = null;
    if (!snapshot && !last.current) return;
    const id = session.current;
    last.current = snapshot;
    queue.current = queue.current.then(async () => {
      try {
        await writeDraft(id, snapshot);
        if (id === session.current && last.current === snapshot && !pending.current) {
          setStatus(snapshot ? 'saved' : 'idle');
          warned.current = false;
        }
        await refresh();
      } catch {
        if (id === session.current && last.current === snapshot) {
          last.current = null;
          setStatus('error');
        }
        if (!warned.current) notify({ tone: 'warning', title: 'Autosave unavailable', detail: 'Export your edits before closing the editor. Check browser storage and available space.' });
        warned.current = true;
      }
    });
  }, [notify, refresh]);

  useEffect(() => {
    if (smokeMode) return;
    void refresh();
    const onHide = () => {
      if (document.hidden && pending.current) flush();
    };
    const onLeave = () => { if (pending.current) flush(); };
    document.addEventListener('visibilitychange', onHide);
    window.addEventListener('pagehide', onLeave);
    return () => {
      document.removeEventListener('visibilitychange', onHide);
      window.removeEventListener('pagehide', onLeave);
      onLeave();
    };
  }, [smokeMode, refresh, flush]);

  useEffect(() => {
    if (smokeMode) return;
    if (pending.current) flush();
    session.current = crypto.getRandomValues(new Uint32Array(4)).join('-');
    last.current = null;
    setStatus('idle');
  }, [track?.archiveLayout, track?.sourceId, track?.fileName, smokeMode, flush]);

  useEffect(() => {
    if (smokeMode) return;
    if (!hasTrackChanges(track, saved)) {
      pending.current = null;
      flush();
      setStatus('idle');
      return;
    }
    if (!hasTrackChanges(track, pending.current ?? last.current)) return;
    pending.current = track;
    setStatus('pending');
    // a continuous drag must not postpone autosaves indefinitely
    timer.current ??= window.setTimeout(flush, 2000);
  }, [track, saved, smokeMode, flush]);

  const visible = drafts.filter(([id]) => id !== session.current);
  return {
    drafts: visible,
    status,
    open,
    show: () => { void refresh(); setOpen(true); },
    close: () => setOpen(false),
    discard: async (key: DraftKey) => {
      if (!window.confirm(`Delete the autosave of ${key[2]} from ${new Date(key[1]).toLocaleString()}?`)) return;
      try {
        await discardDraft(key);
        await refresh();
      } catch {
        notify({ tone: 'error', title: 'Could not remove the autosave' });
      }
    },
  };
}
