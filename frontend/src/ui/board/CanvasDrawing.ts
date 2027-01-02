import type { BoardData, Column, Issue, Lane } from '../../model/board/types';
import type { CardDisplayMode, KanbanColorTheme } from '../useKanbanPreferences';
import type { Rect } from './canvasGeometry';
import { rectIntersects, roundedRect } from './canvasGeometry';
import { assessDrop, canDeleteIssue, canEditIssue, getDropHintVisual } from './canvasInteraction';
import { buildSubtaskKey, parseCellKey } from './keys';
import { getMetrics } from './metrics';
import { cellKey, type BoardState } from './state';
import { flattenSubtasks } from '../../model/board/subtasksTree';
import { truncateText, truncateTextLines } from './canvasText';
import { normalizeTrackerId, resolveClosedState, resolveTrackerName, type TrackerCatalog } from '../../model/issue/issue';
import { layoutCardMetadata } from './canvasMetadata';
import {
  computeLayout,
  measureCardHeight,
  measureCardHeightCached as measureLayoutCardHeightCached,
  type CardHeightCache,
  type SubjectLineMeasurer,
} from './BoardLayout';
import type { RectMap } from './HitTestIndex';
import type { DragState } from './CanvasPointerController';

const subtaskIndentPx = 14;
const maxSubtaskIndentLevel = 6;

export type BadgeColors = {
  bg: string;
  fg: string;
};

export type CanvasTheme = {
  bgMain: string;
  surface: string;
  border: string;
  borderStrong: string;
  textPrimary: string;
  textSecondary: string;
  primary: string;
  danger: string;
  warn: string;
  warnBg: string;
  dangerBg: string;
  shadow: string;
  noteColors: string[];
  columnBgs: string[];
  badgeBg: string;
  badgeText: string;
  badgeLowBg: string;
  badgeLowColor: string;
  badgeHighBg: string;
  badgeHighColor: string;
  badgeUrgentBg: string;
  badgeUrgentColor: string;
  badgeImmediateBg: string;
  badgeImmediateColor: string;
  badgeOverdueBg: string;
  badgeOverdueColor: string;
  badgeWarnBg: string;
  badgeWarnColor: string;
  priorityPalette: BadgeColors[];
  actionOverlayBg: string;
  headerBg: string;
};

export function createSubjectLineMeasurer(ctx: CanvasRenderingContext2D | null): SubjectLineMeasurer | undefined {
  if (!ctx) return undefined;
  return (text, maxWidth, fontSize) => {
    ctx.font = `400 ${fontSize}px 'DM Sans Variable', 'Noto Sans JP Variable', sans-serif`;
    return truncateTextLines(ctx, text, maxWidth, 2).length;
  };
}

// Keep the Canvas adapter for drawing and existing callers; cache logic lives in BoardLayout.
export function measureCardHeightCached(
  issue: Issue,
  metrics: ReturnType<typeof getMetrics>,
  cache: CardHeightCache | undefined,
  ctx?: CanvasRenderingContext2D | null,
  fontSize?: number,
  cardWidth?: number,
  currentProjectId?: number,
  cardDisplayMode: CardDisplayMode = 'standard',
) {
  return measureLayoutCardHeightCached(issue, metrics, cache, createSubjectLineMeasurer(ctx ?? null), fontSize, cardWidth, currentProjectId, cardDisplayMode);
}

export function drawHeaders(
  ctx: CanvasRenderingContext2D,
  layout: ReturnType<typeof computeLayout>,
  columns: Column[],
  theme: CanvasTheme,
  meta: BoardData['meta'],
  metrics: ReturnType<typeof getMetrics>,
  hiddenStatusIds?: Set<number>,
  rectMap?: RectMap,
  offsetY: number = 0
) {
  ctx.save();
  ctx.fillStyle = theme.headerBg;
  ctx.fillRect(0, 0, layout.gridStartX + layout.gridWidth, layout.headerHeight);

  ctx.strokeStyle = theme.border;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(0, layout.headerHeight - 0.5);
  ctx.lineTo(layout.gridStartX + layout.gridWidth, layout.headerHeight - 0.5);
  ctx.stroke();

  if (layout.gridStartX > 0) {
    ctx.beginPath();
    ctx.moveTo(layout.gridStartX, 0);
    ctx.lineTo(layout.gridStartX, layout.headerHeight);
    ctx.stroke();
  }

  ctx.font = "500 14px 'DM Sans Variable', 'Noto Sans JP Variable', sans-serif";
  ctx.textBaseline = 'middle';

  columns.forEach((column, index) => {
    const x = layout.gridStartX + index * layout.columnWidth;

    ctx.font = "500 13px 'DM Sans Variable', 'Noto Sans JP Variable', sans-serif";
    const count = column.count ?? 0;
    const badgeText = count > 0 ? String(count) : '';
    ctx.font = "500 11px 'DM Sans Variable', 'Noto Sans JP Variable', sans-serif";
    const badgeWidth = badgeText ? ctx.measureText(badgeText).width + 10 : 0;
    const visIconWidth = 24;

    ctx.font = "500 13px 'DM Sans Variable', 'Noto Sans JP Variable', sans-serif";
    const maxNameWidth = layout.columnWidth - 12 - (badgeWidth ? badgeWidth + 24 : 12) - visIconWidth;
    const displayName = truncateText(ctx, column.name, maxNameWidth);

    ctx.fillStyle = theme.textPrimary;
    ctx.fillText(displayName, x + 12, layout.headerHeight / 2);
    const nameWidth = ctx.measureText(displayName).width;

    if (badgeText) {
      const badgeHeight = 18;
      const badgeX = x + layout.columnWidth - badgeWidth - 12;
      const badgeY = (layout.headerHeight - badgeHeight) / 2;

      ctx.fillStyle = theme.badgeBg;
      ctx.strokeStyle = 'transparent';

      roundedRect(ctx, badgeX, badgeY, badgeWidth, badgeHeight, 4);
      ctx.fill();

      ctx.font = "500 11px 'DM Sans Variable', 'Noto Sans JP Variable', sans-serif";
      ctx.fillStyle = theme.textSecondary;
      ctx.textAlign = 'center';
      ctx.fillText(badgeText, badgeX + badgeWidth / 2, badgeY + badgeHeight / 2);
      ctx.textAlign = 'left';
    }



    // Visibility Toggle
    const isHidden = hiddenStatusIds?.has(column.id);
    const visX = x + 12 + nameWidth + 8;
    const visY = (layout.headerHeight - 16) / 2;
    const badgeSize = 24;
    const bgX = visX - 4;
    const bgY = (layout.headerHeight - badgeSize) / 2;

    // Background is now integrated into header background to blend in
    // No explicit background rectangle or border anymore

    // Add offsetY to the rect coordinates because the header is sticky but pointer events are in global coordinates
    const visRect = { x: bgX, y: bgY + offsetY, width: badgeSize, height: badgeSize };
    if (rectMap) rectMap.visibilityButtons.set(column.id, visRect);

    drawIcon(ctx, isHidden ? 'visibility_off' : 'visibility', visX, visY + 3, 16, theme.textSecondary);

    ctx.strokeStyle = theme.border;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(x + layout.columnWidth, 0);
    ctx.lineTo(x + layout.columnWidth, layout.headerHeight);
    ctx.stroke();
  });
  ctx.restore();
}

