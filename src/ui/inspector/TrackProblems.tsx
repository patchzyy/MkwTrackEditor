import { CircleAlert, CircleCheck, TriangleAlert, Wrench } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { TrackIssue } from '../../lib/kmpValidation';
import { Button } from '../components/Button';
import { Select } from '../components/Select';
import { Tooltip } from '../components/Tooltip';
import { computeTreeWindow } from '../components/treeModel';
import { buildIssueRows, filterIssueRows, issueCounts, type IssueFilter, type IssueFix } from './issueRows';
import './inspector.css';

export interface IssuesListProps {
  issues: readonly TrackIssue[];
  /** Warnings raised while the archive was loaded. They have no record to jump to. */
  loadWarnings?: readonly string[];
  /** Maps an issue to its one-click repair, when there is one. */
  quickFix?: (issue: TrackIssue) => IssueFix | null;
  /** Applies every available repair in one undo step. */
  onFixAll?: () => void;
  /** Selects (and frames) the record an issue is about. */
  onSelectEntity?: (entityId: string) => void;
}

const ROW_HEIGHT = 28;

export function IssuesList({ issues, loadWarnings, quickFix, onFixAll, onSelectEntity }: IssuesListProps) {
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<IssueFilter>('all');
  const [scroll, setScroll] = useState(0);
  const [height, setHeight] = useState(240);
  const list = useRef<HTMLUListElement>(null);
  const rows = useMemo(() => buildIssueRows(issues, loadWarnings, quickFix), [issues, loadWarnings, quickFix]);
  const { errors, warnings } = useMemo(() => issueCounts(rows), [rows]);
  const filtered = useMemo(() => filterIssueRows(rows, filter, search), [rows, filter, search]);
  const { start, end, offsetY, totalHeight } = computeTreeWindow(filtered.length, scroll, height, ROW_HEIGHT);
  const empty = rows.length === 0;
  useEffect(() => {
    const node = list.current;
    if (!node) return;
    const observer = new ResizeObserver(() => setHeight(node.clientHeight));
    observer.observe(node);
    return () => observer.disconnect();
  }, [empty]);
  useEffect(() => {
    if (list.current) list.current.scrollTop = 0;
    setScroll(0);
  }, [search, filter, empty]);

  if (empty) {
    return (
      <p className="issuesEmpty">
        <CircleCheck size={14} aria-hidden="true" />
        No problems found.
      </p>
    );
  }

  return (
    <div className="issuesList">
      <div className="issuesBar">
        <input type="search" aria-label="Search issues" placeholder="Search issues" value={search} onChange={event => setSearch(event.currentTarget.value)} />
        <Select size="sm" label="Filter issues" value={filter} onChange={value => setFilter(value as IssueFilter)}>
          <option value="all">All issues</option>
          <option value="error">Errors</option>
          <option value="warning">Warnings</option>
          <option value="repairable">Repairable</option>
        </Select>
        <span className="issuesCount" data-tone={errors > 0 ? 'error' : undefined}>
          {errors} {errors === 1 ? 'error' : 'errors'}
        </span>
        <span className="issuesCount" data-tone={warnings > 0 ? 'warning' : undefined}>
          {warnings} {warnings === 1 ? 'warning' : 'warnings'}
        </span>
        {onFixAll && rows === filtered && rows.some((row) => row.fix) && (
          <Button size="sm" variant="ghost" icon={<Wrench size={13} />} tooltip="Fix all" tooltipDescription="Applies every available repair in one step. You can undo it." onClick={onFixAll}>
            Fix all
          </Button>
        )}
      </div>
      <ul className="issuesRows" ref={list} onScroll={event => setScroll(event.currentTarget.scrollTop)}>
        {!filtered.length && <li className="issuesEmpty">No matching issues.</li>}
        {offsetY > 0 && <li aria-hidden="true" style={{ height: offsetY }} />}
        {filtered.slice(start, end).map((row, index) => {
          const Icon = row.level === 'error' ? CircleAlert : TriangleAlert;
          const clickable = row.entityId !== undefined && onSelectEntity !== undefined;
          const text = (
            <>
              <Icon className="issueIcon" size={13} aria-label={row.level === 'error' ? 'Error' : 'Warning'} />
              <span className="issueText">{row.text}</span>
            </>
          );
          return (
            <li className="issueRow" data-level={row.level} key={row.key} aria-posinset={start + index + 1} aria-setsize={filtered.length} style={{ height: ROW_HEIGHT }}>
              <Tooltip label={row.text} description={row.detail} side="top" className="issueMain">
                {clickable ? (
                  <button type="button" className="issueButton" onClick={() => onSelectEntity!(row.entityId!)}>
                    {text}
                  </button>
                ) : (
                  <span className="issueButton">{text}</span>
                )}
              </Tooltip>
              {row.fix && <Button size="sm" variant="ghost" icon={<Wrench size={12} />} tooltip={row.fix.label} aria-label={row.fix.label} onClick={row.fix.run}>Fix</Button>}
            </li>
          );
        })}
        {end < filtered.length && <li aria-hidden="true" style={{ height: totalHeight - end * ROW_HEIGHT }} />}
      </ul>
    </div>
  );
}
