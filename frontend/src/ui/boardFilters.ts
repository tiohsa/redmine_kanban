import type { BoardData, Column, Issue, ToolbarViewModel } from './types';
import { flattenIssueTree, nestedIssueIds } from './boardTree';
import type { Filters } from '../model/view/types';
import { localDateAnchor } from '../model/board/filterScope';
export type { Filters } from '../model/view/types';

export type BoardPresentationProjection = {
  columns: Column[];
  issues: Issue[];
};

export function applyBoardDataFilters(
  displayData: BoardData | null,
  showSubtasks: boolean,
  statusIds: number[],
): BoardData | null {
  if (!displayData) return null;

  let result = displayData;
  if (showSubtasks) {
    const loadedNestedIds = nestedIssueIds(result.issues);
    result = {
      ...result,
      // A child root is removed only when the current parent tree contains it.
      issues: result.issues.filter((issue) => !loadedNestedIds.has(issue.id)),
    };
  } else {
    result = {
      ...result,
      // Keep the displayed Issue collection stable when nested rows are rendered as cards.
      issues: flattenIssueTree(result.issues),
    };
  }
  result = { ...result, columns: buildPrimaryColumns(result, statusIds) };
  return result;
}

export function buildPrimaryColumns(data: BoardData, statusIds: number[]): Column[] {
  const statusFilter = new Set(statusIds);
  return data.columns.filter((column) => statusFilter.size === 0 || statusFilter.has(column.id));
}

export function withContextColumns(
  data: BoardData,
  primaryColumns: Column[],
  rootIssues: Issue[],
  statusIds: number[] = [],
  hiddenStatusIds: ReadonlySet<number> = new Set(),
): Column[] {
  const primaryStatusIds = new Set(primaryColumns.map((column) => column.id));
  const requiredRootStatusIds = new Set(rootIssues.map((issue) => issue.status_id));
  const statusFilter = new Set(statusIds);
  return data.columns.filter((column) => (
    (primaryStatusIds.has(column.id) || (requiredRootStatusIds.has(column.id) && !hiddenStatusIds.has(column.id)))
    && (statusFilter.size === 0 || statusFilter.has(column.id))
  ));
}

export function buildPresentationProjection(
  data: BoardData,
  primaryColumns: Column[],
  rootIssues: Issue[],
  statusIds: number[] = [],
  hiddenStatusIds: ReadonlySet<number> = new Set(),
): BoardPresentationProjection {
  // Select roots from every status the user can actually see, then close the
  // rendered columns over those roots.
  const candidateColumnIds = new Set(data.columns
    .filter((column) => !hiddenStatusIds.has(column.id) && (statusIds.length === 0 || statusIds.includes(column.id)))
    .map((column) => column.id));
  const presentationRoots = projectPresentationRoots(rootIssues, candidateColumnIds);
  const columns = withContextColumns(data, primaryColumns, presentationRoots, statusIds, hiddenStatusIds);
  const renderedColumnIds = new Set(
    columns.filter((column) => !hiddenStatusIds.has(column.id)).map((column) => column.id),
  );

  return {
    columns,
    issues: projectPresentationRoots(rootIssues, renderedColumnIds),
  };
}

export function projectPresentationRoots(rootIssues: Issue[], renderedColumnIds: ReadonlySet<number>): Issue[] {
  const roots: Issue[] = [];
  const seenRootIds = new Set<number>();

  const visit = (issue: Issue) => {
    if (renderedColumnIds.has(issue.status_id)) {
      if (!seenRootIds.has(issue.id)) {
        seenRootIds.add(issue.id);
        roots.push(issue);
      }
      return;
    }

    for (const child of issue.subtasks ?? []) {
      visit(child as Issue);
    }
  };

  for (const issue of rootIssues) visit(issue);
  return roots;
}

