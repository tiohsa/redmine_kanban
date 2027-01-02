import { describe, expect, it, vi } from 'vitest';
import type { BoardData, Issue } from '../types';
import { buildTrackerCatalog } from '../../model/issue/issue';
import type { Rect } from './canvasGeometry';
import {
  DARK_PRIORITY_PALETTE,
  drawCurrentTimeLine,
  drawTimetableCard,
  drawTimetableSlotCard,
  LIGHT_PRIORITY_PALETTE,
  resolveTimetableVisualPalette,
  type CanvasTheme,
} from './CanvasDrawing';
import { getMetrics } from './metrics';
import { createRectMap } from './HitTestIndex';

function makeIssue(id: number, attrs: Partial<Issue> = {}): Issue {
  return {
    id,
    subject: `Issue ${id}`,
    status_id: 1,
    tracker_id: 1,
    description: '',
    assigned_to_id: null,
    lock_version: 1,
    permissions: {
      can_move: true,
      can_edit: true,
      can_delete: true,
      can_edit_done_ratio: true,
    },
    urls: { issue: `/issues/${id}`, issue_edit: `/issues/${id}/edit` },
    ...attrs,
  };
}

function makeBoardData(issue: Issue): BoardData {
  return {
    ok: true,
    meta: {
      project_id: 1,
      current_user_id: 10,
      can_move: true,
      can_create: true,
      can_delete: true,
      lane_type: 'none',
      aging_warn_days: 3,
      aging_danger_days: 7,
      aging_exclude_closed: true,
    },
    columns: [
      { id: 1, name: 'Open', is_closed: false, count: 1 },
      { id: 2, name: 'Closed', is_closed: true, count: 0 },
    ],
    lanes: [],
    lists: {
      assignees: [],
      trackers: [{ id: 1, name: 'Bug' }],
      priorities: [{ id: 2, name: 'Normal' }],
      projects: [],
      viewable_projects: [],
      creatable_projects: [],
    },
    issues: [issue],
    labels: {},
  };
}

function makeTheme(): CanvasTheme {
  return {
    bgMain: '#f8fafc',
    surface: '#ffffff',
    border: '#e2e8f0',
    borderStrong: '#cbd5e1',
    textPrimary: '#0f172a',
    textSecondary: '#64748b',
    primary: '#2563eb',
    danger: '#dc2626',
    warn: '#d97706',
    warnBg: '#fef3c7',
    dangerBg: '#fee2e2',
    shadow: 'rgba(15, 23, 42, 0.08)',
    noteColors: ['#3b82f6', '#10b981', '#f59e0b'],
    columnBgs: ['#f1f5f9'],
    badgeBg: '#e2e8f0',
    badgeText: '#334155',
    badgeLowBg: '#dcfce7',
    badgeLowColor: '#15803d',
    badgeHighBg: '#fef9c3',
    badgeHighColor: '#a16207',
    badgeUrgentBg: '#ffedd5',
    badgeUrgentColor: '#c2410c',
    badgeImmediateBg: '#fee2e2',
    badgeImmediateColor: '#b91c1c',
    badgeOverdueBg: '#fee2e2',
    badgeOverdueColor: '#b91c1c',
    badgeWarnBg: '#fef3c7',
    badgeWarnColor: '#b45309',
    priorityPalette: LIGHT_PRIORITY_PALETTE.length > 0 ? LIGHT_PRIORITY_PALETTE : DARK_PRIORITY_PALETTE,
    actionOverlayBg: 'rgba(255, 255, 255, 0.92)',
    headerBg: '#ffffff',
  };
}

