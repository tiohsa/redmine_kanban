// @vitest-environment jsdom

import React from 'react';
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BoardData, Issue } from '../types';
import { CanvasBoard, makeSubtaskSignature, measureCardHeightCached, type CanvasBoardHandle } from './CanvasBoard';
import { layoutCardMetadata } from './canvasMetadata';
import { getMetrics } from './metrics';
import { buildBoardState } from './state';
import * as hitTestIndex from './HitTestIndex';
import * as canvasGeometry from './canvasGeometry';
import { measureSingleLineCardHeight } from './BoardLayout';
import { DARK_PRIORITY_PALETTE, LIGHT_PRIORITY_PALETTE, readTheme } from './CanvasDrawing';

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
    lists: { assignees: [], trackers: [], priorities: [], projects: [], viewable_projects: [], creatable_projects: [] },
    issues: [issue],
    labels: {},
  };
}

function createCanvasContext(): CanvasRenderingContext2D {
  const noop = () => { };
  return {
    save: noop,
    restore: noop,
    setTransform: noop,
    scale: noop,
    translate: noop,
    clearRect: noop,
    fillRect: noop,
    beginPath: noop,
    moveTo: noop,
    lineTo: noop,
    stroke: noop,
    fill: noop,
    fillText: noop,
    measureText: (text: string) => ({ width: text.length * 7 }) as TextMetrics,
    arc: noop,
    closePath: noop,
    quadraticCurveTo: noop,
  } as unknown as CanvasRenderingContext2D;
}

function createCanvasContextWithSpies() {
  const noop = vi.fn();
  const context = {
    save: vi.fn(),
    restore: vi.fn(),
    setTransform: vi.fn(),
    scale: vi.fn(),
    translate: vi.fn(),
    clearRect: vi.fn(),
    fillRect: vi.fn(),
    beginPath: vi.fn(),
    moveTo: vi.fn(),
    lineTo: vi.fn(),
    stroke: vi.fn(),
    fill: vi.fn(),
    fillText: vi.fn(),
    measureText: (text: string) => ({ width: text.length * 7 }) as TextMetrics,
    arc: noop,
    closePath: noop,
    quadraticCurveTo: noop,
  } as unknown as CanvasRenderingContext2D & {
    fillText: ReturnType<typeof vi.fn>;
    lineTo: ReturnType<typeof vi.fn>;
    setTransform: ReturnType<typeof vi.fn>;
    fillRect: ReturnType<typeof vi.fn>;
    translate: ReturnType<typeof vi.fn>;
  };
  return context;
}

function setDevicePixelRatio(value: number) {
  Object.defineProperty(window, 'devicePixelRatio', {
    configurable: true,
    value,
  });
}

function performFullDrag(canvas: HTMLCanvasElement, pointerId: number, startX = 200, endX = 500) {
  fireEvent.pointerDown(canvas, { clientX: startX, clientY: 100, pointerId });
  fireEvent.pointerMove(canvas, { clientX: endX, clientY: 100, pointerId });
  fireEvent.pointerUp(canvas, { clientX: endX, clientY: 100, pointerId });
}

class ResizeObserverMock {
  static latest: ResizeObserverMock | null = null;
  private target: Element | null = null;

  constructor(private readonly callback: ResizeObserverCallback) {
    ResizeObserverMock.latest = this;
  }

  observe(target: Element) {
    this.target = target;
    this.resize(800, 600);
  }

  resize(width: number, height: number) {
    if (!this.target) return;
    this.callback(
      [
        {
          target: this.target,
          contentRect: {
            x: 0,
            y: 0,
            top: 0,
            left: 0,
            right: width,
            bottom: height,
            width,
            height,
            toJSON: () => ({}),
          } as DOMRectReadOnly,
        } as ResizeObserverEntry,
      ],
      this as unknown as ResizeObserver,
    );
  }

  disconnect() { }
  unobserve() { }
}

describe('CanvasBoard cursor lifecycle', () => {
  beforeEach(() => {
    setDevicePixelRatio(1);
    vi.stubGlobal('PointerEvent', MouseEvent);
    vi.stubGlobal('ResizeObserver', ResizeObserverMock);
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
      return window.setTimeout(() => cb(performance.now()), 0);
    });
    vi.stubGlobal('cancelAnimationFrame', (id: number) => {
      window.clearTimeout(id);
    });

    Object.defineProperty(document, 'fonts', {
      configurable: true,
      value: { ready: Promise.resolve() },
    });

    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => createCanvasContext());

    Object.defineProperty(HTMLCanvasElement.prototype, 'setPointerCapture', {
      configurable: true,
      value: vi.fn(),
    });
    Object.defineProperty(HTMLCanvasElement.prototype, 'releasePointerCapture', {
      configurable: true,
      value: vi.fn(),
    });
    Object.defineProperty(HTMLElement.prototype, 'getBoundingClientRect', {
      configurable: true,
      value() {
        return {
          x: 0,
          y: 0,
          top: 0,
          left: 0,
          right: 800,
          bottom: 600,
          width: 800,
          height: 600,
          toJSON: () => ({}),
        };
      },
    });
  });

