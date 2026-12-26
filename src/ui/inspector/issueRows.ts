import type { TrackIssue } from '../../lib/kmpValidation';
import { presentValidationIssue } from '../labels';

export interface IssueFix {
  label: string;
  run: () => void;
}

export interface IssueRow {
  key: string;
  level: 'error' | 'warning';
  /** One plain sentence. */
  text: string;
  /** The raw message when it says more than `text`. */
  detail?: string;
  /** The record it is about, to select and frame on click. */
  entityId?: string;
  fix: IssueFix | null;
}

/** Validation issues and load warnings as one list, errors first. */
export function buildIssueRows(
  issues: readonly TrackIssue[],
  loadWarnings: readonly string[] = [],
  quickFix?: (issue: TrackIssue) => IssueFix | null,
): IssueRow[] {
  const rows: IssueRow[] = [
    ...issues.map((issue, index) => {
      const { summary, detail } = presentValidationIssue(issue.message);
      return {
        key: `${issue.code}-${issue.entityId ?? ''}-${index}`,
        level: issue.level,
        text: summary,
        detail: detail && detail !== summary ? detail : undefined,
        entityId: issue.entityId,
        fix: quickFix?.(issue) ?? null,
      };
    }),
    ...loadWarnings.map((warning, index) => ({ key: `load-${index}`, level: 'warning' as const, text: warning, fix: null })),
  ];
  return rows.sort((a, b) => (a.level === b.level ? 0 : a.level === 'error' ? -1 : 1));
}

export function issueCounts(rows: readonly IssueRow[]): { errors: number; warnings: number } {
  const errors = rows.filter((row) => row.level === 'error').length;
  return { errors, warnings: rows.length - errors };
}

export type IssueFilter = 'all' | 'error' | 'warning' | 'repairable';

export function filterIssueRows(rows: readonly IssueRow[], filter: IssueFilter, search: string) {
  const query = search.trim().toLowerCase();
  if (!query && filter === 'all') return rows;
  return rows.filter(row => {
    if (filter === 'repairable' ? !row.fix : filter !== 'all' && row.level !== filter) return false;
    return !query || [row.text, row.detail, row.entityId, row.fix?.label].some(value => value?.toLowerCase().includes(query));
  });
}
