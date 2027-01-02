import type { BoardData, Issue, Subtask } from '../../model/board/types';
import { flattenSubtasks } from '../../model/board/subtasksTree';
import type { TrackerCatalog } from '../../model/issue/issue';
import type { CardDisplayMode, KanbanColorTheme } from '../useKanbanPreferences';
import { roundedRect, type Rect } from './canvasGeometry';
import { calculateDueDateState, drawKanbanCard, getCardColor, type CanvasTheme } from './CanvasDrawing';
import { truncateText } from './canvasText';
import type { RectMap } from './HitTestIndex';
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
  rectMap?: RectMap;
  hover?: { kind: 'card_subject' | 'subtask_subject'; id: string } | null;
  hoveredCardIssueId?: number | null;
  hoveredSubtaskKey?: string | null;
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
  priorityName?: string | null;
  priorityIndex?: number | null;
  dueDate?: string | null;
  doneRatio?: number | null;
  canEdit?: boolean;
  canEditDoneRatio?: boolean;
  subjectHovered?: boolean;
  labels?: Record<string, string>;
  timeRangeLabel: string;
  isOverlapping?: boolean;
  overlapLabel?: string;
  activeTimerMode?: TimetableCardTimerMode | null;
  showPlayButton?: boolean;
  muted?: boolean;
  allowResize?: boolean;
};

export type TimetableSlotCardHitRects = {
  playButton: Rect | null;
  removeButton: Rect | null;
  resizeHandle: Rect | null;
  subject: Rect | null;
  editButton: Rect | null;
  priorityBadge: Rect | null;
  dateBadge: Rect | null;
  progressBadge: Rect | null;
};

const EMPTY_CARD_HIT_RECTS: TimetableCardHitRects = {
  playButton: null,
  subtaskToggle: null,
};

const EMPTY_SLOT_HIT_RECTS: TimetableSlotCardHitRects = {
  playButton: null,
  removeButton: null,
  resizeHandle: null,
  subject: null,
  editButton: null,
  priorityBadge: null,
  dateBadge: null,
  progressBadge: null,
};

function sanitizeSubtasksForTimetable(subtasks: Subtask[] | undefined): Subtask[] {
  if (!subtasks || subtasks.length === 0) return [];
  return subtasks.map((subtask) => ({
    ...subtask,
    can_log_time: false,
    ...(subtask.subtasks ? { subtasks: sanitizeSubtasksForTimetable(subtask.subtasks) } : {}),
  }));
}

const CARD_BORDER_RADIUS = 8;
const CARD_FONT_FAMILY = "'DM Sans Variable', 'Noto Sans JP Variable', sans-serif";
const PLAY_BUTTON_SIZE = 22;
const PLAY_BUTTON_INSET = 6;
const BADGE_HEIGHT = 18;
const BADGE_PADDING_X = 6;
const SUBTASK_TOGGLE_HEIGHT = 18;
const SLOT_BORDER_RADIUS = 6;
const SLOT_STRIP_WIDTH = 3;
const SLOT_SECONDARY_ROW_MIN_HEIGHT = 40;
const SLOT_BUTTON_SIZE = 18;
const SLOT_INSET_X = 6;

export type TimetableVisualPalette = {
  timelineBg: string;
  hourLine: string;
  halfHourLine: string;
  slotBg: string;
  slotBorder: string;
  slotShadowColor: string;
  fixedBandBg: string;
  fixedBandBorder: string;
  fixedBandText: string;
  calendarEventBg: string;
  calendarEventBorder: string;
  calendarEventAccent: string;
  calendarEventText: string;
  currentTimeLine: string;
};

const CURRENT_TIME_LINE_WIDTH = 2;
const CURRENT_TIME_DOT_RADIUS = 4;