export function drawLaneLabels(
  ctx: CanvasRenderingContext2D,
  layout: ReturnType<typeof computeLayout>,
  lanes: Lane[],
  theme: CanvasTheme,
  canCreate: boolean,
  defaultStatusId: number | undefined,
  rectMap: RectMap | undefined,
  labels: Record<string, string>,
  metrics: ReturnType<typeof getMetrics>
) {
  ctx.save();
  ctx.font = "500 13px 'DM Sans Variable', 'Noto Sans JP Variable', sans-serif";
  ctx.textBaseline = 'middle';
  lanes.forEach((lane, index) => {
    const laneLayout = layout.laneLayouts[index];
    if (!laneLayout) return;
    const headerRect = { x: 0, y: laneLayout.y, width: metrics.laneHeaderWidth, height: laneLayout.height };
    if (rectMap) rectMap.laneHeaders.set(lane.id, headerRect);

    ctx.fillStyle = theme.surface;
    ctx.fillRect(headerRect.x, headerRect.y, headerRect.width, headerRect.height);
    ctx.fillStyle = theme.textPrimary;
    ctx.font = "500 12px 'DM Sans Variable', 'Noto Sans JP Variable', sans-serif"; // Slightly smaller font for narrower width
    ctx.fillText(lane.name, 8, laneLayout.y + metrics.laneTitleHeight / 2);

    ctx.strokeStyle = theme.border;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(metrics.laneHeaderWidth + 0.5, laneLayout.y);
    ctx.lineTo(metrics.laneHeaderWidth + 0.5, laneLayout.y + laneLayout.height);
    ctx.stroke();

    ctx.strokeStyle = theme.borderStrong;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(0, laneLayout.y + laneLayout.height);
    ctx.lineTo(metrics.laneHeaderWidth, laneLayout.y + laneLayout.height);
    ctx.stroke();
    ctx.lineWidth = 1;

    if (canCreate && defaultStatusId !== undefined) {
      const buttonWidth = 20;
      const buttonHeight = 20;
      const buttonX = metrics.laneHeaderWidth - buttonWidth - 6;
      const buttonY = laneLayout.y + (metrics.laneTitleHeight - buttonHeight) / 2;
      const addRect = { x: buttonX, y: buttonY, width: buttonWidth, height: buttonHeight };
      const key = cellKey(defaultStatusId, lane.id);
      if (rectMap) rectMap.addButtons.set(key, addRect);

      drawIconBox(ctx, addRect, theme.textSecondary, '+', theme.surface);
    }
  });
  ctx.restore();
}

export function drawCells(
  ctx: CanvasRenderingContext2D,
  layout: ReturnType<typeof computeLayout>,
  state: BoardState,
  data: BoardData,
  trackerCatalog: TrackerCatalog,
  viewRect: Rect,
  theme: CanvasTheme,
  canCreate: boolean,
  canMove: boolean,
  rectMap: RectMap,
  drag: DragState | null,
  labels: Record<string, string>,
  hover: { kind: 'card_subject' | 'subtask_subject'; id: string } | null,
  hoveredCardIssueId: number | null,
  hoveredSubtaskKey: string | null,
  metrics: ReturnType<typeof getMetrics>,
  fontSize: number,
  cardDisplayMode: CardDisplayMode,
  cardHeightCache: CardHeightCache,
  busyIssueIds?: Set<number>,
  timerSession?: { sessionId?: string; issueId: number | string; state: 'running' | 'expired' | 'stopped_pending_record' } | null,
) {
  const columns = state.columnOrder;

  ctx.save();
  ctx.font = "500 12px 'DM Sans Variable', 'Noto Sans JP Variable', sans-serif";
  ctx.textBaseline = 'top';

  layout.laneLayouts.forEach((laneLayout) => {
    if (!rectIntersects({ x: 0, y: laneLayout.y, width: layout.gridStartX + layout.gridWidth, height: laneLayout.height }, viewRect)) {
      return;
    }

    columns.forEach((statusId, colIndex) => {
      const colX = layout.gridStartX + colIndex * (layout.columnWidth + metrics.columnGap);
      const cellRect = {
        x: colX,
        y: laneLayout.y,
        width: layout.columnWidth,
        height: laneLayout.height,
      };

      if (!rectIntersects(cellRect, viewRect)) return;

      const key = cellKey(statusId, laneLayout.laneId);
      rectMap.cells.set(key, cellRect);

      const colBg = theme.columnBgs[colIndex % theme.columnBgs.length];
      const targetAssessment = drag?.phase === 'dragging'
        ? drag.targetCellKey === key
          ? drag.targetAssessment
          : assessDrop(drag.origin.statusId, drag.origin.laneId, statusId, laneLayout.laneId, drag.allowedStatusIds, data.meta.lane_type)
        : null;
      const hintVisual = targetAssessment ? getDropHintVisual(targetAssessment) : null;
      const isTarget = drag?.phase === 'dragging'
        && drag.targetCellKey === key
        && targetAssessment?.action === 'dispatch';
      ctx.fillStyle = hintVisual?.tone === 'advisory'
        ? theme.warnBg
        : hintVisual?.tone === 'allowed'
          ? theme.badgeLowBg
          : hintVisual?.tone === 'neutral'
            ? theme.badgeBg
            : isTarget
              ? theme.badgeLowBg
              : colBg;
      ctx.fillRect(cellRect.x, cellRect.y, cellRect.width, cellRect.height);
      if (hintVisual?.glyph) {
        ctx.save();
        ctx.fillStyle = hintVisual.tone === 'advisory'
          ? theme.warn
          : hintVisual.tone === 'allowed'
            ? theme.badgeLowColor
            : theme.textSecondary;
        ctx.font = '700 14px "DM Sans Variable", "Noto Sans JP Variable", sans-serif';
        ctx.textBaseline = 'top';
        ctx.fillText(hintVisual.glyph, cellRect.x + cellRect.width - 18, cellRect.y + 6);
        ctx.restore();
      }
      if (isTarget) {
        ctx.strokeStyle = hintVisual?.tone === 'advisory' ? theme.warn : theme.primary;
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.moveTo(cellRect.x + 2, cellRect.y + 2);
        ctx.lineTo(cellRect.x + cellRect.width - 2, cellRect.y + 2);
        ctx.lineTo(cellRect.x + cellRect.width - 2, cellRect.y + cellRect.height - 2);
        ctx.lineTo(cellRect.x + 2, cellRect.y + cellRect.height - 2);
        ctx.closePath();
        ctx.stroke();
      }

      ctx.strokeStyle = theme.borderStrong;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(cellRect.x, cellRect.y + cellRect.height);
      ctx.lineTo(cellRect.x + cellRect.width, cellRect.y + cellRect.height);
      ctx.stroke();

      ctx.strokeStyle = theme.border;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(cellRect.x + cellRect.width, cellRect.y);
      ctx.lineTo(cellRect.x + cellRect.width, cellRect.y + cellRect.height);
      ctx.stroke();

      const cardIds = state.cardsByCell.get(key) ?? [];
      let currentY = cellRect.y + metrics.cellPadding;

      for (let index = 0; index < cardIds.length; index += 1) {
        const cardId = cardIds[index];
    if ((drag?.phase === 'dragging' || drag?.phase === 'pending-drop') && drag.issueId === cardId) {
          // The dragged card is rendered by drawDragOverlay.
          // Skipping the original card prevents a temporary snap-back impression.
          continue;
        }
        const issue = state.cardsById.get(cardId);
        if (!issue) continue;

          const cardH = measureCardHeightCached(issue, metrics, cardHeightCache, ctx, fontSize, layout.columnWidth, data.meta.project_id, cardDisplayMode);
          const cardRect = {
            x: cellRect.x + metrics.cellPadding,
            y: currentY,
            width: cellRect.width - metrics.cellPadding * 2,
            height: cardH,
          };

          currentY += cardH + metrics.cardGap;

          if (!rectIntersects(cardRect, viewRect)) {
            continue;
          }

          const isUpdating = busyIssueIds?.has(issue.id) ?? false;
          rectMap.cards.set(issue.id, cardRect);
        drawCard(ctx, cardRect, issue, data, trackerCatalog, theme, canMove, labels, metrics, fontSize, rectMap, hover, isUpdating, hoveredCardIssueId, hoveredSubtaskKey, timerSession, cardDisplayMode);
      }
    });
  });

  ctx.restore();
}

export function drawKanbanCard(
  ctx: CanvasRenderingContext2D,
  rect: Rect,
  issue: Issue,
  data: BoardData,
  trackerCatalog: TrackerCatalog,
  theme: CanvasTheme,
  canMove: boolean,
  labels: Record<string, string>,
  metrics: ReturnType<typeof getMetrics>,
  fontSize: number,
  rectMap?: RectMap,
  hover?: { kind: 'card_subject' | 'subtask_subject'; id: string } | null,
  isUpdating?: boolean,
  hoveredCardIssueId?: number | null,
  hoveredSubtaskKey?: string | null,
  timerSession?: { sessionId?: string; issueId: number | string; state: 'running' | 'expired' | 'stopped_pending_record' } | null,
  cardDisplayMode: CardDisplayMode = 'standard',
): void {
  if (rect.width <= 0 || rect.height <= 0) return;
  drawCard(
    ctx,
    rect,
    issue,
    data,
    trackerCatalog,
    theme,
    canMove,
    labels,
    metrics,
    fontSize,
    rectMap,
    hover,
    isUpdating,
    hoveredCardIssueId,
    hoveredSubtaskKey,
    timerSession,
    cardDisplayMode,
  );
}