afterEach(() => {
  if (vi.isFakeTimers()) {
    vi.clearAllTimers();
  }

  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

  it('does not render the right-side priority and progress panel', () => {
    const issue = makeIssue(15, { priority_id: 2, done_ratio: 20 });
    const data = makeBoardData(issue);
    data.labels = { issue_priority: 'Priority', issue_done_ratio: 'Done Ratio', issue_subject: 'Issue' };
    const { container } = render(<CanvasBoard data={data}
      state={buildBoardState(data, data.issues, [{ field: 'updated', direction: 'desc' }], new Map())}
      canMove canCreate onCommand={vi.fn()} onCreate={vi.fn()} onEdit={vi.fn()} onView={vi.fn()}
      onDelete={vi.fn()} onEditClick={vi.fn()} labels={data.labels}
      onPriorityClick={vi.fn()} onProgressClick={vi.fn()} />);
    expect(container.querySelector('.rk-board-keyboard-actions')).toBeNull();
    expect(container.querySelector('details')).toBeNull();
  });
  it('keeps a visible assignee representation when a long tracker consumes narrow-card width', () => {
    const layout = layoutCardMetadata(createCanvasContext(), {
      contentX: 13,
      rightX: 164,
      idText: '#12',
      trackerName: 'Very long tracker name',
      assigneeName: '担当者名',
    });

    expect(layout.tracker?.text).toBeTruthy();
    expect(layout.assignee?.text).toBeTruthy();
    expect(layout.assignee?.text).not.toBe('...');
    expect(layout.assignee?.text).toContain('担');

    for (const segment of [layout.id, layout.tracker, layout.assignee].filter(Boolean)) {
      expect(segment!.x + segment!.width).toBeLessThanOrEqual(164);
    }
    expect(layout.assignee!.x).toBeGreaterThan(layout.tracker!.x + layout.tracker!.width);
  });

  it('does not collapse the assignee to an ellipsis on a fit-to-width card', async () => {
    const issue = makeIssue(13, { assigned_to_name: '担当者名' });
    const baseData = makeBoardData(issue);
    const data = {
      ...baseData,
      lists: { ...baseData.lists, trackers: [{ id: 1, name: 'Very long tracker name' }] },
    };
    const state = buildBoardState(data, data.issues, [{ field: 'updated', direction: 'desc' }], new Map());
    const context = createCanvasContextWithSpies();
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => context);

    render(
      <CanvasBoard
        data={data}
        state={state}
        fitMode="width"
        canMove
        canCreate
        onCommand={vi.fn()}
        onCreate={vi.fn()}
        onEdit={vi.fn()}
        onView={vi.fn()}
        onDelete={vi.fn()}
        onEditClick={vi.fn()}
        labels={data.labels}
      />,
    );

    await waitFor(() => {
      expect(context.fillText).toHaveBeenCalledWith(expect.stringContaining('担'), expect.any(Number), expect.any(Number));
    });
    expect(context.fillText).not.toHaveBeenCalledWith('...', expect.any(Number), expect.any(Number));
  });

  it.each([
    { dueDate: null, canEdit: true, busy: false },
    { dueDate: undefined, canEdit: true, busy: false },
    { dueDate: null, canEdit: false, busy: false },
    { dueDate: null, canEdit: true, busy: true },
    { dueDate: '2026-09-26', canEdit: true, busy: false },
    { dueDate: '2026-09-21', canEdit: true, busy: false },
    { dueDate: '2026-09-18', canEdit: true, busy: false },
    { dueDate: '2026-09-26', canEdit: false, busy: false },
    { dueDate: '2026-09-26', canEdit: true, busy: true },
  ])('renders and routes date badges with existing permission and busy guards: %j', async ({ dueDate, canEdit, busy }) => {
    vi.setSystemTime(new Date('2026-09-19T12:00:00'));
    const issue = makeIssue(14, {
      due_date: dueDate,
      permissions: { can_move: true, can_edit: canEdit, can_delete: true, can_edit_done_ratio: true },
    });
    const data = makeBoardData(issue);
    const state = buildBoardState(data, data.issues, [{ field: 'updated', direction: 'desc' }], new Map());
    const context = createCanvasContextWithSpies();
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => context);
    const rectMap = hitTestIndex.createRectMap();
    vi.spyOn(hitTestIndex, 'createRectMap').mockReturnValue(rectMap);
    const onDateClick = vi.fn();
    const onView = vi.fn();
    const onCommand = vi.fn();
    const { container } = render(<CanvasBoard data={data} state={state} canMove canCreate
      onCommand={onCommand} onCreate={vi.fn()} onEdit={vi.fn()} onView={onView} onDelete={vi.fn()}
      onEditClick={vi.fn()} labels={data.labels} onDateClick={onDateClick}
      busyIssueIds={busy ? new Set([issue.id]) : undefined} />);

    await waitFor(() => expect(context.fillText).toHaveBeenCalledWith(issue.subject, expect.any(Number), expect.any(Number)));
    const badge = rectMap.dateBadges.get(issue.id);
    if (dueDate == null && !canEdit) {
      expect(badge).toBeUndefined();
      expect(context.fillText).not.toHaveBeenCalledWith('calendar_today', expect.any(Number), expect.any(Number));
      return;
    }

    expect(context.fillText).toHaveBeenCalledWith('calendar_today', expect.any(Number), expect.any(Number));
    expect(badge).toMatchObject({ width: expect.any(Number), height: expect.any(Number) });
    if (dueDate) {
      const expectedText = dueDate === '2026-09-18' ? `!${dueDate}` : dueDate;
      expect(context.fillText).toHaveBeenCalledWith(expectedText, expect.any(Number), expect.any(Number));
    }
    const point = { x: badge!.x + badge!.width / 2, y: badge!.y + badge!.height / 2 };
    expect(hitTestIndex.hitTest(point, rectMap, data)).toEqual({ kind: 'date', issueId: issue.id });
    const canvas = container.querySelector('canvas.rk-canvas')!;
    fireEvent.pointerDown(canvas, { clientX: point.x, clientY: point.y });
    expect(onDateClick.mock.calls).toEqual(canEdit && !busy ? [[issue.id, dueDate ?? null, point.x, point.y, point]] : []);
    expect(onView).not.toHaveBeenCalled();
    expect(onCommand).not.toHaveBeenCalled();
  });

  it('moves a date anchor with virtual board scroll and hides it beyond the viewport', async () => {
    const issues = Array.from({ length: 30 }, (_, index) => makeIssue(index + 1));
    const data = makeBoardData(issues[0]);
    data.issues = issues;
    data.columns = Array.from({ length: 5 }, (_, index) => ({ id: index + 1, name: `Column ${index}`, is_closed: false, count: 0 }));
    const state = buildBoardState(data, issues, [{ field: 'updated', direction: 'desc' }], new Map());
    const ref = React.createRef<CanvasBoardHandle>();
    const onViewportChange = vi.fn();
    const { container } = render(<CanvasBoard ref={ref} data={data} state={state} canMove canCreate
      onCommand={vi.fn()} onCreate={vi.fn()} onEdit={vi.fn()} onView={vi.fn()} onDelete={vi.fn()}
      onEditClick={vi.fn()} labels={data.labels} onViewportChange={onViewportChange} />);
    const canvas = container.querySelector('canvas.rk-canvas')!;
    await waitFor(() => expect(canvas).toHaveProperty('height', 600));
    const point = { x: 300, y: 300 };
    expect(ref.current?.dateAnchorPosition(point)).toEqual(point);
    const callsBeforeScroll = onViewportChange.mock.calls.length;

    fireEvent.wheel(canvas, { deltaX: 50, deltaY: 50 });
    expect(ref.current?.dateAnchorPosition(point)).toEqual({ x: 250, y: 250 });
    expect(onViewportChange).toHaveBeenCalledTimes(callsBeforeScroll + 1);

    fireEvent.wheel(canvas, { deltaY: 500 });
    expect(ref.current?.dateAnchorPosition(point)).toBeNull();
    act(() => ref.current?.scrollToTop());
    expect(ref.current?.dateAnchorPosition(point)).toEqual(point);
  });

  it('keeps canvas identity and scroll offset while refreshing and after fresh data arrives', async () => {
    const makeWideBoard = (subject: string) => {
      const issues = Array.from({ length: 30 }, (_, index) => makeIssue(index + 1, { subject: `${subject} ${index + 1}` }));
      const data = makeBoardData(issues[0]!);
      data.issues = issues;
      data.columns = Array.from({ length: 5 }, (_, index) => ({ id: index + 1, name: `Column ${index + 1}`, is_closed: false, count: 0 }));
      return { data, state: buildBoardState(data, issues, [{ field: 'updated', direction: 'desc' }], new Map()) };
    };
    const initial = makeWideBoard('Initial');
    const fresh = makeWideBoard('Fresh');
    const context = createCanvasContextWithSpies();
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => context);
    const props = {
      canMove: true,
      canCreate: true,
      onCommand: vi.fn(),
      onCreate: vi.fn(),
      onEdit: vi.fn(),
      onView: vi.fn(),
      onDelete: vi.fn(),
      onEditClick: vi.fn(),
    };
    const { container, rerender } = render(
      <CanvasBoard data={initial.data} state={initial.state} refreshing={false} labels={initial.data.labels} {...props} />,
    );
    const canvas = container.querySelector('canvas.rk-canvas')!;
    await waitFor(() => expect(canvas).toHaveProperty('height', 600));

    context.translate.mockClear();
    fireEvent.wheel(canvas, { deltaX: 100, deltaY: 0 });
    await waitFor(() => expect(context.translate).toHaveBeenCalledWith(-100, -0));

    context.translate.mockClear();
    rerender(<CanvasBoard data={initial.data} state={initial.state} refreshing labels={initial.data.labels} {...props} />);
    expect(container.querySelector('canvas.rk-canvas')).toBe(canvas);
    await waitFor(() => expect(context.translate).toHaveBeenCalledWith(-100, -0));

    context.translate.mockClear();
    fireEvent.wheel(canvas, { deltaX: 50, deltaY: 0 });
    await waitFor(() => expect(context.translate).toHaveBeenCalledWith(-150, -0));

    context.translate.mockClear();
    rerender(<CanvasBoard data={fresh.data} state={fresh.state} refreshing={false} labels={fresh.data.labels} {...props} />);
    expect(container.querySelector('canvas.rk-canvas')).toBe(canvas);
    await waitFor(() => expect(context.translate).toHaveBeenCalledWith(-150, -0));
  });

  it('notifies after a resized fit-to-width board changes scale', async () => {
    const issue = makeIssue(31);
    const data = makeBoardData(issue);
    data.columns = Array.from({ length: 5 }, (_, index) => ({ id: index + 1, name: `Column ${index}`, is_closed: false, count: 0 }));
    const state = buildBoardState(data, data.issues, [{ field: 'updated', direction: 'desc' }], new Map());
    const ref = React.createRef<CanvasBoardHandle>();
    const onViewportChange = vi.fn();
    render(<CanvasBoard ref={ref} data={data} state={state} canMove canCreate fitMode="width"
      onCommand={vi.fn()} onCreate={vi.fn()} onEdit={vi.fn()} onView={vi.fn()} onDelete={vi.fn()}
      onEditClick={vi.fn()} labels={data.labels} onViewportChange={onViewportChange} />);
    const point = { x: 300, y: 300 };
    await waitFor(() => expect(onViewportChange).toHaveBeenCalled());
    const original = ref.current!.dateAnchorPosition(point)!;
    const callsBeforeResize = onViewportChange.mock.calls.length;

    act(() => ResizeObserverMock.latest?.resize(600, 600));
    await waitFor(() => expect(ref.current!.dateAnchorPosition(point)!.x).toBeLessThan(original.x));
    expect(onViewportChange.mock.calls.length).toBeGreaterThan(callsBeforeResize);
  });

  it.each(['none', 'width'] as const)('keeps empty date badges between priority, aging and progress in %s fit mode', async (fitMode) => {
    const issue = makeIssue(15, { due_date: null, priority_id: 2, priority_name: 'Normal', aging_days: 3, done_ratio: 20 });
    const data = makeBoardData(issue);
    data.columns.push(
      { id: 3, name: 'Review', is_closed: false, count: 0 },
      { id: 4, name: 'Other', is_closed: false, count: 0 },
    );
    const context = createCanvasContextWithSpies();
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => context);
    const rectMap = hitTestIndex.createRectMap();
    vi.spyOn(hitTestIndex, 'createRectMap').mockReturnValue(rectMap);
    const onPriorityClick = vi.fn();
    const onProgressClick = vi.fn();
    const onDateClick = vi.fn();
    const props = { data, state: buildBoardState(data, data.issues, [{ field: 'updated', direction: 'desc' }], new Map()), fitMode,
      canMove: true, canCreate: true, onCommand: vi.fn(), onCreate: vi.fn(), onEdit: vi.fn(), onView: vi.fn(),
      onDelete: vi.fn(), onEditClick: vi.fn(), labels: data.labels, onPriorityClick, onProgressClick, onDateClick };
    const { container, rerender } = render(<CanvasBoard {...props} />);
    await waitFor(() => expect(rectMap.dateBadges.has(issue.id)).toBe(true));
    const badge = { ...rectMap.dateBadges.get(issue.id)! };
    const card = { ...rectMap.cards.get(issue.id)! };
    const priority = rectMap.priorityBadges.get(issue.id)!;
    const date = rectMap.dateBadges.get(issue.id)!;
    const progress = rectMap.progressDonuts.get(issue.id)!;
    expect(badge.x).toBe(priority.x + priority.width + 8);
    expect(badge.y).toBe(priority.y);
    expect(badge.x + badge.width).toBeLessThan(progress.x);
    const age = context.fillText.mock.calls.find(([text]) => text === '3d');
    expect(age?.[0]).toBe('3d');
    expect(age![1]).toBeGreaterThan(badge.x + badge.width);
    expect(age![1] + context.measureText('3d').width).toBeLessThan(progress.x);

    const canvas = container.querySelector('canvas.rk-canvas')!;
    for (const region of [priority, date, progress]) {
      fireEvent.pointerDown(canvas, { clientX: region.x + region.width / 2, clientY: region.y + region.height / 2 });
    }
    expect(onPriorityClick).toHaveBeenCalledWith(issue.id, 2, expect.any(Number), expect.any(Number), canvas);
    expect(onDateClick).toHaveBeenCalledWith(issue.id, null, expect.any(Number), expect.any(Number), expect.any(Object));
    expect(onProgressClick).toHaveBeenCalledWith(issue.id, 20, expect.any(Number), expect.any(Number), canvas);

    const datedData = { ...data, issues: [{ ...issue, due_date: '2099-09-26' }] };
    context.fillText.mockClear();
    rerender(<CanvasBoard {...props} data={datedData} state={buildBoardState(datedData, datedData.issues, [{ field: 'updated', direction: 'desc' }], new Map())} />);
    await waitFor(() => expect(context.fillText).toHaveBeenCalledWith('calendar_today', expect.any(Number), expect.any(Number)));
    expect(rectMap.cards.get(issue.id)).toEqual(card);
    expect(rectMap.dateBadges.get(issue.id)).toMatchObject({ x: badge.x, y: badge.y, height: badge.height });
  });

  it('keeps an empty date badge when a long priority leaves insufficient width', async () => {
    const issue = makeIssue(16, { due_date: null, priority_id: 2, priority_name: 'Very long priority name', done_ratio: 20 });
    const data = makeBoardData(issue);
    const context = createCanvasContextWithSpies();
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => context);
    const rectMap = hitTestIndex.createRectMap();
    vi.spyOn(hitTestIndex, 'createRectMap').mockReturnValue(rectMap);
    render(<CanvasBoard data={data} state={buildBoardState(data, data.issues, [{ field: 'updated', direction: 'desc' }], new Map())} canMove canCreate
      onCommand={vi.fn()} onCreate={vi.fn()} onEdit={vi.fn()} onView={vi.fn()} onDelete={vi.fn()}
      onEditClick={vi.fn()} labels={data.labels} onDateClick={vi.fn()} />);
    await waitFor(() => expect(rectMap.progressDonuts.has(issue.id)).toBe(true));
    const priority = rectMap.priorityBadges.get(issue.id);
    const date = rectMap.dateBadges.get(issue.id);
    const progress = rectMap.progressDonuts.get(issue.id)!;
    expect(priority).toMatchObject({ width: expect.any(Number), height: expect.any(Number) });
    expect(date).toMatchObject({ width: expect.any(Number), height: expect.any(Number) });
    expect(priority!.x + priority!.width + 8).toBeLessThanOrEqual(date!.x);
    expect(date!.x + date!.width).toBeLessThanOrEqual(progress.x);
    expect(context.fillText).toHaveBeenCalledWith('calendar_today', expect.any(Number), expect.any(Number));
  });

  it('shows only the subject in single-line cards', async () => {
    const issue = makeIssue(17, {
      subject: 'Single-line subject',
      due_date: '2099-09-26',
      priority_id: 2,
      priority_name: 'Normal',
      done_ratio: 75,
      subtasks: [{ id: 18, subject: 'Child should be hidden', status_id: 1, is_closed: false }],
    });
    const data = makeBoardData(issue);
    const state = buildBoardState(data, data.issues, [{ field: 'updated', direction: 'desc' }], new Map());
    const context = createCanvasContextWithSpies();
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => context);
    const rectMap = hitTestIndex.createRectMap();
    vi.spyOn(hitTestIndex, 'createRectMap').mockReturnValue(rectMap);
    const { container } = render(
      <CanvasBoard
        data={data}
        state={state}
        cardDisplayMode="single_line"
        fitMode="width"
        canMove
        canCreate
        onCommand={vi.fn()}
        onCreate={vi.fn()}
        onEdit={vi.fn()}
        onView={vi.fn()}
        onDelete={vi.fn()}
        onEditClick={vi.fn()}
        labels={data.labels}
      />,
    );

    await waitFor(() => expect(rectMap.cards.has(issue.id)).toBe(true));
    const card = rectMap.cards.get(issue.id)!;
    const subject = rectMap.cardSubjects.get(issue.id)!;

    expect(card.height).toBe(34);
    expect(subject).toMatchObject({ width: expect.any(Number), height: expect.any(Number) });
    expect(rectMap.priorityBadges.get(issue.id)).toBeUndefined();
    expect(rectMap.dateBadges.get(issue.id)).toBeUndefined();
    expect(rectMap.progressDonuts.get(issue.id)).toBeUndefined();
    expect(rectMap.subtaskAreas.get(issue.id)).toBeUndefined();
    expect(context.fillText).not.toHaveBeenCalledWith(`#${issue.id}`, expect.any(Number), expect.any(Number));
    expect(context.fillText).toHaveBeenCalledWith(issue.subject, expect.any(Number), expect.any(Number));
    expect(container.querySelector('canvas.rk-canvas')).toBeTruthy();
  });

  it('centers the single-line closed-title strikethrough', async () => {
    const issue = makeIssue(18, { subject: 'Closed single-line subject', status_id: 2, is_closed: true });
    const data = makeBoardData(issue);
    const state = buildBoardState(data, data.issues, [{ field: 'updated', direction: 'desc' }], new Map());
    const context = createCanvasContextWithSpies();
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => context);

    render(
      <CanvasBoard data={data} state={state} cardDisplayMode="single_line"
        canMove canCreate onCommand={vi.fn()} onCreate={vi.fn()} onEdit={vi.fn()} onView={vi.fn()}
        onDelete={vi.fn()} onEditClick={vi.fn()} labels={data.labels} />,
    );

    await waitFor(() => expect(context.fillText).toHaveBeenCalledWith(issue.subject, expect.any(Number), expect.any(Number)));
    const subjectTextCall = context.fillText.mock.calls.find(([text]) => text === issue.subject);
    expect(subjectTextCall).toBeTruthy();
    const [, subjectX, subjectY] = subjectTextCall as [string, number, number];
    expect(context.lineTo).toHaveBeenCalledWith(subjectX + issue.subject.length * 7, subjectY);
  });

  it.each([
    { isClosed: false, expectedY: 'underline' },
    { isClosed: true, expectedY: 'both' },
  ] as const)('separates single-line hover underline from closed strikethrough: %j', async ({ isClosed, expectedY }) => {
    const issue = makeIssue(19, { subject: 'Hover subject', status_id: isClosed ? 2 : 1, is_closed: isClosed });
    const data = makeBoardData(issue);
    const state = buildBoardState(data, data.issues, [{ field: 'updated', direction: 'desc' }], new Map());
    const context = createCanvasContextWithSpies();
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => context);
    const rectMap = hitTestIndex.createRectMap();
    vi.spyOn(hitTestIndex, 'createRectMap').mockReturnValue(rectMap);

    const { container } = render(
      <CanvasBoard data={data} state={state} cardDisplayMode="single_line"
        canMove canCreate onCommand={vi.fn()} onCreate={vi.fn()} onEdit={vi.fn()} onView={vi.fn()}
        onDelete={vi.fn()} onEditClick={vi.fn()} labels={data.labels} />,
    );

    await waitFor(() => expect(rectMap.cardSubjects.has(issue.id)).toBe(true));
    const subject = rectMap.cardSubjects.get(issue.id)!;
    const subjectX = subject.x;
    const subjectWidth = issue.subject.length * 7;
    const subjectY = subject.y + subject.height / 2;
    const centerY = subjectY;
    const underlineY = centerY + 13 * 0.5 + 1;
    context.lineTo.mockClear();
    fireEvent.pointerMove(container.querySelector('canvas.rk-canvas')!, {
      clientX: subject.x + 2,
      clientY: subject.y + subject.height / 2,
    });

    await waitFor(() => expect(context.lineTo).toHaveBeenCalledWith(subjectX + subjectWidth, underlineY));
    const centerLineDrawn = context.lineTo.mock.calls.some(([x, y]) => x === subjectX + subjectWidth && y === centerY);
    expect(centerLineDrawn).toBe(expectedY === 'both');
  });

  it.each([
    { cardDisplayMode: 'single_line', fontSize: 30, fitMode: 'none', detailed: false },
    { cardDisplayMode: 'single_line', fontSize: 10, fitMode: 'width', detailed: false },
    { cardDisplayMode: 'standard', fontSize: 13, fitMode: 'none', detailed: false },
    { cardDisplayMode: 'standard', fontSize: 30, fitMode: 'none', detailed: true },
    { cardDisplayMode: 'standard', fontSize: 30, fitMode: 'width', detailed: true },
  ] as const)('matches normal and drag overlay heights through drop: %j', async ({ cardDisplayMode, fontSize, fitMode, detailed }) => {
    const issue = makeIssue(1, detailed ? {
      subject: 'A long subject that wraps onto a second line in the card',
      project: { id: 2, name: 'External' },
      subtasks: [{ id: 2, subject: 'Child', status_id: 1, is_closed: false }],
    } : {});
    const data = makeBoardData(issue);
    const state = buildBoardState(data, data.issues, [{ field: 'updated', direction: 'desc' }], new Map());
    const rectMap = hitTestIndex.createRectMap();
    vi.spyOn(hitTestIndex, 'createRectMap').mockReturnValue(rectMap);
    const roundedRect = vi.spyOn(canvasGeometry, 'roundedRect');
    const onCommand = vi.fn(() => true);
    const { container } = render(
      <CanvasBoard data={data} state={state} canMove canCreate
        cardDisplayMode={cardDisplayMode} fontSize={fontSize} fitMode={fitMode}
        onCommand={onCommand} onCreate={vi.fn()} onEdit={vi.fn()} onView={vi.fn()}
        onDelete={vi.fn()} onEditClick={vi.fn()} labels={data.labels} />,
    );
    const canvas = container.querySelector('canvas.rk-canvas') as HTMLCanvasElement;
    await waitFor(() => expect(rectMap.cards.has(issue.id)).toBe(true));
    const card = rectMap.cards.get(issue.id)!;
    const metrics = getMetrics(fontSize);
    const expectedHeight = cardDisplayMode === 'single_line'
      ? measureSingleLineCardHeight(fontSize)
      : metrics.cardBaseHeight + (detailed ? (fontSize - 2 + 7) + (fontSize + 3) + 20 + metrics.subtaskHeight : 0);
    expect(card.height).toBe(expectedHeight);

    const target = rectMap.cells.get('2:none')!;
    const end = { clientX: target.x + target.width / 2, clientY: card.y + 10, pointerId: 1 };
    roundedRect.mockClear();
    // Start on the card body outside the subject and action hit areas.
    fireEvent.pointerDown(canvas, { clientX: card.x + card.width - 2, clientY: card.y + 2, pointerId: 1 });
    fireEvent.pointerMove(canvas, end);
    await waitFor(() => expect(roundedRect).toHaveBeenCalledWith(
      expect.anything(), end.clientX - 20, end.clientY - 20, card.width, card.height, 8,
    ));
    expect(onCommand).not.toHaveBeenCalled();

    roundedRect.mockClear();
    fireEvent.pointerUp(canvas, end);
    expect(onCommand).toHaveBeenCalledExactlyOnceWith({
      type: 'move_issue', issueId: issue.id, statusId: 2, laneId: 'none', assignedToId: null, priorityId: null,
    });
    await waitFor(() => expect(roundedRect).toHaveBeenCalledWith(
      expect.anything(), target.x + metrics.cellPadding, target.y + metrics.cellPadding, card.width, card.height, 8,
    ));
  });

  it('routes single-line subject clicks and hover actions to the issue', async () => {
    const issue = makeIssue(1, { can_log_time: true });
    const data = makeBoardData(issue);
    const state = buildBoardState(data, data.issues, [{ field: 'updated', direction: 'desc' }], new Map());
    const rectMap = hitTestIndex.createRectMap();
    vi.spyOn(hitTestIndex, 'createRectMap').mockReturnValue(rectMap);
    const onView = vi.fn();
    const onEdit = vi.fn();
    const onDelete = vi.fn();
    const onWorkTimer = vi.fn();
    const onCommand = vi.fn();
    const { container } = render(
      <CanvasBoard data={data} state={state} canMove canCreate cardDisplayMode="single_line"
        onCommand={onCommand} onCreate={vi.fn()} onEdit={onEdit} onView={onView}
        onDelete={onDelete} onEditClick={vi.fn()} onWorkTimer={onWorkTimer} labels={data.labels} />,
    );
    const canvas = container.querySelector('canvas.rk-canvas') as HTMLCanvasElement;
    await waitFor(() => expect(rectMap.cardSubjects.has(issue.id)).toBe(true));
    const subject = rectMap.cardSubjects.get(issue.id)!;
    fireEvent.pointerMove(canvas, { clientX: subject.x + 2, clientY: subject.y + subject.height / 2 });
    await waitFor(() => expect(rectMap.workTimerButtons.has(issue.id)).toBe(true));

    for (const [rects, callback] of [
      [rectMap.cardSubjects, onView], [rectMap.editButtons, onEdit],
      [rectMap.deleteButtons, onDelete], [rectMap.workTimerButtons, onWorkTimer],
    ] as const) {
      const rect = rects.get(issue.id)!;
      fireEvent.pointerDown(canvas, { clientX: rect.x + 2, clientY: rect.y + rect.height / 2 });
      expect(callback).toHaveBeenCalledExactlyOnceWith(issue.id);
    }
    expect(onCommand).not.toHaveBeenCalled();
  });

  it('resets active drag but keeps a committed drop across lost capture', async () => {
    const issue = makeIssue(1, { due_date: '2026-03-20' });
    const data = makeBoardData(issue);
    const state = buildBoardState(data, data.issues, [{ field: 'updated', direction: 'desc' }], new Map());
    const onCommand = vi.fn(() => true);

    const { container } = render(
      <CanvasBoard
        data={data}
        state={state}
        canMove
        canCreate
        onCommand={onCommand}
        onCreate={vi.fn()}
        onEdit={vi.fn()}
        onView={vi.fn()}
        onDelete={vi.fn()}
        onEditClick={vi.fn()}
        labels={data.labels}
      />,
    );

    const board = container.querySelector('.rk-canvas-board') as HTMLDivElement;
    const canvas = container.querySelector('canvas.rk-canvas') as HTMLCanvasElement;

    await waitFor(() => {
      expect(board.style.cursor).toBe('default');
    });
    await waitFor(() => {
      expect(canvas.width).toBeGreaterThan(0);
      expect(canvas.height).toBeGreaterThan(0);
    });

    fireEvent.pointerMove(canvas, { clientX: 200, clientY: 100, pointerId: 1 });
    await waitFor(() => {
      expect(board.style.cursor).toBe('move');
    });

    fireEvent.pointerDown(canvas, { clientX: 200, clientY: 100, pointerId: 1 });
    fireEvent.pointerMove(canvas, { clientX: 240, clientY: 100, pointerId: 1 });
    await waitFor(() => {
      expect(board.style.cursor).toBe('move');
    });

    fireEvent.pointerCancel(canvas, { clientX: 240, clientY: 100, pointerId: 1 });
    await waitFor(() => {
      expect(board.style.cursor).toBe('default');
    });

    fireEvent.pointerMove(canvas, { clientX: 200, clientY: 100, pointerId: 2 });
    await waitFor(() => {
      expect(board.style.cursor).toBe('move');
    });

    fireEvent.pointerDown(canvas, { clientX: 200, clientY: 100, pointerId: 2 });
    fireEvent.pointerMove(canvas, { clientX: 500, clientY: 100, pointerId: 2 });
    await waitFor(() => {
      expect(board.style.cursor).toBe('move');
    });

    fireEvent.pointerUp(canvas, { clientX: 500, clientY: 100, pointerId: 2 });
    expect(onCommand).toHaveBeenCalledWith({
      type: 'move_issue',
      issueId: 1,
      statusId: 2,
      laneId: 'none',
      assignedToId: null,
      priorityId: null,
    });
    await waitFor(() => {
      expect(board.style.cursor).toBe('default');
    });

    fireEvent(canvas, new Event('lostpointercapture', { bubbles: true }));
    await waitFor(() => {
      expect(board.style.cursor).toBe('default');
    });

    fireEvent.pointerLeave(canvas, { clientX: 500, clientY: 100, pointerId: 2 });
    fireEvent.pointerDown(canvas, { clientX: 200, clientY: 100, pointerId: 2 });
    fireEvent.pointerMove(canvas, { clientX: 500, clientY: 100, pointerId: 2 });
    fireEvent.pointerUp(canvas, { clientX: 500, clientY: 100, pointerId: 2 });
    expect(onCommand).toHaveBeenCalledTimes(1);

    fireEvent.pointerMove(canvas, { clientX: 500, clientY: 100, pointerId: 2 });
    await waitFor(() => {
      expect(board.style.cursor).toBe('default');
    });
  });

  it('cancels active drags and blocks card actions while refreshing', async () => {
    const issue = makeIssue(1);
    const data = makeBoardData(issue);
    const state = buildBoardState(data, data.issues, [{ field: 'updated', direction: 'desc' }], new Map());
    const rectMap = hitTestIndex.createRectMap();
    vi.spyOn(hitTestIndex, 'createRectMap').mockReturnValue(rectMap);
    const onCommand = vi.fn(() => true);
    const onView = vi.fn();
    const onEdit = vi.fn();
    const onDelete = vi.fn();
    const { container, rerender } = render(
      <CanvasBoard data={data} state={state} canMove canCreate refreshing={false}
        onCommand={onCommand} onCreate={vi.fn()} onEdit={onEdit} onView={onView}
        onDelete={onDelete} onEditClick={vi.fn()} labels={data.labels} />,
    );
    const board = container.querySelector('.rk-canvas-board') as HTMLDivElement;
    const canvas = container.querySelector('canvas.rk-canvas') as HTMLCanvasElement;
    await waitFor(() => expect(rectMap.cardSubjects.has(issue.id)).toBe(true));

    fireEvent.pointerDown(canvas, { clientX: 200, clientY: 100, pointerId: 1 });
    fireEvent.pointerMove(canvas, { clientX: 240, clientY: 100, pointerId: 1 });
    rerender(
      <CanvasBoard data={data} state={state} canMove canCreate refreshing
        onCommand={onCommand} onCreate={vi.fn()} onEdit={onEdit} onView={onView}
        onDelete={onDelete} onEditClick={vi.fn()} labels={data.labels} />,
    );

    expect(board.style.cursor).toBe('default');
    fireEvent.pointerUp(canvas, { clientX: 500, clientY: 100, pointerId: 1 });
    const subject = rectMap.cardSubjects.get(issue.id)!;
    fireEvent.pointerDown(canvas, {
      clientX: subject.x + 2,
      clientY: subject.y + subject.height / 2,
    });

    expect(onCommand).not.toHaveBeenCalled();
    expect(onView).not.toHaveBeenCalled();
    expect(onEdit).not.toHaveBeenCalled();
    expect(onDelete).not.toHaveBeenCalled();
  });

  it('does not retain a rejected command as a pending drop', async () => {
    const issue = makeIssue(1);
    const data = makeBoardData(issue);
    const state = buildBoardState(data, data.issues, [{ field: 'updated', direction: 'desc' }], new Map());
    const onCommand = vi.fn(() => false);
    const { container } = render(
      <CanvasBoard
        data={data}
        state={state}
        canMove
        canCreate
        onCommand={onCommand}
        onCreate={vi.fn()}
        onEdit={vi.fn()}
        onView={vi.fn()}
        onDelete={vi.fn()}
        onEditClick={vi.fn()}
        labels={data.labels}
      />,
    );
    const canvas = container.querySelector('canvas.rk-canvas') as HTMLCanvasElement;
    await waitFor(() => expect(canvas.width).toBeGreaterThan(0));

    for (const pointerId of [1, 2]) {
      fireEvent.pointerDown(canvas, { clientX: 200, clientY: 100, pointerId });
      fireEvent.pointerMove(canvas, { clientX: 500, clientY: 100, pointerId });
      fireEvent.pointerUp(canvas, { clientX: 500, clientY: 100, pointerId });
    }

    expect(onCommand).toHaveBeenCalledTimes(2);
  });

  it('keeps an accepted drop pending until exactly its two-second fallback, then allows another drag', async () => {
  const issue = makeIssue(1);
  const data = makeBoardData(issue);
  const state = buildBoardState(data, data.issues, [{ field: 'updated', direction: 'desc' }], new Map());
  const onCommand = vi.fn(() => true);

  const { container } = render(
    <CanvasBoard
      data={data}
      state={state}
      canMove
      canCreate
      onCommand={onCommand}
      onCreate={vi.fn()}
      onEdit={vi.fn()}
      onView={vi.fn()}
      onDelete={vi.fn()}
      onEditClick={vi.fn()}
      labels={data.labels}
    />,
  );

  const canvas = container.querySelector('canvas.rk-canvas') as HTMLCanvasElement;
  await waitFor(() => expect(canvas.width).toBeGreaterThan(0));

  vi.useFakeTimers();

  // t = 0
  performFullDrag(canvas, 1);
  expect(onCommand).toHaveBeenCalledTimes(1);

  // t = 1999
  await act(async () => {
    vi.advanceTimersByTime(1999);
  });

  performFullDrag(canvas, 2);
  expect(onCommand).toHaveBeenCalledTimes(1);

  // t = 2000
  await act(async () => {
    vi.advanceTimersByTime(1);
  });

  // fallbackによって予約されたCanvas再描画だけを処理
  await act(async () => {
    vi.advanceTimersToNextFrame();
  });

  performFullDrag(canvas, 3);
  expect(onCommand).toHaveBeenCalledTimes(2);
});

  it('separates target observation, previous timer cancellation, and the next drop fallback', async () => {
    const issue = makeIssue(1);
    const data = makeBoardData(issue);
    const oldState = buildBoardState(data, data.issues, [{ field: 'updated', direction: 'desc' }], new Map());
    const onCommand = vi.fn(() => true);
    const props = {
      data,
      canMove: true,
      canCreate: true,
      onCommand,
      onCreate: vi.fn(),
      onEdit: vi.fn(),
      onView: vi.fn(),
      onDelete: vi.fn(),
      onEditClick: vi.fn(),
      labels: data.labels,
    };
    const { container, rerender } = render(<CanvasBoard {...props} state={oldState} />);
    const canvas = container.querySelector('canvas.rk-canvas') as HTMLCanvasElement;
    await waitFor(() => expect(canvas.width).toBeGreaterThan(0));
    vi.useFakeTimers();
    const clearTimeoutSpy = vi.spyOn(window, 'clearTimeout');

    performFullDrag(canvas, 1);
    expect(onCommand).toHaveBeenCalledTimes(1);

    await act(async () => { vi.advanceTimersByTime(500); });
    clearTimeoutSpy.mockClear();
    const committedIssue = makeIssue(1, { status_id: 2 });
    const committedData = makeBoardData(committedIssue);
    await act(async () => {
      rerender(
        <CanvasBoard
          {...props}
          data={committedData}
          labels={committedData.labels}
          state={buildBoardState(committedData, committedData.issues, [{ field: 'updated', direction: 'desc' }], new Map())}
        />,
      );
    });
    expect(clearTimeoutSpy).toHaveBeenCalledTimes(1);

    // The test's RAF stub is a 0ms timeout; flush only that render callback,
    // never all pending timers (which could run fallback A).
    await act(async () => { vi.advanceTimersToNextTimer(); });
    performFullDrag(canvas, 2, 500, 200);
    expect(onCommand).toHaveBeenCalledTimes(2);

    await act(async () => { vi.advanceTimersByTime(1500); });
    performFullDrag(canvas, 3, 500, 200);
    expect(onCommand).toHaveBeenCalledTimes(2);

    await act(async () => { vi.advanceTimersByTime(499); });
    // Flush the final render callback and then B's own fallback timer.
    await act(async () => { vi.advanceTimersToNextTimer(); });
    await act(async () => { vi.advanceTimersToNextTimer(); });
    performFullDrag(canvas, 4, 500, 200);
    expect(onCommand).toHaveBeenCalledTimes(3);
  });

  it('draws workflow guidance for every rendered cell after drag threshold', async () => {
    const issue = makeIssue(1, { allowed_status_ids: [1, 2] });
    const baseData = makeBoardData(issue);
    const data = {
      ...baseData,
      columns: [
        { id: 1, name: 'New', is_closed: false, count: 1 },
        { id: 2, name: 'Doing', is_closed: false, count: 0 },
        { id: 3, name: 'Blocked', is_closed: false, count: 0 },
        { id: 4, name: 'Done', is_closed: true, count: 0 },
      ],
    };
    const state = buildBoardState(data, data.issues, [{ field: 'updated', direction: 'desc' }], new Map());
    const context = createCanvasContextWithSpies();
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => context);

    const { container } = render(
      <CanvasBoard
        data={data}
        state={state}
        canMove
        canCreate
        onCommand={vi.fn()}
        onCreate={vi.fn()}
        onEdit={vi.fn()}
        onView={vi.fn()}
        onDelete={vi.fn()}
        onEditClick={vi.fn()}
        labels={data.labels}
      />,
    );

    const canvas = container.querySelector('canvas.rk-canvas') as HTMLCanvasElement;
    await waitFor(() => expect(canvas.width).toBeGreaterThan(0));
    fireEvent.pointerDown(canvas, { clientX: 200, clientY: 100, pointerId: 1 });
    fireEvent.pointerMove(canvas, { clientX: 240, clientY: 100, pointerId: 1 });

    await waitFor(() => {
      expect(context.fillText).toHaveBeenCalledWith('✓', expect.any(Number), expect.any(Number));
      expect(context.fillText).toHaveBeenCalledWith('!', expect.any(Number), expect.any(Number));
      expect(context.fillText).not.toHaveBeenCalledWith('×', expect.any(Number), expect.any(Number));
    });
  });

  it('does not highlight or dispatch a forbidden cross-category drop', async () => {
    const issue = makeIssue(1, { category_id: 10, allowed_status_ids: [1, 2] });
    const baseData = makeBoardData(issue);
    const data: BoardData = {
      ...baseData,
      meta: { ...baseData.meta, lane_type: 'category' },
      lanes: [
        { id: 10, name: 'Category A', category_id: 10 },
        { id: 20, name: 'Category B', category_id: 20 },
      ],
    };
    const state = buildBoardState(data, data.issues, [{ field: 'updated', direction: 'desc' }], new Map());
    const onCommand = vi.fn(() => true);
    const context = createCanvasContextWithSpies();
    const cellFills: Array<{ fillStyle: string; x: number; y: number; width: number; height: number }> = [];
    let fillStyle = '';
    Object.defineProperty(context, 'fillStyle', {
      configurable: true,
      get: () => fillStyle,
      set: (value: string) => { fillStyle = value; },
    });
    context.fillRect.mockImplementation((x: number, y: number, width: number, height: number) => {
      cellFills.push({ fillStyle, x, y, width, height });
    });
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => context);

    const { container } = render(
      <CanvasBoard
        data={data}
        state={state}
        canMove
        canCreate
        onCommand={onCommand}
        onCreate={vi.fn()}
        onEdit={vi.fn()}
        onView={vi.fn()}
        onDelete={vi.fn()}
        onEditClick={vi.fn()}
        labels={data.labels}
      />,
    );

    const board = container.querySelector('.rk-canvas-board') as HTMLDivElement;
    const canvas = container.querySelector('canvas.rk-canvas') as HTMLCanvasElement;
    await waitFor(() => expect(canvas.width).toBeGreaterThan(0));

    // Category A starts at y=40 and is 99px tall; the next lane is the forbidden target.
    // Start on the card body, to the right of the empty date badge.
    fireEvent.pointerDown(canvas, { clientX: 200, clientY: 100, pointerId: 1 });
    fireEvent.pointerMove(canvas, { clientX: 160, clientY: 150, pointerId: 1 });
    await waitFor(() => expect(board.style.cursor).toBe('not-allowed'));

    const forbiddenCellFills = cellFills.filter(({ x, y, width, height }) => (
      x === 120 && y === 139 && width === 340 && height === 32
    ));
    expect(forbiddenCellFills[forbiddenCellFills.length - 1]?.fillStyle).toBe('#ffffff');

    fireEvent.pointerUp(canvas, { clientX: 160, clientY: 150, pointerId: 1 });
    expect(onCommand).not.toHaveBeenCalled();
  });

  it.each([
    { nested: false, permission: true, busy: false },
    { nested: true, permission: true, busy: false },
    { nested: false, permission: false, busy: false },
    { nested: false, permission: true, busy: true },
  ])('routes child worktime with its own permission and ID: %j', async ({ nested, permission, busy }) => {
    const target = { id: 30, subject: 'Timer target', status_id: 1, is_closed: false, can_log_time: permission, permissions: { can_edit: true, can_delete: true, can_move: true, can_edit_done_ratio: true } };
    const issue = makeIssue(2, { can_log_time: !permission, subtasks: nested
      ? [{ id: 20, subject: 'Middle', status_id: 1, is_closed: false, subtasks: [target] }] : [target] });
    const data = makeBoardData(issue);
    const state = buildBoardState(data, data.issues, [{ field: 'updated', direction: 'desc' }], new Map());
    const context = createCanvasContextWithSpies();
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => context);
    const onWorkTimer = vi.fn();
    const onView = vi.fn();
    const onEdit = vi.fn();
    const { container } = render(<CanvasBoard data={data} state={state} canMove canCreate
      onCommand={vi.fn()} onCreate={vi.fn()} onEdit={onEdit} onView={onView} onDelete={vi.fn()}
      onEditClick={vi.fn()} labels={data.labels} onWorkTimer={onWorkTimer} busyIssueIds={busy ? new Set([30]) : undefined} />);
    const canvas = container.querySelector('canvas.rk-canvas') as HTMLCanvasElement;
    await waitFor(() => expect(context.fillText).toHaveBeenCalledWith('Timer target', expect.any(Number), expect.any(Number)));
    expect(context.fillText.mock.calls.some(([text]) => text === 'play_arrow')).toBe(false);
    const [, x, y] = context.fillText.mock.calls.find(([text]) => text === 'Timer target')!;
    context.fillText.mockClear();
    fireEvent.pointerMove(canvas, { clientX: x + 5, clientY: y + 5 });
    await waitFor(() => expect(context.fillText).toHaveBeenCalledWith('edit', expect.any(Number), expect.any(Number)));
    const edit = context.fillText.mock.calls.find(([text]) => text === 'edit')!;
    const timer = context.fillText.mock.calls.find(([text]) => text === 'play_arrow');
    if (permission) {
      expect(timer).toBeTruthy();
      expect(timer![1]).toBeLessThan(edit[1]);
      const timerPoint = { clientX: timer![1] + 5, clientY: timer![2] };
      context.fillText.mockClear();
      fireEvent.pointerMove(canvas, timerPoint);
      await waitFor(() => expect(context.fillText).toHaveBeenCalledWith('play_arrow', expect.any(Number), expect.any(Number)));
      expect((container.querySelector('.rk-canvas-board') as HTMLElement).style.cursor).toBe('pointer');
      fireEvent.pointerDown(canvas, timerPoint);
      expect(onWorkTimer.mock.calls).toEqual(busy ? [] : [[30]]);
    } else {
      expect(timer).toBeUndefined();
      fireEvent.pointerDown(canvas, { clientX: edit[1] - 15, clientY: edit[2] });
      expect(onWorkTimer).not.toHaveBeenCalled();
    }
    expect(onEdit).not.toHaveBeenCalled();
    expect(onView).not.toHaveBeenCalled();
  });

  it.each([
    ['running', 'timer'], ['expired', 'timer_off'], ['stopped_pending_record', 'pending_actions'],
  ] as const)('shows the active nested timer without hover: %s', async (timerState, icon) => {
    const issue = makeIssue(2, { subtasks: [{ id: 20, subject: 'Child', status_id: 1, is_closed: false,
      subtasks: [{ id: 30, subject: 'Grandchild', status_id: 1, is_closed: false, can_log_time: true, permissions: { can_move: true, can_edit: true, can_delete: true, can_edit_done_ratio: true } }] }] });
    const data = makeBoardData(issue);
    const state = buildBoardState(data, data.issues, [{ field: 'updated', direction: 'desc' }], new Map());
    const context = createCanvasContextWithSpies();
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => context);
    const onWorkTimer = vi.fn();
    const { container } = render(<CanvasBoard data={data} state={state} canMove canCreate
      onCommand={vi.fn()} onCreate={vi.fn()} onEdit={vi.fn()} onView={vi.fn()} onDelete={vi.fn()}
      onEditClick={vi.fn()} labels={data.labels} onWorkTimer={onWorkTimer} timerSession={{ issueId: 30, state: timerState }} />);
    await waitFor(() => expect(context.fillText).toHaveBeenCalledWith(icon, expect.any(Number), expect.any(Number)));
    const [, x, y] = context.fillText.mock.calls.find(([text]) => text === icon)!;
    context.fillText.mockClear();
    fireEvent.pointerMove(container.querySelector('canvas.rk-canvas')!, { clientX: x + 5, clientY: y });
    await waitFor(() => expect(context.fillText).toHaveBeenCalledWith(icon, x, y));
    fireEvent.pointerDown(container.querySelector('canvas.rk-canvas')!, { clientX: x + 5, clientY: y });
    expect(onWorkTimer).toHaveBeenCalledWith(30);
  });

  it.each([
    { canEdit: true, canEditDoneRatio: true, doneRatio: 40, busy: false, expected: [[30, 40]] },
    { canEdit: true, canEditDoneRatio: true, doneRatio: 40, busy: true, expected: [] },
    { canEdit: false, canEditDoneRatio: true, doneRatio: 40, busy: false, expected: [] },
    { canEdit: true, canEditDoneRatio: false, doneRatio: 40, busy: false, expected: [] },
    { canEdit: true, canEditDoneRatio: true, doneRatio: undefined, busy: false, expected: [] },
  ])('handles subtask progress icon visibility and click: %j', async ({ canEdit, canEditDoneRatio, doneRatio, busy, expected }) => {
    const target = {
      id: 30,
      subject: 'Progress target',
      status_id: 1,
      is_closed: false,
      done_ratio: doneRatio,
      can_log_time: true,
      permissions: { can_edit: canEdit, can_delete: true, can_move: true, can_edit_done_ratio: canEditDoneRatio },
    };
    const issue = makeIssue(2, { subtasks: [target] });
    const data = makeBoardData(issue);
    const state = buildBoardState(data, data.issues, [{ field: 'updated', direction: 'desc' }], new Map());
    const context = createCanvasContextWithSpies();
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => context);
    const rectMap = hitTestIndex.createRectMap();
    vi.spyOn(hitTestIndex, 'createRectMap').mockReturnValue(rectMap);
    const onProgressClick = vi.fn();
    const { container } = render(<CanvasBoard data={data} state={state} canMove canCreate
      onCommand={vi.fn()} onCreate={vi.fn()} onEdit={vi.fn()} onView={vi.fn()} onDelete={vi.fn()}
      onEditClick={vi.fn()} labels={data.labels} onProgressClick={onProgressClick}
      busyIssueIds={busy ? new Set([30]) : undefined} />);
    const canvas = container.querySelector('canvas.rk-canvas') as HTMLCanvasElement;
    await waitFor(() => expect(context.fillText).toHaveBeenCalledWith('Progress target', expect.any(Number), expect.any(Number)));
    expect(context.fillText.mock.calls.some(([text]) => text === 'percent')).toBe(false);

    if (doneRatio !== undefined) {
      expect(context.arc).toHaveBeenCalledWith(expect.any(Number), expect.any(Number), 7, 0, Math.PI * 2);
    }

    if (canEdit && canEditDoneRatio && doneRatio !== undefined) {
      expect(rectMap.subtaskProgressButtons.has('2:30')).toBe(true);
      const progressRect = rectMap.subtaskProgressButtons.get('2:30')!;
      const cx = progressRect.x + progressRect.width / 2;
      const cy = progressRect.y + progressRect.height / 2;
      expect(context.arc).toHaveBeenCalledWith(cx, cy, 7, 0, Math.PI * 2);

      const point = { clientX: cx, clientY: cy };
      fireEvent.pointerMove(canvas, point);
      await waitFor(() => expect(context.fillText).toHaveBeenCalledWith('delete', expect.any(Number), expect.any(Number)));
      const deleteCall = context.fillText.mock.calls.find(([text]) => text === 'delete')!;
      const editCall = context.fillText.mock.calls.find(([text]) => text === 'edit')!;
      const timerCall = context.fillText.mock.calls.find(([text]) => text === 'play_arrow')!;
      expect(deleteCall[1]).toBeLessThan(progressRect.x);
      expect(editCall[1]).toBeLessThan(progressRect.x);
      expect(timerCall[1]).toBeLessThan(progressRect.x);
      expect((container.querySelector('.rk-canvas-board') as HTMLElement).style.cursor).toBe('pointer');
      fireEvent.pointerDown(canvas, point);
      if (expected.length > 0) {
        expect(onProgressClick).toHaveBeenCalledWith(30, 40, point.clientX, point.clientY, canvas);
      } else {
        expect(onProgressClick).not.toHaveBeenCalled();
      }
    } else {
      expect(rectMap.subtaskProgressButtons.has('2:30')).toBe(false);
      const [, x, y] = context.fillText.mock.calls.find(([text]) => text === 'Progress target')!;
      context.fillText.mockClear();
      fireEvent.pointerMove(canvas, { clientX: x + 5, clientY: y + 5 });
      await waitFor(() => expect(context.fillText).toHaveBeenCalledWith('delete', expect.any(Number), expect.any(Number)));
      const card = rectMap.cards.get(2)!;
      if (doneRatio !== undefined) {
        fireEvent.pointerMove(canvas, { clientX: card.x + card.width - 16, clientY: y + 5 });
        expect((container.querySelector('.rk-canvas-board') as HTMLElement).style.cursor).not.toBe('pointer');
      }
      fireEvent.pointerDown(canvas, { clientX: card.x + card.width - 16, clientY: y + 5 });
      expect(onProgressClick).not.toHaveBeenCalled();
    }
  });

  it.each([
    { canEditDoneRatio: true },
    { canEditDoneRatio: false },
  ])('respects permissions.can_edit_done_ratio=$canEditDoneRatio on top-level card progress donut', async ({ canEditDoneRatio }) => {
    const issue = makeIssue(18, {
      due_date: null,
      priority_id: 2,
      priority_name: 'Normal',
      done_ratio: 60,
      permissions: { can_move: true, can_edit: true, can_delete: true, can_edit_done_ratio: canEditDoneRatio },
    });
    const data = makeBoardData(issue);
    const state = buildBoardState(data, data.issues, [{ field: 'updated', direction: 'desc' }], new Map());
    const context = createCanvasContextWithSpies();
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => context);
    const rectMap = hitTestIndex.createRectMap();
    vi.spyOn(hitTestIndex, 'createRectMap').mockReturnValue(rectMap);
    const onProgressClick = vi.fn();
    const { container, unmount } = render(
      <CanvasBoard
        data={data}
        state={state}
        canMove
        canCreate
        onCommand={vi.fn()}
        onCreate={vi.fn()}
        onEdit={vi.fn()}
        onView={vi.fn()}
        onDelete={vi.fn()}
        onEditClick={vi.fn()}
        labels={data.labels}
        onProgressClick={onProgressClick}
      />,
    );
    const canvas = container.querySelector('canvas.rk-canvas') as HTMLCanvasElement;
    await waitFor(() => expect(rectMap.dateBadges.has(issue.id)).toBe(true));

    // Visual donut is still rendered regardless of can_edit_done_ratio
    expect(context.arc).toHaveBeenCalledWith(expect.any(Number), expect.any(Number), 7, 0, Math.PI * 2);

    const card = rectMap.cards.get(issue.id)!;
    const date = rectMap.dateBadges.get(issue.id)!;
    const donutPoint = { clientX: card.x + card.width - 16, clientY: date.y + date.height / 2 };

    if (canEditDoneRatio) {
      expect(rectMap.progressDonuts.has(issue.id)).toBe(true);
      fireEvent.pointerMove(canvas, donutPoint);
      expect((container.querySelector('.rk-canvas-board') as HTMLElement).style.cursor).toBe('pointer');
      fireEvent.pointerDown(canvas, donutPoint);
      expect(onProgressClick).toHaveBeenCalledWith(issue.id, 60, donutPoint.clientX, donutPoint.clientY, canvas);
    } else {
      expect(rectMap.progressDonuts.has(issue.id)).toBe(false);
      fireEvent.pointerMove(canvas, donutPoint);
      expect((container.querySelector('.rk-canvas-board') as HTMLElement).style.cursor).not.toBe('pointer');
      fireEvent.pointerDown(canvas, donutPoint);
      expect(onProgressClick).not.toHaveBeenCalled();
    }
    unmount();
  });

  it('draws completed issue and subtask titles in canvas with strikethrough lines', async () => {
    const issue = makeIssue(2, {
      subject: 'Closed issue',
      status_id: 1,
      is_closed: true,
      subtasks: [{ id: 20, subject: 'Closed child', status_id: 2, is_closed: true }],
    });
    const data = makeBoardData(issue);
    const state = buildBoardState(data, data.issues, [{ field: 'updated', direction: 'desc' }], new Map());
    const context = createCanvasContextWithSpies();
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => context);

    const { container } = render(
      <CanvasBoard
        data={data}
        state={state}
        canMove
        canCreate
        onCommand={vi.fn()}
        onCreate={vi.fn()}
        onEdit={vi.fn()}
        onView={vi.fn()}
        onDelete={vi.fn()}
        onEditClick={vi.fn()}
        labels={data.labels}
      />,
    );

    const canvas = container.querySelector('canvas.rk-canvas') as HTMLCanvasElement;
    await waitFor(() => {
      expect(canvas.width).toBeGreaterThan(0);
      expect(context.fillText).toHaveBeenCalledWith('Closed issue', expect.any(Number), expect.any(Number));
      expect(context.fillText).toHaveBeenCalledWith('Closed child', expect.any(Number), expect.any(Number));
    });

    const issueTextCall = context.fillText.mock.calls.find(([text]) => text === 'Closed issue');
    const subtaskTextCall = context.fillText.mock.calls.find(([text]) => text === 'Closed child');
    expect(issueTextCall).toBeTruthy();
    expect(subtaskTextCall).toBeTruthy();

    const [, issueX, issueY] = issueTextCall as [string, number, number];
    const [, subtaskX, subtaskY] = subtaskTextCall as [string, number, number];
    expect(context.lineTo).toHaveBeenCalledWith(issueX + 'Closed issue'.length * 7, issueY + 13 * 0.58);
    expect(context.lineTo).toHaveBeenCalledWith(subtaskX + 'Closed child'.length * 7, subtaskY + 12 * 0.58);
  });

  it('draws an external project on its own metadata row', async () => {
    const issue = makeIssue(7, {
      assigned_to_name: '担当者',
      due_date: '2099-07-30',
      project: { id: 2, name: '別プロジェクト' },
    });
    const data = makeBoardData(issue);
    const state = buildBoardState(data, data.issues, [{ field: 'updated', direction: 'desc' }], new Map());
    const context = createCanvasContextWithSpies();
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => context);

    render(
      <CanvasBoard
        data={data}
        state={state}
        canMove
        canCreate
        onCommand={vi.fn()}
        onCreate={vi.fn()}
        onEdit={vi.fn()}
        onView={vi.fn()}
        onDelete={vi.fn()}
        onEditClick={vi.fn()}
        labels={data.labels}
      />,
    );

    await waitFor(() => expect(context.fillText).toHaveBeenCalledWith('別プロジェクト', expect.any(Number), expect.any(Number)));

    const assigneeCall = context.fillText.mock.calls.find(([text]) => text === '担当者');
    const projectCall = context.fillText.mock.calls.find(([text]) => text === '別プロジェクト');
    expect(assigneeCall).toBeTruthy();
    expect(projectCall).toBeTruthy();
    expect((projectCall as [string, number, number])[2]).toBeGreaterThan((assigneeCall as [string, number, number])[2]);
  });

  it('draws the tracker name next to the issue id', async () => {
    const issue = makeIssue(12);
    const baseData = makeBoardData(issue);
    const data = {
      ...baseData,
      lists: { ...baseData.lists, trackers: [{ id: 1, name: 'Bug' }] },
    };
    const state = buildBoardState(data, data.issues, [{ field: 'updated', direction: 'desc' }], new Map());
    const context = createCanvasContextWithSpies();
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => context);

    render(
      <CanvasBoard
        data={data}
        state={state}
        canMove
        canCreate
        onCommand={vi.fn()}
        onCreate={vi.fn()}
        onEdit={vi.fn()}
        onView={vi.fn()}
        onDelete={vi.fn()}
        onEditClick={vi.fn()}
        labels={data.labels}
      />,
    );

    await waitFor(() => {
      expect(context.fillText).toHaveBeenCalledWith('Bug', expect.any(Number), expect.any(Number));
    });

    const idCall = context.fillText.mock.calls.find(([text]) => text === '#12');
    const trackerCall = context.fillText.mock.calls.find(([text]) => text === 'Bug');
    expect(idCall).toBeTruthy();
    expect(trackerCall).toBeTruthy();
    expect((trackerCall as [string, number, number])[1]).toBeGreaterThan((idCall as [string, number, number])[1]);
    expect((trackerCall as [string, number, number])[2]).toBe((idCall as [string, number, number])[2]);
  });

  it('keeps the due-date row compact when the project is current or absent', () => {
    const metrics = getMetrics(14);
    const currentProjectIssue = makeIssue(8, { project: { id: 1, name: 'Current' } });
    const noProjectIssue = makeIssue(9);
    const currentHeight = measureCardHeightCached(currentProjectIssue, metrics, undefined, undefined, 14, 260, 1);
    const noProjectHeight = measureCardHeightCached(noProjectIssue, metrics, undefined, undefined, 14, 260, 1);
    const externalHeight = measureCardHeightCached(
      makeIssue(10, { project: { id: 2, name: 'External' } }),
      metrics,
      undefined,
      undefined,
      14,
      260,
      1,
    );

    expect(currentHeight).toBe(noProjectHeight);
    expect(externalHeight).toBeGreaterThan(currentHeight);
  });

  it('truncates long assignee and project metadata within the card width', async () => {
    const longAssignee = '担当者名'.repeat(40);
    const longProject = '非常に長いプロジェクト名称'.repeat(20);
    const issue = makeIssue(11, {
      assigned_to_name: longAssignee,
      project: { id: 2, name: longProject },
    });
    const data = makeBoardData(issue);
    const state = buildBoardState(data, data.issues, [{ field: 'updated', direction: 'desc' }], new Map());
    const context = createCanvasContextWithSpies();
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => context);

    render(
      <CanvasBoard
        data={data}
        state={state}
        canMove
        canCreate
        onCommand={vi.fn()}
        onCreate={vi.fn()}
        onEdit={vi.fn()}
        onView={vi.fn()}
        onDelete={vi.fn()}
        onEditClick={vi.fn()}
        labels={data.labels}
      />,
    );

    await waitFor(() => expect(context.fillText.mock.calls.some(([text]) => String(text).startsWith('非常に長いプロジェクト名称'))).toBe(true));
    const assigneeText = context.fillText.mock.calls.find(([text]) => String(text).startsWith('担当者名'))?.[0] as string;
    const projectText = context.fillText.mock.calls.find(([text]) => String(text).startsWith('非常に長いプロジェクト名称'))?.[0] as string;
    expect(assigneeText).not.toBe(longAssignee);
    expect(projectText).not.toBe(longProject);
    expect(context.measureText(assigneeText).width).toBeLessThanOrEqual(80);
    expect(context.measureText(projectText).width).toBeLessThanOrEqual(335);
  });

  it('uses a 2x backing store at DPR 2 while keeping CSS size unchanged', async () => {
    setDevicePixelRatio(2);
    const issue = makeIssue(3);
    const data = makeBoardData(issue);
    const state = buildBoardState(data, data.issues, [{ field: 'updated', direction: 'desc' }], new Map());

    const { container } = render(
      <CanvasBoard
        data={data}
        state={state}
        canMove
        canCreate
        onCommand={vi.fn()}
        onCreate={vi.fn()}
        onEdit={vi.fn()}
        onView={vi.fn()}
        onDelete={vi.fn()}
        onEditClick={vi.fn()}
        labels={data.labels}
      />,
    );

    const canvas = container.querySelector('canvas.rk-canvas') as HTMLCanvasElement;
    await waitFor(() => {
      expect(canvas.width).toBe(1600);
      expect(canvas.height).toBe(1200);
    });
    expect(canvas.style.width).toBe('800px');
    expect(canvas.style.height).toBe('600px');
  });

  it('uses a rounded fractional DPR backing store while keeping CSS size unchanged', async () => {
    setDevicePixelRatio(1.25);
    const issue = makeIssue(4);
    const data = makeBoardData(issue);
    const state = buildBoardState(data, data.issues, [{ field: 'updated', direction: 'desc' }], new Map());

    const { container } = render(
      <CanvasBoard
        data={data}
        state={state}
        canMove
        canCreate
        onCommand={vi.fn()}
        onCreate={vi.fn()}
        onEdit={vi.fn()}
        onView={vi.fn()}
        onDelete={vi.fn()}
        onEditClick={vi.fn()}
        labels={data.labels}
      />,
    );

    const canvas = container.querySelector('canvas.rk-canvas') as HTMLCanvasElement;
    await waitFor(() => {
      expect(canvas.width).toBe(1000);
      expect(canvas.height).toBe(750);
    });
    expect(canvas.style.width).toBe('800px');
    expect(canvas.style.height).toBe('600px');
  });

  it('applies DPR using setTransform before board scale', async () => {
    setDevicePixelRatio(2);
    const issue = makeIssue(5);
    const data = makeBoardData(issue);
    const state = buildBoardState(data, data.issues, [{ field: 'updated', direction: 'desc' }], new Map());
    const context = createCanvasContextWithSpies();
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => context);

    render(
      <CanvasBoard
        data={data}
        state={state}
        canMove
        canCreate
        onCommand={vi.fn()}
        onCreate={vi.fn()}
        onEdit={vi.fn()}
        onView={vi.fn()}
        onDelete={vi.fn()}
        onEditClick={vi.fn()}
        labels={data.labels}
      />,
    );

    await waitFor(() => {
      expect(context.setTransform).toHaveBeenCalledWith(2, 0, 0, 2, 0, 0);
    });
  });

  it('caps DPR 4 to a 2x backing store', async () => {
    setDevicePixelRatio(4);
    const issue = makeIssue(6);
    const data = makeBoardData(issue);
    const state = buildBoardState(data, data.issues, [{ field: 'updated', direction: 'desc' }], new Map());
    const context = createCanvasContextWithSpies();
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => context);

    const { container } = render(
      <CanvasBoard
        data={data}
        state={state}
        canMove
        canCreate
        onCommand={vi.fn()}
        onCreate={vi.fn()}
        onEdit={vi.fn()}
        onView={vi.fn()}
        onDelete={vi.fn()}
        onEditClick={vi.fn()}
        labels={data.labels}
      />,
    );

    const canvas = container.querySelector('canvas.rk-canvas') as HTMLCanvasElement;
    await waitFor(() => {
      expect(canvas.width).toBe(1600);
      expect(canvas.height).toBe(1200);
      expect(context.setTransform).toHaveBeenCalledWith(2, 0, 0, 2, 0, 0);
    });
    expect(canvas.style.width).toBe('800px');
    expect(canvas.style.height).toBe('600px');
  });
});

