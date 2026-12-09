import { AppData, MirrorStep, Task } from '../types';

export function dayKey(timestamp: number): string {
  const d = new Date(timestamp);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function activeDays(data: AppData): Set<string> {
  const days = new Set(data.actions.map(action => dayKey(action.timestamp)));
  for (const task of data.tasks ?? []) {
    if (task.completedAt) days.add(dayKey(task.completedAt));
    for (const step of task.steps ?? []) {
      if (step.completedAt) days.add(dayKey(step.completedAt));
      for (const effort of step.efforts ?? []) if (effort.completedAt) days.add(dayKey(effort.completedAt));
    }
  }
  return days;
}

export function showingUp(data: AppData, now = Date.now()): { total: number; current: number; best: number } {
  const days = activeDays(data);
  const sorted = [...days].sort();
  let best = 0, run = 0, previous = 0;
  for (const key of sorted) {
    const [year, month, date] = key.split('-').map(Number);
    const ordinal = Date.UTC(year, month - 1, date) / 86400000;
    run = ordinal === previous + 1 ? run + 1 : 1;
    best = Math.max(best, run);
    previous = ordinal;
  }
  let current = 0;
  const today = new Date(now);
  today.setHours(0, 0, 0, 0);
  if (!days.has(dayKey(today.getTime()))) today.setDate(today.getDate() - 1);
  while (days.has(dayKey(today.getTime()))) {
    current++;
    today.setDate(today.getDate() - 1);
  }
  return { total: days.size, current, best };
}

export function unfinishedSteps(data: AppData): Array<{ task: Task; step: MirrorStep }> {
  return (data.tasks ?? []).filter(task => !task.completedAt).flatMap(task =>
    (task.steps ?? []).filter(step => !step.completedAt).map(step => ({ task, step })));
}

export function monthlyCompletions(data: AppData, month: number): Array<{ id: string; text: string; hue: number; at: number }> {
  const colors = new Map(data.goals.map(goal => [goal.id, goal.color]));
  const entries: Array<{ id: string; text: string; hue: number; at: number }> = [];
  for (const task of data.tasks ?? []) {
    const hue = colors.get(task.goalId) ?? 280;
    if (task.completedAt && new Date(task.completedAt).getMonth() === new Date(month).getMonth() &&
      new Date(task.completedAt).getFullYear() === new Date(month).getFullYear())
      entries.push({ id: task.id, text: task.text, hue, at: task.completedAt });
    for (const step of task.steps ?? []) if (step.completedAt &&
      new Date(step.completedAt).getMonth() === new Date(month).getMonth() &&
      new Date(step.completedAt).getFullYear() === new Date(month).getFullYear())
      entries.push({ id: step.id, text: step.text, hue, at: step.completedAt });
  }
  return entries.sort((a, b) => a.at - b.at || a.id.localeCompare(b.id));
}
