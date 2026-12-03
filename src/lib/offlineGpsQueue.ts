import type { GpsPoint } from '../../shared/domain';

export type QueuedGpsFix = Omit<GpsPoint, 'id'>;

const STORAGE_KEY = 'paddlesafe_offline_gps_queue_v1';
const MAX_QUEUED_POINTS = 1500;

export function readQueuedFixes(tripId?: string): QueuedGpsFix[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as QueuedGpsFix[];
    if (!Array.isArray(parsed)) return [];
    return tripId ? parsed.filter((p) => p.tripId === tripId) : parsed;
  } catch {
    return [];
  }
}

export function enqueueGpsFix(fix: QueuedGpsFix): number {
  const all = readQueuedFixes();
  all.push(fix);
  const trimmed =
    all.length > MAX_QUEUED_POINTS ? all.slice(all.length - MAX_QUEUED_POINTS) : all;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(trimmed));
  } catch {
    // Storage quota fallback: keep latest half
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify(trimmed.slice(Math.floor(trimmed.length / 2)))
    );
  }
  return trimmed.filter((p) => p.tripId === fix.tripId).length;
}

export function removeQueuedFixes(tripId: string, countToRemove: number): number {
  const all = readQueuedFixes();
  let removed = 0;
  const remaining: QueuedGpsFix[] = [];
  for (const item of all) {
    if (item.tripId === tripId && removed < countToRemove) {
      removed++;
    } else {
      remaining.push(item);
    }
  }
  localStorage.setItem(STORAGE_KEY, JSON.stringify(remaining));
  return remaining.filter((p) => p.tripId === tripId).length;
}

export function clearTripQueue(tripId: string): void {
  const remaining = readQueuedFixes().filter((p) => p.tripId !== tripId);
  localStorage.setItem(STORAGE_KEY, JSON.stringify(remaining));
}
