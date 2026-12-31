import { describe, expect, it } from 'vitest';
import {
  createEmptyRetryQueue,
  enqueueRetryEntry,
  hasRetryEntry,
  parseRetryQueue,
  removeRetryEntry,
  updateRetryEntryError,
  type RetryQueueEntry,
} from './retryQueue';

const sampleEntry = (overrides: Partial<RetryQueueEntry> = {}): RetryQueueEntry => ({
  id: 'entry-1',
  issueId: 42,
  issueLabel: '#42 Focus task',
  hours: 0.5,
  minutes: 30,
  comments: 'Deep work',
  activityId: 10,
  spentOn: '2026-05-01',
  createdAt: 1000,
  lastError: 'Network error',
  ...overrides,
});

describe('timetable retryQueue model', () => {
  it('enqueues uniquely, updates errors, and removes entries immutably', () => {
    const empty = createEmptyRetryQueue(100);
    const first = enqueueRetryEntry(empty, sampleEntry(), 200);
    expect(empty.entries).toEqual([]);
    expect(first.updatedAt).toBe(200);
    expect(hasRetryEntry(first, 'entry-1')).toBe(true);
    expect(enqueueRetryEntry(first, sampleEntry(), 250)).toBe(first);

    const updated = updateRetryEntryError(first, 'entry-1', 'HTTP 500', 300);
    expect(updated.entries[0].lastError).toBe('HTTP 500');
    expect(updateRetryEntryError(updated, 'missing', 'x', 350)).toBe(updated);

    const removed = removeRetryEntry(updated, 'entry-1', 400);
    expect(removed.entries).toEqual([]);
    expect(hasRetryEntry(removed, 'entry-1')).toBe(false);
    expect(removeRetryEntry(removed, 'entry-1', 450)).toBe(removed);
  });

  it('falls back to empty queue on corrupt JSON or unsupported version', () => {
    expect(parseRetryQueue(null)).toEqual(createEmptyRetryQueue(0));
    expect(parseRetryQueue('{invalid')).toEqual(createEmptyRetryQueue(0));
    expect(parseRetryQueue(JSON.stringify({ version: 99, entries: [sampleEntry()] }))).toEqual(
      createEmptyRetryQueue(0),
    );
  });

  it('sanitizes malformed or duplicate entries while keeping valid ones', () => {
    const valid = sampleEntry({ id: 'ok-1', activityId: null });
    const parsed = parseRetryQueue(JSON.stringify({
      version: 1,
      updatedAt: 900,
      entries: [
        valid,
        sampleEntry({ id: 'ok-1', issueId: 99 }),
        sampleEntry({ id: '', issueId: 10 }),
        sampleEntry({ id: 'bad-hours', hours: 0 }),
        sampleEntry({ id: 'bad-date', spentOn: '2026/05/01' }),
        sampleEntry({ id: 'bad-issue', issueId: -1 }),
      ],
    }));

    expect(parsed).toEqual({
      version: 1,
      updatedAt: 900,
      entries: [valid],
    });
  });
});
