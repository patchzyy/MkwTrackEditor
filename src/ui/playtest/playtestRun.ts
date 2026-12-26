import type { PlaytestRuntime } from '../../lib/playtest/types';

type RuntimeControl = Pick<PlaytestRuntime, 'restart' | 'dispose' | 'disposed'>;

/** One runtime at a time, shared by the session hook and the viewport clock. */
export class PlaytestRun {
  private runtime: RuntimeControl | null = null;
  private mountId = 0;
  private generation = 0;
  private resets = 0;

  get resetKey(): number {
    return this.resets;
  }

  mount(): () => void {
    // Fast Refresh replays effects with the same state before the next microtask.
    const id = ++this.mountId;
    return () => queueMicrotask(() => {
      if (id === this.mountId) this.stop();
    });
  }

  /** Async loads and viewport callbacks use this to ignore a previous session. */
  begin(): () => boolean {
    const generation = ++this.generation;
    return () => this.generation === generation;
  }

  attach(runtime: RuntimeControl): void {
    this.runtime = runtime;
    this.resets++;
  }

  restart(): boolean {
    if (!this.runtime || this.runtime.disposed) return false;
    this.runtime.restart();
    // The next viewport frame can precede React's next commit.
    this.resets++;
    return true;
  }

  stop(): void {
    this.generation++;
    const runtime = this.runtime;
    this.runtime = null;
    if (runtime && !runtime.disposed) {
      try {
        runtime.dispose();
      } catch {
        // A trap during teardown must not keep the editor in playtest mode.
      }
    }
  }
}
