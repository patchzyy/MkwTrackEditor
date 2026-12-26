import { describe, expect, it, vi } from 'vitest';
import { PlaytestRun } from './playtestRun';

describe('PlaytestRun', () => {
  it('keeps an early restart live across effect cleanup and replay', async () => {
    const run = new PlaytestRun();
    const cleanup = run.mount();
    const isCurrent = run.begin();
    const runtime = { restart: vi.fn(), dispose: vi.fn(), disposed: false };
    run.attach(runtime);
    const first = run.resetKey;
    cleanup();
    const unmount = run.mount();
    expect(run.restart()).toBe(true);
    expect(run.resetKey).toBe(first + 1);
    await Promise.resolve();
    expect(isCurrent()).toBe(true);
    expect(runtime.dispose).not.toHaveBeenCalled();
    expect(run.restart()).toBe(true);
    expect(run.resetKey).toBe(first + 2);
    unmount();
    await Promise.resolve();
    expect(isCurrent()).toBe(false);
    expect(runtime.dispose).toHaveBeenCalledOnce();
    expect(run.restart()).toBe(false);
  });

  it('invalidates pending loads and stale viewport callbacks on stop', () => {
    const run = new PlaytestRun();
    const loading = run.begin();
    expect(run.restart()).toBe(false);
    run.stop();
    const current = run.begin();
    expect(loading()).toBe(false);
    expect(current()).toBe(true);
    const runtime = { restart: vi.fn(), dispose: vi.fn(), disposed: false };
    run.attach(runtime);
    run.stop();
    run.stop();
    expect(current()).toBe(false);
    expect(runtime.dispose).toHaveBeenCalledOnce();
  });
});