describe('CanvasBoard card height cache', () => {
  it('reuses measured card height for the same issue signature', () => {
    const issue = makeIssue(100, {
      subject: 'A subject that is intentionally long enough to require canvas measurement',
      subtasks: [{ id: 101, subject: 'Child', status_id: 1, is_closed: false }],
    });
    const metrics = getMetrics(14);
    const measureText = vi.fn((text: string) => ({ width: text.length * 7 }) as TextMetrics);
    const ctx = { measureText, font: '' } as unknown as CanvasRenderingContext2D;
    const cache = new Map<string, number>();

    const first = measureCardHeightCached(issue, metrics, cache, ctx, 14, 260);
    const callsAfterFirst = measureText.mock.calls.length;
    const second = measureCardHeightCached(issue, metrics, cache, ctx, 14, 260);

    expect(second).toBe(first);
    expect(measureText).toHaveBeenCalledTimes(callsAfterFirst);
  });

  it('changes subtask signature when completion state changes', () => {
    const open = makeIssue(101, {
      subtasks: [{ id: 201, subject: 'Child', status_id: 1, is_closed: false }],
    });
    const closed = makeIssue(101, {
      subtasks: [{ id: 201, subject: 'Child', status_id: 1, is_closed: true }],
    });

    expect(makeSubtaskSignature(open)).not.toBe(makeSubtaskSignature(closed));
  });
});