export function resolvePreferredTrackerId(
  data: Pick<ToolbarViewModel, 'lists'>,
  selectedTrackerIds: number[],
  targetProjectId: number | undefined,
): number | undefined {
  if (!targetProjectId || selectedTrackerIds.length !== 1) return undefined;
  const tracker = data.lists.trackers.find((candidate) => candidate.id === selectedTrackerIds[0]);
  if (!tracker || !Array.isArray(tracker.available_project_ids)) return undefined;
  return tracker.available_project_ids.includes(targetProjectId) ? tracker.id : undefined;
}

export function defaultCreateStatusId(columns: Column[], preferredStatusId?: number): number | undefined {
  if (preferredStatusId !== undefined && columns.some((column) => column.id === preferredStatusId)) {
    return preferredStatusId;
  }
  return columns.find((column) => !column.is_closed)?.id ?? columns[0]?.id;
}

export function resolveCreateStatusId(
  data: Pick<ToolbarViewModel, 'lists'>,
  candidateColumns: Column[],
  selectedTrackerIds: number[],
  targetProjectId: number | undefined,
): number | undefined {
  const preferredTrackerId = resolvePreferredTrackerId(data, selectedTrackerIds, targetProjectId);
  const preferredStatusId = preferredTrackerId === undefined
    ? undefined
    : data.lists.trackers.find((tracker) => tracker.id === preferredTrackerId)?.default_status_id ?? undefined;
  return defaultCreateStatusId(candidateColumns, preferredStatusId);
}

export type BuildVisibleIssuesOptions = {
  showAllSubtasksOnParentAssignee?: boolean;
};

export function buildVisibleIssues(
  filteredData: BoardData | null,
  filters: Filters,
  hiddenStatusIds: Set<number>,
  pendingDeleteIssue: Issue | null,
  options: BuildVisibleIssuesOptions = {},
): Issue[] {
  const showAllSubtasksOnParentAssignee = options.showAllSubtasksOnParentAssignee ?? false;
  let visible = filterIssues(filteredData?.issues ?? [], filteredData, filters, showAllSubtasksOnParentAssignee)
    .filter((issue) => !hiddenStatusIds.has(issue.status_id) || hasVisibleDescendant(issue, hiddenStatusIds));

  if (pendingDeleteIssue) {
    visible = visible.filter((issue) => issue.id !== pendingDeleteIssue.id);
  }

  return visible;
}

function hasVisibleDescendant(issue: Issue, hiddenStatusIds: ReadonlySet<number>): boolean {
  return (issue.subtasks ?? []).some((child) => (
    !hiddenStatusIds.has(child.status_id) || hasVisibleDescendant(child as Issue, hiddenStatusIds)
  ));
}

function startOfWeek(date: Date): Date {
  const d = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  const day = (d.getDay() + 6) % 7;
  d.setDate(d.getDate() - day);
  d.setHours(0, 0, 0, 0);
  return d;
}

function endOfWeek(date: Date): Date {
  const s = startOfWeek(date);
  const e = new Date(s);
  e.setDate(e.getDate() + 7);
  e.setMilliseconds(e.getMilliseconds() - 1);
  return e;
}

function resolveSubtaskFilters(
  filters: Filters,
  matchesSelf: boolean,
  showAllSubtasksOnParentAssignee: boolean,
): Filters {
  return showAllSubtasksOnParentAssignee && matchesSelf && filters.assigneeIds.length > 0
    ? { ...filters, assigneeIds: [] }
    : filters;
}

