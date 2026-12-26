import { useEffect, useMemo, useRef, useState } from 'react';
import { objectPlacementSettings, type KmpEntity } from '../lib/kmp';
import { writeKmpFile, type KmpFile, type KmpRoute } from '../lib/kmpFile';
import { assignModelSlots, listArchiveMaterialsBrief, listModelSlots } from '../lib/materialSlots';
import { distributeObjects, generateRacingLine, routeGeometry, sampleRoute } from '../lib/racingLine';
import type { SurfacePick } from '../lib/surfacePick';
import { COURSE_MODEL_PATH, findTrackArchiveEntry, remapDrawOpIndices, replaceArchiveFile, replaceCourseKmp, type TrackDocument } from '../lib/track';
import { Button, NumberInput, Select, Toggle } from './components';
import { browserObjectTitle, type ObjectOption } from './objects/objectCatalog';
import './trackTools.css';

const names = {
  line: 'Generate race paths',
  scatter: 'Distribute objects along a route',
  objects: 'Replace objects',
  materials: 'Replace materials',
};
export type TrackTool = keyof typeof names;
interface Props {
  tool: TrackTool;
  track: TrackDocument;
  selected: KmpEntity[];
  options: ObjectOption[];
  initialRoute?: number;
  surface?: SurfacePick | null;
  onClose: () => void;
  onApply: (next: TrackDocument, ids: string[], status: string) => void;
}

function RoutePreview({ route, count }: { route: KmpRoute; count: number }) {
  const points = routeGeometry(route).flatMap(segment => segment.samples);
  let samples;
  try {
    samples = sampleRoute(route, count);
  } catch {
    return null;
  }
  let x = Infinity, z = Infinity, right = -Infinity, bottom = -Infinity;
  for (const p of points) {
    x = Math.min(x, p.x);
    z = Math.min(z, p.z);
    right = Math.max(right, p.x);
    bottom = Math.max(bottom, p.z);
  }
  const width = right - x, height = bottom - z;
  const scale = Math.min(380 / Math.max(width, 1), 102 / Math.max(height, 1));
  const xy = (p: { x: number; z: number }) => [200 + (p.x - x - width / 2) * scale, 60 + (p.z - z - height / 2) * scale];
  return (
    <svg viewBox="0 0 400 120" aria-label="Route preview" className="trackToolPreview">
      <polyline points={points.map(p => xy(p).join(',')).join(' ')} stroke="var(--accent-text)" strokeWidth="1.5" fill="none" />
      {samples.map(({ position }, index) => {
        const [cx, cy] = xy(position);
        return <circle key={index} cx={cx} cy={cy} r={index ? 2 : 4} fill={index ? 'var(--text-strong)' : '#ffc452'} />;
      })}
    </svg>
  );
}

export function TrackToolsDialog({ tool, track, selected, options, initialRoute, surface, onClose, onApply }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const node = dialog.current!;
    node.showModal();
    return () => node.close();
  }, []);
  return (
    <dialog role="dialog" aria-modal="true" className="trackTools uiConfirm" ref={dialog} onCancel={onClose} aria-label={names[tool]}>
      <h2>{names[tool]}</h2>
      {tool === 'materials' ? <MaterialForm track={track} surface={surface} onClose={onClose} onApply={onApply} /> :
        track.kmpFile && <LayoutForm tool={tool} file={track.kmpFile} selected={selected} track={track} options={options} initialRoute={initialRoute} onClose={onClose} onApply={onApply} />}
    </dialog>
  );
}

function Actions({ label, onClose, disabled }: { label: string; onClose: () => void; disabled?: boolean }) {
  return <div className="uiConfirmActions">
    <Button onClick={onClose}>Cancel</Button>
    <Button type="submit" variant="primary" disabled={disabled}>{label}</Button>
  </div>;
}

