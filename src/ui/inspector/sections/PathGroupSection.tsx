import { parseGroupLinkText, type PathInfo } from '../../../lib/kmpEdit';
import { PropertyRow } from '../PropertySheet';
import { ValueRow } from '../fields/rows';

/**
 * The raw link lists of the group a path point belongs to, typed directly. The Path category
 * does the same with named buttons and chips, so this lives under Advanced.
 */
export function PathGroupSection({ pathInfo, onChangePathGroupLinks }: { pathInfo: PathInfo | null; onChangePathGroupLinks: (side: 'prev' | 'next', links: number[]) => void }) {
  if (!pathInfo) return null;
  return (
    <>
      <ValueRow label="Group (0-based)">{pathInfo.groupIndex}</ValueRow>
      <PropertyRow label="Comes from (raw)" help="Group numbers counted from 0, separated by commas.">
        <input aria-label="Comes from groups" value={pathInfo.prevGroups.join(', ')} onChange={(event) => onChangePathGroupLinks('prev', parseGroupLinkText(event.currentTarget.value))} />
      </PropertyRow>
      <PropertyRow label="Leads to (raw)" help="Group numbers counted from 0, separated by commas.">
        <input aria-label="Leads to groups" value={pathInfo.nextGroups.join(', ')} onChange={(event) => onChangePathGroupLinks('next', parseGroupLinkText(event.currentTarget.value))} />
      </PropertyRow>
    </>
  );
}
