import type { BoardData, Issue } from '../types';
import { flattenSubtasks } from '../subtasksTree';
import type { CardDisplayMode } from '../useKanbanPreferences';
import type { getMetrics } from './metrics';
import type { BoardState } from './state';
import { cellKey } from './state';

export type CardHeightCache = Map<string, number>;

// The caller supplies the existing two-line subject measurement without exposing Canvas.
export type SubjectLineMeasurer = (text: string, maxWidth: number, fontSize: number) => number;

export function computeLayout(
  state: BoardState,
  data: BoardData,
  canCreate: boolean,
  metrics: ReturnType<typeof getMetrics>,
  containerWidth: number = 0,
  fitMode: 'none' | 'width' = 'none',
  measureSubjectLines?: SubjectLineMeasurer,
  fontSize?: number,
  cardHeightCache?: CardHeightCache,
  cardDisplayMode: CardDisplayMode = 'standard',
) {
  const columnCount = state.columnOrder.length;
  const gridStartX = data.meta.lane_type === 'none' ? 0 : metrics.laneHeaderWidth;

  let columnWidth = metrics.columnWidth;
  if (containerWidth > 0 && columnCount > 0) {
    const availableWidth = containerWidth - gridStartX;
    const totalGapWidth = Math.max(0, columnCount - 1) * metrics.columnGap;
    const calculatedWidth = Math.floor((availableWidth - totalGapWidth) / columnCount);
    if (fitMode === 'width') {
      // Use the larger of calculated width or minimum width (200px)
      columnWidth = Math.max(200, calculatedWidth);
    } else {
      columnWidth = Math.max(metrics.columnWidth, calculatedWidth);
    }
  }

  const gridWidth =
    columnCount * columnWidth + Math.max(0, columnCount - 1) * metrics.columnGap;
  const headerHeight = metrics.headerHeight;
  const lanes = data.meta.lane_type === 'none' ? ['none'] : state.laneOrder;

  // Create adjusted metrics for lane height calculation
  const adjustedMetrics = { ...metrics, columnWidth };

  let currentY = headerHeight;
  const laneLayouts = lanes.map((laneId) => {
    const laneHeight = computeLaneHeight(state, data, laneId, canCreate, adjustedMetrics, measureSubjectLines, fontSize, cardHeightCache, cardDisplayMode);
    const y = currentY;
    currentY += laneHeight;
    return { laneId, y, height: laneHeight };
  });

  const lastLane = laneLayouts[laneLayouts.length - 1];
  const boardHeight =
    (lastLane ? lastLane.y + lastLane.height : headerHeight) + metrics.boardPaddingBottom;

  return {
    gridStartX,
    gridWidth,
    headerHeight,
    laneLayouts,
    boardWidth: gridStartX + gridWidth,
    boardHeight,
    columnWidth,
  };
}

export function measureCardHeight(
  issue: Issue,
  metrics: ReturnType<typeof getMetrics>,
  measureSubjectLines?: SubjectLineMeasurer,
  fontSize?: number,
  cardWidth?: number,
  currentProjectId?: number,
  cardDisplayMode: CardDisplayMode = 'standard',
): number {
  if (cardDisplayMode === 'single_line') return measureSingleLineCardHeight(fontSize);

  let h = metrics.cardBaseHeight;
  const metaFontSize = Math.max(10, (fontSize ?? 13) - 2);
  if (issue.project && issue.project.id !== currentProjectId) {
    h += metaFontSize + 7;
  }

  if (measureSubjectLines && fontSize && cardWidth) {
    const stripWidth = 5;
    const contentW = cardWidth - metrics.cellPadding * 2 - stripWidth - 16;
    // Action icons are drawn as hover overlays, so they do not reserve layout space.
    const subjectW = contentW;
    const lineCount = measureSubjectLines(issue.subject, subjectW, fontSize);
    if (lineCount > 1) {
      h += (fontSize + 3) * (lineCount - 1);
    }
  }

  const subtaskRows = flattenSubtasks(issue.subtasks);
  if (subtaskRows.length > 0) {
    h += 20; // Padding before subtasks (increased from 8)
    h += subtaskRows.length * metrics.subtaskHeight;
  }
  return h;
}

export function measureSingleLineCardHeight(fontSize?: number): number {
  return Math.max(34, (fontSize ?? 13) + 14);
}

const TIMETABLE_SUBTASK_TOGGLE_HEIGHT = 22;
const TIMETABLE_UNRECORDED_ROW_HEIGHT = 20;