function LayoutForm({ tool, file, track, selected, options, initialRoute, onClose, onApply }: Props & { file: KmpFile }) {
  const [routeIndex, setRoute] = useState(initialRoute ?? Math.max(0, file.routes.findIndex(r => r.points.length >= (tool === 'line' ? 3 : 2) && (tool !== 'line' || r.forwardBackward !== 1))));
  const route = file.routes[routeIndex];
  const [count, setCount] = useState(tool === 'line' ? 32 : 12);
  const [width, setWidth] = useState(4000);
  const [driver, setDriver] = useState(true);
  const [item, setItem] = useState(true);
  const [checkpoints, setCheckpoints] = useState(true);
  const [align, setAlign] = useState(!!track.kcl);
  const selectedObjects = selected.filter(e => e.section === 'GOBJ');
  const [source, setSource] = useState(selectedObjects[0]?.objectId ?? file.objects[0]?.objectId ?? 0);
  const [selectedOnly, setSelectedOnly] = useState(selectedObjects.length > 0);
  const [objectId, setObjectId] = useState(tool === 'objects' && source === 0x65 ? 0x191 : 0x65);
  const [keepSettings, setKeepSettings] = useState(false);
  const [error, setError] = useState('');
  const matching = (selectedOnly ? selectedObjects.map(e => e.index) : file.objects.flatMap((o, i) => o.objectId === source ? [i] : []))
    .filter(index => file.objects[index] && file.objects[index].objectId !== objectId);
  const objectName = (id: number) => browserObjectTitle({ objectId: id, name: '', resources: '' }) + ' · ' + id;
  const targets = [driver && 'driver routes', item && 'item routes', checkpoints && 'checkpoints'].filter(Boolean).join(', ');
  function apply() {
    try {
      if (tool === 'objects') {
        if (!matching.length) throw new Error('Choose a different replacement.');
        const indices = new Set(matching);
        const objects = file.objects.map((object, index) => indices.has(index)
          ? { ...object, objectId, settings: keepSettings ? object.settings : objectPlacementSettings(objectId) }
          : object);
        onApply(replaceCourseKmp(track, writeKmpFile({ ...file, objects })), matching.map(index => 'GOBJ-' + index), 'Replaced ' + matching.length + ' objects.');
      } else if (tool === 'scatter') {
        if (!file.sectionLayout.includes('GOBJ')) throw new Error('This course has no object section.');
        if (file.objects.length + count > 0xffff) throw new Error('Too many objects for one track.');
        const added = distributeObjects(route, count, objectId, align ? track.kcl : undefined);
        onApply(replaceCourseKmp(track, writeKmpFile({ ...file, objects: [...file.objects, ...added] })), added.map((_, i) => 'GOBJ-' + (file.objects.length + i)), 'Placed ' + count + ' objects along route ' + (routeIndex + 1) + '.');
      } else {
        const generated = generateRacingLine(file, route, { count, width, driver, item, checkpoints }, align ? track.kcl : undefined);
        onApply(replaceCourseKmp(track, writeKmpFile(generated)), ['POTI-' + routeIndex + '-0'], 'Generated ' + targets + ' from route ' + (routeIndex + 1) + '.');
      }
    } catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)); }
  }
  const noRoute = tool !== 'objects' && (!route || route.points.length < (tool === 'line' ? 3 : 2) || (tool === 'line' && route.forwardBackward === 1));
  return <form onSubmit={e => { e.preventDefault(); apply(); }}>
    <div className="trackToolFields">
      {tool !== 'objects' && <>
        <label>Route<Select label="Source route" value={routeIndex} onChange={v => setRoute(Number(v))}
          options={file.routes.map((r, i) => ({ value: i, label: 'Route ' + (i + 1) + ' · ' + r.points.length + ' points · ' + (r.forwardBackward === 1 ? 'Turn back' : 'Loop') }))} /></label>
        {noRoute ? <small>{tool === 'line' ? 'Draw a looping route with at least three points.' : 'Draw a route with at least two points.'}</small> : <RoutePreview route={route} count={count} />}
        <label>{tool === 'line' ? 'Points per path' : 'Objects'}<NumberInput label="Count" value={count} onChange={setCount} min={tool === 'line' ? 3 : 1} max={255} integer /></label>
        <Toggle label={tool === 'line' ? 'Snap to collision' : 'Snap and align to collision'} checked={align} onChange={setAlign} disabled={!track.kcl} />
      </>}
      {tool === 'line' ? <>
        <div className="trackToolTargets">
          <Toggle label="Drivers" checked={driver} onChange={setDriver} />
          <Toggle label="Items" checked={item} onChange={setItem} />
          <Toggle label="Checkpoints" checked={checkpoints} onChange={setCheckpoints} />
        </div>
        {checkpoints && <label>Gate width<NumberInput label="Gate width" value={width} min={1} max={100000} onChange={setWidth} /></label>}
        <small>{targets ? 'Replaces ' + targets + ' and their settings, including branches. The source route stays editable.' : 'Choose at least one path.'} {checkpoints && 'The gold point is the finish line.'}</small>
      </> : <>
        {tool === 'objects' && <>
          {selectedObjects.length > 0 && <Toggle label="Only selected objects" checked={selectedOnly} onChange={setSelectedOnly} />}
          {!selectedOnly && <label>Replace<Select label="Object to replace" value={source} onChange={v => setSource(Number(v))}
            options={[...new Set(file.objects.map(o => o.objectId))].map(id => ({ value: id, label: objectName(id) }))} /></label>}
        </>}
        <label>{tool === 'objects' ? 'With' : 'Object'}<Select label="New object" value={objectId} onChange={v => setObjectId(Number(v))}
          options={options.map(o => ({ value: o.id, label: o.label + ' · ' + o.id }))} /></label>
        {tool === 'objects' ? <>
          <Toggle label="Keep original behavior settings" checked={keepSettings} onChange={setKeepSettings} />
          <small>Positions, rotations, scale, routes and appearance conditions stay intact.</small>
        </> : <small>Places independent objects facing along the route. Moving objects still need a movement route.</small>}
      </>}
      {error && <small role="alert">{error}</small>}
    </div>
    <Actions label={tool === 'objects' ? 'Replace ' + matching.length + ' objects' : tool === 'line' ? 'Generate paths' : 'Place objects'} disabled={noRoute || (tool === 'line' && !targets) || (tool === 'objects' && !matching.length)} onClose={onClose} />
  </form>;
}