function drawCard(
	ctx: CanvasRenderingContext2D,
	rect: Rect,
	issue: Issue,
	data: BoardData,
	trackerCatalog: TrackerCatalog,
	theme: CanvasTheme,
	canMove: boolean,
	labels: Record<string, string>,
	metrics: ReturnType<typeof getMetrics>,
	fontSize: number,
	rectMap?: RectMap,
	hover?: { kind: 'card_subject' | 'subtask_subject'; id: string } | null,
	isUpdating?: boolean,
	hoveredCardIssueId?: number | null,
	hoveredSubtaskKey?: string | null,
	timerSession?: { sessionId?: string; issueId: number | string; state: 'running' | 'expired' | 'stopped_pending_record' } | null,
	cardDisplayMode: CardDisplayMode = 'standard',
) {
	if (cardDisplayMode === 'single_line') {
		drawSingleLineCard(ctx, rect, issue, data, theme, fontSize, rectMap, hover, hoveredCardIssueId, timerSession);
		return;
	}
	drawStandardCard(ctx, rect, issue, data, trackerCatalog, theme, canMove, labels, metrics, fontSize, rectMap, hover, isUpdating, hoveredCardIssueId, hoveredSubtaskKey, timerSession);
}

function drawSingleLineCard(
	ctx: CanvasRenderingContext2D,
	rect: Rect,
	issue: Issue,
	data: BoardData,
	theme: CanvasTheme,
	fontSize: number,
	rectMap?: RectMap,
	hover?: { kind: 'card_subject' | 'subtask_subject'; id: string } | null,
	hoveredCardIssueId?: number | null,
	timerSession?: { sessionId?: string; issueId: number | string; state: 'running' | 'expired' | 'stopped_pending_record' } | null,
) {
	const isClosed = resolveClosedState(issue, data.columns);
	const agingEnabled = !(data.meta.aging_exclude_closed && isClosed);
	const agingDays = issue.aging_days ?? 0;
	const agingClass = agingEnabled
		? agingDays >= data.meta.aging_danger_days ? 'danger' : agingDays >= data.meta.aging_warn_days ? 'warn' : 'none'
		: 'none';

	ctx.save();
	const x = rect.x;
	const y = rect.y;
	const w = rect.width;
	const h = rect.height;
	const radius = 6;
	ctx.shadowColor = theme.shadow;
	ctx.shadowBlur = 6;
	ctx.shadowOffsetY = 3;
	ctx.fillStyle = theme.surface;
	roundedRect(ctx, x, y, w, h, 8);
	ctx.fill();
	ctx.shadowColor = 'transparent';

	const stripWidth = 5;
	ctx.fillStyle = getCardColor(issue.tracker_id, theme);
	ctx.beginPath();
	ctx.moveTo(x + radius, y);
	ctx.lineTo(x + stripWidth, y);
	ctx.lineTo(x + stripWidth, y + h);
	ctx.lineTo(x + radius, y + h);
	ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
	ctx.lineTo(x, y + radius);
	ctx.quadraticCurveTo(x, y, x + radius, y);
	ctx.fill();

	ctx.strokeStyle = theme.border;
	ctx.lineWidth = 1;
	roundedRect(ctx, x, y, w, h, 8);
	ctx.stroke();

	const contentX = x + stripWidth + 8;
	const contentRight = x + w - 8;
	const actionIconSize = 24;
	const isActionIconsVisible = hoveredCardIssueId === issue.id;
	const canEditCard = canEditIssue(issue);
	const canDeleteCard = canDeleteIssue(issue);
	const canLogTime = issue.can_log_time === true;
	const isActiveTimer = String(timerSession?.issueId) === String(issue.id) && canLogTime;
	const actionButtonCount = Number(canLogTime) + Number(canEditCard) + Number(canDeleteCard);
	const visibleActionCount = isActionIconsVisible ? actionButtonCount : Number(isActiveTimer);
	const actionStart = contentRight - visibleActionCount * actionIconSize;
	const subjectRight = actionStart - (visibleActionCount > 0 ? 6 : 0);

	ctx.font = `500 ${fontSize}px 'DM Sans Variable', 'Noto Sans JP Variable', sans-serif`;
	ctx.textBaseline = 'middle';
	const metadataY = y + h / 2;

	const subjectX = contentX;
	const subjectMaxWidth = Math.max(0, subjectRight - subjectX);
	ctx.font = `500 ${fontSize}px 'DM Sans Variable', 'Noto Sans JP Variable', sans-serif`;
	const subjectText = truncateText(ctx, issue.subject, subjectMaxWidth);
	const subjectWidth = ctx.measureText(subjectText).width;
	const subjectColor = isClosed ? theme.textSecondary : theme.textPrimary;
	ctx.fillStyle = subjectColor;
	ctx.fillText(subjectText, subjectX, metadataY);
	if (isClosed) {
		ctx.beginPath();
		ctx.strokeStyle = subjectColor;
		ctx.lineWidth = 1;
		ctx.moveTo(subjectX, metadataY);
		ctx.lineTo(subjectX + subjectWidth, metadataY);
		ctx.stroke();
	}
	if (hover?.kind === 'card_subject' && hover.id === String(issue.id)) {
		const underlineY = metadataY + fontSize * 0.5 + 1;
		ctx.beginPath();
		ctx.strokeStyle = subjectColor;
		ctx.lineWidth = 1;
		ctx.moveTo(subjectX, underlineY);
		ctx.lineTo(subjectX + subjectWidth, underlineY);
		ctx.stroke();
	}
	if (rectMap) {
		rectMap.cardSubjects.set(issue.id, { x: subjectX, y, width: Math.max(subjectWidth, 1), height: h });
	}

	if (agingClass !== 'none') {
		ctx.strokeStyle = agingClass === 'danger' ? theme.danger : theme.warn;
		ctx.lineWidth = 2;
		ctx.beginPath();
		ctx.moveTo(x + 1, y + 1);
		ctx.lineTo(x + w - 1, y + 1);
		ctx.lineTo(x + w - 1, y + h - 1);
		ctx.lineTo(x + 1, y + h - 1);
		ctx.closePath();
		ctx.stroke();
	}

	if (rectMap && (isActionIconsVisible || isActiveTimer) && actionButtonCount > 0) {
		const overlayRect = { x: actionStart - 3, y: y + (h - actionIconSize) / 2 - 2, width: actionButtonCount * actionIconSize + 6, height: actionIconSize + 4 };
		if (isActionIconsVisible) {
			ctx.fillStyle = theme.actionOverlayBg;
			roundedRect(ctx, overlayRect.x, overlayRect.y, overlayRect.width, overlayRect.height, 6);
			ctx.fill();
		}
		let buttonRightX = contentRight;
		ctx.font = '20px "Material Symbols Outlined"';
		ctx.textBaseline = 'middle';
		if (isActionIconsVisible && canDeleteCard) {
			const button = { x: buttonRightX - actionIconSize, y: y + (h - actionIconSize) / 2, width: actionIconSize, height: actionIconSize };
			rectMap.deleteButtons.set(issue.id, button);
			drawIcon(ctx, 'delete', button.x, button.y + 2, 20, theme.danger);
			buttonRightX -= actionIconSize;
		}
		if (isActionIconsVisible && canEditCard) {
			const button = { x: buttonRightX - actionIconSize, y: y + (h - actionIconSize) / 2, width: actionIconSize, height: actionIconSize };
			rectMap.editButtons.set(issue.id, button);
			drawIcon(ctx, 'edit', button.x, button.y + 2, 20, theme.textSecondary);
			buttonRightX -= actionIconSize;
		}
		if (isActiveTimer || (isActionIconsVisible && canLogTime)) {
			const button = { x: buttonRightX - actionIconSize, y: y + (h - actionIconSize) / 2, width: actionIconSize, height: actionIconSize };
			rectMap.workTimerButtons.set(issue.id, button);
			drawWorkTimerAction(ctx, button, issue.id, timerSession, theme);
		}
	}

	ctx.restore();
}