function createContextSpy() {
  const strokeStyles: string[] = [];
  const fillStyles: string[] = [];
  const drawnTexts: string[] = [];
  const textFills: Array<{ text: string; fillStyle: string }> = [];
  const fillRectCalls: Array<{
    x: number;
    y: number;
    width: number;
    height: number;
    fillStyle: string;
    shadowColor: string;
    shadowBlur: number;
    shadowOffsetX: number;
    shadowOffsetY: number;
  }> = [];
  const fillShadows: Array<{
    fillStyle: string;
    shadowColor: string;
    shadowBlur: number;
    shadowOffsetX: number;
    shadowOffsetY: number;
  }> = [];
  const strokeRecords: Array<{ strokeStyle: string; lineWidth: number }> = [];
  const ctx = {
    save: vi.fn(),
    restore: vi.fn(),
    clip: vi.fn(),
    beginPath: vi.fn(),
    closePath: vi.fn(),
    moveTo: vi.fn(),
    lineTo: vi.fn(),
    quadraticCurveTo: vi.fn(),
    arc: vi.fn(),
    rect: vi.fn(),
    fillRect: vi.fn((x: number, y: number, width: number, height: number) => {
      fillRectCalls.push({
        x,
        y,
        width,
        height,
        fillStyle: String(ctx.fillStyle),
        shadowColor: String(ctx.shadowColor),
        shadowBlur: ctx.shadowBlur,
        shadowOffsetX: ctx.shadowOffsetX,
        shadowOffsetY: ctx.shadowOffsetY,
      });
    }),
    setLineDash: vi.fn(),
    fill: vi.fn(() => {
      fillStyles.push(String(ctx.fillStyle));
      fillShadows.push({
        fillStyle: String(ctx.fillStyle),
        shadowColor: String(ctx.shadowColor),
        shadowBlur: ctx.shadowBlur,
        shadowOffsetX: ctx.shadowOffsetX,
        shadowOffsetY: ctx.shadowOffsetY,
      });
    }),
    stroke: vi.fn(() => {
      strokeStyles.push(String(ctx.strokeStyle));
      strokeRecords.push({ strokeStyle: String(ctx.strokeStyle), lineWidth: ctx.lineWidth });
    }),
    fillText: vi.fn((text: string) => {
      drawnTexts.push(text);
      textFills.push({ text, fillStyle: String(ctx.fillStyle) });
    }),
    measureText: (text: string) => ({ width: text.length * 7 }) as TextMetrics,
    fillStyle: '#000000',
    strokeStyle: '#000000',
    lineWidth: 1,
    font: '',
    textBaseline: 'top',
    textAlign: 'left',
    shadowColor: 'transparent',
    shadowBlur: 0,
    shadowOffsetX: 0,
    shadowOffsetY: 0,
    globalAlpha: 1,
  };
  return {
    ctx: ctx as unknown as CanvasRenderingContext2D,
    drawnTexts,
    strokeStyles,
    fillStyles,
    textFills,
    fillRectCalls,
    fillShadows,
    strokeRecords,
  };
}

function isContained(inner: Rect, outer: Rect): boolean {
  return (
    inner.x >= outer.x
    && inner.y >= outer.y
    && inner.width > 0
    && inner.height > 0
    && inner.x + inner.width <= outer.x + outer.width
    && inner.y + inner.height <= outer.y + outer.height
  );
}