function MaterialForm({ track, surface, onApply, onClose }: Pick<Props, 'track' | 'surface' | 'onApply' | 'onClose'>) {
  const active = surface && track.brresFiles.includes(surface.archivePath) ? surface : null;
  const [path, setPath] = useState(active?.archivePath ?? findTrackArchiveEntry(track, COURSE_MODEL_PATH)?.path ?? track.brresFiles[0]);
  const [model, setModel] = useState(active?.modelName ?? '');
  const [from, setFrom] = useState(-1);
  const [to, setTo] = useState(-1);
  const [error, setError] = useState('');
  const entry = path && findTrackArchiveEntry(track, path);
  const bytes = entry ? entry.data : undefined;
  const data = useMemo(() => {
    if (!bytes) return null;
    try {
      const all = listArchiveMaterialsBrief(bytes);
      const models = [...new Set(all.map(m => m.modelName))];
      const name = models.includes(model) ? model : models[0];
      if (!name) return null;
      const slots = listModelSlots(bytes, name);
      const materials = all.filter(m => m.modelName === name).map(m => ({
        value: m.materialIndex, label: m.materialName + ' · ' + (m.materialIndex + 1),
      }));
      return { models, name, slots, materials };
    } catch { return null; }
  }, [bytes, model]);
  const activeSlot = active && path === active.archivePath && data?.name === active.modelName ? data.slots[active.drawOpIndex] : null;
  const source = from < 0 ? activeSlot?.materialIndex ?? data?.slots[0]?.materialIndex ?? -1 : from;
  const indices = data?.slots.filter(slot => slot.materialIndex === source).map(slot => slot.drawOpIndex) ?? [];
  const target = to < 0 ? data?.materials.find(m => m.value !== source)?.value ?? -1 : to;
  function apply() {
    if (!bytes || !data || !entry) return;
    try {
      const result = assignModelSlots(bytes, data.name, indices, target);
      let next = replaceArchiveFile(track, entry.path, result.bytes);
      if (result.moved) next = remapDrawOpIndices(next, entry.path, data.name, result.indexMap);
      onApply(next, [], 'Replaced the material on ' + indices.length + ' surfaces.');
    } catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)); }
  }
  return <form onSubmit={e => { e.preventDefault(); apply(); }}>
    <div className="trackToolFields">
      <label>Archive<Select label="Model archive" value={path} onChange={v => { setPath(v); setModel(''); setFrom(-1); setTo(-1); }}
        options={track.brresFiles.map(value => ({ value, label: value }))} /></label>
      {data && data.models.length > 1 && <label>Model<Select label="Model" value={data.name} onChange={v => { setModel(v); setFrom(-1); setTo(-1); }}
        options={data.models.map(value => ({ value, label: value }))} /></label>}
      {data && data.materials.length > 1 && data.slots.length ? <>
        <label>Replace<Select label="Material to replace" value={source} options={data.materials.filter(m => data.slots.some(s => s.materialIndex === m.value))} onChange={v => { setFrom(Number(v)); setTo(-1); }} /></label>
        <label>With<Select label="Replacement material" value={target} options={data.materials.filter(m => m.value !== source)} onChange={v => setTo(Number(v))} /></label>
        <small>Changes every matching surface in this model, including repeated uses of the model.</small>
      </> : <small>Choose an archive and model with at least two materials and a surface.</small>}
      {error && <small role="alert">{error}</small>}
    </div>
    <Actions label={'Replace on ' + indices.length + ' surfaces'} disabled={!indices.length || target < 0 || target === source} onClose={onClose} />
  </form>;
}
