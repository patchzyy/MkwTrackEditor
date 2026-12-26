import { useEffect, useRef, type ReactNode } from 'react';
import { Trash2, X } from 'lucide-react';
import type { DraftKey } from '../../lib/trackRecovery';
import { IconButton } from '../components/Button';

export function ShellDialog({ title, children, onClose }: { title: string; children: ReactNode; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const element = ref.current!;
    element.showModal();
    element.querySelector('input')?.focus();
    return () => element.close();
  }, []);
  return (
    <dialog
      className="shellDialog" role="dialog" aria-label={title} ref={ref}
      onCancel={onClose} onPointerDown={(event) => { if (event.target === event.currentTarget) onClose(); }}
      onKeyDown={(event) => event.stopPropagation()}
    >
      <div className="shellDialogBody">
        <header><strong>{title}</strong><IconButton icon={<X size={15} />} tooltip="Close" onClick={onClose} /></header>
        {children}
      </div>
    </dialog>
  );
}

export function RecoveryDialog({ drafts, onRestore, onDiscard, onClose }: {
  drafts: DraftKey[];
  onRestore: (key: DraftKey) => void;
  onDiscard: (key: DraftKey) => void;
  onClose: () => void;
}) {
  return (
    <ShellDialog title="Recover a track" onClose={onClose}>
      <div className="shellDialogList">
        {drafts.length === 0 && <p>No other autosaves in this browser.</p>}
        {drafts.map(key => (
          <div className="shellDraft" key={key[0]}>
            <button type="button" className="shellResult" onClick={() => onRestore(key)}>
              <span>{key[2]}</span><small>{new Date(key[1]).toLocaleString()}</small>
            </button>
            <IconButton icon={<Trash2 size={14} />} tooltip="Delete this autosave" onClick={() => onDiscard(key)} />
          </div>
        ))}
      </div>
    </ShellDialog>
  );
}
