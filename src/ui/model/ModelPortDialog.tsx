import { useEffect, useRef, useState } from 'react';
import { collisionTypes } from '../../lib/kcl';
import { COURSE_MODEL_PATH, findTrackArchiveEntry, type TrackDocument } from '../../lib/track';
import type { ImportedModel } from '../../lib/modelImport';
import { AUTOMATIC, EXCLUDE, importCollision, suggestedSurface } from '../../lib/importCollision/fromModel';
import { Button, Select } from '../components';
import { StudioViewport, type StudioViewportApi } from '../studio/StudioViewport';
import type { StudioRendererScene } from '../studio/studioScene';
import { isPortFile, type ModelPort, type PortMode, type PortRequest } from './modelPort';
import './modelPort.css';

const titles: Record<PortMode, string> = {
  library: 'Save to My Assets', place: 'Place as scenery', merge: 'Merge into track model',
  replace: 'Replace track model', studio: 'Continue to Model Studio',
};

export function ModelPortDialog({ request, track, close, apply }: {
  request: PortRequest; track?: TrackDocument | null; close: () => void;
  apply: (port: ModelPort) => Promise<void>;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const api = useRef<StudioViewportApi | null>(null);
  const [scene, setScene] = useState<StudioRendererScene | null>(null);
  const [model, setModel] = useState<ImportedModel>();
  const [error, setError] = useState('');
  const [previewError, setPreviewError] = useState('');
  const [busy, setBusy] = useState(false);
  const hasCourse = !!(track && findTrackArchiveEntry(track, COURSE_MODEL_PATH)?.data);
  const [mode, setMode] = useState<PortMode>(!hasCourse && (request.mode === 'place' || request.mode === 'merge')
    ? track ? 'replace' : 'library' : request.mode);
  const [scale, setScale] = useState(request.files.some(f => /\.gl(tf|b)$/i.test(f.name)) ? '100' : '1');
  const [collision, setCollision] = useState(true);
  const [surfaces, setSurfaces] = useState<number[]>([]);
  const [preview, setPreview] = useState<{ bytes: Uint8Array; name: string; scale: number }>();
  const course = mode === 'merge' || mode === 'replace';
  const name = mode === 'replace' ? 'course' : model?.name || 'model';
  const file = request.files.find(isPortFile);
  useEffect(() => {
    const node = dialog.current!;
    node.showModal();
    let closed = false;
    const start = setTimeout(() => {
      import('../../lib/modelImport').then(lib => lib.importModelFiles(request.files)).then(result => {
        if (closed) return;
        setModel(result);
        setSurfaces(result.materials.map(m => suggestedSurface(m.name)));
      }).catch(e => { if (!closed) setError(String(e)); });
    }, 0);
    return () => { closed = true; clearTimeout(start); node.close(); };
  }, [request]);
  useEffect(() => {
    const factor = Number(scale);
    if (!model || !scene) return;
    setPreview(undefined);
    setPreviewError('');
    if (!(factor > 0) || !Number.isFinite(factor)) return;
    let cancelled = false;
    const timer = setTimeout(() => {
      import('../../lib/modelImport').then(({ buildImportedModel }) => {
        if (cancelled) return;
        const bytes = buildImportedModel(model, factor, name);
        const archive = scene.loadStudioArchive?.('preview.brres', bytes);
        if (!archive?.models.length) throw new Error('The converted model has no visible geometry.');
        api.current?.frameAll();
        setPreview({ bytes, name, scale: factor });
      }).catch(e => { if (!cancelled) setPreviewError(String(e)); });
    }, 180);
    return () => { cancelled = true; clearTimeout(timer); scene.unloadStudioArchive?.('preview.brres'); };
  }, [name, scale, model, scene]);

  async function commit() {
    if (!model || !preview || busy) return;
    setBusy(true);
    setError('');
    try {
      const kcl = course && collision ? importCollision(model, preview.scale, surfaces, mode === 'merge' ? track?.kcl : undefined) : undefined;
      await apply({ mode, name: model.name + '.brres', bytes: preview.bytes, collision: kcl });
      close();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  }

  return <dialog className="modelPort uiConfirm" ref={dialog} aria-label="Import model" onCancel={event => {
    event.preventDefault();
    if (!busy) close();
  }}>
    <h2>Import model · {file?.name}</h2>
    <div className="modelPortGrid">
      <div className="modelPortPreview">
        <StudioViewport frameRequest={0} turntable={false} gridVisible={true} onSceneChange={setScene}
          onReady={next => { api.current = next; }} onPickMesh={() => {}} onHoverMesh={() => {}} />
        {model && <div>{model.triangleCount.toLocaleString()} {model.triangleCount === 1 ? 'triangle' : 'triangles'} · {model.materials.length} {model.materials.length === 1 ? 'material' : 'materials'}<br />
          {model.bounds.max.map((v, i) => Math.round((v - model.bounds.min[i]) * Number(scale)).toLocaleString()).join(' × ')} Wii units</div>}
      </div>
      <fieldset disabled={busy}>
        {request.mode !== 'studio' && <label>Destination
          <Select label="Import destination" value={mode} onChange={v => { setMode(v as PortMode); setError(''); }}>
            {(['library', 'place', 'merge', 'replace'] as const).map(value =>
              <option key={value} disabled={value === 'replace' ? !track : value !== 'library' && !hasCourse} value={value}>{titles[value]}</option>)}
          </Select>
        </label>}
        <label>Scale
          <input type="number" step="any" min="0.000001" aria-label="Import scale" value={scale} onChange={e => setScale(e.target.value)} />
        </label>
        <div className="portScale">{['0.01', '1', '10', '100'].map(v => <Button key={v} size="sm" active={scale === v} onClick={() => setScale(v)}>{v}×</Button>)}</div>
        {mode === 'replace' && !hasCourse && <p>This layout needs a track model before you can place scenery. This import adds it and keeps the layout.</p>}
        {mode === 'replace' && hasCourse && <p>Replaces course geometry, including placed scenery. Starts, routes, objects and minimap stay where they are. Undo restores the previous track.</p>}
        {mode === 'merge' && <p>Adds static geometry at the exported coordinates. Existing course geometry stays in place.</p>}
        {(mode === 'place' || mode === 'library') && <p>{mode === 'place' ? 'Places static scenery at the view centre. Drag it to move it.' : 'Save a reusable model in this browser.'} For collision, merge into a track model or replace it.</p>}
        {course && <>
          <label><input type="checkbox" checked={collision} onChange={e => setCollision(e.target.checked)} />
            {mode === 'merge' ? 'Add to collision (KCL)' : 'Generate new collision (KCL)'}</label>
          {collision ? <>
            <p>Auto uses road for upward faces and wall for steep faces. Downward faces are skipped. Exclude decorations.</p>
            {model?.materials.map((mat, i) => <label key={i}><span title={mat.name}>{mat.name}</span>
              <Select label={'Collision for ' + mat.name} size="sm" value={surfaces[i]} onChange={value => setSurfaces(prev => prev.map((v, j) => i === j ? Number(value) : v))}>
                <option value={AUTOMATIC}>Auto</option><option value={EXCLUDE}>No collision</option>
                {suggestedSurface(mat.name) > 31 && <option value={suggestedSurface(mat.name)}>KCL 0x{suggestedSurface(mat.name).toString(16)}</option>}
                {collisionTypes.map((label, flag) => <option value={flag} key={flag}>{label}</option>)}
              </Select>
            </label>)}
          </> : <p>Existing collision stays unchanged. New geometry will be visual only.</p>}
        </>}
        {model?.warnings.map((warning, i) => <p key={i}>{warning}</p>)}
      </fieldset>
    </div>
    {(error || previewError) && <p role="alert">{error || previewError}</p>}
    <div className="uiConfirmActions">
      <Button onClick={close} disabled={busy}>Cancel</Button>
      <Button variant="primary" disabled={!preview || busy || preview.scale !== Number(scale) || preview.name !== name} onClick={() => void commit()}>
        {busy ? 'Importing…' : !preview && !(error || previewError) && Number(scale) > 0 ? 'Converting…' : titles[mode]}
      </Button>
    </div>
  </dialog>;
}