function drawStandardCard(
  ctx: CanvasRenderingContext2D,
  rect: Rect,
  issue: Issue,
  data: BoardData,
  trackerCatalog: TrackerCatalog,
  theme: CanvasTheme,
  canMove: boolean,
  labels: Record<string, string>,
  metrics: ReturnType<typeof getMetrics>,
  fontSize: number,
  rectMap?: RectMap,
  hover?: { kind: 'card_subject' | 'subtask_subject'; id: string } | null,
  isUpdating?: boolean,
  hoveredCardIssueId?: number | null,
  hoveredSubtaskKey?: string | null,
  timerSession?: { sessionId?: string; issueId: number | string; state: 'running' | 'expired' | 'stopped_pending_record' } | null,
) {
  const isClosed = resolveClosedState(issue, data.columns);
  const agingEnabled = !(data.meta.aging_exclude_closed && isClosed);
  const agingDays = issue.aging_days ?? 0;
  const agingClass = agingEnabled
    ? agingDays >= data.meta.aging_danger_days
      ? 'danger'
      : agingDays >= data.meta.aging_warn_days
        ? 'warn'
        : 'none'
    : 'none';

  ctx.save();
  const radius = 6;
  const x = rect.x;
  const y = rect.y;
  const w = rect.width;
  const h = rect.height;

  // 1. Draw Card Shadow
  ctx.shadowColor = theme.shadow;
  ctx.shadowBlur = 6;
  ctx.shadowOffsetY = 4;

  // 2. Draw Card Body
  ctx.fillStyle = theme.surface;
  roundedRect(ctx, x, y, w, h, 8); // 8px radius
  ctx.fill();

  ctx.shadowColor = 'transparent';

  // 3. Left Strip
  const stripWidth = 5;
  const trackerColor = getCardColor(issue.tracker_id, theme);
  ctx.fillStyle = trackerColor;
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + stripWidth, y);
  ctx.lineTo(x + stripWidth, y + h);
  ctx.lineTo(x + radius, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.fill();

  // Card Border
  ctx.strokeStyle = theme.border;
  ctx.lineWidth = 1;
  roundedRect(ctx, x, y, w, h, 8);
  ctx.stroke();

  const contentX = x + stripWidth + 8;
  const contentW = w - stripWidth - 16;
  const isActionIconsVisible = hoveredCardIssueId === issue.id;

  // 4. Subject
  const subjectColor = isClosed ? theme.textSecondary : theme.textPrimary;
  ctx.fillStyle = subjectColor;
  ctx.font = `500 ${fontSize}px 'DM Sans Variable', 'Noto Sans JP Variable', sans-serif`;
  ctx.textBaseline = 'top';

  const subjectY = y + 8;
  const subject = issue.subject;
  const idText = `#${issue.id}`;
  const subjectMaxWidth = Math.max(40, contentW);
  const subjectLines = truncateTextLines(ctx, subject, subjectMaxWidth, 2);

  // Register subject area for hit testing
  const subjectTotalHeight = subjectLines.length * (fontSize + 3);
  const subjectRect = { x: contentX, y: subjectY, width: subjectMaxWidth, height: subjectTotalHeight };
  if (rectMap) {
    rectMap.cardSubjects.set(issue.id, subjectRect);
  }

  // Draw subject with underline if hovered
  const isSubjectHovered = hover?.kind === 'card_subject' && hover.id === String(issue.id);

  subjectLines.forEach((line, index) => {
    const lineWidth = ctx.measureText(line).width;
    const currentY = subjectY + index * (fontSize + 3);
    ctx.fillText(line, contentX, currentY);
    if (isClosed) {
      ctx.beginPath();
      ctx.strokeStyle = subjectColor;
      ctx.lineWidth = 1;
      ctx.moveTo(contentX, currentY + fontSize * 0.58);
      ctx.lineTo(contentX + lineWidth, currentY + fontSize * 0.58);
      ctx.stroke();
    }
    if (isSubjectHovered) {
      ctx.beginPath();
      ctx.strokeStyle = subjectColor;
      ctx.lineWidth = 1;
      ctx.moveTo(contentX, currentY + fontSize + 1);
      ctx.lineTo(contentX + lineWidth, currentY + fontSize + 1);
      ctx.stroke();
    }
  });

  const metaFontSize = Math.max(10, fontSize - 2);

  // 5. Metadata Row 1: ID | Tracker | Assignee
  // Adjust rowY based on subject lines
  const row1Y = subjectY + subjectTotalHeight + 6;
  ctx.font = `400 ${metaFontSize}px 'DM Sans Variable', 'Noto Sans JP Variable', sans-serif`;
  ctx.fillStyle = theme.textSecondary;

  const trackerName = resolveTrackerName(trackerCatalog, issue.tracker_id);
  const metadata = layoutCardMetadata(ctx, {
    contentX,
    rightX: x + w - 12,
    idText,
    trackerName,
    assigneeName: issue.assigned_to_name,
  });
  ctx.fillText(metadata.id.text, metadata.id.x, row1Y);
  if (metadata.tracker) ctx.fillText(metadata.tracker.text, metadata.tracker.x, row1Y);
  if (metadata.assignee && metadata.assigneeIconX !== undefined) {
    drawIcon(ctx, 'person', metadata.assigneeIconX, row1Y, 14, theme.textSecondary);
    ctx.fillText(metadata.assignee.text, metadata.assignee.x, row1Y);
  }

  let currentX = contentX;

  const hasExternalProject = !!issue.project && issue.project.id !== data.meta.project_id;
  const row2Y = row1Y + metaFontSize + 7;
  let metadataY = row2Y;

  if (hasExternalProject && issue.project) {
    currentX = contentX;
    drawIcon(ctx, 'folder', currentX, row2Y, 14, theme.textSecondary);
    currentX += 16;
    const projectMaxWidth = Math.max(0, x + w - 12 - currentX);
    const projectName = truncateText(ctx, issue.project.name, projectMaxWidth);
    ctx.fillText(projectName, currentX, row2Y);
    metadataY = row2Y + metaFontSize + 7;
  }

  // 6. Metadata Row 2/3: Due Date | Priority | Aging
  const dueDateRowY = metadataY;
  currentX = contentX;
  const limitX = issue.done_ratio !== undefined ? x + w - 32 : x + w - 12;
  const dateBadgeIcon = 'calendar_today';
  const canRenderEmptyDate = issue.due_date == null && canEditIssue(issue);
  const emptyDateBadgeWidth = canRenderEmptyDate
    ? measureBadgeWidth(ctx, '', metaFontSize, dateBadgeIcon)
    : 0;

  if (issue.priority_id) {
    let bg = theme.badgeBg;
    let fg = theme.badgeText;

    // Priority Colors - use index-based palette for distinct colors
    const priorities = data.lists.priorities ?? [];
    const priorityIndex = priorities.findIndex(p => p.id === issue.priority_id);
    const colorEntry = theme.priorityPalette[priorityIndex >= 0 ? priorityIndex % theme.priorityPalette.length : 1] ?? theme.priorityPalette[1]!;
    bg = colorEntry.bg;
    fg = colorEntry.fg;

    if (issue.priority_id) { // Always draw if priority_id exists (even normal) to allow editing
      const priorityText = canRenderEmptyDate
        ? fitBadgeText(ctx, issue.priority_name || '', metaFontSize, limitX - currentX - emptyDateBadgeWidth - 8)
        : issue.priority_name || '';

      if (priorityText !== null) {
        const width = drawBadge(ctx, priorityText, currentX, dueDateRowY - 1, bg, fg, metaFontSize);

        if (rectMap) {
          rectMap.priorityBadges.set(issue.id, {
            x: currentX,
            y: dueDateRowY - 1,
            width: width,
            height: measureBadgeHeight(metaFontSize),
          });
        }

        currentX += width + 8;
      }
    }
  }

  if (issue.due_date) {
    const dueState = calculateDueDateState(issue.due_date);
    let bg = theme.badgeBg;
    let fg = theme.badgeText;

    if (dueState === 'overdue') {
      bg = theme.badgeOverdueBg;
      fg = theme.badgeOverdueColor;
    } else if (dueState === 'near') {
      bg = theme.badgeHighBg; // Reusing high/warn color
      fg = theme.badgeHighColor;
    }

    let text = issue.due_date;
    if (dueState === 'overdue') {
      text = '!' + text;
    }

    let badgeText = text;
    let predictedWidth = measureBadgeWidth(ctx, badgeText, metaFontSize, dateBadgeIcon);

    if (currentX + predictedWidth > limitX) {
      // Try MM-DD format
      const parts = issue.due_date.split('-');
      if (parts.length === 3) {
        let shortDate = `${parts[1]}-${parts[2]}`;
        if (dueState === 'overdue') {
          shortDate = '!' + shortDate;
        }
        const shortWidth = measureBadgeWidth(ctx, shortDate, metaFontSize, dateBadgeIcon);
        if (currentX + shortWidth <= limitX) {
          badgeText = shortDate;
          predictedWidth = shortWidth;
        } else {
          // Icon only
          const iconOnlyText = dueState === 'overdue' ? '!' : '';
          badgeText = iconOnlyText;
          predictedWidth = measureBadgeWidth(ctx, iconOnlyText, metaFontSize, dateBadgeIcon);
        }
      }
    }

    if (dueState !== 'normal') {
      const width = drawBadge(ctx, badgeText, currentX, dueDateRowY - 1, bg, fg, metaFontSize, dateBadgeIcon);

      if (rectMap) {
        rectMap.dateBadges.set(issue.id, {
          x: currentX,
          y: dueDateRowY - 1,
          width: width,
          height: measureBadgeHeight(metaFontSize),
        });
      }

      currentX += width + 8;
    } else {
      // Normal state: White badge with border
      const width = drawBadge(ctx, badgeText, currentX, dueDateRowY - 1, theme.surface, theme.textSecondary, metaFontSize, dateBadgeIcon, theme.surface);

      if (rectMap) {
        rectMap.dateBadges.set(issue.id, {
          x: currentX,
          y: dueDateRowY - 1,
          width: width,
          height: measureBadgeHeight(metaFontSize),
        });
      }

      currentX += width + 8;
    }
  }

  if (canRenderEmptyDate) {
    const width = drawBadge(ctx, '', currentX, dueDateRowY - 1, theme.surface, theme.textSecondary, metaFontSize, dateBadgeIcon, theme.border);
    rectMap?.dateBadges.set(issue.id, {
      x: currentX,
      y: dueDateRowY - 1,
      width,
      height: measureBadgeHeight(metaFontSize),
    });
    currentX += width + 8;
  }

  if (agingEnabled && agingDays > 0) {
    const ageColor = agingClass === 'danger' ? theme.danger : agingClass === 'warn' ? theme.warn : theme.textSecondary;
    ctx.save();
    ctx.font = `400 ${metaFontSize}px 'DM Sans Variable', 'Noto Sans JP Variable', sans-serif`;
    const ageText = `${agingDays}d`;
    const ageTextWidth = ctx.measureText(ageText).width;
    ctx.restore();

    const requiredAgeWidth = 16 + ageTextWidth;
    if (currentX + requiredAgeWidth <= limitX) {
      drawIcon(ctx, 'history', currentX, dueDateRowY + 4, 14, ageColor);
      currentX += 16;
      ctx.fillStyle = ageColor;
      ctx.fillText(ageText, currentX, dueDateRowY + 4);
    }
  }

  // 7. Progress Donut (New)
  if (issue.done_ratio !== undefined) {
    const donutX = x + w - 24;
    const donutY = y + h - 24; // Bottom right corner if not obstructed by subtasks.
    // Actually, if we have subtasks, h is taller.
    // If we want it in metadata line, we can put it there.
    // Let's put it at row 1 right side?
    // User requested "Information display", usually with metadata.
    // Let's place it to the right of Row 1.

    // Let's calculate free space.
    // Row 1 starts at Y+30.
    const donutSize = 14;
    const donutRadius = donutSize / 2;
    // Let's put it after Assignee or at the end of Row 1.
    // Or maybe near the top right?

    // Let's try to put it next to assignee.
    // But we are drawing sequentially.
    // Let's draw it at the end of Row 1, right aligned?
    // Row 1 contains ID + Assignee.
    // There is usually space.

    // Better: Right aligned on Row 2 (Metadata).
    const donutRightX = x + w - 16; // Aligned with the center of the edit button above
    const badgeHeight = metaFontSize + (Math.max(2, Math.round(metaFontSize * 0.2)) * 2) + 4;
    const donutCenterY = dueDateRowY - 1 + badgeHeight / 2;
    drawProgressDonut(ctx, donutRightX, donutCenterY, donutRadius, issue.done_ratio, theme);

    if (rectMap && issue.permissions?.can_edit && issue.permissions?.can_edit_done_ratio) {
      const hitRadius = 10;
      rectMap.progressDonuts.set(issue.id, {
        x: donutRightX - hitRadius,
        y: donutCenterY - hitRadius,
        width: hitRadius * 2,
        height: hitRadius * 2,
      });
    }
  }

  // 8. Subtasks (New)
  const flattenedSubtasks = flattenSubtasks(issue.subtasks);
  if (flattenedSubtasks.length > 0) {
    const subtaskFontSize = Math.max(10, fontSize - 1);
    // Align the divider to the actual metadata rows so larger fonts / wrapped subjects
    // do not cause the separator to overlap assignee or priority text.
    const subtaskAreaY = dueDateRowY + metaFontSize + 12;
    const subtaskStartY = subtaskAreaY + 16;

    // Register subtask area for hit exclusion (from separator line to bottom of card)
    if (rectMap) {
      const subtaskAreaRect = {
        x: x,
        y: subtaskAreaY,
        width: w,
        height: h - (subtaskAreaY - y),
      };
      rectMap.subtaskAreas.set(issue.id, subtaskAreaRect);
    }

    // Draw separator line
    ctx.beginPath();
    ctx.strokeStyle = theme.border;
    ctx.lineWidth = 1;
    ctx.moveTo(x + 5, subtaskAreaY);
    ctx.lineTo(x + w, subtaskAreaY);
    ctx.stroke();

    flattenedSubtasks.forEach(({ subtask, depth }, idx) => {
      const sy = subtaskStartY + idx * metrics.subtaskHeight;
      const indentLevel = Math.min(depth, maxSubtaskIndentLevel);
      const indentX = indentLevel * subtaskIndentPx;
      const sx = contentX + indentX;
      const subtaskKey = buildSubtaskKey(issue.id, subtask.id);
      const subtaskRowRect = { x: x + 4, y: sy - 2, width: w - 8, height: metrics.subtaskHeight };
      if (rectMap) {
        rectMap.subtaskRows.set(subtaskKey, subtaskRowRect);
      }

      // Checkbox
      const checkSize = Math.max(12, fontSize);
      const checkRect = { x: sx, y: sy, width: checkSize, height: checkSize };

      // Store hit rect
      if (rectMap) {
        rectMap.subtaskChecks.set(subtaskKey, checkRect);
      }

      ctx.save();
      const isStClosed = subtask.is_closed;
      if (isStClosed) {
        ctx.fillStyle = theme.primary;
        roundedRect(ctx, sx, sy, checkSize, checkSize, 3);
        ctx.fill();

        // Tick mark
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 2;
        ctx.beginPath();
        const offset = checkSize / 4;
        ctx.moveTo(sx + offset, sy + checkSize / 2);
        ctx.lineTo(sx + checkSize / 2, sy + checkSize - offset);
        ctx.lineTo(sx + checkSize - offset, sy + offset);
        ctx.stroke();
      } else {
        ctx.strokeStyle = theme.borderStrong;
        ctx.lineWidth = 1.5;
        roundedRect(ctx, sx, sy, checkSize, checkSize, 3);
        ctx.stroke();
      }
      ctx.restore();

      // Text
      ctx.fillStyle = isStClosed ? theme.textSecondary : theme.textPrimary;
      ctx.font = `${isStClosed ? '400' : '500'} ${subtaskFontSize}px 'DM Sans Variable', 'Noto Sans JP Variable', sans-serif`;
      const actionIconSize = 20;
      const hasSubtaskProgress = subtask.done_ratio !== undefined;
      const progressReservedWidth = hasSubtaskProgress ? actionIconSize + 2 : 0;
      const subjectMaxWidth = Math.max(24, contentW - indentX - checkSize - 8 - progressReservedWidth);
      const subjectText = truncateText(ctx, subtask.subject, subjectMaxWidth);
      const textMetrics = ctx.measureText(subjectText);

      const subjectRect = {
        x: sx + checkSize + 8,
        y: sy,
        width: textMetrics.width,
        height: checkSize
      };

      if (rectMap) {
        rectMap.subtaskSubjects.set(subtaskKey, subjectRect);
      }

      if (depth > 0) {
        const guideX = Math.max(contentX + 3, sx - 7);
        ctx.save();
        ctx.strokeStyle = theme.borderStrong;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(guideX, sy - 1);
        ctx.lineTo(guideX, sy + checkSize / 2);
        ctx.lineTo(sx - 2, sy + checkSize / 2);
        ctx.stroke();
        ctx.restore();
      }

      // Draw subtask subject with underline if hovered
      const isSubtaskHovered = hover?.kind === 'subtask_subject' && hover.id === subtaskKey;
      const subtaskTextX = sx + checkSize + 8;
      ctx.fillText(subjectText, subtaskTextX, sy);
      if (isStClosed) {
        ctx.beginPath();
        ctx.strokeStyle = ctx.fillStyle;
        ctx.lineWidth = 1;
        ctx.moveTo(subtaskTextX, sy + subtaskFontSize * 0.58);
        ctx.lineTo(subtaskTextX + textMetrics.width, sy + subtaskFontSize * 0.58);
        ctx.stroke();
      }
      if (isSubtaskHovered) {
        ctx.beginPath();
        ctx.strokeStyle = ctx.fillStyle;
        ctx.lineWidth = 1;
        ctx.moveTo(subtaskTextX, sy + subtaskFontSize + 1);
        ctx.lineTo(subtaskTextX + textMetrics.width, sy + subtaskFontSize + 1);
        ctx.stroke();
      }

      if (hasSubtaskProgress) {
        const subtaskProgressRect = {
          x: x + w - 6 - actionIconSize,
          y: sy - 2,
          width: actionIconSize,
          height: actionIconSize,
        };
        drawProgressDonut(
          ctx,
          subtaskProgressRect.x + subtaskProgressRect.width / 2,
          subtaskProgressRect.y + subtaskProgressRect.height / 2,
          7,
          subtask.done_ratio ?? 0,
          theme,
        );
        if (rectMap && subtask.permissions?.can_edit && subtask.permissions?.can_edit_done_ratio) {
          rectMap.subtaskProgressButtons.set(subtaskKey, subtaskProgressRect);
        }
      }

      const isSubtaskActionVisible = hoveredSubtaskKey === subtaskKey;
      const isActiveSubtaskTimer = String(timerSession?.issueId) === String(subtask.id);
      const canLogSubtaskTime = subtask.can_log_time === true;
      if ((isSubtaskActionVisible || (isActiveSubtaskTimer && canLogSubtaskTime)) && rectMap) {
        const canEditSubtask = isSubtaskActionVisible && !!subtask.permissions?.can_edit;
        const canDeleteSubtask = isSubtaskActionVisible && !!subtask.permissions?.can_delete;
        const actionCount = Number(canLogSubtaskTime) + Number(canEditSubtask) + Number(canDeleteSubtask);
        if (actionCount === 0) return;
        const hiddenActionSlots = !isSubtaskActionVisible
          ? Number(!!subtask.permissions?.can_edit) + Number(!!subtask.permissions?.can_delete)
          : 0;
        const progressSlotWidth = hasSubtaskProgress ? actionIconSize : 0;
        let subtaskButtonRightX = x + w - 6 - progressSlotWidth - hiddenActionSlots * actionIconSize;
        const overlayPadX = 3;
        const overlayPadY = 2;
        const overlayRect = {
          x: subtaskButtonRightX - actionCount * actionIconSize - overlayPadX,
          y: sy - 2 - overlayPadY,
          width: actionCount * actionIconSize + overlayPadX * 2,
          height: actionIconSize + overlayPadY * 2,
        };

        ctx.save();
        ctx.fillStyle = theme.actionOverlayBg;
        roundedRect(ctx, overlayRect.x, overlayRect.y, overlayRect.width, overlayRect.height, 6);
        ctx.fill();
        ctx.font = '18px "Material Symbols Outlined"';
        ctx.textBaseline = 'middle';

        if (canDeleteSubtask) {
          const subtaskDeleteRect = {
            x: subtaskButtonRightX - actionIconSize,
            y: sy - 2,
            width: actionIconSize,
            height: actionIconSize,
          };
          rectMap.subtaskDeleteButtons.set(subtaskKey, subtaskDeleteRect);
          ctx.fillStyle = theme.danger;
          ctx.fillText('delete', subtaskDeleteRect.x, subtaskDeleteRect.y + subtaskDeleteRect.height / 2);
          subtaskButtonRightX -= actionIconSize;
        }

        if (canEditSubtask) {
          const subtaskEditRect = {
            x: subtaskButtonRightX - actionIconSize,
            y: sy - 2,
            width: actionIconSize,
            height: actionIconSize,
          };
          rectMap.subtaskEditButtons.set(subtaskKey, subtaskEditRect);
          ctx.fillStyle = theme.textSecondary;
          ctx.fillText('edit', subtaskEditRect.x, subtaskEditRect.y + subtaskEditRect.height / 2);
          subtaskButtonRightX -= actionIconSize;
        }

        if (canLogSubtaskTime) {
          const timerRect = { x: subtaskButtonRightX - actionIconSize, y: sy - 2, width: actionIconSize, height: actionIconSize };
          rectMap.subtaskWorkTimerButtons.set(subtaskKey, timerRect);
          drawWorkTimerAction(ctx, timerRect, subtask.id, timerSession, theme);
        }

        ctx.restore();
      }
    });
  }

  // 9. Delete Button & Edit Button
  ctx.save();
  ctx.font = '20px "Material Symbols Outlined"';
  ctx.textBaseline = 'middle';

  if (rectMap) {
    const actionIconSize = 24;
    let buttonRightX = x + w - 4;
    const canEditCard = canEditIssue(issue);
    const canDeleteCard = canDeleteIssue(issue);
    const canLogTime = issue.can_log_time === true;
    const actionButtonCount = Number(canLogTime) + Number(canEditCard) + Number(canDeleteCard);

    if (isActionIconsVisible && actionButtonCount > 0) {
      const overlayPadX = 3;
      const overlayPadY = 2;
      const overlayWidth = actionButtonCount * actionIconSize + overlayPadX * 2;
      const overlayHeight = actionIconSize + overlayPadY * 2;
      const overlayRect = {
        x: x + w - 4 - actionButtonCount * actionIconSize - overlayPadX,
        y: y + 4 - overlayPadY,
        width: overlayWidth,
        height: overlayHeight,
      };

      ctx.save();
      ctx.fillStyle = theme.actionOverlayBg;
      roundedRect(ctx, overlayRect.x, overlayRect.y, overlayRect.width, overlayRect.height, 7);
      ctx.fill();
      ctx.restore();
    }

    // Delete Button
    if (isActionIconsVisible && canDeleteCard) {
      const deleteRect = {
        x: buttonRightX - actionIconSize,
        y: y + 4,
        width: actionIconSize,
        height: actionIconSize,
      };
      rectMap.deleteButtons.set(issue.id, deleteRect);
      ctx.fillStyle = theme.danger;
      ctx.fillText('delete', deleteRect.x, deleteRect.y + deleteRect.height / 2);
      buttonRightX -= actionIconSize;
    }

    if (isActionIconsVisible && canEditCard) {
      const editRect = {
        x: buttonRightX - actionIconSize,
        y: y + 4,
        width: actionIconSize,
        height: actionIconSize,
      };
      rectMap.editButtons.set(issue.id, editRect);
      ctx.fillStyle = theme.textSecondary;
      ctx.fillText('edit', editRect.x, editRect.y + editRect.height / 2);
      buttonRightX -= actionIconSize;
    }

    const isActiveTimer = String(timerSession?.issueId) === String(issue.id);
    if ((isActionIconsVisible || isActiveTimer) && canLogTime) {
      const hiddenActionSlots = isActiveTimer && !isActionIconsVisible
        ? Number(canEditCard) + Number(canDeleteCard)
        : 0;
      const timerRightX = buttonRightX - hiddenActionSlots * actionIconSize;
      const timerRect = { x: timerRightX - actionIconSize, y: y + 4, width: actionIconSize, height: actionIconSize };
      rectMap.workTimerButtons.set(issue.id, timerRect);
      drawWorkTimerAction(ctx, timerRect, issue.id, timerSession, theme);
    }
  }
  ctx.restore();

  ctx.restore();

  // No visual indicator for isUpdating to avoid "flash" effect after drop.
  // The logic to block interaction while updating is still active in hit testing.
}

