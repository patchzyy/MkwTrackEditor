import type { GxAnimClip, GxMaterialAnimDoc, GxMaterialDoc, GxTexSrtAnimDoc } from '../../lib/gxMaterial';
import { sampleHermite } from '../../lib/gxMaterial/graphWave';

export const keyFields = {
  translateS: 'Offset U', translateT: 'Offset V', rotation: 'Rotation', scaleS: 'Scale U', scaleT: 'Scale V',
};
export type KeyField = keyof typeof keyFields;

export function studioClip(doc: GxMaterialDoc, layer: number, clip: GxAnimClip): GxTexSrtAnimDoc {
  const values = doc.texSrts[layer];
  const constant = (value: number) => ({ kind: 'constant' as const, value });
  return {
    ...clip, texMatrixMode: doc.texMatrixMode,
    translateS: constant(values.translateS), translateT: constant(values.translateT),
    rotation: constant(values.rotation), scaleS: constant(values.scaleS), scaleT: constant(values.scaleT),
  };
}

export function readKey(clip: GxTexSrtAnimDoc, field: KeyField, frame: number) {
  const track = clip[field];
  return track.kind === 'constant' ? track.value : sampleHermite(track.keys, frame);
}

export function changeStudioKey(
  doc: GxMaterialDoc, animations: GxMaterialAnimDoc, layer: number, clip: GxTexSrtAnimDoc,
  field: KeyField, frame: number, value: number | null, tangent = 0,
): GxMaterialAnimDoc {
  if (!Number.isFinite(frame) || frame < 0 || frame > clip.duration) throw new Error('Choose a frame within the clip.');
  const track = clip[field];
  const keys = track.kind === 'keys' ? track.keys.filter(key => key.frame !== frame) : [];
  if (value !== null) {
    if (!keys.length && frame > 0 && track.kind === 'constant') keys.push({ frame: 0, value: track.value, tangent: 0 });
    keys.push({ frame, value, tangent });
    keys.sort((a, b) => a.frame - b.frame);
  }
  const next = { ...clip };
  next[field] = keys.length ? { kind: 'keys', keys } : { kind: 'constant', value: doc.texSrts[layer][field] };
  const texSrt = animations.texSrt.slice();
  texSrt[layer] = (Object.keys(keyFields) as KeyField[]).some(component => {
    const data = next[component];
    return data.kind === 'keys' || data.value !== doc.texSrts[layer][component];
  }) ? next : null;
  return { ...animations, texSrt };
}