function filterIssues(
  issues: Issue[],
  data: BoardData | null,
  filters: Filters,
  showAllSubtasksOnParentAssignee: boolean,
): Issue[] {
  const q = filters.q.trim().toLowerCase();
  const anchor = data?.meta.filter_scope?.date_anchor ?? localDateAnchor();
  const now0 = parseISODate(anchor) ?? parseISODate(localDateAnchor())!;
  const start = startOfWeek(now0);
  const end = endOfWeek(now0);

  return issues.flatMap((issue) => {
    const matchesSelf = matchesIssue(issue, data, filters, q, now0, start, end);
    const subtaskFilters = resolveSubtaskFilters(filters, matchesSelf, showAllSubtasksOnParentAssignee);
    const filteredSubtasks = filterSubtasks(issue.subtasks, subtaskFilters, showAllSubtasksOnParentAssignee, q, now0, start, end);
    if (!matchesSelf && filteredSubtasks.length === 0) return [];
    return [{ ...issue, subtasks: filteredSubtasks }];
  });
}

function filterSubtasks(
  subtasks: Issue['subtasks'],
  filters: Filters,
  showAllSubtasksOnParentAssignee: boolean,
  q: string,
  now0: Date,
  start: Date,
  end: Date,
): NonNullable<Issue['subtasks']> {
  return (subtasks ?? []).flatMap((subtask) => {
    const child = subtask as unknown as Issue;
    const matchesSelf = matchesIssue(child, null, filters, q, now0, start, end);
    const childSubtaskFilters = resolveSubtaskFilters(filters, matchesSelf, showAllSubtasksOnParentAssignee);
    const nested = filterSubtasks(child.subtasks, childSubtaskFilters, showAllSubtasksOnParentAssignee, q, now0, start, end);
    if (!matchesSelf && nested.length === 0) return [];
    return [{ ...subtask, subtasks: nested }];
  });
}

function matchesIssue(issue: Issue, _data: BoardData | null, filters: Filters, q: string, now0: Date, start: Date, end: Date): boolean {
    if (q && !issue.subject.toLowerCase().includes(q)) return false;

    if (filters.statusIds.length > 0 && !filters.statusIds.includes(issue.status_id)) return false;

    if (filters.projectIds.length > 0) {
      const projectId = issue.project?.id ?? _data?.meta.project_id;
      if (projectId === undefined || !filters.projectIds.includes(projectId)) return false;
    }

    if (filters.assigneeIds.length > 0) {
      const matchesAssignee = filters.assigneeIds.some((assigneeId) => {
        if (assigneeId === 'unassigned') return issue.assigned_to_id === null;
        return String(issue.assigned_to_id) === assigneeId;
      });
      if (!matchesAssignee) {
        return false;
      }
    }

    if (filters.trackerIds.length > 0 && (issue.tracker_id === null || !filters.trackerIds.includes(issue.tracker_id))) return false;

    if (filters.priorityFilterEnabled) {
      if (filters.priority.length === 0) return false;
      const matchesPriority = filters.priority.some((priorityId) => {
        if (priorityId === 'no_priority') return issue.priority_id === null;
        return String(issue.priority_id) === priorityId;
      });
      if (!matchesPriority) return false;
    }

    return matchesDueDate(issue.due_date, filters, now0, start, end);
}

function matchesDueDate(dueDate: Issue['due_date'], filters: Filters, now0: Date, start: Date, end: Date): boolean {
  if (filters.due === 'all') return true;
  if (!dueDate) return filters.due === 'none';
  if (filters.due === 'none') return false;

  const due = parseISODate(dueDate);
  if (!due) return false;

  if (filters.due === 'overdue') return due < now0;
  if (filters.due === 'thisweek') return due >= start && due <= end;

  let days: number;
  switch (filters.due) {
    case '1day': days = 1; break;
    case '3days': days = 3; break;
    case '7days': days = 7; break;
    case 'custom': days = filters.dueDays ?? 7; break;
    default: return true;
  }

  const limit = new Date(now0);
  limit.setDate(now0.getDate() + days);
  return due >= now0 && due < limit;
}

function parseISODate(dateString: string): Date | null {
  const parts = dateString.split('-');
  if (parts.length !== 3) return null;
  const [y, m, d] = parts.map((x) => Number(x));
  if (!y || !m || !d) return null;
  return new Date(y, m - 1, d);
}