describe('CanvasBoard colorTheme', () => {
  beforeEach(() => {
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
      return window.setTimeout(() => cb(performance.now()), 0);
    });
    vi.stubGlobal('cancelAnimationFrame', (id: number) => {
      window.clearTimeout(id);
    });
    vi.stubGlobal('ResizeObserver', ResizeObserverMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('reads correct theme values for light and dark themes', () => {
    const light = readTheme(null, 'light');
    expect(light.bgMain).toBe('#ffffff');
    expect(light.headerBg).toBe('#f8fafc');
    expect(light.badgeBg).toBe('#f1f5f9');
    expect(light.priorityPalette).toEqual(LIGHT_PRIORITY_PALETTE);

    const dark = readTheme(null, 'dark');
    expect(dark.bgMain).toBe('#0b0f19');
    expect(dark.headerBg).toBe('#182234');
    expect(dark.badgeBg).toBe('#334155');
    expect(dark.priorityPalette).toEqual(DARK_PRIORITY_PALETTE);
  });

  it('renders board headers with dark theme headerBg when colorTheme="dark"', async () => {
    const issue = makeIssue(1);
    const data = makeBoardData(issue);
    const state = buildBoardState(data, data.issues, [{ field: 'updated', direction: 'desc' }], new Map());

    const context = createCanvasContextWithSpies();
    const fillStyles: string[] = [];
    context.fillRect = vi.fn(() => {
      fillStyles.push(String((context as unknown as { fillStyle: string }).fillStyle));
    });
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => context);

    render(
      <CanvasBoard
        data={data}
        state={state}
        fitMode="width"
        colorTheme="dark"
        canMove
        canCreate
        onCommand={vi.fn()}
        onCreate={vi.fn()}
        onEdit={vi.fn()}
        onView={vi.fn()}
        onDelete={vi.fn()}
        onEditClick={vi.fn()}
        labels={data.labels}
      />,
    );

    await waitFor(() => {
      expect(fillStyles).toContain('#182234');
    });
  });

  it('updates canvas fill styles dynamically when colorTheme changes', async () => {
    const issue = makeIssue(1);
    const data = makeBoardData(issue);
    const state = buildBoardState(data, data.issues, [{ field: 'updated', direction: 'desc' }], new Map());

    const context = createCanvasContextWithSpies();
    const fillStyles: string[] = [];
    context.fillRect = vi.fn(() => {
      fillStyles.push(String((context as unknown as { fillStyle: string }).fillStyle));
    });
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => context);

    const { rerender } = render(
      <CanvasBoard
        data={data}
        state={state}
        fitMode="width"
        colorTheme="light"
        canMove
        canCreate
        onCommand={vi.fn()}
        onCreate={vi.fn()}
        onEdit={vi.fn()}
        onView={vi.fn()}
        onDelete={vi.fn()}
        onEditClick={vi.fn()}
        labels={data.labels}
      />,
    );

    await waitFor(() => {
      expect(fillStyles).toContain('#f8fafc');
    });

    fillStyles.length = 0;

    rerender(
      <CanvasBoard
        data={data}
        state={state}
        fitMode="width"
        colorTheme="dark"
        canMove
        canCreate
        onCommand={vi.fn()}
        onCreate={vi.fn()}
        onEdit={vi.fn()}
        onView={vi.fn()}
        onDelete={vi.fn()}
        onEditClick={vi.fn()}
        labels={data.labels}
      />,
    );

    await waitFor(() => {
      expect(fillStyles).toContain('#182234');
    });
  });

  it('draws card outline stroke with theme.border', async () => {
    const issue = makeIssue(1);
    const data = makeBoardData(issue);
    const state = buildBoardState(data, data.issues, [{ field: 'updated', direction: 'desc' }], new Map());

    const context = createCanvasContextWithSpies();
    const strokeStyles: string[] = [];
    let currentStrokeStyle = '';
    Object.defineProperty(context, 'strokeStyle', {
      configurable: true,
      get: () => currentStrokeStyle,
      set: (value: string) => { currentStrokeStyle = value; },
    });
    context.stroke = vi.fn(() => {
      strokeStyles.push(currentStrokeStyle);
    });
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => context);

    render(
      <CanvasBoard
        data={data}
        state={state}
        fitMode="width"
        colorTheme="dark"
        canMove
        canCreate
        onCommand={vi.fn()}
        onCreate={vi.fn()}
        onEdit={vi.fn()}
        onView={vi.fn()}
        onDelete={vi.fn()}
        onEditClick={vi.fn()}
        labels={data.labels}
      />,
    );

    await waitFor(() => {
      expect(strokeStyles).toContain('#3b4758');
    });
  });
});

