export interface ThumbnailBackground {
  r: number;
  g: number;
  b: number;
  a: number;
}

/** The token thumbnail wells are painted with; renders use it as their clear colour. */
export const THUMBNAIL_BACKGROUND_TOKEN = '--surface-input';

/** Parses `#rgb`, `#rrggbb`, `#rrggbbaa` and `rgb()/rgba()` (comma or space syntax) into 0..1 channels. */
export function parseCssColor(text: string): ThumbnailBackground | null {
  const value = text.trim().toLowerCase();
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/.exec(value);
  if (hex) {
    const digits = hex[1].length === 3 ? [...hex[1]].map((digit) => digit + digit).join('') : hex[1];
    const channel = (index: number) => parseInt(digits.slice(index * 2, index * 2 + 2), 16) / 255;
    return { r: channel(0), g: channel(1), b: channel(2), a: digits.length === 8 ? channel(3) : 1 };
  }
  const fn = /^rgba?\((.*)\)$/.exec(value);
  if (!fn) return null;
  const parts = fn[1].split(/[\s,/]+/).filter(Boolean);
  if (parts.length < 3) return null;
  const rgb = parts.slice(0, 3).map((part) => (part.endsWith('%') ? (parseFloat(part) / 100) * 255 : parseFloat(part)));
  if (rgb.some((channel) => !Number.isFinite(channel))) return null;
  const alphaText = parts[3];
  const alpha = alphaText === undefined ? 1 : alphaText.endsWith('%') ? parseFloat(alphaText) / 100 : parseFloat(alphaText);
  return { r: rgb[0] / 255, g: rgb[1] / 255, b: rgb[2] / 255, a: Number.isFinite(alpha) ? alpha : 1 };
}

/** The current theme's thumbnail well colour, or null outside a browser or when the token is unset. */
export function readThemeThumbnailBackground(): ThumbnailBackground | null {
  if (typeof document === 'undefined' || typeof getComputedStyle === 'undefined') return null;
  const raw = getComputedStyle(document.documentElement).getPropertyValue(THUMBNAIL_BACKGROUND_TOKEN);
  return raw ? parseCssColor(raw) : null;
}

export function backgroundKey(background: ThumbnailBackground | null | undefined): string {
  if (!background) return '';
  return [background.r, background.g, background.b, background.a].map((channel) => Math.round(channel * 255)).join('.');
}
