// Small pieces every node card can use.

import type { PointerEvent as ReactPointerEvent } from 'react';

/**
 * Keeps a left press on a control from starting a node drag. Right and middle presses still reach
 * the canvas, so a right-drag pans from anywhere, controls included.
 */
export const stopLeftPress = (event: ReactPointerEvent) => {
  if (event.button === 0) event.stopPropagation();
};