export type TimetableCardHeightOptions = {
  measureSubjectLines?: SubjectLineMeasurer;
  fontSize?: number;
  cardWidth?: number;
  currentProjectId?: number;
  cardDisplayMode?: CardDisplayMode;
  subtasksExpanded?: boolean;
  hasUnrecordedBadge?: boolean;
};

export function measureTimetableCardHeight(
  issue: Issue,
  metrics: ReturnType<typeof getMetrics>,
  options: TimetableCardHeightOptions = {},
): number {
  const {
    measureSubjectLines,
    fontSize,
    cardWidth,
    currentProjectId,
    cardDisplayMode = 'standard',
    subtasksExpanded = false,
    hasUnrecordedBadge = false,
  } = options;

  if (cardDisplayMode === 'single_line') {
    return measureSingleLineCardHeight(fontSize);
  }

  const hasSubtasks = flattenSubtasks(issue.subtasks).length > 0;
  const measurableIssue = !subtasksExpanded && hasSubtasks
    ? { ...issue, subtasks: [] }
    : issue;

  let height = measureCardHeight(
    measurableIssue,
    metrics,
    measureSubjectLines,
    fontSize,
    cardWidth,
    currentProjectId,
    'standard',
  );
  if (hasSubtasks) height += TIMETABLE_SUBTASK_TOGGLE_HEIGHT;
  if (hasUnrecordedBadge) height += TIMETABLE_UNRECORDED_ROW_HEIGHT;
  return height;
}

export function makeSubtaskSignature(issue: Issue) {
  const subtaskRows = flattenSubtasks(issue.subtasks);
  const lastSubtaskId = subtaskRows[subtaskRows.length - 1]?.subtask.id ?? 0;
  const closedCount = subtaskRows.filter(({ subtask }) => subtask.is_closed).length;
  return `${subtaskRows.length}:${lastSubtaskId}:${closedCount}`;
}

export function makeCardHeightCacheKey(
  issue: Issue,
  fontSize: number | undefined,
  columnWidth: number | undefined,
  currentProjectId?: number,
  cardDisplayMode: CardDisplayMode = 'standard',
) {
  return [issue.id, issue.subject, makeSubtaskSignature(issue), fontSize ?? 'default', columnWidth ?? 'default', currentProjectId ?? 'default', cardDisplayMode].join('|');
}

export function measureCardHeightCached(
  issue: Issue,
  metrics: ReturnType<typeof getMetrics>,
  cache: CardHeightCache | undefined,
  measureSubjectLines?: SubjectLineMeasurer,
  fontSize?: number,
  cardWidth?: number,
  currentProjectId?: number,
  cardDisplayMode: CardDisplayMode = 'standard',
) {
  if (!cache) return measureCardHeight(issue, metrics, measureSubjectLines, fontSize, cardWidth, currentProjectId, cardDisplayMode);

  const key = makeCardHeightCacheKey(issue, fontSize, cardWidth, currentProjectId, cardDisplayMode);
  const cached = cache.get(key);
  if (cached !== undefined) return cached;

  const height = measureCardHeight(issue, metrics, measureSubjectLines, fontSize, cardWidth, currentProjectId, cardDisplayMode);
  cache.set(key, height);
  return height;
}

export function computeLaneHeight(
  state: BoardState,
  data: BoardData,
  laneId: string | number,
  canCreate: boolean,
  metrics: ReturnType<typeof getMetrics>,
  measureSubjectLines?: SubjectLineMeasurer,
  fontSize?: number,
  cardHeightCache?: CardHeightCache,
  cardDisplayMode: CardDisplayMode = 'standard',
) {
  let maxCellHeight = 0;

  for (const statusId of state.columnOrder) {
    const key = cellKey(statusId, laneId);
    const cardIds = state.cardsByCell.get(key) ?? [];

    let height = metrics.cellPadding * 2;
    if (cardIds.length > 0) {
      for (const cardId of cardIds) {
        const issue = state.cardsById.get(cardId);
        if (issue) {
          height += measureCardHeightCached(issue, metrics, cardHeightCache, measureSubjectLines, fontSize, metrics.columnWidth, data.meta.project_id, cardDisplayMode);
        }
      }
      height += (cardIds.length - 1) * metrics.cardGap;
    }

    maxCellHeight = Math.max(maxCellHeight, height);
  }

  if (data.meta.lane_type === 'none') return maxCellHeight;
  return Math.max(maxCellHeight, metrics.laneTitleHeight);
}
