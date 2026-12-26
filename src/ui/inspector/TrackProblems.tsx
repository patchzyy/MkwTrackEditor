import { CircleAlert, CircleCheck, TriangleAlert, Wrench } from 'lucide-react';
import type { TrackIssue } from '../../lib/kmpValidation';
import { Button, IconButton } from '../components/Button';
import { Tooltip } from '../components/Tooltip';
import { buildIssueRows, issueCounts, type IssueFix } from './issueRows';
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

/**
 * The Issues tab: one line per problem, errors first. Clicking a line selects what it is about;
 * the wrench repairs it when a repair exists.
 */
export function IssuesList({ issues, loadWarnings = [], quickFix, onFixAll, onSelectEntity }: IssuesListProps) {
  const rows = buildIssueRows(issues, loadWarnings, quickFix);
  const { errors, warnings } = issueCounts(rows);

  if (rows.length === 0) {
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
        <span className="issuesCount" data-tone={errors > 0 ? 'error' : undefined}>
          {errors} {errors === 1 ? 'error' : 'errors'}
        </span>
        <span className="issuesCount" data-tone={warnings > 0 ? 'warning' : undefined}>
          {warnings} {warnings === 1 ? 'warning' : 'warnings'}
        </span>
        {onFixAll && rows.some((row) => row.fix) && (
          <Button size="sm" variant="ghost" icon={<Wrench size={13} />} tooltip="Fix all" tooltipDescription="Applies every available repair in one step. You can undo it." onClick={onFixAll}>
            Fix all
          </Button>
        )}
      </div>
      <ul className="issuesRows">
        {rows.map((row) => {
          const Icon = row.level === 'error' ? CircleAlert : TriangleAlert;
          const clickable = row.entityId !== undefined && onSelectEntity !== undefined;
          const text = (
            <>
              <Icon className="issueIcon" size={13} aria-label={row.level === 'error' ? 'Error' : 'Warning'} />
              <span className="issueText">{row.text}</span>
            </>
          );
          return (
            <li className="issueRow" data-level={row.level} key={row.key}>
              <Tooltip label={row.text} description={row.detail} side="top" className="issueMain">
                {clickable ? (
                  <button type="button" className="issueButton" onClick={() => onSelectEntity!(row.entityId!)}>
                    {text}
                  </button>
                ) : (
                  <span className="issueButton">{text}</span>
                )}
              </Tooltip>
              {row.fix && <IconButton size="sm" variant="ghost" icon={<Wrench size={12} />} tooltip={row.fix.label} onClick={row.fix.run} />}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