describe('drawTimetableCard', () => {
  const metrics = getMetrics(13);
  const theme = makeTheme();
  const baseRect: Rect = { x: 10, y: 20, width: 280, height: 110 };

  it('draws the base Kanban card without timetable options in standard and single_line modes', () => {
    const issue = makeIssue(42, { subject: 'Shared card subject' });
    const data = makeBoardData(issue);
    const catalog = buildTrackerCatalog(data.lists.trackers);
    const standardSpy = createContextSpy();
    const singleSpy = createContextSpy();

    const standardHits = drawTimetableCard(standardSpy.ctx, baseRect, issue, data, catalog, theme, metrics, 13, 'standard');
    const singleHits = drawTimetableCard(singleSpy.ctx, { ...baseRect, height: 36 }, issue, data, catalog, theme, metrics, 13, 'single_line');

    expect(standardSpy.drawnTexts.some((t) => t.includes('Shared card subject'))).toBe(true);
    expect(singleSpy.drawnTexts.some((t) => t.includes('Shared card subject'))).toBe(true);
    expect(standardHits).toEqual({ playButton: null, subtaskToggle: null });
    expect(singleHits).toEqual({ playButton: null, subtaskToggle: null });
  });

  it('draws timetable overlays and returns in-bounds playButton and subtaskToggle hit rects', () => {
    const issue = makeIssue(7, {
      subject: 'Focus task',
      subtasks: [{ id: 8, subject: 'Child task', status_id: 1, is_closed: false }],
    });
    const data = makeBoardData(issue);
    const catalog = buildTrackerCatalog(data.lists.trackers);
    const spy = createContextSpy();

    const hits = drawTimetableCard(spy.ctx, baseRect, issue, data, catalog, theme, metrics, 13, 'standard', {
      placed: true,
      activeTimerMode: 'focus',
      unrecordedLabel: 'Unrecorded 10m',
      showPlayButton: true,
      subtasksExpanded: false,
    });

    expect(spy.drawnTexts).toContain('Unrecorded 10m');
    expect(spy.drawnTexts).toContain('▶');
    expect(spy.strokeStyles).toContain(theme.primary);
    expect(hits.playButton !== null && isContained(hits.playButton, baseRect)).toBe(true);
    expect(hits.subtaskToggle !== null && isContained(hits.subtaskToggle, baseRect)).toBe(true);
  });

  it.each(['light_interruption', 'heavy_interruption'] as const)(
    'strokes the card border with warn color for %s mode',
    (mode) => {
      const issue = makeIssue(9);
      const data = makeBoardData(issue);
      const catalog = buildTrackerCatalog(data.lists.trackers);
      const spy = createContextSpy();

      drawTimetableCard(spy.ctx, baseRect, issue, data, catalog, theme, metrics, 13, 'standard', {
        activeTimerMode: mode,
      });

      expect(spy.strokeStyles).toContain(theme.warn);
    },
  );

  it('renders cleanly when optional issue fields are missing', () => {
    const issue = makeIssue(12, { tracker_id: null, priority_id: undefined, due_date: undefined, subtasks: undefined });
    const data = makeBoardData(issue);
    const catalog = buildTrackerCatalog(data.lists.trackers);
    const spy = createContextSpy();

    const action = () => drawTimetableCard(spy.ctx, baseRect, issue, data, catalog, theme, metrics, 13, 'standard', {
      showPlayButton: true,
      subtasksExpanded: false,
    });

    expect(action).not.toThrow();
    expect(spy.drawnTexts.some((t) => t.includes('Issue 12'))).toBe(true);
  });

  it.each([
    { x: 0, y: 0, width: 0, height: 80 },
    { x: 0, y: 0, width: 200, height: 0 },
    { x: 0, y: 0, width: -10, height: 50 },
  ])('skips drawing and returns empty hit rects for non-positive rect %o', (rect) => {
    const issue = makeIssue(15);
    const data = makeBoardData(issue);
    const catalog = buildTrackerCatalog(data.lists.trackers);
    const spy = createContextSpy();

    const hits = drawTimetableCard(spy.ctx, rect, issue, data, catalog, theme, metrics, 13, 'standard', {
      showPlayButton: true,
      unrecordedLabel: 'Unrecorded 5m',
    });

    expect(hits).toEqual({ playButton: null, subtaskToggle: null });
    expect(spy.drawnTexts).toEqual([]);
    expect(spy.fillStyles).toEqual([]);
    expect(spy.strokeStyles).toEqual([]);
  });
});