function drawWorkTimerAction(
  ctx: CanvasRenderingContext2D,
  rect: Rect,
  issueId: number,
  session: { issueId: number | string; state: 'running' | 'expired' | 'stopped_pending_record' } | null | undefined,
  theme: CanvasTheme,
) {
  const active = String(session?.issueId) === String(issueId);
  ctx.fillStyle = active && session?.state === 'expired' ? theme.danger : theme.primary;
  const icon = active
    ? session?.state === 'stopped_pending_record' ? 'pending_actions' : session?.state === 'expired' ? 'timer_off' : 'timer'
    : 'play_arrow';
  ctx.fillText(icon, rect.x, rect.y + rect.height / 2);
}

function drawProgressDonut(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  radius: number,
  percent: number,
  theme: CanvasTheme
) {
  ctx.save();
  // Background circle
  ctx.beginPath();
  ctx.arc(cx, cy, radius, 0, Math.PI * 2);
  ctx.lineWidth = 3;
  ctx.strokeStyle = theme.border;
  ctx.stroke();

  // Progress arc
  const startAngle = -Math.PI / 2;
  const endAngle = startAngle + (Math.PI * 2 * percent) / 100;

  ctx.beginPath();
  ctx.arc(cx, cy, radius, startAngle, endAngle);
  ctx.strokeStyle = percent === 100 ? '#22c55e' : theme.primary; // Green if done, else primary
  ctx.stroke();

  // Text inside? Too small. Donut is enough indication.
  ctx.restore();
}

