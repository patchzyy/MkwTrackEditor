// Small reflection maps the Shiny look brings along when an archive has none of its own.
//
// They are sphere maps, the kind a camera-following ("reflection") texture coordinate reads: the
// centre of the image is what is straight behind the viewer, the rim what is beside the surface.
// Drawn here rather than shipped as files so they cost nothing until somebody picks Shiny.

import * as GX from '../../../vendor/noclip.website/src/gx/gx_enum';
import { encodeTex0Data, type RgbaImage } from '../tex0Codec';

export interface BundledReflectionMap {
  id: 'chrome' | 'soft';
  /** The texture name it gets in the archive. */
  name: string;
  title: string;
}

export const BUNDLED_REFLECTION_MAPS: readonly BundledReflectionMap[] = [
  { id: 'chrome', name: 'mkwte_env_chrome', title: 'Chrome' },
  { id: 'soft', name: 'mkwte_env_soft', title: 'Soft studio' },
];

const SIZE = 64;

type Rgb = [number, number, number];

function mix(a: Rgb, b: Rgb, t: number): Rgb {
  const k = Math.max(0, Math.min(1, t));
  return [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k];
}

/** The environment as seen along direction `y` (up = 1): sky above, a bright horizon, ground below. */
function environment(id: BundledReflectionMap['id'], up: number, side: number): Rgb {
  if (id === 'soft') {
    const top: Rgb = [235, 238, 242];
    const bottom: Rgb = [70, 72, 78];
    const light = Math.exp(-((side - 0.45) ** 2 + (up - 0.55) ** 2) * 9) * 40;
    const base = mix(bottom, top, (up + 1) / 2);
    return [base[0] + light, base[1] + light, base[2] + light];
  }
  const sky: Rgb = [150, 190, 235];
  const zenith: Rgb = [70, 115, 190];
  const horizon: Rgb = [250, 250, 245];
  const ground: Rgb = [92, 80, 66];
  const deep: Rgb = [30, 28, 26];
  if (up >= 0) {
    const sun = Math.exp(-((side + 0.35) ** 2 + (up - 0.5) ** 2) * 40) * 120;
    const base = up < 0.12 ? mix(horizon, sky, up / 0.12) : mix(sky, zenith, (up - 0.12) / 0.88);
    return [base[0] + sun, base[1] + sun, base[2] + sun];
  }
  return up > -0.08 ? mix(horizon, ground, -up / 0.08) : mix(ground, deep, (-up - 0.08) / 0.92);
}

/** The map as straight RGBA8, `SIZE` square. */
export function drawReflectionMap(id: BundledReflectionMap['id']): RgbaImage {
  const pixels = new Uint8Array(SIZE * SIZE * 4);
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      // Sphere-map normal for this texel; outside the disc, clamp to the rim.
      let nx = ((x + 0.5) / SIZE) * 2 - 1;
      let ny = 1 - ((y + 0.5) / SIZE) * 2;
      const length = Math.hypot(nx, ny);
      if (length > 1) {
        nx /= length;
        ny /= length;
      }
      const nz = Math.sqrt(Math.max(0, 1 - nx * nx - ny * ny));
      // Reflect the view direction (0, 0, -1) about the normal.
      const ry = 2 * nz * ny;
      const rx = 2 * nz * nx;
      const color = environment(id, ry, rx);
      const offset = (y * SIZE + x) * 4;
      pixels[offset] = Math.max(0, Math.min(255, Math.round(color[0])));
      pixels[offset + 1] = Math.max(0, Math.min(255, Math.round(color[1])));
      pixels[offset + 2] = Math.max(0, Math.min(255, Math.round(color[2])));
      pixels[offset + 3] = 255;
    }
  }
  return { width: SIZE, height: SIZE, pixels };
}

/** A bundled map encoded as a TEX0, ready to be added to an archive. */
export function encodeReflectionMap(id: BundledReflectionMap['id']): { name: string; format: number; width: number; height: number; mipCount: number; data: Uint8Array } {
  const map = BUNDLED_REFLECTION_MAPS.find((entry) => entry.id === id) ?? BUNDLED_REFLECTION_MAPS[0];
  const image = drawReflectionMap(map.id);
  return { name: map.name, format: GX.TexFormat.RGB565, width: SIZE, height: SIZE, mipCount: 1, data: encodeTex0Data(image, GX.TexFormat.RGB565, SIZE, SIZE, 1) };
}

/** Texture names that already look like a reflection or environment map. */
export function looksLikeReflectionMap(name: string): boolean {
  return /env|refl|chrome|metal|sphere|spec|shine|mkwte_env/i.test(name);
}
