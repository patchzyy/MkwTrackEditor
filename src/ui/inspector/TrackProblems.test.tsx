import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { TrackIssue } from '../../lib/kmpValidation';
import { buildIssueRows, filterIssueRows, issueCounts } from './issueRows';
import { IssuesList } from './TrackProblems';

const issue = (n: number, level: TrackIssue['level'] = 'warning'): TrackIssue => ({
  level,
  code: `test.issue-${n}`,
  message: `Problem number ${n}`,
  entityId: `GOBJ-${n}`,
});

describe('buildIssueRows', () => {
  it('finds hidden details, entity IDs and repairs together with severity', () => {
    const rows = buildIssueRows([{ ...issue(1, 'error'), message: 'Object 4 references missing route 9.' }, issue(2)], ['Load warning'],
      candidate => candidate.level === 'error' ? { label: 'Disconnect', run: vi.fn() } : null);
    expect(filterIssueRows(rows, 'all', ' ')).toBe(rows);
    expect(filterIssueRows(rows, 'warning', 'gobj-2')).toEqual([rows[1]]);
    expect(filterIssueRows(rows, 'repairable', 'route 9')).toEqual([rows[0]]);
    expect(filterIssueRows(rows, 'error', 'Disconnect')).toEqual([rows[0]]);
    expect(filterIssueRows(rows, 'repairable', 'load')).toEqual([]);
  });

  it('lists errors before warnings and counts load warnings', () => {
    const rows = buildIssueRows([issue(1), issue(2, 'error')], ['Could not read a file']);
    expect(rows.map((row) => row.text)).toEqual(['Problem number 2', 'Problem number 1', 'Could not read a file']);
    expect(issueCounts(rows)).toEqual({ errors: 1, warnings: 2 });
  });

  it('uses the plain sentence and keeps the raw message as detail', () => {
    const [row] = buildIssueRows([{ level: 'error', code: 'x', message: 'Object 4 references missing route 9.' }]);
    expect(row.text).toBe('An object points to a route that does not exist.');
    expect(row.detail).toBe('Object 4 references missing route 9.');
  });

  it('attaches the one-click repair when there is one', () => {
    const run = vi.fn();
    const rows = buildIssueRows([issue(1), issue(2)], [], (candidate) => (candidate.entityId === 'GOBJ-2' ? { label: 'Fix it', run } : null));
    expect(rows[0].fix).toBeNull();
    expect(rows[1].fix?.label).toBe('Fix it');
  });
});

describe('IssuesList', () => {
  it('renders only the visible rows on a large course while retaining the total', () => {
    const markup = renderToStaticMarkup(<IssuesList issues={Array.from({ length: 2500 }, (_, i) => issue(i))} />);
    expect(markup).toContain('2500 warnings');
    expect(markup).toContain('Problem number 0');
    expect(markup).not.toContain('Problem number 2499');
  });

  it('shows every issue with counts and Fix all when something is repairable', () => {
    const issues = [issue(1), issue(2), issue(3), issue(4), issue(5)];
    const markup = renderToStaticMarkup(
      <IssuesList issues={issues} quickFix={() => ({ label: 'Fix', run: vi.fn() })} onFixAll={vi.fn()} onSelectEntity={vi.fn()} />,
    );
    expect(markup).toContain('0 errors');
    expect(markup).toContain('5 warnings');
    expect(markup).toContain('Fix all');
    expect(markup).toContain('Problem number 5');
  });

  it('offers no Fix all when nothing is repairable', () => {
    const markup = renderToStaticMarkup(<IssuesList issues={[issue(1)]} onFixAll={vi.fn()} />);
    expect(markup).not.toContain('Fix all');
  });

  it('says so quietly when there is nothing to fix', () => {
    const markup = renderToStaticMarkup(<IssuesList issues={[]} onFixAll={vi.fn()} />);
    expect(markup).toContain('No problems found.');
  });
});
