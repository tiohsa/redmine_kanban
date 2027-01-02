import { describe, expect, it } from 'vitest';
import {
  computeTimelineSlotLayout,
  formatDropTimeBadge,
  formatMinutesAsTime,
  formatSlotTimeRange,
} from './layout';

describe('timetable layout formatting', () => {
  it('formats minutes as zero-padded HH:mm strings', () => {
    expect(formatMinutesAsTime(0)).toBe('00:00');
    expect(formatMinutesAsTime(540)).toBe('09:00');
    expect(formatMinutesAsTime(585)).toBe('09:45');
    expect(formatMinutesAsTime(1080)).toBe('18:00');
    expect(formatMinutesAsTime(-15)).toBe('00:00');
  });

  it('formats slot ranges with an en-dash and configurable duration template', () => {
    const slot = { issueId: 1, startMinutes: 585, durationMinutes: 90 };
    expect(formatSlotTimeRange(slot)).toBe('09:45–11:15 (90m)');
    expect(formatSlotTimeRange(slot, '%{minutes}分')).toBe('09:45–11:15 (90分)');
  });
});

describe('computeTimelineSlotLayout', () => {
  it('returns an empty array when there are no slots', () => {
    expect(computeTimelineSlotLayout({})).toEqual([]);
  });

  it('treats non-overlapping and touching half-open intervals as single-column', () => {
    const layout = computeTimelineSlotLayout({
      '2': { issueId: 2, startMinutes: 570, durationMinutes: 30 },
      '1': { issueId: 1, startMinutes: 540, durationMinutes: 30 },
      '3': { issueId: 3, startMinutes: 660, durationMinutes: 30 },
    });

    expect(layout).toEqual([
      { slot: { issueId: 1, startMinutes: 540, durationMinutes: 30 }, columnIndex: 0, columnCount: 1, isOverlapping: false },
      { slot: { issueId: 2, startMinutes: 570, durationMinutes: 30 }, columnIndex: 0, columnCount: 1, isOverlapping: false },
      { slot: { issueId: 3, startMinutes: 660, durationMinutes: 30 }, columnIndex: 0, columnCount: 1, isOverlapping: false },
    ]);
  });

  it('places a 2-way overlap side by side with longer duration first', () => {
    const layout = computeTimelineSlotLayout({
      '10': { issueId: 10, startMinutes: 540, durationMinutes: 30 },
      '20': { issueId: 20, startMinutes: 540, durationMinutes: 60 },
    });

    expect(layout).toEqual([
      { slot: { issueId: 20, startMinutes: 540, durationMinutes: 60 }, columnIndex: 0, columnCount: 2, isOverlapping: true },
      { slot: { issueId: 10, startMinutes: 540, durationMinutes: 30 }, columnIndex: 1, columnCount: 2, isOverlapping: true },
    ]);
  });

  it('assigns 3 columns for a 3-way simultaneous overlap and reuses freed columns in a cluster', () => {
    const threeWay = computeTimelineSlotLayout({
      '1': { issueId: 1, startMinutes: 600, durationMinutes: 60 },
      '2': { issueId: 2, startMinutes: 615, durationMinutes: 45 },
      '3': { issueId: 3, startMinutes: 630, durationMinutes: 30 },
    });
    expect(threeWay.map((item) => [item.slot.issueId, item.columnIndex, item.columnCount, item.isOverlapping])).toEqual([
      [1, 0, 3, true],
      [2, 1, 3, true],
      [3, 2, 3, true],
    ]);

    const chained = computeTimelineSlotLayout({
      '1': { issueId: 1, startMinutes: 600, durationMinutes: 60 },
      '2': { issueId: 2, startMinutes: 615, durationMinutes: 30 },
      '3': { issueId: 3, startMinutes: 645, durationMinutes: 30 },
    });
    expect(chained.map((item) => [item.slot.issueId, item.columnIndex, item.columnCount, item.isOverlapping])).toEqual([
      [1, 0, 2, true],
      [2, 1, 2, true],
      [3, 1, 2, true],
    ]);
  });

  it('lays out overlapping sibling slots for the same issue deterministically by slot id', () => {
    const layout = computeTimelineSlotLayout({
      '10#2': { id: '10#2', issueId: 10, startMinutes: 600, durationMinutes: 30 },
      '10': { issueId: 10, startMinutes: 600, durationMinutes: 30 },
    });

    expect(layout.map((item) => [item.slot.id ?? String(item.slot.issueId), item.columnIndex, item.columnCount])).toEqual([
      ['10', 0, 2],
      ['10#2', 1, 2],
    ]);
  });
});

describe('formatDropTimeBadge', () => {
  it('formats the snapped drop range with hyphen and duration chip', () => {
    expect(formatDropTimeBadge({ startMinutes: 750, durationMinutes: 30 }, '%{minutes}分')).toBe('12:30 – 13:00 (30分)');
  });

  it('defaults the duration chip to minutes shorthand', () => {
    expect(formatDropTimeBadge({ startMinutes: 1030, durationMinutes: 50 })).toBe('17:10 – 18:00 (50m)');
  });
});
