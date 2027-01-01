import type { BoardData, Issue } from '../../model/board/types';
import { flattenSubtasks } from '../../model/board/subtasksTree';
import type { TrackerCatalog } from '../../model/issue/issue';
import type { CardDisplayMode } from '../useKanbanPreferences';
import { roundedRect, type Rect } from './canvasGeometry';
import { drawKanbanCard, getCardColor, type CanvasTheme } from './CanvasDrawing';
import { truncateText } from './canvasText';
import type { getMetrics } from './metrics';

export type TimetableCardTimerMode = 'focus' | 'light_interruption' | 'heavy_interruption';

export type TimetableCardDrawOptions = {
  placed?: boolean;
  activeTimerMode?: TimetableCardTimerMode | null;
  unrecordedLabel?: string | null;
  showPlayButton?: boolean;
  subtasksExpanded?: boolean;
  canMove?: boolean;
  labels?: Record<string, string>;
};

export type TimetableCardHitRects = {
  playButton: Rect | null;
  subtaskToggle: Rect | null;
};

export type TimetableSlotCardOptions = {
  issueId: number;
  subject: string;
  trackerId?: number | null;
  trackerName?: string | null;
  timeRangeLabel: string;
  isOverlapping?: boolean;
  overlapLabel?: string;
  activeTimerMode?: TimetableCardTimerMode | null;
  showPlayButton?: boolean;
};

export type TimetableSlotCardHitRects = {
  playButton: Rect | null;
  removeButton: Rect | null;
  resizeHandle: Rect | null;
};

const EMPTY_CARD_HIT_RECTS: TimetableCardHitRects = {
  playButton: null,
  subtaskToggle: null,
};

const EMPTY_SLOT_HIT_RECTS: TimetableSlotCardHitRects = {
  playButton: null,
  removeButton: null,
  resizeHandle: null,
};

const CARD_BORDER_RADIUS = 8;
const CARD_FONT_FAMILY = "'DM Sans Variable', 'Noto Sans JP Variable', sans-serif";
const PLAY_BUTTON_SIZE = 22;
const PLAY_BUTTON_INSET = 6;
const BADGE_HEIGHT = 18;
const BADGE_PADDING_X = 6;
const SUBTASK_TOGGLE_HEIGHT = 18;
const SLOT_BORDER_RADIUS = 6;
const SLOT_STRIP_WIDTH = 4;
const SLOT_SECONDARY_ROW_MIN_HEIGHT = 40;
const SLOT_BUTTON_SIZE = 18;
const SLOT_INSET_X = 6;

function drawPlayButton(
  ctx: CanvasRenderingContext2D,
  buttonRect: Rect,
  theme: CanvasTheme,
  isActive: boolean,
): void {
  ctx.save();
  ctx.fillStyle = isActive ? theme.primary : theme.actionOverlayBg;
  ctx.strokeStyle = isActive ? theme.primary : theme.borderStrong;
  ctx.lineWidth = 1;
  roundedRect(ctx, buttonRect.x, buttonRect.y, buttonRect.width, buttonRect.height, 4);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = isActive ? '#ffffff' : theme.primary;
  ctx.font = `700 11px ${CARD_FONT_FAMILY}`;
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'center';
  ctx.fillText('▶', buttonRect.x + buttonRect.width / 2 + 0.5, buttonRect.y + buttonRect.height / 2 + 0.5);
  ctx.restore();
}

function drawUnrecordedBadge(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  rightX: number,
  y: number,
  theme: CanvasTheme,
): number {
  if (maxWidth <= 20) return 0;
  ctx.save();
  ctx.font = `600 10px ${CARD_FONT_FAMILY}`;
  const label = truncateText(ctx, text, Math.max(0, maxWidth - BADGE_PADDING_X * 2));
  if (!label) {
    ctx.restore();
    return 0;
  }
  const width = Math.min(maxWidth, Math.ceil(ctx.measureText(label).width) + BADGE_PADDING_X * 2);
  const x = rightX - width;
  ctx.fillStyle = theme.badgeWarnBg;
  ctx.strokeStyle = theme.warn;
  ctx.lineWidth = 1;
  roundedRect(ctx, x, y, width, BADGE_HEIGHT, 4);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = theme.badgeWarnColor;
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  ctx.fillText(label, x + BADGE_PADDING_X, y + BADGE_HEIGHT / 2 + 0.5);
  ctx.restore();
  return width;
}

