import type { TimetableSlot } from './types';

export type TimelineSlotLayoutItem = {
  slot: TimetableSlot;
  columnIndex: number;
  columnCount: number;
  isOverlapping: boolean;
};

export function formatMinutesAsTime(minutes: number): string {
  const safeMinutes = Number.isFinite(minutes) ? Math.max(0, Math.floor(minutes)) : 0;
  const hours = Math.floor(safeMinutes / 60);
  const remainder = safeMinutes % 60;
  return `${String(hours).padStart(2, '0')}:${String(remainder).padStart(2, '0')}`;
}

export function formatSlotTimeRange(slot: TimetableSlot, minutesTemplate = '%{minutes}m'): string {
  const startLabel = formatMinutesAsTime(slot.startMinutes);
  const endLabel = formatMinutesAsTime(slot.startMinutes + slot.durationMinutes);
  const durationLabel = minutesTemplate.replace('%{minutes}', String(slot.durationMinutes));
  return `${startLabel}–${endLabel} (${durationLabel})`;
}

export function formatDropTimeBadge(
  slot: Pick<TimetableSlot, 'startMinutes' | 'durationMinutes'>,
  minutesTemplate = '%{minutes}m',
): string {
  const startLabel = formatMinutesAsTime(slot.startMinutes);
  const endLabel = formatMinutesAsTime(slot.startMinutes + slot.durationMinutes);
  const durationLabel = minutesTemplate.replace('%{minutes}', String(slot.durationMinutes));
  return `${startLabel} – ${endLabel} (${durationLabel})`;
}

function layoutCluster(cluster: TimetableSlot[]): TimelineSlotLayoutItem[] {
  const columnEnds: number[] = [];
  const placed: Array<{ slot: TimetableSlot; columnIndex: number }> = [];

  for (const slot of cluster) {
    let columnIndex = columnEnds.findIndex((endMinutes) => endMinutes <= slot.startMinutes);
    if (columnIndex === -1) {
      columnIndex = columnEnds.length;
      columnEnds.push(slot.startMinutes + slot.durationMinutes);
    } else {
      columnEnds[columnIndex] = slot.startMinutes + slot.durationMinutes;
    }
    placed.push({ slot, columnIndex });
  }

  const columnCount = columnEnds.length;
  const isOverlapping = columnCount > 1;
  return placed.map(({ slot, columnIndex }) => ({
    slot,
    columnIndex,
    columnCount,
    isOverlapping,
  }));
}

export function computeTimelineSlotLayout(
  slots: Record<string, TimetableSlot>,
): TimelineSlotLayoutItem[] {
  const sorted = Object.values(slots).sort((a, b) => {
    if (a.startMinutes !== b.startMinutes) return a.startMinutes - b.startMinutes;
    if (a.durationMinutes !== b.durationMinutes) return b.durationMinutes - a.durationMinutes;
    if (a.issueId !== b.issueId) return a.issueId - b.issueId;
    return (a.id ?? String(a.issueId)).localeCompare(b.id ?? String(b.issueId));
  });

  if (sorted.length === 0) return [];

  const result: TimelineSlotLayoutItem[] = [];
  let cluster: TimetableSlot[] = [];
  let clusterEnd = -Infinity;

  for (const slot of sorted) {
    const slotEnd = slot.startMinutes + slot.durationMinutes;
    if (cluster.length === 0 || slot.startMinutes < clusterEnd) {
      cluster.push(slot);
      clusterEnd = Math.max(clusterEnd, slotEnd);
    } else {
      result.push(...layoutCluster(cluster));
      cluster = [slot];
      clusterEnd = slotEnd;
    }
  }

  result.push(...layoutCluster(cluster));
  return result;
}
