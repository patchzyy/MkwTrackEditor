import { describe, expect, it } from 'vitest';
import { backgroundKey, parseCssColor } from './themeBackground';

describe('parseCssColor', () => {
  it('reads hex colours', () => {
    expect(backgroundKey(parseCssColor('#0f0f0f'))).toBe('15.15.15.255');
    expect(backgroundKey(parseCssColor(' #fff '))).toBe('255.255.255.255');
    expect(backgroundKey(parseCssColor('#11223380'))).toBe('17.34.51.128');
  });

  it('reads rgb() in both syntaxes', () => {
    expect(backgroundKey(parseCssColor('rgb(24 24 24 / 92%)'))).toBe('24.24.24.235');
    expect(backgroundKey(parseCssColor('rgba(10, 20, 30, 0.5)'))).toBe('10.20.30.128');
  });

  it('rejects anything else', () => {
    expect(parseCssColor('var(--surface-1)')).toBeNull();
    expect(parseCssColor('#12')).toBeNull();
    expect(parseCssColor('')).toBeNull();
  });
});