function drawIcon(ctx: CanvasRenderingContext2D, icon: string, x: number, y: number, size: number, color: string) {
  ctx.save();
  ctx.font = `${size}px "Material Symbols Outlined"`;
  ctx.fillStyle = color;
  ctx.textBaseline = 'top';
  ctx.fillText(icon, x, y - 2);
  ctx.restore();
}

function drawIconBox(ctx: CanvasRenderingContext2D, rect: Rect, color: string, label: string, bgColor?: string) {
  ctx.save();
  ctx.fillStyle = bgColor ?? '#ffffff';
  ctx.strokeStyle = color;
  roundedRect(ctx, rect.x, rect.y, rect.width, rect.height, 4);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = color;
  ctx.font = "700 10px 'DM Sans Variable', 'Noto Sans JP Variable', sans-serif";
  ctx.textBaseline = 'middle';
  const textWidth = ctx.measureText(label).width;
  ctx.fillText(label, rect.x + (rect.width - textWidth) / 2, rect.y + rect.height / 2 + 0.5);
  ctx.restore();
}

export function drawDragOverlay(
  ctx: CanvasRenderingContext2D,
  state: BoardState,
  data: BoardData,
  trackerCatalog: TrackerCatalog,
  theme: CanvasTheme,
  drag: DragState | null,
  labels: Record<string, string>,
  metrics: ReturnType<typeof getMetrics>,
  fontSize: number,
  layout: ReturnType<typeof computeLayout>,
  cardDisplayMode: CardDisplayMode,
) {
  if (!drag || (drag.phase !== 'dragging' && drag.phase !== 'pending-drop')) return;
  const issue = state.cardsById.get(drag.issueId);
  if (!issue) return;
  const pendingTarget = drag.phase === 'pending-drop' && drag.dropTargetCellKey
    ? parseCellKey(drag.dropTargetCellKey, data)
    : null;
  const targetColumnIndex = pendingTarget ? state.columnOrder.indexOf(pendingTarget[0]) : -1;
  const targetLane = pendingTarget ? layout.laneLayouts.find((lane) => lane.laneId === pendingTarget[1]) : undefined;
  const offsetX = 20;
  const offsetY = 20;
  const rect = {
    x: targetColumnIndex >= 0 && targetLane
      ? layout.gridStartX + targetColumnIndex * (layout.columnWidth + metrics.columnGap) + metrics.cellPadding
      : drag.current.x - offsetX,
    y: targetLane ? targetLane.y + metrics.cellPadding : drag.current.y - offsetY,
    width: layout.columnWidth - metrics.cellPadding * 2,
    height: measureCardHeight(issue, metrics, createSubjectLineMeasurer(ctx), fontSize, layout.columnWidth, data.meta.project_id, cardDisplayMode),
  };
  ctx.save();
  ctx.globalAlpha = drag.phase === 'pending-drop' ? 0.65 : 0.9;
  drawCard(ctx, rect, issue, data, trackerCatalog, theme, true, labels, metrics, fontSize, undefined, undefined, false, undefined, undefined, undefined, cardDisplayMode);
  ctx.restore();
}

