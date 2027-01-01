import React, { useCallback, useMemo, useRef, useState } from 'react';
import { useCanvasLifecycle } from '../../application/runtime/useCanvasLifecycle';
import type { BoardData, BoardIssueEntity, Issue, Subtask } from '../../model/board/types';
import { buildTrackerCatalog } from '../../model/issue/issue';
import {
  TIMELINE_END_MINUTES,
  TIMELINE_SNAP_MINUTES,
  TIMELINE_START_MINUTES,
} from '../../model/timetable/defaults';
import {
  computeTimelineSlotLayout,
  formatMinutesAsTime,
  formatSlotTimeRange,
} from '../../model/timetable/layout';
import type { FixedBand, TimetableDailyState } from '../../model/timetable/types';
import type { CardDisplayMode, KanbanColorTheme } from '../useKanbanPreferences';
import { measureTimetableCardHeight } from '../board/BoardLayout';
import { roundedRect } from '../board/canvasGeometry';
import {
  createSubjectLineMeasurer,
  drawTimetableCard,
  drawTimetableSlotCard,
  readTheme,
  type TimetableCardTimerMode,
} from '../board/CanvasDrawing';
import { getMetrics } from '../board/metrics';
import {
  computeTimetableCanvasGeometry,
  hitTestTimetableCanvas,
  HOUR_RAIL_WIDTH,
  LEFT_PANE_WIDTH,
  minutesToTimelineY,
  PIXELS_PER_MINUTE,
  TIMELINE_MINUTES_SPAN,
  type TimetableCanvasGeometry,
  type TimetableHitSnapshot,
} from './timetableCanvasLayout';
import {
  advanceTimetablePointer,
  cancelTimetablePointer,
  createTimetablePointerState,
  finishTimetablePointer,
  startTimetableCardPress,
  startTimetableResize,
  type TimetablePointerState,
} from './timetableDragInteraction';

const FALLBACK_CANVAS_WIDTH = 960;
const FALLBACK_CANVAS_HEIGHT = 640;
const FONT_FAMILY = "'DM Sans Variable', 'Noto Sans JP Variable', sans-serif";
const HOUR_TICKS = Array.from(
  { length: Math.floor(TIMELINE_MINUTES_SPAN / 60) + 1 },
  (_, index) => TIMELINE_START_MINUTES + index * 60,
);

type Props = {
  data: BoardData;
  leftIssues: BoardIssueEntity[];
  dailyState: TimetableDailyState;
  fixedBands: FixedBand[];
  closedIssueIds: ReadonlySet<number>;
  expandedIssueIds: ReadonlySet<number>;
  labels: Record<string, string>;
  fontSize?: number;
  cardDisplayMode?: CardDisplayMode;
  colorTheme?: KanbanColorTheme;
  onToggleSubtasks: (issueId: number) => void;
  onPlaceOrMoveSlot: (issueId: number, startMinutes: number, durationMinutes?: number) => void;
  onResizeSlot: (issueId: number, nextDurationMinutes: number) => void;
  onRemoveSlot: (issueId: number) => void;
  onStartFocus?: (issueId: number) => void;
};

function toCardIssue(entity: BoardIssueEntity, children: BoardIssueEntity[], closedIds: ReadonlySet<number>): Issue {
  const subtasks: Subtask[] = children.map((child) => ({
    id: child.id,
    subject: child.subject,
    status_id: child.status_id,
    status_is_closed: child.status_is_closed,
    is_closed: Boolean(child.is_closed || closedIds.has(child.id)),
    tracker_id: child.tracker_id,
    assigned_to_id: child.assigned_to_id,
    assigned_to_name: child.assigned_to_name,
    due_date: child.due_date,
    priority_id: child.priority_id,
    priority_name: child.priority_name,
    done_ratio: child.done_ratio,
  }));
  return { ...entity, subtasks };
}

function activeTimerModeFor(dailyState: TimetableDailyState, issueId: number): TimetableCardTimerMode | null {
  const { timer } = dailyState;
  if (timer.issueId !== issueId) return null;
  if (timer.mode === 'focus' || timer.mode === 'light_interruption' || timer.mode === 'heavy_interruption') {
    return timer.mode;
  }
  return null;
}

function formatUnrecordedLabel(seconds: number, labels: Record<string, string>): string {
  const minutes = Math.ceil(seconds / 60);
  const template = labels.timetable_exec_unrecorded_minutes ?? 'Unrecorded %{minutes}m';
  return template.replace('%{minutes}', String(minutes));
}

