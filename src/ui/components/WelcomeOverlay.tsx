import { FileArchive, Route, Upload } from 'lucide-react';
import type { RecentTrack } from '../topbar/recentFiles';
import { Button } from './Button';

export interface WelcomeOverlayProps {
  /** Opens the file picker. */
  onOpenTrack: () => void;
  onRecover?: () => void;
  /** Newest first. Entries without a URL were picked from disk and cannot be re-opened. */
  recentTracks?: readonly RecentTrack[];
  onOpenRecent?: (entry: RecentTrack) => void;
}

/** The card over the empty viewport before a track is open. */
export function WelcomeOverlay({ onOpenTrack, onRecover, recentTracks = [], onOpenRecent }: WelcomeOverlayProps) {
  const recent = recentTracks.slice(0, 5);
  return (
    <div className="uiWelcomeScrim" data-welcome="empty">
      <section className="uiWelcomePanel shellWelcome" aria-label="Open a track">
        <span className="uiWelcomeMark" aria-hidden="true">
          <Route size={22} />
        </span>
        <h1 className="uiWelcomeTitle">Open a Mario Kart Wii track</h1>
        <div className="uiWelcomeActions">
          <Button variant="primary" icon={<Upload size={15} />} onClick={onOpenTrack}>
            Open a track
          </Button>
          {onRecover && <Button onClick={onRecover}>Recover edits</Button>}
        </div>
        {recent.length > 0 && (
          <div className="shellWelcomeRecent">
            <div className="shellWelcomeRecentTitle">Recent</div>
            <ul>
              {recent.map((entry) => (
                <li key={`${entry.name}-${entry.openedAt}`}>
                  <button
                    type="button"
                    disabled={!entry.url || !onOpenRecent}
                    title={entry.url ? `Open ${entry.name} again` : 'Opened from your disk. Pick it again with Open a track.'}
                    onClick={() => onOpenRecent?.(entry)}
                  >
                    <FileArchive size={13} />
                    <span>{entry.name}</span>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}
        <p className="uiWelcomeHint">or drop a .szs here</p>
      </section>
    </div>
  );
}