export function getCardColor(trackerId: number | null | undefined, theme: CanvasTheme): string {
  const normalizedTrackerId = normalizeTrackerId(trackerId);
  if (normalizedTrackerId === null) return theme.borderStrong;
  const index = normalizedTrackerId % theme.noteColors.length;
  return theme.noteColors[index];
}

export const LIGHT_PRIORITY_PALETTE: BadgeColors[] = [
  { bg: '#dcfce7', fg: '#15803d' }, // Green (Low)
  { bg: '#f1f5f9', fg: '#64748b' }, // Slate (Normal)
  { bg: '#fef9c3', fg: '#a16207' }, // Yellow (High)
  { bg: '#ffedd5', fg: '#c2410c' }, // Orange (Urgent)
  { bg: '#fee2e2', fg: '#b91c1c' }, // Red (Immediate)
  { bg: '#dbeafe', fg: '#1d4ed8' }, // Blue
  { bg: '#e0e7ff', fg: '#4338ca' }, // Indigo
  { bg: '#f5d0fe', fg: '#a21caf' }, // Fuchsia
];

export const DARK_PRIORITY_PALETTE: BadgeColors[] = [
  { bg: '#14532d', fg: '#86efac' }, // Green (Low)
  { bg: '#334155', fg: '#cbd5e1' }, // Slate (Normal)
  { bg: '#713f12', fg: '#fde047' }, // Yellow (High)
  { bg: '#7c2d12', fg: '#fdba74' }, // Orange (Urgent)
  { bg: '#7f1d1d', fg: '#fca5a5' }, // Red (Immediate)
  { bg: '#1e3a8a', fg: '#93c5fd' }, // Blue
  { bg: '#312e81', fg: '#a5b4fc' }, // Indigo
  { bg: '#701a75', fg: '#f0abfc' }, // Fuchsia
];

