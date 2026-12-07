import { AppData, Layout } from '../types';

// Stable slots: adding a goal never moves the existing constellation.
export function buildSkillTree(data: AppData): Layout {
  const counts = new Map<string, { count: number; minutes: number }>();
  const taskCounts = new Map<string, { total: number; completed: number }>();
  for (const task of data.tasks ?? []) {
    const item = taskCounts.get(task.goalId) ?? { total: 0, completed: 0 };
    item.total++;
    if (task.completedAt) item.completed++;
    for (const step of task.steps ?? []) {
      item.total++;
      if (step.completedAt) item.completed++;
      for (const effort of step.efforts ?? []) {
        item.total++;
        if (effort.completedAt) item.completed++;
      }
    }
    taskCounts.set(task.goalId, item);
  }
  for (const action of data.actions) {
    const item = counts.get(action.goalId) ?? { count: 0, minutes: 0 };
    item.count++;
    item.minutes += action.minutes;
    counts.set(action.goalId, item);
  }
  const goals = [...data.goals].sort((a, b) => a.slotIndex - b.slotIndex).map(goal => {
    const row = Math.floor(goal.slotIndex / 2);
    const col = goal.slotIndex % 2;
    return {
      goal,
      x: Number.isFinite(goal.mapX) ? goal.mapX! : (col ? 1 : -1) * 108,
      y: Number.isFinite(goal.mapY) ? goal.mapY! : row * 238 + (col ? 82 : 0),
      angle: 0, radius: 67, outerRadius: 85, totalMinutes: counts.get(goal.id)?.minutes ?? 0,
      actionCount: counts.get(goal.id)?.count ?? 0,
      taskCount: taskCounts.get(goal.id)?.total ?? 0,
      completedTaskCount: taskCounts.get(goal.id)?.completed ?? 0,
    };
  });
  const goalById = new Map(goals.map(g => [g.goal.id, g]));
  const tasks: NonNullable<Layout['tasks']> = [];
  for (const area of goals) {
    const entries = (data.tasks ?? []).filter(t => t.goalId === area.goal.id)
      .sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id));
    entries.slice(0, 28).forEach((task, index) => {
      const inner = index < 10;
      const position = inner ? index : index - 10;
      const capacity = inner ? 10 : 18;
      const radius = inner ? 35 : 56;
      const angle = -Math.PI / 2 + (position + (area.goal.pattern ?? area.goal.slotIndex) * 0.13) * 2 * Math.PI / capacity;
      tasks.push({ task, x: area.x + Math.cos(angle) * radius, y: area.y + Math.sin(angle) * radius });
    });
  }
  return {
    goals, actions: [], tasks, goalById,
    bounds: {
      minX: Math.min(-210, ...goals.map(g => g.x - 100)),
      maxX: Math.max(210, ...goals.map(g => g.x + 100)),
      minY: Math.min(-90, ...goals.map(g => g.y - 100)),
      maxY: Math.max(420, ...goals.map(g => g.y + 130)),
    },
  };
}