function drawSubtaskToggle(
  ctx: CanvasRenderingContext2D,
  rect: Rect,
  subtaskCount: number,
  expanded: boolean,
  theme: CanvasTheme,
): Rect | null {
  const toggleY = rect.y + rect.height - SUBTASK_TOGGLE_HEIGHT - 4;
  if (toggleY < rect.y + 4) return null;
  const label = `${expanded ? '▾' : '▸'} ${subtaskCount}`;
  ctx.save();
  ctx.font = `600 11px ${CARD_FONT_FAMILY}`;
  const width = Math.min(rect.width - 20, Math.max(36, Math.ceil(ctx.measureText(label).width) + 12));
  const toggleRect: Rect = {
    x: rect.x + 10,
    y: toggleY,
    width,
    height: SUBTASK_TOGGLE_HEIGHT,
  };
  ctx.fillStyle = theme.badgeBg;
  roundedRect(ctx, toggleRect.x, toggleRect.y, toggleRect.width, toggleRect.height, 4);
  ctx.fill();

  ctx.fillStyle = theme.badgeText;
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  ctx.fillText(label, toggleRect.x + 6, toggleRect.y + toggleRect.height / 2 + 0.5);
  ctx.restore();
  return toggleRect;
}

export function drawTimetableCard(
  ctx: CanvasRenderingContext2D,
  rect: Rect,
  issue: Issue,
  data: BoardData,
  trackerCatalog: TrackerCatalog,
  theme: CanvasTheme,
  metrics: ReturnType<typeof getMetrics>,
  fontSize: number,
  cardDisplayMode: CardDisplayMode = 'standard',
  options?: TimetableCardDrawOptions,
): TimetableCardHitRects {
  if (rect.width <= 0 || rect.height <= 0) {
    return { ...EMPTY_CARD_HIT_RECTS };
  }

  const subtaskRows = flattenSubtasks(issue.subtasks);
  const hasSubtasks = subtaskRows.length > 0;
  const baseIssue = options?.subtasksExpanded === false && hasSubtasks
    ? { ...issue, subtasks: [] }
    : issue;

  drawKanbanCard(
    ctx,
    rect,
    baseIssue,
    data,
    trackerCatalog,
    theme,
    options?.canMove ?? false,
    options?.labels ?? data.labels,
    metrics,
    fontSize,
    undefined,
    undefined,
    false,
    undefined,
    undefined,
    undefined,
    cardDisplayMode,
  );

  if (options?.placed) {
    ctx.save();
    ctx.globalAlpha = 0.06;
    ctx.fillStyle = theme.primary;
    roundedRect(ctx, rect.x, rect.y, rect.width, rect.height, CARD_BORDER_RADIUS);
    ctx.fill();
    ctx.restore();
  }

  const timerMode = options?.activeTimerMode ?? null;
  if (timerMode) {
    ctx.save();
    ctx.strokeStyle = timerMode === 'focus' ? theme.primary : theme.warn;
    ctx.lineWidth = 2;
    roundedRect(ctx, rect.x + 1, rect.y + 1, Math.max(0, rect.width - 2), Math.max(0, rect.height - 2), CARD_BORDER_RADIUS - 1);
    ctx.stroke();
    ctx.restore();
  }

  let playButton: Rect | null = null;
  if (options?.showPlayButton) {
    const btnSize = Math.min(PLAY_BUTTON_SIZE, Math.max(12, rect.height - 4));
    const btnWidth = Math.min(btnSize, Math.max(12, rect.width - 8));
    playButton = {
      x: rect.x + rect.width - btnWidth - PLAY_BUTTON_INSET,
      y: rect.y + (cardDisplayMode === 'single_line' ? (rect.height - btnSize) / 2 : PLAY_BUTTON_INSET),
      width: btnWidth,
      height: btnSize,
    };
    drawPlayButton(ctx, playButton, theme, timerMode !== null);
  }

  let subtaskToggle: Rect | null = null;
  if (hasSubtasks && options?.subtasksExpanded !== undefined && cardDisplayMode !== 'single_line') {
    subtaskToggle = drawSubtaskToggle(ctx, rect, subtaskRows.length, options.subtasksExpanded, theme);
  }

  const unrecordedLabel = options?.unrecordedLabel?.trim();
  if (unrecordedLabel) {
    const badgeRightX = cardDisplayMode === 'single_line' && playButton
      ? playButton.x - 6
      : rect.x + rect.width - PLAY_BUTTON_INSET;
    const badgeY = cardDisplayMode === 'single_line'
      ? rect.y + (rect.height - BADGE_HEIGHT) / 2
      : rect.y + rect.height - BADGE_HEIGHT - 4;
    const leftBound = subtaskToggle ? subtaskToggle.x + subtaskToggle.width + 6 : rect.x + 10;
    drawUnrecordedBadge(ctx, unrecordedLabel, badgeRightX - leftBound, badgeRightX, badgeY, theme);
  }

  return { playButton, subtaskToggle };
}