function releasePointerCaptureIfHeld(target: HTMLCanvasElement, pointerId: number): void {
  if (target.hasPointerCapture?.(pointerId)) {
    target.releasePointerCapture?.(pointerId);
  }
}

function readCanvasSize(host: HTMLDivElement | null, canvas: HTMLCanvasElement | null): { width: number; height: number } {
  const hostRect = host?.getBoundingClientRect();
  if (hostRect && hostRect.width > 0 && hostRect.height > 0) {
    return { width: hostRect.width, height: hostRect.height };
  }
  const canvasRect = canvas?.getBoundingClientRect();
  if (canvasRect && canvasRect.width > 0 && canvasRect.height > 0) {
    return { width: canvasRect.width, height: canvasRect.height };
  }
  return { width: FALLBACK_CANVAS_WIDTH, height: FALLBACK_CANVAS_HEIGHT };
}

export function TimetableCanvasBoard({
  data,
  leftIssues,
  dailyState,
  fixedBands,
  closedIssueIds,
  expandedIssueIds,
  labels,
  fontSize = 13,
  cardDisplayMode = 'standard',
  colorTheme = 'light',
  onToggleSubtasks,
  onPlaceOrMoveSlot,
  onResizeSlot,
  onRemoveSlot,
  onStartFocus,
}: Props) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const scrollRef = useRef({ left: 0, right: 0 });
  const pointerRef = useRef<TimetablePointerState>(createTimetablePointerState());
  const hitSnapshotRef = useRef<TimetableHitSnapshot>({ leftCards: [], slots: [] });
  const geometryRef = useRef<TimetableCanvasGeometry | null>(null);
  const [cursor, setCursor] = useState('default');

  const entityById = useMemo(() => {
    const map = new Map<number, BoardIssueEntity>();
    for (const entity of data.entities ?? []) {
      map.set(entity.id, entity);
    }
    return map;
  }, [data.entities]);

  const trackerNameById = useMemo(() => {
    const map = new Map<number, string>();
    for (const tracker of data.lists.trackers ?? []) {
      map.set(tracker.id, tracker.name);
    }
    return map;
  }, [data.lists.trackers]);

  const trackerCatalog = useMemo(() => buildTrackerCatalog(data.lists.trackers ?? []), [data.lists.trackers]);
  const metrics = useMemo(() => getMetrics(fontSize), [fontSize]);

  const leftCardIssues = useMemo(() => leftIssues.map((entity) => {
    const childIds = data.tree?.children_by_parent_id?.[String(entity.id)] ?? [];
    const children = childIds
      .map((childId) => entityById.get(childId))
      .filter((child): child is BoardIssueEntity => Boolean(child));
    return toCardIssue(entity, children, closedIssueIds);
  }), [closedIssueIds, data.tree?.children_by_parent_id, entityById, leftIssues]);

  const cardIssueById = useMemo(() => {
    const map = new Map<number, Issue>();
    for (const issue of leftCardIssues) {
      map.set(issue.id, issue);
    }
    for (const entity of data.entities ?? []) {
      if (!map.has(entity.id)) {
        map.set(entity.id, toCardIssue(entity, [], closedIssueIds));
      }
    }
    return map;
  }, [closedIssueIds, data.entities, leftCardIssues]);

  const unrecordedIssueSet = useMemo(() => {
    const set = new Set<number>();
    for (const [id, log] of Object.entries(dailyState.dailyLogs)) {
      if (log.unrecordedSeconds > 0) set.add(Number(id));
    }
    return set;
  }, [dailyState.dailyLogs]);

  const slotLayoutItems = useMemo(
    () => computeTimelineSlotLayout(dailyState.slots),
    [dailyState.slots],
  );

  const draw = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const currentSize = readCanvasSize(hostRef.current, canvas);
    const dpr = typeof window !== 'undefined' ? (window.devicePixelRatio || 1) : 1;
    const targetW = Math.max(1, Math.round(currentSize.width * dpr));
    const targetH = Math.max(1, Math.round(currentSize.height * dpr));
    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
    }

    const theme = readTheme(hostRef.current, colorTheme);
    const pointerState = pointerRef.current;
    const effectiveSlots = pointerState.phase === 'resizing' && dailyState.slots[String(pointerState.issueId)]
      ? {
        ...dailyState.slots,
        [String(pointerState.issueId)]: {
          ...dailyState.slots[String(pointerState.issueId)],
          durationMinutes: pointerState.previewDurationMinutes,
        },
      }
      : dailyState.slots;

    const measureSubjectLines = createSubjectLineMeasurer(ctx);

    const geometry = computeTimetableCanvasGeometry({
      canvasWidth: currentSize.width,
      canvasHeight: currentSize.height,
      leftIssues: leftCardIssues,
      slots: effectiveSlots,
      expandedIssueIds,
      unrecordedIssueIds: unrecordedIssueSet,
      metrics,
      fontSize,
      cardDisplayMode,
      currentProjectId: data.meta.project_id,
      measureSubjectLines,
    });
    geometryRef.current = geometry;

    const maxLeftScroll = Math.max(0, geometry.leftContentHeight - currentSize.height);
    const maxRightScroll = Math.max(0, geometry.rightContentHeight - currentSize.height);
    scrollRef.current.left = Math.max(0, Math.min(maxLeftScroll, scrollRef.current.left));
    scrollRef.current.right = Math.max(0, Math.min(maxRightScroll, scrollRef.current.right));

    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.scale(dpr, dpr);

    ctx.save();
    ctx.beginPath();
    ctx.rect(geometry.leftPaneRect.x, geometry.leftPaneRect.y, geometry.leftPaneRect.width, geometry.leftPaneRect.height);
    ctx.clip();
    ctx.fillStyle = theme.surface;
    ctx.fillRect(geometry.leftPaneRect.x, geometry.leftPaneRect.y, geometry.leftPaneRect.width, geometry.leftPaneRect.height);
    ctx.translate(0, -scrollRef.current.left);

    const leftCardHits: TimetableHitSnapshot['leftCards'] = [];
    if (geometry.leftCards.length === 0) {
      ctx.font = `400 12px ${FONT_FAMILY}`;
      ctx.fillStyle = theme.textSecondary;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(
        labels.timetable_exec_left_empty ?? 'No issues in the selected target columns.',
        geometry.leftPaneRect.width / 2,
        48,
      );
    } else {
      for (const item of geometry.leftCards) {
        const unrecordedSeconds = dailyState.dailyLogs[String(item.issue.id)]?.unrecordedSeconds ?? 0;
        const hits = drawTimetableCard(
          ctx,
          item.rect,
          item.issue,
          data,
          trackerCatalog,
          theme,
          metrics,
          fontSize,
          cardDisplayMode,
          {
            placed: Boolean(dailyState.slots[String(item.issue.id)]),
            activeTimerMode: activeTimerModeFor(dailyState, item.issue.id),
            unrecordedLabel: unrecordedSeconds > 0 ? formatUnrecordedLabel(unrecordedSeconds, labels) : null,
            showPlayButton: Boolean(onStartFocus),
            subtasksExpanded: expandedIssueIds.has(item.issue.id),
            labels,
          },
        );
        leftCardHits.push({
          issueId: item.issue.id,
          body: item.rect,
          playButton: hits.playButton,
          subtaskToggle: hits.subtaskToggle,
        });
      }
    }
    ctx.restore();

    ctx.strokeStyle = theme.border;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(geometry.leftPaneRect.width - 0.5, 0);
    ctx.lineTo(geometry.leftPaneRect.width - 0.5, currentSize.height);
    ctx.stroke();

    ctx.save();
    ctx.beginPath();
    ctx.rect(geometry.rightPaneRect.x, geometry.rightPaneRect.y, geometry.rightPaneRect.width, geometry.rightPaneRect.height);
    ctx.clip();
    ctx.fillStyle = theme.bgMain;
    ctx.fillRect(geometry.rightPaneRect.x, geometry.rightPaneRect.y, geometry.rightPaneRect.width, geometry.rightPaneRect.height);
    ctx.translate(0, -scrollRef.current.right);

    const railX = geometry.rightPaneRect.x;
    const dropX = geometry.dropzoneRect.x;
    const dropW = geometry.dropzoneRect.width;

    for (const minutes of HOUR_TICKS) {
      const y = minutesToTimelineY(minutes);
      ctx.font = `500 11px ${FONT_FAMILY}`;
      ctx.fillStyle = theme.textSecondary;
      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';
      ctx.fillText(formatMinutesAsTime(minutes), railX + HOUR_RAIL_WIDTH - 8, y);

      ctx.strokeStyle = theme.border;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(dropX, Math.round(y) + 0.5);
      ctx.lineTo(dropX + dropW, Math.round(y) + 0.5);
      ctx.stroke();
    }

    for (const band of fixedBands) {
      const y = minutesToTimelineY(band.startMinutes);
      const height = Math.max(0, (band.endMinutes - band.startMinutes) * PIXELS_PER_MINUTE);
      ctx.save();
      ctx.fillStyle = band.tone === 'break' ? theme.warnBg : theme.columnBgs[0] ?? theme.badgeBg;
      ctx.globalAlpha = band.tone === 'break' ? 0.45 : 0.6;
      ctx.fillRect(dropX, y, dropW, height);
      ctx.globalAlpha = 0.85;
      ctx.font = `500 11px ${FONT_FAMILY}`;
      ctx.fillStyle = theme.textSecondary;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.fillText(`${formatMinutesAsTime(band.startMinutes)}–${formatMinutesAsTime(band.endMinutes)} ${band.label}`, dropX + 8, y + 4);
      ctx.restore();
    }

    if (geometry.slots.length === 0) {
      ctx.font = `400 12px ${FONT_FAMILY}`;
      ctx.fillStyle = theme.textSecondary;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(
        labels.timetable_exec_timeline_empty ?? 'Drag a card from the left pane here to place a 30-minute slot.',
        dropX + dropW / 2,
        geometry.dropzoneRect.y + 42,
      );
    }

    if (pointerState.phase === 'dragging' && pointerState.previewStartMinutes !== null) {
      const previewY = minutesToTimelineY(pointerState.previewStartMinutes);
      const clampedDuration = Math.min(pointerState.durationMinutes, TIMELINE_END_MINUTES - pointerState.previewStartMinutes);
      const previewH = Math.max(22.5, clampedDuration * PIXELS_PER_MINUTE);
      ctx.save();
      ctx.fillStyle = theme.primary;
      ctx.globalAlpha = 0.14;
      roundedRect(ctx, dropX + 2, previewY, Math.max(0, dropW - 4), previewH, 6);
      ctx.fill();
      ctx.globalAlpha = 0.85;
      ctx.strokeStyle = theme.primary;
      ctx.lineWidth = 1.5;
      ctx.setLineDash([4, 3]);
      roundedRect(ctx, dropX + 2, previewY, Math.max(0, dropW - 4), previewH, 6);
      ctx.stroke();
      ctx.restore();
    }

    const slotHits: TimetableHitSnapshot['slots'] = [];
    for (const item of geometry.slots) {
      const entity = entityById.get(item.slot.issueId);
      const trackerName = entity && entity.tracker_id !== null ? trackerNameById.get(entity.tracker_id) ?? null : null;
      const hits = drawTimetableSlotCard(
        ctx,
        item.rect,
        {
          issueId: item.slot.issueId,
          subject: entity?.subject ?? '',
          trackerId: entity?.tracker_id ?? null,
          trackerName,
          timeRangeLabel: formatSlotTimeRange(item.slot, labels.timetable_record_minutes_chip),
          isOverlapping: item.isOverlapping,
          overlapLabel: labels.timetable_exec_overlap_badge ?? 'Overlap',
          activeTimerMode: activeTimerModeFor(dailyState, item.slot.issueId),
          showPlayButton: Boolean(onStartFocus),
        },
        theme,
        fontSize,
      );
      slotHits.push({
        issueId: item.slot.issueId,
        startMinutes: item.slot.startMinutes,
        durationMinutes: item.slot.durationMinutes,
        body: item.rect,
        playButton: hits.playButton,
        removeButton: hits.removeButton,
        resizeHandle: hits.resizeHandle,
      });
    }
    ctx.restore();

    if (pointerState.phase === 'dragging') {
      const draggedIssue = cardIssueById.get(pointerState.issueId);
      if (draggedIssue) {
        const overlayWidth = Math.max(180, Math.min(LEFT_PANE_WIDTH - 20, geometry.dropzoneRect.width));
        const unrecordedSeconds = dailyState.dailyLogs[String(draggedIssue.id)]?.unrecordedSeconds ?? 0;
        const subtasksExpanded = expandedIssueIds.has(draggedIssue.id);
        const overlayHeight = measureTimetableCardHeight(draggedIssue, metrics, {
          measureSubjectLines,
          fontSize,
          cardWidth: overlayWidth,
          currentProjectId: data.meta.project_id,
          cardDisplayMode,
          subtasksExpanded,
          hasUnrecordedBadge: unrecordedSeconds > 0,
        });
        ctx.save();
        ctx.globalAlpha = 0.9;
        drawTimetableCard(
          ctx,
          {
            x: pointerState.current.x - pointerState.offset.x,
            y: pointerState.current.y - pointerState.offset.y,
            width: overlayWidth,
            height: overlayHeight,
          },
          draggedIssue,
          data,
          trackerCatalog,
          theme,
          metrics,
          fontSize,
          cardDisplayMode,
          {
            placed: Boolean(dailyState.slots[String(draggedIssue.id)]),
            activeTimerMode: activeTimerModeFor(dailyState, draggedIssue.id),
            unrecordedLabel: unrecordedSeconds > 0 ? formatUnrecordedLabel(unrecordedSeconds, labels) : null,
            subtasksExpanded,
            labels,
          },
        );
        ctx.restore();
      }
    }

    ctx.restore();
    hitSnapshotRef.current = { leftCards: leftCardHits, slots: slotHits };
  }, [
    cardDisplayMode,
    cardIssueById,
    colorTheme,
    dailyState,
    data,
    entityById,
    expandedIssueIds,
    fixedBands,
    fontSize,
    labels,
    leftCardIssues,
    metrics,
    onStartFocus,
    trackerCatalog,
    trackerNameById,
    unrecordedIssueSet,
  ]);

  const scheduleDrawRef = useRef<() => void>(() => {});
  const handleResize = useCallback(() => {
    scheduleDrawRef.current();
  }, []);

  const handleEscape = useCallback(() => {
    if (pointerRef.current.phase === 'idle') return;
    pointerRef.current = cancelTimetablePointer(pointerRef.current);
    setCursor('default');
    scheduleDrawRef.current();
  }, []);

  const scheduleDraw = useCanvasLifecycle({
    hostRef,
    draw,
    onResize: handleResize,
    onEscape: handleEscape,
  });
  scheduleDrawRef.current = scheduleDraw;

  const toLocalPoint = (event: { clientX: number; clientY: number }): { x: number; y: number } => {
    const rect = canvasRef.current?.getBoundingClientRect();
    if (!rect) return { x: event.clientX, y: event.clientY };
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  };

  const handlePointerDown = (event: React.PointerEvent<HTMLCanvasElement>) => {
    if (event.button !== 0) return;
    const point = toLocalPoint(event);
    const leftPaneWidth = geometryRef.current?.leftPaneRect.width ?? LEFT_PANE_WIDTH;
    const hit = hitTestTimetableCanvas(point, hitSnapshotRef.current, scrollRef.current, leftPaneWidth);

    if (hit.kind === 'left_play' || hit.kind === 'slot_play') {
      onStartFocus?.(hit.issueId);
      return;
    }
    if (hit.kind === 'left_subtask_toggle') {
      onToggleSubtasks(hit.issueId);
      return;
    }
    if (hit.kind === 'slot_remove') {
      onRemoveSlot(hit.issueId);
      return;
    }
    if (hit.kind === 'slot_resize') {
      pointerRef.current = startTimetableResize({
        issueId: hit.issueId,
        pointerId: event.pointerId,
        startY: point.y,
        startMinutes: hit.startMinutes,
        initialDurationMinutes: hit.durationMinutes,
      });
      event.currentTarget.setPointerCapture?.(event.pointerId);
      setCursor('ns-resize');
      scheduleDraw();
      return;
    }
    if (hit.kind === 'left_card') {
      const existing = dailyState.slots[String(hit.issueId)];
      pointerRef.current = startTimetableCardPress({
        issueId: hit.issueId,
        source: 'left',
        pointerId: event.pointerId,
        point,
        offset: {
          x: point.x - hit.body.x,
          y: point.y + scrollRef.current.left - hit.body.y,
        },
        durationMinutes: existing?.durationMinutes,
      });
      event.currentTarget.setPointerCapture?.(event.pointerId);
      setCursor('grabbing');
      return;
    }
    if (hit.kind === 'slot_body') {
      const dropzoneWidth = geometryRef.current?.dropzoneRect.width ?? LEFT_PANE_WIDTH;
      const overlayWidth = Math.max(180, Math.min(LEFT_PANE_WIDTH - 20, dropzoneWidth));
      pointerRef.current = startTimetableCardPress({
        issueId: hit.issueId,
        source: 'slot',
        pointerId: event.pointerId,
        point,
        offset: {
          x: Math.max(0, Math.min(overlayWidth, point.x - hit.body.x)),
          y: point.y + scrollRef.current.right - hit.body.y,
        },
        durationMinutes: hit.durationMinutes,
      });
      event.currentTarget.setPointerCapture?.(event.pointerId);
      setCursor('grabbing');
    }
  };

  const handlePointerMove = (event: React.PointerEvent<HTMLCanvasElement>) => {
    const point = toLocalPoint(event);
    const active = pointerRef.current;
    if (active.phase !== 'idle') {
      if (active.pointerId !== event.pointerId) return;
      const dropzoneRect = geometryRef.current?.dropzoneRect ?? {
        x: LEFT_PANE_WIDTH + HOUR_RAIL_WIDTH,
        y: 12,
        width: 0,
        height: 0,
      };
      pointerRef.current = advanceTimetablePointer(active, point, dropzoneRect, scrollRef.current.right);
      scheduleDraw();
      return;
    }

    const leftPaneWidth = geometryRef.current?.leftPaneRect.width ?? LEFT_PANE_WIDTH;
    const hit = hitTestTimetableCanvas(point, hitSnapshotRef.current, scrollRef.current, leftPaneWidth);
    if (hit.kind === 'slot_resize') setCursor('ns-resize');
    else if (hit.kind === 'left_play' || hit.kind === 'slot_play' || hit.kind === 'left_subtask_toggle' || hit.kind === 'slot_remove') setCursor('pointer');
    else if (hit.kind === 'left_card' || hit.kind === 'slot_body') setCursor('grab');
    else setCursor('default');
  };

  const handlePointerUp = (event: React.PointerEvent<HTMLCanvasElement>) => {
    const active = pointerRef.current;
    if (active.phase === 'idle' || active.pointerId !== event.pointerId) return;
    const { nextState, action } = finishTimetablePointer(active);
    pointerRef.current = nextState;
    releasePointerCaptureIfHeld(event.currentTarget, event.pointerId);
    setCursor('default');
    scheduleDraw();

    if (action.kind === 'place_or_move') {
      onPlaceOrMoveSlot(action.issueId, action.startMinutes, action.durationMinutes);
    } else if (action.kind === 'resize') {
      onResizeSlot(action.issueId, action.durationMinutes);
    }
  };

  const handlePointerCancel = (event: React.PointerEvent<HTMLCanvasElement>) => {
    const active = pointerRef.current;
    if (active.phase === 'idle' || active.pointerId !== event.pointerId) return;
    pointerRef.current = cancelTimetablePointer(active);
    releasePointerCaptureIfHeld(event.currentTarget, event.pointerId);
    setCursor('default');
    scheduleDraw();
  };

  const handleWheel = (event: React.WheelEvent<HTMLCanvasElement>) => {
    const point = toLocalPoint(event);
    const geometry = geometryRef.current;
    if (!geometry) return;
    const viewHeight = readCanvasSize(hostRef.current, canvasRef.current).height;
    if (point.x < geometry.leftPaneRect.width) {
      const maxScroll = Math.max(0, geometry.leftContentHeight - viewHeight);
      scrollRef.current.left = Math.max(0, Math.min(maxScroll, scrollRef.current.left + event.deltaY));
    } else {
      const maxScroll = Math.max(0, geometry.rightContentHeight - viewHeight);
      scrollRef.current.right = Math.max(0, Math.min(maxScroll, scrollRef.current.right + event.deltaY));
    }
    scheduleDraw();
  };

  return (
    <div ref={hostRef} className="rk-timetable-canvas-host" data-testid="timetable-timeline-dropzone">
      <canvas
        ref={canvasRef}
        className="rk-timetable-canvas"
        data-testid="timetable-canvas"
        style={{ cursor }}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerCancel}
        onLostPointerCapture={handlePointerCancel}
        onWheel={handleWheel}
      />

      <div className="rk-timetable-a11y-mirror">
        {leftIssues.map((issue) => {
          const unrecordedSeconds = dailyState.dailyLogs[String(issue.id)]?.unrecordedSeconds ?? 0;
          const childIds = data.tree?.children_by_parent_id?.[String(issue.id)] ?? [];
          const subtasks = childIds
            .map((childId) => entityById.get(childId))
            .filter((child): child is BoardIssueEntity => Boolean(child));
          const isExpanded = expandedIssueIds.has(issue.id);
          return (
            <div
              key={issue.id}
              className="rk-timetable-card"
              data-testid={`timetable-left-card-${issue.id}`}
            >
              <span>#{issue.id} {issue.subject}</span>
              {unrecordedSeconds > 0 ? <span>{formatUnrecordedLabel(unrecordedSeconds, labels)}</span> : null}
              {onStartFocus ? (
                <button
                  type="button"
                  aria-label={`${labels.timetable_timer_start ?? 'Start focus timer'} #${issue.id}`}
                  onClick={() => onStartFocus(issue.id)}
                >
                  ▶
                </button>
              ) : null}
              {subtasks.length > 0 ? (
                <>
                  <button
                    type="button"
                    aria-expanded={isExpanded}
                    aria-label={`${labels.timetable_exec_subtasks_toggle ?? 'Toggle subtasks'} #${issue.id}`}
                    onClick={() => onToggleSubtasks(issue.id)}
                  >
                    {subtasks.length}
                  </button>
                  {isExpanded ? (
                    <ul>
                      {subtasks.map((subtask) => (
                        <li key={subtask.id}>#{subtask.id} {subtask.subject}</li>
                      ))}
                    </ul>
                  ) : null}
                </>
              ) : null}
            </div>
          );
        })}

        {fixedBands.map((band) => (
          <div key={band.id} className={`rk-timetable-band${band.tone === 'break' ? ' is-break' : ''}`}>
            {formatMinutesAsTime(band.startMinutes)}–{formatMinutesAsTime(band.endMinutes)} {band.label}
          </div>
        ))}

        {slotLayoutItems.map((item) => {
          const { slot, columnIndex, columnCount, isOverlapping } = item;
          const entity = entityById.get(slot.issueId);
          return (
            <div
              key={slot.issueId}
              data-testid={`timetable-slot-${slot.issueId}`}
              data-overlapping={isOverlapping ? 'true' : 'false'}
              style={{ left: `${(columnIndex / columnCount) * 100}%`, width: `${100 / columnCount}%` }}
            >
              <span>#{slot.issueId}{entity ? ` ${entity.subject}` : ''}</span>
              <span>{formatSlotTimeRange(slot, labels.timetable_record_minutes_chip)}</span>
              {isOverlapping ? <span>{labels.timetable_exec_overlap_badge ?? 'Overlap'}</span> : null}
              {onStartFocus ? (
                <button
                  type="button"
                  aria-label={`${labels.timetable_timer_start ?? 'Start focus timer'} slot #${slot.issueId}`}
                  onClick={() => onStartFocus(slot.issueId)}
                >
                  ▶
                </button>
              ) : null}
              <button
                type="button"
                aria-label={`${labels.timetable_exec_remove_slot ?? 'Remove slot'} #${slot.issueId}`}
                onClick={() => onRemoveSlot(slot.issueId)}
              >
                ×
              </button>
              <div
                role="separator"
                aria-orientation="horizontal"
                aria-label={`${labels.timetable_exec_resize_slot ?? 'Resize slot duration'} #${slot.issueId}`}
                data-testid={`timetable-resize-${slot.issueId}`}
                tabIndex={0}
                onKeyDown={(event) => {
                  if (event.key === 'ArrowDown') {
                    event.preventDefault();
                    onResizeSlot(slot.issueId, slot.durationMinutes + TIMELINE_SNAP_MINUTES);
                  } else if (event.key === 'ArrowUp') {
                    event.preventDefault();
                    onResizeSlot(slot.issueId, slot.durationMinutes - TIMELINE_SNAP_MINUTES);
                  }
                }}
              />
            </div>
          );
        })}

        {leftIssues.length === 0 ? (
          <span>{labels.timetable_exec_left_empty ?? 'No issues in the selected target columns.'}</span>
        ) : null}
        {slotLayoutItems.length === 0 ? (
          <span>{labels.timetable_exec_timeline_empty ?? 'Drag a card from the left pane here to place a 30-minute slot.'}</span>
        ) : null}
      </div>
    </div>
  );
}

export { TIMELINE_START_MINUTES };
