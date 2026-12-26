import { useEffect, useMemo, useRef, useState } from 'react';
import { createIdentityMeshTransform } from '../../lib/brresEditor';
import { Button, NumberInput, Select } from '../components';
import { StudioViewport, type StudioViewportApi } from './StudioViewport';
import { prepareStudioImport, type StudioImportModel } from './studioGeometry';
import type { StudioRendererScene } from './studioScene';
import type { StudioSession } from './useStudioSession';

export interface StudioImportChoice {
  sources: StudioImportModel[];
  targets: StudioImportModel[];
}

export function StudioImport({ models: { sources, targets }, session, close }: {
  models: StudioImportChoice; session: StudioSession; close: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const api = useRef<StudioViewportApi | null>(null);
  const [scene, setScene] = useState<StudioRendererScene | null>(null);
  const [error, setError] = useState('');
  const [sourceId, setSource] = useState(0);
  const [targetId, setTarget] = useState(() => Math.max(0, targets.findIndex(target =>
    target.modelName === session.selectedRef?.modelName && target.file.path === session.selectedRef.archivePath)));
  const [transform, setTransform] = useState(createIdentityMeshTransform);
  const [previewTransform, setPreviewTransform] = useState(transform);
  useEffect(() => {
    if (transform === previewTransform) return;
    const timer = window.setTimeout(() => setPreviewTransform(transform), 120);
    return () => window.clearTimeout(timer);
  }, [transform, previewTransform]);
  const [merged, setMerged] = useState(true);
  const source = sources[sourceId];
  const target = targets[targetId];
  const prepared = useMemo(() => {
    try {
      return prepareStudioImport(target, source, previewTransform);
    } catch (reason) {
      return reason instanceof Error ? reason.message : String(reason);
    }
  }, [source, target, previewTransform]);
  const result = typeof prepared === 'string' ? null : prepared;
  useEffect(() => {
    const element = dialog.current!;
    element.showModal();
    return () => element.close();
  }, []);
  useEffect(() => {
    if (!scene) return;
    if (merged && !result) return;
    const model = merged ? target : source;
    const bytes = merged ? result!.edit.bytes : source.file.bytes;
    try {
      const archive = scene.loadStudioArchive?.(model.file.path, bytes);
      if (!archive) throw new Error('Could not preview the model.');
      for (const entry of archive.models)
        scene.setStudioModelVisible?.(model.file.path, entry.modelName, entry.modelName === model.modelName);
      api.current?.frameAll();
      setError('');
    } catch (reason) {
      setError(String(reason));
    }
    return () => { scene.unloadStudioArchive?.(model.file.path); };
  }, [scene, merged, result, source, target]);
  const options = (models: StudioImportModel[]) => models.map(({ file, modelName, version }, i) =>
    <option key={i} value={i}>{file.label} / {modelName} · v{version}</option>);
  return (
    <dialog className="studioImport" aria-label="Import geometry" ref={dialog} onCancel={close}>
      <div className="studioToolRow">
        <strong>Import static geometry</strong>
        <Button size="sm" active={!merged} onClick={() => setMerged(false)}>Source</Button>
        <Button size="sm" active={merged} onClick={() => setMerged(true)}>Combined</Button>
      </div>
      <div className="studioImportPreview">
        <StudioViewport frameRequest={0} turntable={false} gridVisible={true} onSceneChange={setScene}
          onReady={next => { api.current = next; }} onPickMesh={() => {}} onHoverMesh={() => {}} />
      </div>
      <div className="studioToolRows">
        <div className="studioToolRow">
          <span>From</span>
          <Select label="Source model" value={String(sourceId)} size="sm" onChange={v => setSource(Number(v))}>{options(sources)}</Select>
          <span>Into</span>
          <Select label="Destination model" value={String(targetId)} size="sm" onChange={v => setTarget(Number(v))}>{options(targets)}</Select>
        </div>
        <div className="studioToolRow">
          <label>Scale<NumberInput label="Uniform scale" min={0.001} value={transform.scale.x} step={0.01}
            onChange={n => setTransform({ ...transform, scale: { x: n, y: n, z: n } })} /></label>
          {(['x', 'y', 'z'] as const).map(axis =>
            <label key={axis}>Offset {axis.toUpperCase()}<NumberInput label={'Offset ' + axis.toUpperCase()}
              value={transform.translation[axis]} onChange={n => setTransform({ ...transform, translation: { ...transform.translation, [axis]: n } })} /></label>)}
          <label>Yaw<NumberInput label="Yaw" value={transform.rotation.y} step={1} unit="°"
            onChange={y => setTransform({ ...transform, rotation: { ...transform.rotation, y } })} /></label>
        </div>
        <div className="studioImportNotes">
          {result ? <>
            {source.version !== target.version && <span>Auto-converted MDL0 v{source.version} to v{target.version}. </span>}
            <span>Adding {result.added} draw calls and {result.textures} texture resources. Animations stay in the source.</span>
            {result.warnings.map(warning => <div key={warning}>{warning}</div>)}
          </> : <span role="alert">{String(prepared)}</span>}
          {error && <div role="alert">{error}</div>}
        </div>
        <div className="studioToolRow">
          <Button size="sm" onClick={close}>Cancel</Button>
          <Button size="sm" variant="primary" disabled={!result || !result.added || !!error || previewTransform !== transform} onClick={() => {
            if (result && session.commitGeometry(result.edit)) close();
          }}>Import</Button>
        </div>
      </div>
    </dialog>
  );
}