function resolveSlotBorderColor(
  theme: CanvasTheme,
  timerMode: TimetableCardTimerMode | null,
  isOverlapping: boolean,
): { color: string; lineWidth: number } {
  if (timerMode === 'focus') return { color: theme.primary, lineWidth: 2 };
  if (timerMode === 'light_interruption' || timerMode === 'heavy_interruption') {
    return { color: theme.warn, lineWidth: 2 };
  }
  if (isOverlapping) return { color: theme.warn, lineWidth: 1.5 };
  return { color: theme.border, lineWidth: 1 };
}

function drawSlotRemoveButton(
  ctx: CanvasRenderingContext2D,
  buttonRect: Rect,
  theme: CanvasTheme,
): void {
  ctx.fillStyle = theme.textSecondary;
  ctx.font = `600 12px ${CARD_FONT_FAMILY}`;
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'center';
  ctx.fillText('×', buttonRect.x + buttonRect.width / 2, buttonRect.y + buttonRect.height / 2 + 0.5);
}

function drawSlotResizeHandle(
  ctx: CanvasRenderingContext2D,
  rect: Rect,
  theme: CanvasTheme,
): Rect {
  const handleHeight = Math.min(8, Math.max(4, Math.floor(rect.height * 0.25)));
  const handleRect: Rect = {
    x: rect.x,
    y: rect.y + rect.height - handleHeight,
    width: rect.width,
    height: handleHeight,
  };
  const gripWidth = Math.min(28, Math.max(10, rect.width - 16));
  const gripX = rect.x + (rect.width - gripWidth) / 2;
  const gripY = handleRect.y + handleRect.height / 2;

  ctx.strokeStyle = theme.borderStrong;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(gripX, gripY);
  ctx.lineTo(gripX + gripWidth, gripY);
  ctx.stroke();
  return handleRect;
}

