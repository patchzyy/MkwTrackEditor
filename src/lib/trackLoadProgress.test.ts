import { afterEach, expect, it, vi } from 'vitest';
import { yieldToHost } from './trackLoadProgress';

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('keeps loading when the window stops receiving animation frames', async () => {
  vi.useFakeTimers();
  const cancel = vi.fn();
  vi.stubGlobal('requestAnimationFrame', () => 42);
  vi.stubGlobal('cancelAnimationFrame', cancel);
  const pending = yieldToHost();
  await vi.advanceTimersByTimeAsync(50);
  expect(cancel).toHaveBeenCalledWith(42);
  await pending;
});

it('resumes after the next paint without waiting for the deadline', async () => {
  vi.useFakeTimers();
  vi.stubGlobal('requestAnimationFrame', (paint: () => void) => setTimeout(paint, 10));
  const pending = yieldToHost();
  await vi.advanceTimersByTimeAsync(12);
  expect(vi.getTimerCount()).toBe(0);
  await pending;
});