describe('drawTimetableSlotCard', () => {
  const theme = makeTheme();
  const tallRect: Rect = { x: 20, y: 40, width: 260, height: 60 };
  const minRect: Rect = { x: 20, y: 40, width: 260, height: 22.5 };

  it('draws full slot metadata and returns in-bounds action rects for tall slots', () => {
    const spy = createContextSpy();
    const hits = drawTimetableSlotCard(spy.ctx, tallRect, {
      issueId: 42,
      subject: 'Fix login redirect',
      trackerId: 1,
      trackerName: 'Bug',
      timeRangeLabel: '09:00–10:00 (60m)',
      isOverlapping: true,
      overlapLabel: 'Overlap',
      activeTimerMode: 'focus',
      showPlayButton: true,
    }, theme, 13);

    expect(spy.drawnTexts.some((t) => t.includes('#42'))).toBe(true);
    expect(spy.drawnTexts).toContain('Bug');
    expect(spy.drawnTexts).toContain('Overlap');
    expect(hits.playButton !== null && isContained(hits.playButton, tallRect)).toBe(true);
    expect(hits.removeButton !== null && isContained(hits.removeButton, tallRect) && isContained(hits.resizeHandle as Rect, tallRect)).toBe(true);
  });

  it('omits secondary metadata rows at minimum 15-minute height while keeping hit rects in bounds', () => {
    const spy = createContextSpy();
    const hits = drawTimetableSlotCard(spy.ctx, minRect, {
      issueId: 42,
      subject: 'Quick check',
      trackerId: 1,
      trackerName: 'Bug',
      timeRangeLabel: '09:00–09:15 (15m)',
      isOverlapping: true,
      overlapLabel: 'Overlap',
      showPlayButton: true,
    }, theme, 13);

    expect(spy.drawnTexts.some((t) => t.includes('#42'))).toBe(true);
    expect(spy.drawnTexts).not.toContain('Bug');
    expect(spy.drawnTexts).not.toContain('Overlap');
    expect(hits.playButton !== null && isContained(hits.playButton, minRect)).toBe(true);
    expect(hits.removeButton !== null && isContained(hits.removeButton, minRect) && isContained(hits.resizeHandle as Rect, minRect)).toBe(true);
  });

  it('uses warn border color when overlapping without an active focus timer', () => {
    const spy = createContextSpy();
    drawTimetableSlotCard(spy.ctx, tallRect, {
      issueId: 5,
      subject: 'Overlapping task',
      timeRangeLabel: '10:00–11:00 (60m)',
      isOverlapping: true,
    }, theme, 13);

    expect(spy.strokeStyles).toContain(theme.warn);
  });

  it('renders cleanly when optional fields are missing and hides play button when disabled', () => {
    const spy = createContextSpy();
    const hits = drawTimetableSlotCard(spy.ctx, tallRect, {
      issueId: 8,
      subject: 'Minimal slot',
      trackerId: null,
      trackerName: null,
      timeRangeLabel: '13:00–13:30 (30m)',
      showPlayButton: false,
    }, theme, 13);

    expect(hits.playButton).toBeNull();
    expect(hits.removeButton !== null && isContained(hits.removeButton, tallRect)).toBe(true);
    expect(hits.resizeHandle !== null && isContained(hits.resizeHandle, tallRect)).toBe(true);
    expect(spy.drawnTexts.some((t) => t.includes('#8'))).toBe(true);
  });

  it.each([
    { x: 0, y: 0, width: 0, height: 45 },
    { x: 0, y: 0, width: 200, height: -5 },
  ])('skips drawing and returns empty hit rects for non-positive slot rect %o', (rect) => {
    const spy = createContextSpy();
    const hits = drawTimetableSlotCard(spy.ctx, rect, {
      issueId: 1,
      subject: 'Hidden',
      timeRangeLabel: '09:00–09:30',
      showPlayButton: true,
    }, theme, 13);

    expect(hits).toEqual({
      playButton: null,
      removeButton: null,
      resizeHandle: null,
      subject: null,
      editButton: null,
      priorityBadge: null,
      dateBadge: null,
      progressBadge: null,
    });
    expect(spy.drawnTexts).toEqual([]);
    expect(spy.fillStyles).toEqual([]);
    expect(spy.strokeStyles).toEqual([]);
  });

  it('registers edit, delete, subject, priority, date, and progress hit rects without legacy work timer buttons on left cards', () => {
    const spy = createContextSpy();
    const rectMap = createRectMap();
    const issue = makeIssue(10, {
      can_log_time: true,
      priority_id: 2,
      priority_name: 'Normal',
      due_date: '2027-01-10',
      done_ratio: 40,
      subtasks: [{
        id: 11,
        subject: 'Subtask',
        status_id: 1,
        is_closed: false,
        can_log_time: true,
        done_ratio: 20,
        permissions: { can_move: true, can_edit: true, can_delete: true, can_edit_done_ratio: true },
      }],
    });
    const data = makeBoardData(issue);
    const catalog = buildTrackerCatalog(data.lists.trackers);
    const metrics = getMetrics(13);

    drawTimetableCard(
      spy.ctx,
      { x: 10, y: 10, width: 300, height: 140 },
      issue,
      data,
      catalog,
      theme,
      metrics,
      13,
      'standard',
      {
        rectMap,
        hoveredCardIssueId: 10,
        hoveredSubtaskKey: '10:11',
        subtasksExpanded: true,
      },
    );

    expect(rectMap.cardSubjects.has(10)).toBe(true);
    expect(rectMap.editButtons.has(10)).toBe(true);
    expect(rectMap.deleteButtons.has(10)).toBe(true);
    expect(rectMap.priorityBadges.has(10)).toBe(true);
    expect(rectMap.dateBadges.has(10)).toBe(true);
    expect(rectMap.progressDonuts.has(10)).toBe(true);
    expect(rectMap.workTimerButtons.size).toBe(0);
    expect(rectMap.subtaskWorkTimerButtons.size).toBe(0);
  });

  it('omits ticket delete control on both 15m and 30m+ slots while keeping edit, subject, and metadata badges', () => {
    const spy = createContextSpy();
    const compactRect: Rect = { x: 0, y: 0, width: 300, height: 22.5 };
    const compactHits = drawTimetableSlotCard(spy.ctx, compactRect, {
      issueId: 10,
      subject: 'Compact slot',
      priorityName: 'High',
      dueDate: '2027-01-10',
      doneRatio: 50,
      canEdit: true,
      canEditDoneRatio: true,
      timeRangeLabel: '09:00–09:15 (15m)',
      showPlayButton: true,
    }, theme, 13);

    expect(compactHits.subject !== null && compactHits.editButton !== null).toBe(true);
    expect(compactHits.priorityBadge === null && compactHits.dateBadge === null && compactHits.progressBadge === null).toBe(true);
    expect('deleteButton' in compactHits).toBe(false);
    expect(spy.drawnTexts).not.toContain('delete');

    const tallHits = drawTimetableSlotCard(spy.ctx, tallRect, {
      issueId: 10,
      subject: 'Full slot',
      priorityName: 'High',
      dueDate: '2027-01-10',
      doneRatio: 50,
      canEdit: true,
      canEditDoneRatio: true,
      timeRangeLabel: '10:00–10:30 (30m)',
      showPlayButton: true,
    }, theme, 13);

    expect(tallHits.priorityBadge !== null && tallHits.dateBadge !== null && tallHits.progressBadge !== null).toBe(true);
    expect('deleteButton' in tallHits).toBe(false);
  });

  it('hides edit and metadata hit rects on read-only slots', () => {
    const spy = createContextSpy();
    const readOnlyHits = drawTimetableSlotCard(spy.ctx, tallRect, {
      issueId: 10,
      subject: 'Readonly slot',
      priorityName: 'High',
      dueDate: '2027-01-10',
      doneRatio: 50,
      canEdit: false,
      canEditDoneRatio: false,
      timeRangeLabel: '10:00–10:30 (30m)',
      showPlayButton: false,
    }, theme, 13);

    expect(readOnlyHits.editButton).toBeNull();
    expect(readOnlyHits.priorityBadge).toBeNull();
    expect(readOnlyHits.dateBadge).toBeNull();
    expect(readOnlyHits.progressBadge).toBeNull();
  });

  it('colors slot priority pill using the Kanban priority palette by priorityIndex', () => {
    const spy = createContextSpy();
    const wideRect: Rect = { x: 0, y: 0, width: 320, height: 60 };
    drawTimetableSlotCard(spy.ctx, wideRect, {
      issueId: 10,
      subject: 'Urgent slot',
      priorityName: 'Immediate',
      priorityIndex: 4,
      timeRangeLabel: '10:00–10:30 (30m)',
    }, theme, 13);

    expect(spy.fillStyles).toContain(theme.priorityPalette[4]!.bg);
    expect(spy.textFills).toContainEqual({ text: 'Immediate', fillStyle: theme.priorityPalette[4]!.fg });
  });

  it.each([
    { dueDate: '2027-01-09', expectedText: '!2027-01-09', bg: () => theme.badgeOverdueBg, fg: () => theme.badgeOverdueColor },
    { dueDate: '2027-01-10', expectedText: '2027-01-10', bg: () => theme.badgeHighBg, fg: () => theme.badgeHighColor },
    { dueDate: '2027-01-20', expectedText: '2027-01-20', bg: () => theme.badgeBg, fg: () => theme.textSecondary },
  ])('colors slot due date pill for $dueDate relative to today', ({ dueDate, expectedText, bg, fg }) => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2027-01-10T12:00:00'));
    try {
      const spy = createContextSpy();
      const wideRect: Rect = { x: 0, y: 0, width: 320, height: 60 };
      drawTimetableSlotCard(spy.ctx, wideRect, {
        issueId: 10,
        subject: 'Due slot',
        dueDate,
        timeRangeLabel: '10:00–10:30 (30m)',
      }, theme, 13);

      expect(spy.fillStyles).toContain(bg());
      expect(spy.textFills).toContainEqual({ text: expectedText, fillStyle: fg() });
    } finally {
      vi.useRealTimers();
    }
  });

  it('falls back cleanly when priorityIndex is null or omitted on slots', () => {
    const spy = createContextSpy();
    const wideRect: Rect = { x: 0, y: 0, width: 320, height: 60 };
    drawTimetableSlotCard(spy.ctx, wideRect, {
      issueId: 10,
      subject: 'Default priority slot',
      priorityName: 'Normal',
      priorityIndex: null,
      dueDate: null,
      timeRangeLabel: '10:00–10:30 (30m)',
    }, theme, 13);

    expect(spy.fillStyles).toContain(theme.priorityPalette[1]!.bg);
    expect(spy.textFills).toContainEqual({ text: 'Normal', fillStyle: theme.priorityPalette[1]!.fg });
  });

  it('draws light-theme slot card with white background, #cbd5e1 1px border, drop shadow, and 3px left accent', () => {
    const spy = createContextSpy();
    drawTimetableSlotCard(spy.ctx, tallRect, {
      issueId: 21,
      subject: 'Styled slot',
      trackerId: 1,
      timeRangeLabel: '09:00–10:00 (60m)',
    }, theme, 13, 'light');

    expect(spy.fillShadows[0]).toEqual({
      fillStyle: '#ffffff',
      shadowColor: 'rgba(15, 23, 42, 0.08)',
      shadowBlur: 3,
      shadowOffsetX: 0,
      shadowOffsetY: 1,
    });
    expect(spy.strokeRecords).toContainEqual({ strokeStyle: '#cbd5e1', lineWidth: 1 });
    expect(spy.fillRectCalls[0]?.width).toBe(3);
    expect(spy.fillRectCalls[0]?.shadowBlur).toBe(0);
  });

  it('keeps focus timer and overlap border highlights ahead of the default #cbd5e1 border', () => {
    const focusSpy = createContextSpy();
    drawTimetableSlotCard(focusSpy.ctx, tallRect, {
      issueId: 22,
      subject: 'Focused',
      timeRangeLabel: '09:00–10:00 (60m)',
      activeTimerMode: 'focus',
    }, theme, 13, 'light');

    const overlapSpy = createContextSpy();
    drawTimetableSlotCard(overlapSpy.ctx, tallRect, {
      issueId: 23,
      subject: 'Overlapping',
      timeRangeLabel: '09:00–10:00 (60m)',
      isOverlapping: true,
    }, theme, 13, 'light');

    expect(focusSpy.strokeRecords).toContainEqual({ strokeStyle: theme.primary, lineWidth: 2 });
    expect(overlapSpy.strokeRecords).toContainEqual({ strokeStyle: theme.warn, lineWidth: 1.5 });
  });

  it('uses dark theme surface and border fallbacks instead of light slot colors when colorTheme is dark', () => {
    const darkTheme: CanvasTheme = { ...theme, bgMain: '#0b0f19', surface: '#1e293b', border: '#3b4758', borderStrong: '#4e5d73' };
    const spy = createContextSpy();
    drawTimetableSlotCard(spy.ctx, tallRect, {
      issueId: 24,
      subject: 'Dark slot',
      timeRangeLabel: '09:00–10:00 (60m)',
    }, darkTheme, 13, 'dark');

    expect(spy.fillShadows[0]?.fillStyle).toBe('#1e293b');
    expect(spy.strokeRecords).toContainEqual({ strokeStyle: '#4e5d73', lineWidth: 1 });
  });
});

