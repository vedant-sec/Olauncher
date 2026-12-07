import { MirrorStep } from '../types';

function calendarDay(timestamp: number): number {
  const date = new Date(timestamp);
  return Math.floor(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 86400000);
}

export function taskDays(step: MirrorStep, fallbackStart: number, now = Date.now()): {
  elapsed: number; green: number; remaining: number; red: number; overdue: boolean;
} {
  const total = step.estimatedDays ?? 0;
  const elapsed = Math.max(0, calendarDay(step.completedAt ?? now) - calendarDay(step.daysStartedAt ?? step.createdAt ?? fallbackStart));
  const green = Math.min(total, elapsed);
  const remaining = Math.max(0, total - elapsed);
  // The first extra (red) box appears when the allotted final day ends.
  const red = total > 0 && elapsed >= total ? elapsed - total + 1 : 0;
  return { elapsed, green, remaining, red, overdue: !step.completedAt && red > 0 };
}
