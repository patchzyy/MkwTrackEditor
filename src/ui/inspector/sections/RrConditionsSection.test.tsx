import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { KmpEntity } from '../../../lib/kmp';
import { RrFeaturesContext } from '../../rrFeatures';
import { SelectionProvider } from '../selectionContext';
import { RrConditionsSection } from './RrConditionsSection';

const object: KmpEntity = {
  id: 'GOBJ-0', section: 'GOBJ', index: 0, position: { x: 0, y: 0, z: 0 }, rawOffset: 0, recordSize: 0x3c,
  presenceFlags: (6 << 3) | (2 << 6) | 7, extendedPresence: 0x4b19,
};

function point(section: 'ENPT' | 'ITPT', index: number, linkFlags: number): KmpEntity {
  return {
    id: section + '-' + index, section, index, position: object.position, rawOffset: 0, recordSize: 0x14,
    routeGroup: { section: section === 'ENPT' ? 'ENPH' : 'ITPH', index, startIndex: index, pointCount: 1, prevGroups: [], nextGroups: [], linkFlags },
  };
}

function render(enabled: boolean, ...entities: KmpEntity[]) {
  return renderToStaticMarkup(
    <RrFeaturesContext.Provider value={enabled}>
      <SelectionProvider entities={entities}>
        <RrConditionsSection entity={entities[0]} onChangeObjectCondition={() => {}} onChangeRouteCondition={() => {}} />
      </SelectionProvider>
    </RrFeaturesContext.Provider>,
  );
}

describe('Retro Rewind condition inspectors', () => {
  it('hides RR controls when off and leaves ungrouped points alone', () => {
    expect(render(false, object)).toBe('');
    expect(render(false, point('ENPT', 0, 0))).toBe('');
    expect(render(true, { ...point('ITPT', 0, 0), routeGroup: undefined })).toBe('');
  });

  it('explains inverted wraparound and shows mixed progress across objects', () => {
    expect(render(true, object)).toContain('Hidden from lap 3 at 75% to lap 1 at 25% (wraps around).');
    expect(render(true, object, { ...object, id: 'GOBJ-1', extendedPresence: 0x4b1a })).toContain('Selected objects have different conditions.');
    const disabled = render(true, { ...object, presenceFlags: 0x3f });
    expect(disabled).toContain('No condition.');
    expect(disabled).not.toContain('Start lap');
    expect(render(true, { ...object, presenceFlags: 15 })).not.toContain('Start progress');
    expect(render(true, object)).toContain('Start progress');
  });

  it.each(['ENPT', 'ITPT'] as const)('shows inverted %s masks, empty masks and mixed group selections', (section) => {
    const first = point(section, 0, 0x302);
    const second = point(section, 1, 0x200);
    expect(render(true, first)).toContain('Enabled only on laps 1, 8.');
    expect(render(true, second)).toContain('Enabled on all laps.');
    const mixed = render(true, first, second);
    expect(mixed.match(/aria-pressed="mixed"/g)).toHaveLength(2);
    expect(mixed).toContain('Selected groups have different lap rules.');
  });
});