describe('CanvasBoard dynamic column width fit', () => {
  beforeEach(() => {
    setDevicePixelRatio(1);
    vi.stubGlobal('PointerEvent', MouseEvent);
    vi.stubGlobal('ResizeObserver', ResizeObserverMock);
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
      return window.setTimeout(() => cb(performance.now()), 0);
    });
    vi.stubGlobal('cancelAnimationFrame', (id: number) => {
      window.clearTimeout(id);
    });

    Object.defineProperty(document, 'fonts', {
      configurable: true,
      value: { ready: Promise.resolve() },
    });

    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => createCanvasContext());

    Object.defineProperty(HTMLCanvasElement.prototype, 'setPointerCapture', {
      configurable: true,
      value: vi.fn(),
    });
    Object.defineProperty(HTMLCanvasElement.prototype, 'releasePointerCapture', {
      configurable: true,
      value: vi.fn(),
    });
    Object.defineProperty(HTMLElement.prototype, 'getBoundingClientRect', {
      configurable: true,
      value() {
        return {
          x: 0,
          y: 0,
          top: 0,
          left: 0,
          right: 800,
          bottom: 600,
          width: 800,
          height: 600,
          toJSON: () => ({}),
        };
      },
    });
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('expands columns and clamps horizontal scroll to zero when columns are reduced in none fit mode', async () => {
    const issue = makeIssue(1);
    const wideData: BoardData = {
      ...makeBoardData(issue),
      columns: [
        { id: 1, name: 'New', is_closed: false, count: 1 },
        { id: 2, name: 'Doing', is_closed: false, count: 0 },
        { id: 3, name: 'Review', is_closed: false, count: 0 },
        { id: 4, name: 'Done', is_closed: true, count: 0 },
      ],
    };
    const wideState = buildBoardState(wideData, wideData.issues, [{ field: 'updated', direction: 'desc' }], new Map());
    const reducedData = makeBoardData(issue);
    const reducedState = buildBoardState(reducedData, reducedData.issues, [{ field: 'updated', direction: 'desc' }], new Map());
    const createOriginalRectMap = hitTestIndex.createRectMap;
    let latestRectMap = createOriginalRectMap();
    vi.spyOn(hitTestIndex, 'createRectMap').mockImplementation(() => {
      latestRectMap = createOriginalRectMap();
      return latestRectMap;
    });
    const boardRef = React.createRef<CanvasBoardHandle>();
    const onCommand = vi.fn(() => true);
    const onViewportChange = vi.fn();
    const props = {
      canMove: true,
      canCreate: true,
      fitMode: 'none' as const,
      onCommand,
      onViewportChange,
      onCreate: vi.fn(),
      onEdit: vi.fn(),
      onView: vi.fn(),
      onDelete: vi.fn(),
      onEditClick: vi.fn(),
      labels: wideData.labels,
    };

    const { container, rerender } = render(<CanvasBoard ref={boardRef} {...props} data={wideData} state={wideState} />);
    const board = container.querySelector('.rk-canvas-board') as HTMLDivElement;
    const canvas = container.querySelector('canvas.rk-canvas') as HTMLCanvasElement;
    await waitFor(() => expect(latestRectMap.cells.get('1:none')?.width).toBe(260));
    expect(boardRef.current?.dateAnchorPosition({ x: 300, y: 100 })).toEqual({ x: 300, y: 100 });

    fireEvent.wheel(board, { deltaX: 240, deltaY: 0 });
    await waitFor(() => expect(boardRef.current?.dateAnchorPosition({ x: 300, y: 100 })).toEqual({ x: 60, y: 100 }));
    const callsBeforeReduce = onViewportChange.mock.calls.length;

    rerender(<CanvasBoard ref={boardRef} {...props} data={reducedData} state={reducedState} labels={reducedData.labels} />);
    await waitFor(() => expect(latestRectMap.cells.get('1:none')?.width).toBe(400));
    expect(onViewportChange).toHaveBeenCalledTimes(callsBeforeReduce + 1);
    expect(boardRef.current?.dateAnchorPosition({ x: 300, y: 100 })).toEqual({ x: 300, y: 100 });
    expect(latestRectMap.cells.get('1:none')?.x).toBe(0);

    fireEvent.pointerDown(canvas, { clientX: 200, clientY: 100, pointerId: 1 });
    fireEvent.pointerMove(canvas, { clientX: 500, clientY: 100, pointerId: 1 });
    fireEvent.pointerUp(canvas, { clientX: 500, clientY: 100, pointerId: 1 });
    expect(onCommand).toHaveBeenCalledTimes(1);
    expect(onCommand).toHaveBeenCalledWith({
      type: 'move_issue',
      issueId: 1,
      statusId: 2,
      laneId: 'none',
      assignedToId: null,
      priorityId: null,
    });
  });

  it('uses expanded column width for drag overlay and drop dispatch in none fit mode', async () => {
    const issue = makeIssue(1);
    const data = makeBoardData(issue);
    const state = buildBoardState(data, data.issues, [{ field: 'updated', direction: 'desc' }], new Map());
    const createOriginalRectMap = hitTestIndex.createRectMap;
    let latestRectMap = createOriginalRectMap();
    vi.spyOn(hitTestIndex, 'createRectMap').mockImplementation(() => {
      latestRectMap = createOriginalRectMap();
      return latestRectMap;
    });
    const roundedRect = vi.spyOn(canvasGeometry, 'roundedRect');
    const onCommand = vi.fn(() => true);

    const { container } = render(
      <CanvasBoard
        data={data}
        state={state}
        fitMode="none"
        canMove
        canCreate
        onCommand={onCommand}
        onCreate={vi.fn()}
        onEdit={vi.fn()}
        onView={vi.fn()}
        onDelete={vi.fn()}
        onEditClick={vi.fn()}
        labels={data.labels}
      />,
    );
    const canvas = container.querySelector('canvas.rk-canvas') as HTMLCanvasElement;
    await waitFor(() => expect(latestRectMap.cells.get('2:none')?.x).toBe(400));
    const card = latestRectMap.cards.get(issue.id)!;
    expect(card.width).toBe(376);

    roundedRect.mockClear();
    fireEvent.pointerDown(canvas, { clientX: card.x + card.width - 2, clientY: card.y + 2, pointerId: 1 });
    fireEvent.pointerMove(canvas, { clientX: 500, clientY: card.y + 10, pointerId: 1 });
    await waitFor(() => expect(roundedRect).toHaveBeenCalledWith(
      expect.anything(), 480, card.y - 10, 376, card.height, 8,
    ));

    fireEvent.pointerUp(canvas, { clientX: 500, clientY: card.y + 10, pointerId: 1 });
    expect(onCommand).toHaveBeenCalledWith({
      type: 'move_issue',
      issueId: 1,
      statusId: 2,
      laneId: 'none',
      assignedToId: null,
      priorityId: null,
    });
  });
});
