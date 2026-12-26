import { useMemo, useState } from 'react';
import { boneCurve, boneFields, changeBoneKey, readBoneClip, type BoneField } from '../../lib/brres/chr0Keys';
import type { GxAnimKey } from '../../lib/gxMaterial';
import { sampleHermite } from '../../lib/gxMaterial/graphWave';
import type { StudioAnimationEntry } from './studioOutlinerModel';
import { Button, NumberInput, Select } from '../components';
import { changeStudioKey, keyFields, readKey, studioClip, type KeyField } from './studioKeys';
import type { StudioSession } from './useStudioSession';

export function StudioKeyframes({ session }: { session: StudioSession }) {
  const [layer, setLayer] = useState(0);
  const [field, setField] = useState<KeyField>('translateS');
  const [length, setLength] = useState(60);
  const { materialDoc: doc, library, transport } = session;
  if (!doc?.samplers.length || !library) return <p className="studioToolMessage">Choose a textured material to animate.</p>;
  const animations = session.materialAnims ?? library.createEmptyMaterialAnimDoc();
  const slot = doc.samplers[layer] ? layer : 0;
  const existing = animations.texSrt[slot];
  const clip = existing ?? studioClip(doc, slot, session.srtTimebase ?? { duration: length, loop: true });
  const track = clip[field];
  const keys = track.kind === 'keys' ? track.keys : [];
  const frame = Math.min(clip.duration, transport.playing ? Math.round(transport.frame) : transport.frame);
  const value = readKey(clip, field, frame);
  const seek = (next: number) => session.setTransport({ ...transport, playing: false, frame: next });
  function save(nextValue: number | null, tangent = 0) {
    if (!doc) return;
    seek(frame);
    session.applyEdit({
      doc, animations: changeStudioKey(doc, animations, slot, clip, field, frame, nextValue, tangent),
      status: (nextValue === null ? 'Removed ' : 'Set ') + keyFields[field] + ' key at frame ' + frame + '.',
    });
  }
  return (
    <div className="studioToolPanel">
      <div className="studioToolRows">
        <div className="studioToolRow">
          <strong>Texture keys</strong>
          <Select label="Texture layer" value={String(slot)} size="sm" onChange={v => setLayer(Number(v))}>
            {doc.samplers.map((sampler, i) => <option value={i} key={i}>{i + 1} · {sampler.texture}</option>)}
          </Select>
          <Select label="Keyframe property" value={field} size="sm" onChange={v => setField(v as KeyField)}>
            {Object.entries(keyFields).map(([id, name]) => <option key={id} value={id}>{name}</option>)}
          </Select>
          {existing || session.srtTimebase ? <span>{clip.duration} frames</span> :
            <label>Frames<NumberInput label="New clip duration" min={1} max={65535} value={length} onChange={v => setLength(Math.round(v))} /></label>}
        </div>
        <KeyStrip key={slot + field} keys={keys} duration={clip.duration} frame={frame} value={value} seek={seek} save={save} />
      </div>
    </div>
  );
}

export function BoneKeyframes({ session, clip }: { session: StudioSession; clip: StudioAnimationEntry }) {
  const { archivePath, name } = clip;
  const before = session.doc?.brresFiles.find(file => file.path === archivePath)?.bytes;
  const [field, setField] = useState<BoneField>('rotationY');
  const [selected, setSelected] = useState<number | null>(null);
  const [error, setError] = useState('');
  const data = useMemo(() => {
    try {
      return before ? readBoneClip(before, name) : 'Open an archive with a skeletal animation.';
    } catch (reason) {
      return String(reason);
    }
  }, [before, name]);
  if (!before || typeof data === 'string') return <p className="studioToolMessage">{String(data)}</p>;
  const nodes = data.nodeAnimations;
  const index = selected ?? Math.max(0, nodes.findIndex(node => node.nodeName === session.selectedMesh?.nodeName));
  const curve = boneCurve(nodes[index], field);
  const { transport } = session;
  const frame = Math.min(data.duration, transport.playing ? Math.round(transport.frame) : transport.frame);
  const value = curve.keys.length ? sampleHermite(curve.keys, frame) : curve.value;
  const seek = (next: number) => session.setTransport({ ...transport, playing: false, frame: next });
  function save(nextValue: number | null, tangent = 0) {
    if (!before) return;
    seek(frame);
    try {
      const bytes = changeBoneKey(before, name, index, field, { frame, value: nextValue ?? value, tangent }, nextValue === null);
      if (session.commitGeometry({ archivePath, before, bytes, preserveView: true,
        label: (nextValue === null ? 'Remove ' : 'Set ') + nodes[index].nodeName + ' key at frame ' + frame })) setError('');
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    }
  }
  return <div className="studioToolPanel">
    <div className="studioToolRows">
      <div className="studioToolRow">
        <strong>Bone keys</strong>
        <Select label="Bone" size="sm" value={String(index)} onChange={v => { setSelected(Number(v)); setError(''); }}>
          {nodes.map((node, id) => <option key={id} value={id}>{node.nodeName}</option>)}
        </Select>
        <Select label="Bone transform" size="sm" value={field} onChange={v => { setField(v as BoneField); setError(''); }}>
          {Object.entries(boneFields).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
        </Select>
        <span>{data.duration} frames</span>
      </div>
      <KeyStrip key={index + field} keys={curve.keys} duration={data.duration} frame={frame} value={value} seek={seek} save={save} />
      {error && <span role="alert">{error}</span>}
    </div>
  </div>;
}

function KeyStrip({ keys, duration, frame, value, seek, save }: {
  keys: GxAnimKey[]; duration: number; frame: number; value: number;
  seek: (frame: number) => void; save: (value: number | null, tangent?: number) => void;
}) {
  const current = keys.find(key => key.frame === frame);
  return <>
    <div className="studioKeyStrip">
      <input type="range" min={0} max={duration} step={1} aria-label="Keyframe timeline" value={frame} onChange={event => seek(Number(event.target.value))} />
      {keys.map(key => <button type="button" className={current === key ? 'is-selected' : ''} key={key.frame}
        style={{ left: 100 * key.frame / duration + '%' }} title={'Frame ' + key.frame + ' · ' + key.value}
        aria-label={'Jump to frame ' + key.frame} onClick={() => seek(key.frame)} />)}
    </div>
    <div className="studioToolRow">
      <label>Frame<NumberInput label="Keyframe" min={0} max={duration} value={frame} onChange={seek} /></label>
      <KeyValues key={[frame, value, current?.tangent].join('/')} value={value}
        tangent={current?.tangent ?? 0} exists={!!current} save={save} />
      <Button size="sm" disabled={!current} onClick={() => save(null)}>Remove</Button>
    </div>
  </>;
}

function KeyValues({ value, tangent, exists, save }: {
  value: number; tangent: number; exists: boolean; save: (value: number, tangent: number) => void;
}) {
  const [draft, setDraft] = useState(value);
  const [slope, setSlope] = useState(tangent);
  return <>
    <label>Value<NumberInput label="Key value" value={draft} step={0.01} onChange={setDraft} /></label>
    <label title="Change in value per frame">Slope<NumberInput label="Key slope" value={slope} step={0.001} onChange={setSlope} /></label>
    <Button size="sm" variant="primary" onClick={() => save(draft, slope)}>{exists ? 'Update key' : 'Add key'}</Button>
  </>;
}
