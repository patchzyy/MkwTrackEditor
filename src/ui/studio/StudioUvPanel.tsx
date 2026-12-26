import { useMemo, useRef, useState } from 'react';
import { Button, NumberInput, Select } from '../components';
import { StudioTextureThumb, type StudioTextureSources } from './StudioTextureThumb';
import { fitStudioUv, identityUv, readStudioUv, transformStudioUv, writeStudioUv, type StudioUv } from './studioUv';
import type { StudioSession } from './useStudioSession';

export function StudioUvPanel({ session, sources, bytes }: { session: StudioSession; sources: StudioTextureSources; bytes: Uint8Array }) {
  const mesh = session.selectedMesh;
  const [channel, setChannel] = useState(0);
  const data = useMemo(() => {
    try {
      return mesh ? readStudioUv(bytes, mesh, channel) : 'Pick a mesh to edit UVs.';
    } catch (error) {
      return String(error);
    }
  }, [bytes, mesh, channel]);
  if (typeof data === 'string') return <p className="studioToolMessage">{data}</p>;
  return <UvEditor key={data.channel} uv={data} session={session} sources={sources} setChannel={setChannel} />;
}

function UvEditor({ uv, session, sources, setChannel }: {
  uv: StudioUv; session: StudioSession; sources: StudioTextureSources; setChannel: (channel: number) => void;
}) {
  const [edit, setEdit] = useState(identityUv);
  const [error, setError] = useState('');
  const [points, setPoints] = useState(false);
  const [offsets, setOffsets] = useState(new Map<number, [number, number]>());
  const [selected, setSelected] = useState<number | null>(null);
  const { left, right, top, bottom } = uv.bounds;
  const [overview, setOverview] = useState(left < -0.01 || top < -0.01 || right > 1.01 || bottom > 1.01);
  const span = overview ? Math.max(Math.max(right, 1) - Math.min(left, 0), Math.max(bottom, 1) - Math.min(top, 0)) * 1.06 : 1;
  const originU = overview ? (Math.min(left, 0) + Math.max(right, 1) - span) / 2 : 0;
  const originV = overview ? (Math.min(top, 0) + Math.max(bottom, 1) - span) / 2 : 0;
  const [layer, setLayer] = useState(uv.channel);
  const samplers = session.materialDoc?.samplers ?? [];
  const previewLayer = samplers[layer] ? layer : 0;
  const drag = useRef<{ x: number; y: number; u: number; v: number; point?: number } | null>(null);
  const values = useMemo(() => {
    const data = transformStudioUv(uv, edit);
    for (const [i, offset] of offsets) {
      data[2 * i] += offset[0];
      data[2 * i + 1] += offset[1];
    }
    return data;
  }, [uv, edit, offsets]);
  const path = useMemo(() => {
    const points = uv.triangles;
    const point = (i: number) => values[points[i] * 2] + ' ' + values[points[i] * 2 + 1];
    let d = '';
    for (let i = 0; i < points.length; i += 3) d += 'M' + point(i) + 'L' + point(i + 1) + 'L' + point(i + 2) + 'Z';
    return d;
  }, [uv, values]);
  const set = (key: keyof typeof edit, value: number) => {
    setError('');
    setEdit(previous => ({ ...previous, [key]: value }));
  };
  const field = (key: keyof typeof edit, label: string) => (
    <label>{label}<NumberInput label={label} value={edit[key]} onChange={value => set(key, value)} step={key === 'rotation' ? 1 : 0.01} /></label>
  );
  function apply() {
    try {
      if (session.commitGeometry(writeStudioUv(uv, values))) {
        setEdit(identityUv);
        setError('');
      }
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    }
  }
  return (
    <div className="studioToolPanel studioUvPanel">
      <div className="studioUvTile" title="Drag to offset the selected UV channel">
        <div className="studioUvTexture" style={{ left: -100 * originU / span + '%', top: -100 * originV / span + '%', width: 100 / span + '%', height: 100 / span + '%' }}>
          <StudioTextureThumb sources={sources} archivePath={uv.mesh.archivePath} textureName={samplers[previewLayer]?.texture ?? null} />
        </div>
        <svg viewBox={[originU, originV, span, span].join(' ')} aria-label="UV layout over texture" onPointerDown={event => {
          if (event.button !== 0) return;
          event.currentTarget.setPointerCapture(event.pointerId);
          if (points) {
            const rect = event.currentTarget.getBoundingClientRect();
            const x = (event.clientX - rect.left) / rect.width * span + originU;
            const y = (event.clientY - rect.top) / rect.height * span + originV;
            let closest = Infinity, point = 0;
            for (const i of uv.used) {
              const distance = Math.hypot(values[2 * i] - x, values[2 * i + 1] - y);
              if (distance < closest) { point = i; closest = distance; }
            }
            setSelected(point);
            const [u, v] = offsets.get(point) ?? [0, 0];
            drag.current = { x: event.clientX, y: event.clientY, u, v, point };
            return;
          }
          drag.current = { x: event.clientX, y: event.clientY, u: edit.u, v: edit.v };
        }} onPointerMove={event => {
          if (!drag.current) return;
          const { x, y, u, v, point } = drag.current;
          const { width, height } = event.currentTarget.getBoundingClientRect();
          const nextU = u + (event.clientX - x) / width * span, nextV = v + (event.clientY - y) / height * span;
          if (point !== undefined) setOffsets(previous => new Map(previous).set(point, [nextU, nextV]));
          else setEdit({ ...edit, u: nextU, v: nextV });
          setError('');
        }} onLostPointerCapture={() => { drag.current = null; }}>
          <rect width="1" height="1" fill="none" stroke="#fefefe" strokeWidth="1" vectorEffect="non-scaling-stroke" />
          <path d={path} fill="none" stroke="#051929" strokeWidth="2.5" vectorEffect="non-scaling-stroke" />
          <path d={path} fill="none" stroke="#79e6ff" strokeWidth="1.25" vectorEffect="non-scaling-stroke" />
          {points && uv.used.size <= 500 && Array.from(uv.used, i =>
            <circle key={i} cx={values[2 * i]} cy={values[2 * i + 1]} r={0.011 * span} fill="#79e6ff" />)}
          {points && selected !== null && <circle cx={values[2 * selected]} cy={values[2 * selected + 1]} r={0.022 * span} fill="#ffb238" />}
        </svg>
      </div>
      <div className="studioToolRows">
        <div className="studioToolRow">
          <Select label="UV channel" size="sm" value={String(uv.channel)} onChange={value => setChannel(Number(value))}>
            {uv.channels.map(channel => <option key={channel} value={channel}>UV {channel + 1}</option>)}
          </Select>
          {samplers.length > 0 && <Select label="Preview texture" size="sm" value={String(previewLayer)} onChange={value => setLayer(Number(value))}>
            {samplers.map((sampler, i) => <option key={i} value={i}>{sampler.texture}</option>)}
          </Select>}
          <Button size="sm" active={overview} aria-pressed={overview} onClick={() => setOverview(!overview)}>All UVs</Button>
          <Button size="sm" active={points} aria-pressed={points} tooltip="Drag the nearest UV point" onClick={() => setPoints(!points)}>Points</Button>
        </div>
        <div className="studioToolRow">{field('u', 'Offset U')}{field('v', 'Offset V')}{field('rotation', 'Angle')}</div>
        <div className="studioToolRow">
          {field('scaleU', 'Scale U')}{field('scaleV', 'Scale V')}
          <Button size="sm" onClick={() => set('scaleU', -edit.scaleU)}>Flip U</Button>
          <Button size="sm" onClick={() => set('scaleV', -edit.scaleV)}>Flip V</Button>
        </div>
        <div className="studioToolRow">
          <Button size="sm" onClick={() => { setEdit(fitStudioUv(uv)); setOffsets(new Map()); setOverview(false); setError(''); }}>Fit to tile</Button>
          <Button size="sm" onClick={() => { setEdit(identityUv); setOffsets(new Map()); setError(''); }}>Reset</Button>
          <Button size="sm" variant="primary" onClick={apply} disabled={values.every((value, i) => value === uv.values[i])}>Apply UVs</Button>
        </div>
        {error && <span role="alert">{error}</span>}
      </div>
    </div>
  );
}