describe('resolveTimetableVisualPalette and drawCurrentTimeLine', () => {
  const theme = makeTheme();

  it('exposes theme.danger as currentTimeLine in both light and dark palettes', () => {
    const darkTheme: CanvasTheme = { ...theme, danger: '#f87171' };

    expect(resolveTimetableVisualPalette(theme, 'light').currentTimeLine).toBe(theme.danger);
    expect(resolveTimetableVisualPalette(darkTheme, 'dark').currentTimeLine).toBe('#f87171');
  });

  it('draws a solid horizontal line and left-end dot in the requested color', () => {
    const spy = createContextSpy();

    drawCurrentTimeLine(spy.ctx, { x: 376, width: 572, y: 147, color: '#ef4444' });

    expect(spy.ctx.moveTo).toHaveBeenCalledWith(376, 147);
    expect(spy.ctx.lineTo).toHaveBeenCalledWith(948, 147);
    expect(spy.strokeRecords).toContainEqual({ strokeStyle: '#ef4444', lineWidth: 2 });
    expect(spy.ctx.arc).toHaveBeenCalledWith(376, 147, 4, 0, Math.PI * 2);
    expect(spy.fillStyles).toContain('#ef4444');
  });

  it.each([0, -20])('skips drawing when width is non-positive (%d)', (width) => {
    const spy = createContextSpy();

    drawCurrentTimeLine(spy.ctx, { x: 376, width, y: 147, color: '#ef4444' });

    expect(spy.strokeRecords).toEqual([]);
    expect(spy.fillStyles).toEqual([]);
    expect(spy.ctx.arc).not.toHaveBeenCalled();
  });
});