export function resolveTimetableVisualPalette(
  theme: CanvasTheme,
  colorTheme?: KanbanColorTheme,
): TimetableVisualPalette {
  if (colorTheme === 'dark') {
    return {
      timelineBg: theme.bgMain,
      hourLine: theme.border,
      halfHourLine: '#1e293b',
      slotBg: theme.surface,
      slotBorder: theme.borderStrong,
      slotShadowColor: theme.shadow,
      fixedBandBg: '#162032',
      fixedBandBorder: theme.border,
      fixedBandText: theme.textSecondary,
      calendarEventBg: 'rgba(100, 116, 139, 0.24)',
      calendarEventBorder: '#475569',
      calendarEventAccent: '#94a3b8',
      calendarEventText: '#cbd5e1',
      currentTimeLine: theme.danger,
    };
  }
  return {
    timelineBg: '#f8fafc',
    hourLine: '#e2e8f0',
    halfHourLine: '#f1f5f9',
    slotBg: '#ffffff',
    slotBorder: '#cbd5e1',
    slotShadowColor: 'rgba(15, 23, 42, 0.08)',
    fixedBandBg: '#f1f5f9',
    fixedBandBorder: '#cbd5e1',
    fixedBandText: '#64748b',
    calendarEventBg: 'rgba(148, 163, 184, 0.16)',
    calendarEventBorder: '#cbd5e1',
    calendarEventAccent: '#64748b',
    calendarEventText: '#334155',
    currentTimeLine: theme.danger,
  };
}

