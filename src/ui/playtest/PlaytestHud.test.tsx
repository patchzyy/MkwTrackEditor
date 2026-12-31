import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { PlaytestItemSlot } from './PlaytestHud';

describe('playtest item slot', () => {
  it('shows stock and offers a refill whenever there is room', () => {
    for (const count of [3, 2, 1, 0]) {
      const markup = renderToStaticMarkup(<PlaytestItemSlot mushrooms={count} />);
      expect(markup).toContain(`Mushrooms ×${count}`);
      expect(markup.includes('<kbd>C</kbd>')).toBe(count > 0);
      expect(markup.includes('<kbd>LB</kbd>')).toBe(count > 0);
      expect(markup.includes('<kbd>D-pad</kbd>')).toBe(count < 3);
      expect(markup.includes('<kbd>M</kbd>')).toBe(count < 3);
    }
  });

  it('keeps infinite mode and other held items free of refill prompts', () => {
    const infinite = renderToStaticMarkup(<PlaytestItemSlot mushrooms="∞" />);
    expect(infinite).toContain('Mushrooms ×∞');
    expect(infinite).not.toContain('Refill');
    const held = renderToStaticMarkup(<PlaytestItemSlot mushrooms={0} held="Green shell ×2" />);
    expect(held).toContain('Green shell ×2');
    expect(held).not.toContain('Mushrooms');
    expect(held).not.toContain('Refill');
  });
});
