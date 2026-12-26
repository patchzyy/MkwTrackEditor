import { useEffect, useRef, useState } from 'react';
import type { GxAnimClip, GxMaterialAnimDoc, GxMaterialDoc, ShaderGraphPreset } from '../../lib/gxMaterial';
import { Button, SegmentedControl } from '../components';
import type { VisualTextureInfo } from '../visual/visualArchive';
import { evaluateTrack, flipbookPageAt } from './animationModel';
import { applyLook, type MaterialContext } from './looks';
import type { GxMaterialLibrary } from './materialLibrary';
import { getBlendMode, getClipValue } from './materialSimple';
import { decodedImage } from './useNodePreviews';

interface PreviewProps {
  library: GxMaterialLibrary;
  ctx: MaterialContext;
  textures: VisualTextureInfo[];
  bytes: Uint8Array | null;
}

function frameOf(clip: GxAnimClip, frame: number) {
  return clip.loop && clip.duration > 0 ? frame % clip.duration : Math.min(frame, clip.duration);
}

export function samplePreviewFrame(library: Pick<GxMaterialLibrary, 'packColor' | 'unpackColor'>, base: GxMaterialDoc, anim: GxMaterialAnimDoc | null, frame: number): GxMaterialDoc {
  if (!anim) return base;
  const texSrts = base.texSrts.map((srt, index) => {
    const clip = anim.texSrt[index];
    if (!clip) return srt;
    const time = frameOf(clip, frame);
    return {
      ...srt, scaleS: evaluateTrack(clip.scaleS, time, 1), scaleT: evaluateTrack(clip.scaleT, time, 1),
      rotation: evaluateTrack(clip.rotation, time), translateS: evaluateTrack(clip.translateS, time), translateT: evaluateTrack(clip.translateT, time),
    };
  });
  const samplers = base.samplers.map((layer, index) => {
    const clip = anim.pattern[index];
    if (!clip?.keys.length) return layer;
    const key = clip.keys[flipbookPageAt(clip.keys, frameOf(clip, frame))];
    return { ...layer, texture: key.texture || layer.texture, palette: key.palette || layer.palette };
  });
  const konstColors = base.konstColors.map((color, index) => {
    const clip = anim.color[index + 7];
    if (!clip?.frames.length) return color;
    const value = clip.frames[Math.min(clip.frames.length - 1, Math.floor(frameOf(clip, frame)))];
    return library.unpackColor((value & ~clip.mask) | (library.packColor(color) & clip.mask));
  }) as GxMaterialDoc['konstColors'];
  return { ...base, texSrts, samplers, konstColors };
}

type Shape = 'sphere' | 'plane';

export function MaterialSwatch({ library, bytes, textures, ctx, preset, shape = 'sphere' }: PreviewProps & { preset?: ShaderGraphPreset; shape?: Shape }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const size = preset ? 26 : 92;
  useEffect(() => {
    const target = canvas.current;
    if (!target || typeof window === 'undefined') return;
    let active = true;
    let timer: number;
    const start = () => {
      const context = target.getContext('2d');
      if (!context) return;
      const result = preset ? applyLook(library, ctx, preset) : null;
      if (result && !result.ok) {
        target.title = result.reason;
        context.clearRect(0, 0, size, size);
        return;
      }
      const base = result?.ok ? result.edit.doc : ctx.doc;
      const animations = preset ? null : ctx.animations;
      const moving = animations && [animations.texSrt, animations.pattern, animations.color].some(group => group.some(Boolean));
      const startTime = performance.now();
      const draw = async () => {
        if (!active) return;
        if (!document.hidden) {
          const doc = samplePreviewFrame(library, base, animations, (performance.now() - startTime) * .06);
          const images = await Promise.all(doc.samplers.map(layer => {
            const info = textures.find(entry => entry.name === layer.texture);
            if (info && bytes) return decodedImage(bytes, info, layer.palette);
            const map = library.BUNDLED_REFLECTION_MAPS.find(entry => entry.name === layer.texture);
            if (!map) return null;
            const image = library.drawReflectionMap(map.id);
            return { ...image, pixels: new Uint8ClampedArray(image.pixels) };
          }));
          if (!active) return;
          const preview = library.renderMaterialPreview(doc, shape, size, images, getBlendMode(doc), getClipValue(doc));
          const output = context.createImageData(size, size);
          output.data.set(preview.pixels);
          context.putImageData(output, 0, 0);
        }
        if (moving || document.hidden) timer = window.setTimeout(() => void draw().catch(unavailable), document.hidden ? 500 : 90);
      };
      void draw().catch(unavailable);
    };
    const unavailable = () => { if (active) target.title = 'Preview unavailable. Check the material on the model.'; };
    const delay = preset ? 140 + 15 * library.SHADER_GRAPH_PRESETS.indexOf(preset) : 25;
    timer = window.setTimeout(() => { try { start(); } catch { unavailable(); } }, delay);
    return () => { active = false; window.clearTimeout(timer); };
  }, [bytes, ctx, library, preset, shape, size, textures]);
  return <canvas ref={canvas} width={size} height={size} aria-hidden={!!preset} aria-label={preset ? undefined : 'Material on a ' + shape}
    className={preset ? 'lookSample' : 'materialSample'} style={{ mixBlendMode: getBlendMode(ctx.doc) === 'additive' ? 'screen' : 'normal' }} />;
}

export function MaterialPreview({ onFrameGeometry, ...props }: PreviewProps & { onFrameGeometry?: () => void }) {
  const [shape, setShape] = useState<Shape | 'geometry'>(onFrameGeometry ? 'geometry' : 'sphere');
  const { ctx: { doc }, library: { GX_LIMITS: limits } } = props;
  const usage = [
    ['Stages', doc.tevStages.length, limits.tevStages],
    ['Textures', doc.samplers.length, limits.samplers],
    ['UVs', doc.texGens.length, limits.texGens],
    ['Indirect', doc.indTexStages.length, limits.indTexStages],
  ] as const;
  return (
    <div className="materialPreview">
      <div className="materialPreviewToolbar">
        <SegmentedControl label="Preview material on" size="sm" value={shape}
          options={[
            { value: 'geometry', label: 'Model', disabled: !onFrameGeometry, disabledReason: 'Assign this material to a mesh to preview it on the model.' },
            { value: 'sphere', label: 'Sphere' },
            { value: 'plane', label: 'Plane' },
          ]}
          onChange={value => {
            setShape(value as Shape | 'geometry');
            if (value === 'geometry') onFrameGeometry?.();
          }} />
        {onFrameGeometry && shape === 'geometry' && <Button size="sm" variant="ghost" onClick={onFrameGeometry} tooltip="Frame the selected geometry">Frame</Button>}
      </div>
      {shape !== 'geometry' && <div className="materialPreviewBackdrop" title="Studio lighting and UVs. Check the model for exact mapping, blending and game lighting.">
        <MaterialSwatch {...props} shape={shape} />
      </div>}
      <div className="materialUsage" aria-label="Wii hardware limits">
        <strong>Wii</strong>
        {usage.map(([name, count, limit]) => <span key={name} className={count >= limit ? 'atLimit' : undefined}
          title={count >= limit ? name + ' at the Wii limit. Remove or combine an existing layer before adding more.' : undefined}>
          {name} {count}/{limit}
        </span>)}
      </div>
    </div>
  );
}
