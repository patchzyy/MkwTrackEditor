import {
  ClampToEdgeWrapping, DataTexture, DoubleSide, MirroredRepeatWrapping,
  type Material, type Texture, type Color,
} from 'three';
import { TexFormat, WrapMode } from '../../../vendor/noclip.website/src/gx/gx_enum';
import type { AddTextureOptions } from '../gxMaterial/types';
import { encodeTex0Data, resizeRgba, type RgbaImage } from '../tex0Codec';
import { uniqueName, type ImportedMaterial } from './types';

export type Surface = Material & {
  color?: Color;
  map?: Texture | null;
  alphaMap?: Texture | null;
  normalMap?: Texture | null;
  emissiveMap?: Texture | null;
  metalnessMap?: Texture | null;
  roughnessMap?: Texture | null;
};

function wrap(value?: number): WrapMode {
  if (value === ClampToEdgeWrapping) return WrapMode.CLAMP;
  if (value === MirroredRepeatWrapping) return WrapMode.MIRROR;
  return WrapMode.REPEAT;
}

type ImageTexture = Texture<HTMLImageElement | ImageBitmap> | DataTexture;

function isLoaded(texture?: Texture | null): texture is ImageTexture {
  if (texture instanceof DataTexture) {
    const { width, height, data } = texture.image;
    return width > 0 && height > 0 && data instanceof Uint8Array && data.length === width * height * 4;
  }
  const image = texture?.image;
  return ((typeof HTMLImageElement !== 'undefined' && image instanceof HTMLImageElement) ||
    (typeof ImageBitmap !== 'undefined' && image instanceof ImageBitmap)) && image.width > 0 && image.height > 0;
}

function readImage(texture: ImageTexture, width: number, height: number): Uint8Array {
  if (texture instanceof DataTexture) {
    const image = texture.image;
    if (!(image.data instanceof Uint8Array)) throw new Error('Unsupported texture data.');
    return resizeRgba({ width: image.width, height: image.height, pixels: image.data }, width, height).pixels;
  }
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('This browser cannot convert image textures.');
  context.imageSmoothingQuality = 'high';
  context.drawImage(texture.image, 0, 0, width, height);
  return new Uint8Array(context.getImageData(0, 0, width, height).data.buffer);
}

function dimension(size: number) {
  return Math.min(1024, Math.max(4, 2 ** Math.round(Math.log2(size))));
}

function convertTexture(name: string, map: ImageTexture | undefined, alpha: ImageTexture | undefined, warnings: Set<string>): AddTextureOptions {
  const image = (map ?? alpha)?.image;
  const width = dimension(image?.width ?? 4);
  const height = dimension(image?.height ?? 4);
  if (image && (image.width !== width || image.height !== height)) {
    warnings.add('Textures are resized to Wii power-of-two dimensions, up to 1024 px per side.');
  }
  const pixels = map ? readImage(map, width, height) : new Uint8Array(width * height * 4).fill(255);
  const mask = alpha ? readImage(alpha, width, height) : null;
  let graded = false;
  for (let i = 3; i < pixels.length; i += 4) {
    if (mask) pixels[i] = Math.round(pixels[i] * mask[i - 2] / 255);
    if (pixels[i] > 0 && pixels[i] < 255) graded = true;
  }
  const rgba: RgbaImage = { pixels, width, height };
  const mipCount = 1 + Math.log2(Math.min(width, height) / 4);
  const format = graded ? TexFormat.RGBA8 : TexFormat.CMPR;
  const data = encodeTex0Data(rgba, format, width, height, mipCount);
  return { name, width, height, format, mipCount, data };
}

export class MaterialTable {
  private indices = new Map<Material, number>();
  private materialNames = new Set<string>();
  private textureNames = new Set<string>();
  private converted = new Map<string, AddTextureOptions>();
  readonly entries: ImportedMaterial[] = [];

  index(material: Surface, warnings: Set<string>): number {
    const index = this.indices.get(material);
    if (index !== undefined) return index;
    const name = uniqueName(material.name, this.materialNames, 'Material');
    const map = isLoaded(material.map) ? material.map : undefined;
    const alpha = isLoaded(material.alphaMap) ? material.alphaMap : undefined;
    const source = map ?? alpha;
    if (material.map && !map || material.alphaMap && !alpha) {
      warnings.add('Missing texture on ' + name + '. Include image files with the model to restore it.');
    }
    if (material.emissiveMap || material.normalMap || material.metalnessMap || material.roughnessMap) {
      warnings.add('Wii materials use base colour, vertex colours and alpha. Extra lighting and PBR maps are omitted.');
    }
    const key = source ? [map?.source.uuid, alpha?.source.uuid].join(':') : name;
    let texture = this.converted.get(key);
    if (!texture) {
      const textureName = uniqueName(source?.name?.replace(/\.[^.]*$/, '') || name, this.textureNames, 'Texture');
      texture = convertTexture(textureName, map, alpha, warnings);
      this.converted.set(key, texture);
    }
    const next = this.entries.length;
    this.indices.set(material, next);
    this.entries.push({
      name, texture,
      translucent: material.transparent || material.opacity < 1,
      doubleSided: material.side === DoubleSide,
      alphaTest: Math.max(0, Math.min(1, material.alphaTest)),
      wrapS: wrap(source?.wrapS),
      wrapT: wrap(source?.wrapT),
    });
    return next;
  }
}