export function drawTimetableSlotCard(
  ctx: CanvasRenderingContext2D,
  rect: Rect,
  options: TimetableSlotCardOptions,
  theme: CanvasTheme,
  fontSize: number = 12,
): TimetableSlotCardHitRects {
  if (rect.width <= 0 || rect.height <= 0) {
    return { ...EMPTY_SLOT_HIT_RECTS };
  }

  const timerMode = options.activeTimerMode ?? null;
  const isOverlapping = Boolean(options.isOverlapping);
  const { color: borderColor, lineWidth: borderWidth } = resolveSlotBorderColor(
    theme,
    timerMode,
    isOverlapping,
  );

  ctx.save();
  roundedRect(ctx, rect.x, rect.y, rect.width, rect.height, SLOT_BORDER_RADIUS);
  ctx.fillStyle = theme.surface;
  ctx.fill();
  ctx.clip();

  ctx.fillStyle = getCardColor(options.trackerId, theme);
  ctx.fillRect(rect.x, rect.y, SLOT_STRIP_WIDTH, rect.height);

  const showSecondaryRow = rect.height >= SLOT_SECONDARY_ROW_MIN_HEIGHT;
  const buttonSize = Math.min(SLOT_BUTTON_SIZE, Math.max(12, rect.height - 6));
  const topRowY = showSecondaryRow ? rect.y + 4 : rect.y + (rect.height - buttonSize) / 2;
  const topRowCenterY = topRowY + buttonSize / 2;

  let cursorRightX = rect.x + rect.width - SLOT_INSET_X;
  const removeButton: Rect = {
    x: cursorRightX - buttonSize,
    y: topRowY,
    width: buttonSize,
    height: buttonSize,
  };
  drawSlotRemoveButton(ctx, removeButton, theme);
  cursorRightX = removeButton.x - 4;

  if (options.timeRangeLabel && cursorRightX > rect.x + 120) {
    ctx.font = `500 ${Math.max(9, fontSize - 3)}px ${CARD_FONT_FAMILY}`;
    ctx.fillStyle = theme.textSecondary;
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'right';
    const timeText = truncateText(ctx, options.timeRangeLabel, Math.min(110, cursorRightX - (rect.x + 90)));
    if (timeText) {
      ctx.fillText(timeText, cursorRightX, topRowCenterY + 0.5);
      cursorRightX -= Math.ceil(ctx.measureText(timeText).width) + 6;
    }
  }

  let playButton: Rect | null = null;
  if (options.showPlayButton) {
    const playX = cursorRightX - buttonSize;
    if (playX >= rect.x + SLOT_STRIP_WIDTH + 4) {
      playButton = { x: playX, y: topRowY, width: buttonSize, height: buttonSize };
      drawPlayButton(ctx, playButton, theme, timerMode !== null);
      cursorRightX = playButton.x - 6;
    }
  }

  const titleX = rect.x + SLOT_STRIP_WIDTH + 8;
  const titleMaxWidth = Math.max(0, cursorRightX - titleX);
  const titleFontSize = Math.max(10, Math.min(fontSize, showSecondaryRow ? fontSize - 1 : fontSize - 2));
  ctx.font = `600 ${titleFontSize}px ${CARD_FONT_FAMILY}`;
  ctx.fillStyle = theme.textPrimary;
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  const titleText = truncateText(ctx, `#${options.issueId} ${options.subject}`, titleMaxWidth);
  if (titleText) {
    ctx.fillText(titleText, titleX, topRowCenterY + 0.5);
  }

  if (showSecondaryRow) {
    const metaY = rect.y + 30;
    let metaRightX = rect.x + rect.width - SLOT_INSET_X;
    if (isOverlapping) {
      const overlapText = options.overlapLabel ?? 'Overlap';
      ctx.font = `600 10px ${CARD_FONT_FAMILY}`;
      const badgeW = Math.min(Math.max(0, metaRightX - titleX), Math.ceil(ctx.measureText(overlapText).width) + 10);
      if (badgeW > 20) {
        const badgeX = metaRightX - badgeW;
        ctx.fillStyle = theme.badgeWarnBg;
        ctx.strokeStyle = theme.warn;
        ctx.lineWidth = 1;
        roundedRect(ctx, badgeX, metaY - 8, badgeW, 16, 4);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = theme.badgeWarnColor;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(overlapText, badgeX + badgeW / 2, metaY + 0.5);
        metaRightX = badgeX - 6;
      }
    }

    if (options.trackerName) {
      ctx.font = `400 ${Math.max(10, fontSize - 3)}px ${CARD_FONT_FAMILY}`;
      ctx.fillStyle = theme.textSecondary;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      const trackerText = truncateText(ctx, options.trackerName, Math.max(0, metaRightX - titleX));
      if (trackerText) {
        ctx.fillText(trackerText, titleX, metaY + 0.5);
      }
    }
  }

  const resizeHandle = drawSlotResizeHandle(ctx, rect, theme);
  ctx.restore();

  ctx.save();
  ctx.strokeStyle = borderColor;
  ctx.lineWidth = borderWidth;
  const inset = borderWidth / 2;
  roundedRect(
    ctx,
    rect.x + inset,
    rect.y + inset,
    Math.max(0, rect.width - borderWidth),
    Math.max(0, rect.height - borderWidth),
    Math.max(0, SLOT_BORDER_RADIUS - inset),
  );
  ctx.stroke();
  ctx.restore();

  return { playButton, removeButton, resizeHandle };
}
