import { describe, expect, it, vi } from 'vitest';
import type { BoardData, Issue } from '../types';
import { buildTrackerCatalog } from '../../model/issue/issue';
import type { Rect } from './canvasGeometry';
import {
  DARK_PRIORITY_PALETTE,
  drawTimetableCard,
  drawTimetableSlotCard,
  LIGHT_PRIORITY_PALETTE,
  type CanvasTheme,
} from './CanvasDrawing';
import { getMetrics } from './metrics';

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
    fillRect: vi.fn(),
    setLineDash: vi.fn(),
    fill: vi.fn(() => {
      fillStyles.push(String(ctx.fillStyle));
    }),
    stroke: vi.fn(() => {
      strokeStyles.push(String(ctx.strokeStyle));
    }),
    fillText: vi.fn((text: string) => {
      drawnTexts.push(text);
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
    shadowOffsetY: 0,
    globalAlpha: 1,
  };
  return {
    ctx: ctx as unknown as CanvasRenderingContext2D,
    drawnTexts,
    strokeStyles,
    fillStyles,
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

    expect(hits).toEqual({ playButton: null, removeButton: null, resizeHandle: null });
    expect(spy.drawnTexts).toEqual([]);
    expect(spy.fillStyles).toEqual([]);
    expect(spy.strokeStyles).toEqual([]);
  });
});