export function drawCurrentTimeLine(
  ctx: CanvasRenderingContext2D,
  params: { x: number; width: number; y: number; color: string },
): void {
  const { x, width, y, color } = params;
  if (width <= 0) return;
  ctx.save();
  ctx.shadowColor = 'transparent';
  ctx.shadowBlur = 0;
  ctx.setLineDash([]);
  ctx.strokeStyle = color;
  ctx.lineWidth = CURRENT_TIME_LINE_WIDTH;
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.lineTo(x + width, y);
  ctx.stroke();

  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.arc(x, y, CURRENT_TIME_DOT_RADIUS, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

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
  const baseIssue: Issue = {
    ...issue,
    can_log_time: false,
    subtasks: options?.subtasksExpanded === false && hasSubtasks
      ? []
      : sanitizeSubtasksForTimetable(issue.subtasks),
  };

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
    options?.rectMap,
    options?.hover,
    false,
    options?.hoveredCardIssueId,
    options?.hoveredSubtaskKey,
    null,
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
  palette: TimetableVisualPalette,
  timerMode: TimetableCardTimerMode | null,
  isOverlapping: boolean,
): { color: string; lineWidth: number } {
  if (timerMode === 'focus') return { color: theme.primary, lineWidth: 2 };
  if (timerMode === 'light_interruption' || timerMode === 'heavy_interruption') {
    return { color: theme.warn, lineWidth: 2 };
  }
  if (isOverlapping) return { color: theme.warn, lineWidth: 1.5 };
  return { color: palette.slotBorder, lineWidth: 1 };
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
  colorTheme?: KanbanColorTheme,
): TimetableSlotCardHitRects {
  if (rect.width <= 0 || rect.height <= 0) {
    return { ...EMPTY_SLOT_HIT_RECTS };
  }

  const palette = resolveTimetableVisualPalette(theme, colorTheme);
  const timerMode = options.activeTimerMode ?? null;
  const isOverlapping = Boolean(options.isOverlapping);
  const isMuted = Boolean(options.muted);
  const allowResize = options.allowResize !== false;
  const { color: borderColor, lineWidth: borderWidth } = resolveSlotBorderColor(
    theme,
    palette,
    timerMode,
    isOverlapping,
  );

  ctx.save();
  if (isMuted) {
    ctx.globalAlpha = 0.6;
  }
  roundedRect(ctx, rect.x, rect.y, rect.width, rect.height, SLOT_BORDER_RADIUS);
  ctx.fillStyle = palette.slotBg;
  if (!isMuted) {
    ctx.shadowOffsetX = 0;
    ctx.shadowOffsetY = 1;
    ctx.shadowBlur = 3;
    ctx.shadowColor = palette.slotShadowColor;
  }
  ctx.fill();
  ctx.shadowColor = 'transparent';
  ctx.shadowBlur = 0;
  ctx.shadowOffsetX = 0;
  ctx.shadowOffsetY = 0;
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

  let editButton: Rect | null = null;
  if (options.canEdit) {
    const editX = cursorRightX - buttonSize;
    if (editX >= rect.x + SLOT_STRIP_WIDTH + 52) {
      editButton = { x: editX, y: topRowY, width: buttonSize, height: buttonSize };
      ctx.save();
      ctx.font = '15px "Material Symbols Outlined"';
      ctx.fillStyle = theme.textSecondary;
      ctx.textBaseline = 'middle';
      ctx.textAlign = 'center';
      ctx.fillText('edit', editButton.x + editButton.width / 2, editButton.y + editButton.height / 2 + 0.5);
      ctx.restore();
      cursorRightX = editButton.x - 4;
    }
  }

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
  let subject: Rect | null = null;
  if (titleText) {
    const renderedWidth = Math.min(titleMaxWidth, Math.ceil(ctx.measureText(titleText).width));
    ctx.fillText(titleText, titleX, topRowCenterY + 0.5);
    if (options.subjectHovered) {
      const underlineY = topRowCenterY + titleFontSize * 0.5 + 1;
      ctx.save();
      ctx.strokeStyle = theme.textPrimary;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(titleX, underlineY);
      ctx.lineTo(titleX + renderedWidth, underlineY);
      ctx.stroke();
      ctx.restore();
    }
    subject = {
      x: titleX,
      y: topRowY,
      width: Math.max(1, renderedWidth),
      height: buttonSize,
    };
  }

  let priorityBadge: Rect | null = null;
  let dateBadge: Rect | null = null;
  let progressBadge: Rect | null = null;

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

    let metaX = titleX;
    const drawSlotPill = (text: string, bg: string, fg: string): Rect | null => {
      const remaining = metaRightX - metaX;
      if (remaining < 24) return null;
      ctx.save();
      ctx.font = `600 10px ${CARD_FONT_FAMILY}`;
      const label = truncateText(ctx, text, remaining - 10);
      if (!label) {
        ctx.restore();
        return null;
      }
      const pillW = Math.min(remaining, Math.ceil(ctx.measureText(label).width) + 10);
      const pillRect: Rect = { x: metaX, y: metaY - 8, width: pillW, height: 16 };
      ctx.fillStyle = bg;
      roundedRect(ctx, pillRect.x, pillRect.y, pillRect.width, pillRect.height, 4);
      ctx.fill();
      ctx.fillStyle = fg;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(label, pillRect.x + 5, metaY + 0.5);
      ctx.restore();
      metaX += pillW + 4;
      return pillRect;
    };

    if (options.priorityName) {
      const paletteIndex = options.priorityIndex != null && options.priorityIndex >= 0
        ? options.priorityIndex % theme.priorityPalette.length
        : 1;
      const colorEntry = theme.priorityPalette[paletteIndex]
        ?? theme.priorityPalette[1]
        ?? { bg: theme.badgeBg, fg: theme.badgeText };
      const rectHit = drawSlotPill(options.priorityName, colorEntry.bg, colorEntry.fg);
      if (rectHit && options.canEdit) priorityBadge = rectHit;
    }

    if (options.dueDate) {
      const dueState = calculateDueDateState(options.dueDate);
      let dueLabel = options.dueDate;
      let bg = theme.badgeBg;
      let fg = theme.textSecondary;
      if (dueState === 'overdue') {
        dueLabel = `!${options.dueDate}`;
        bg = theme.badgeOverdueBg;
        fg = theme.badgeOverdueColor;
      } else if (dueState === 'near') {
        bg = theme.badgeHighBg;
        fg = theme.badgeHighColor;
      }
      const rectHit = drawSlotPill(dueLabel, bg, fg);
      if (rectHit && options.canEdit) dateBadge = rectHit;
    } else if (options.canEdit) {
      const rectHit = drawSlotPill(options.labels?.due_date ?? 'Due', theme.badgeBg, theme.textSecondary);
      if (rectHit) dateBadge = rectHit;
    }

    if ((options.doneRatio !== undefined && options.doneRatio !== null) || options.canEditDoneRatio) {
      const rectHit = drawSlotPill(`${options.doneRatio ?? 0}%`, theme.badgeBg, theme.badgeText);
      if (rectHit && options.canEdit && options.canEditDoneRatio) progressBadge = rectHit;
    }

    if (options.trackerName && metaRightX - metaX > 24) {
      ctx.font = `400 ${Math.max(10, fontSize - 3)}px ${CARD_FONT_FAMILY}`;
      ctx.fillStyle = theme.textSecondary;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      const trackerText = truncateText(ctx, options.trackerName, Math.max(0, metaRightX - metaX));
      if (trackerText) {
        ctx.fillText(trackerText, metaX, metaY + 0.5);
      }
    }
  }

  const resizeHandle = allowResize ? drawSlotResizeHandle(ctx, rect, theme) : null;
  ctx.restore();

  ctx.save();
  if (isMuted) {
    ctx.globalAlpha = 0.65;
    ctx.setLineDash([4, 3]);
  }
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

  return {
    playButton,
    removeButton,
    resizeHandle,
    subject,
    editButton,
    priorityBadge,
    dateBadge,
    progressBadge,
  };
}