export function readTheme(container: HTMLDivElement | null, colorTheme?: KanbanColorTheme): CanvasTheme {
  const themeAttr = colorTheme
    ?? container?.closest('[data-rk-theme]')?.getAttribute('data-rk-theme')
    ?? container?.getAttribute('data-rk-theme');
  const isDark = themeAttr === 'dark';

  const lightFallback: CanvasTheme = {
    bgMain: '#ffffff',
    surface: '#ffffff',
    border: '#e5e7eb',
    borderStrong: '#cbd5e1',
    textPrimary: '#222222',
    textSecondary: '#45515e',
    primary: '#3b82f6',
    danger: '#ef4444',
    warn: '#f59e0b',
    warnBg: '#fffbeb',
    dangerBg: '#fef2f2',
    shadow: 'rgba(0, 0, 0, 0.08)',
    noteColors: ['#bef264', '#fdba74', '#93c5fd', '#f9a8d4', '#fde047', '#d8b4fe', '#5eead4'],
    columnBgs: ['#ffffff', '#ffffff', '#ffffff', '#ffffff', '#ffffff', '#ffffff', '#ffffff'],
    badgeBg: '#f1f5f9',
    badgeText: '#64748b',
    badgeLowBg: '#dcfce7',
    badgeLowColor: '#15803d',
    badgeHighBg: '#fef9c3', // Yellow-100
    badgeHighColor: '#a16207', // Yellow-700
    badgeUrgentBg: '#ffedd5', // Orange-100
    badgeUrgentColor: '#c2410c', // Orange-700
    badgeImmediateBg: '#fee2e2', // Red-100
    badgeImmediateColor: '#b91c1c', // Red-700
    badgeOverdueBg: '#fee2e2', // Red-100
    badgeOverdueColor: '#b91c1c', // Red-700
    badgeWarnBg: '#fef9c3',
    badgeWarnColor: '#a16207',
    priorityPalette: LIGHT_PRIORITY_PALETTE,
    actionOverlayBg: 'rgba(255, 255, 255, 0.96)',
    headerBg: '#f8fafc',
  };

  const darkFallback: CanvasTheme = {
    bgMain: '#0b0f19',
    surface: '#1e293b',
    border: '#3b4758',
    borderStrong: '#4e5d73',
    textPrimary: '#f8fafc',
    textSecondary: '#cbd5e1',
    primary: '#3b82f6',
    danger: '#f87171',
    warn: '#fbbf24',
    warnBg: '#453310',
    dangerBg: '#451a1a',
    shadow: 'rgba(0, 0, 0, 0.45)',
    noteColors: ['#bef264', '#fdba74', '#93c5fd', '#f9a8d4', '#fde047', '#d8b4fe', '#5eead4'],
    columnBgs: ['#0f172a', '#0f172a', '#0f172a', '#0f172a', '#0f172a', '#0f172a', '#0f172a'],
    badgeBg: '#334155',
    badgeText: '#cbd5e1',
    badgeLowBg: '#14532d',
    badgeLowColor: '#86efac',
    badgeHighBg: '#713f12',
    badgeHighColor: '#fde047',
    badgeUrgentBg: '#7c2d12',
    badgeUrgentColor: '#fdba74',
    badgeImmediateBg: '#7f1d1d',
    badgeImmediateColor: '#fca5a5',
    badgeOverdueBg: '#7f1d1d',
    badgeOverdueColor: '#fca5a5',
    badgeWarnBg: '#713f12',
    badgeWarnColor: '#fde047',
    priorityPalette: DARK_PRIORITY_PALETTE,
    actionOverlayBg: 'rgba(30, 41, 59, 0.96)',
    headerBg: '#182234',
  };

  const fallback = isDark ? darkFallback : lightFallback;
  if (!container) return fallback;
  const styles = getComputedStyle(container);
  return {
    bgMain: styles.getPropertyValue('--rk-bg-main').trim() || fallback.bgMain,
    surface: styles.getPropertyValue('--rk-bg-surface').trim() || fallback.surface,
    border: styles.getPropertyValue('--rk-border').trim() || fallback.border,
    borderStrong: styles.getPropertyValue('--rk-border-strong').trim() || fallback.borderStrong,
    textPrimary: styles.getPropertyValue('--rk-text-primary').trim() || fallback.textPrimary,
    textSecondary: styles.getPropertyValue('--rk-text-secondary').trim() || fallback.textSecondary,
    primary: styles.getPropertyValue('--rk-primary').trim() || fallback.primary,
    danger: styles.getPropertyValue('--rk-danger').trim() || fallback.danger,
    warn: styles.getPropertyValue('--rk-warn').trim() || fallback.warn,
    warnBg: styles.getPropertyValue('--rk-warn-bg').trim() || fallback.warnBg,
    dangerBg: styles.getPropertyValue('--rk-danger-bg').trim() || fallback.dangerBg,
    shadow: fallback.shadow,
    noteColors: [
      styles.getPropertyValue('--rk-note-lime').trim() || fallback.noteColors[0]!,
      styles.getPropertyValue('--rk-note-orange').trim() || fallback.noteColors[1]!,
      styles.getPropertyValue('--rk-note-blue').trim() || fallback.noteColors[2]!,
      styles.getPropertyValue('--rk-note-pink').trim() || fallback.noteColors[3]!,
      styles.getPropertyValue('--rk-note-yellow').trim() || fallback.noteColors[4]!,
      styles.getPropertyValue('--rk-note-purple').trim() || fallback.noteColors[5]!,
      styles.getPropertyValue('--rk-note-teal').trim() || fallback.noteColors[6]!,
    ],
    columnBgs: [
      styles.getPropertyValue('--rk-col-bg-1').trim() || fallback.columnBgs[0]!,
      styles.getPropertyValue('--rk-col-bg-2').trim() || fallback.columnBgs[1]!,
      styles.getPropertyValue('--rk-col-bg-3').trim() || fallback.columnBgs[2]!,
      styles.getPropertyValue('--rk-col-bg-4').trim() || fallback.columnBgs[3]!,
      styles.getPropertyValue('--rk-col-bg-5').trim() || fallback.columnBgs[4]!,
      styles.getPropertyValue('--rk-col-bg-6').trim() || fallback.columnBgs[5]!,
      styles.getPropertyValue('--rk-col-bg-7').trim() || fallback.columnBgs[6]!,
    ],
    badgeBg: fallback.badgeBg,
    badgeText: fallback.badgeText,
    badgeLowBg: fallback.badgeLowBg,
    badgeLowColor: fallback.badgeLowColor,
    badgeHighBg: fallback.badgeHighBg,
    badgeHighColor: fallback.badgeHighColor,
    badgeUrgentBg: fallback.badgeUrgentBg,
    badgeUrgentColor: fallback.badgeUrgentColor,
    badgeImmediateBg: fallback.badgeImmediateBg,
    badgeImmediateColor: fallback.badgeImmediateColor,
    badgeOverdueBg: fallback.badgeOverdueBg,
    badgeOverdueColor: fallback.badgeOverdueColor,
    badgeWarnBg: fallback.badgeWarnBg,
    badgeWarnColor: fallback.badgeWarnColor,
    priorityPalette: fallback.priorityPalette,
    actionOverlayBg: fallback.actionOverlayBg,
    headerBg: fallback.headerBg,
  };
}

export function calculateDueDateState(dateStr: string): 'overdue' | 'near' | 'normal' {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const due = new Date(dateStr);
  due.setHours(0, 0, 0, 0);

  if (due < today) return 'overdue';

  const diffTime = due.getTime() - today.getTime();
  const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24));

  if (diffDays <= 3) return 'near';

  return 'normal';
}

function measureBadgeWidth(
  ctx: CanvasRenderingContext2D,
  text: string,
  fontSize: number,
  icon?: string,
): number {
  ctx.save();
  ctx.font = `500 ${fontSize}px 'DM Sans Variable', 'Noto Sans JP Variable', sans-serif`;
  const textWidth = ctx.measureText(text).width;
  ctx.restore();

  const paddingX = Math.max(4, Math.round(fontSize * 0.5));
  const iconSize = icon ? fontSize + 2 : 0;
  const iconGap = icon ? 4 : 0;
  return paddingX * 2 + textWidth + iconSize + iconGap;
}

function measureBadgeHeight(fontSize: number): number {
  const paddingY = Math.max(2, Math.round(fontSize * 0.2));
  return fontSize + paddingY * 2 + 4;
}

function fitBadgeText(
  ctx: CanvasRenderingContext2D,
  text: string,
  fontSize: number,
  maxWidth: number,
): string | null {
  if (maxWidth <= 0) return null;
  if (measureBadgeWidth(ctx, text, fontSize) <= maxWidth) return text;

  const emptyTextWidth = measureBadgeWidth(ctx, '', fontSize);
  const textMaxWidth = maxWidth - emptyTextWidth;
  if (textMaxWidth <= 0) return null;

  ctx.save();
  ctx.font = `500 ${fontSize}px 'DM Sans Variable', 'Noto Sans JP Variable', sans-serif`;
  const truncated = truncateText(ctx, text, textMaxWidth);
  ctx.restore();
  return measureBadgeWidth(ctx, truncated, fontSize) <= maxWidth ? truncated : null;
}

function drawBadge(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  bgColor: string,
  textColor: string,
  fontSize: number = 11,
  icon?: string,
  borderColor?: string
): number {
  ctx.save();
  const totalWidth = measureBadgeWidth(ctx, text, fontSize, icon);
  const height = measureBadgeHeight(fontSize);
  ctx.font = `500 ${fontSize}px 'DM Sans Variable', 'Noto Sans JP Variable', sans-serif`;
  const paddingX = Math.max(4, Math.round(fontSize * 0.5));
  const iconSize = icon ? fontSize + 2 : 0;
  const iconGap = icon ? 4 : 0;

  ctx.fillStyle = bgColor;
  roundedRect(ctx, x, y, totalWidth, height, 4);
  ctx.fill();

  if (borderColor) {
    ctx.strokeStyle = borderColor;
    ctx.lineWidth = 1;
    ctx.stroke();
  }

  ctx.fillStyle = textColor;
  let textX = x + paddingX;
  if (icon) {
    const iconY = Math.round(y + height / 2 + 3 - iconSize / 2);
    drawIcon(ctx, icon, x + paddingX, iconY, iconSize, textColor);
    textX += iconSize + iconGap;
  }

  ctx.textBaseline = 'middle';
  ctx.fillText(text, textX, y + height / 2 + 1);
  ctx.restore();

  return totalWidth;
}

export {
  drawCurrentTimeLine,
  drawTimetableCard,
  drawTimetableSlotCard,
  resolveTimetableVisualPalette,
  type TimetableCardDrawOptions,
  type TimetableCardHitRects,
  type TimetableCardTimerMode,
  type TimetableSlotCardHitRects,
  type TimetableSlotCardOptions,
  type TimetableVisualPalette,
} from './TimetableCardDrawing';
