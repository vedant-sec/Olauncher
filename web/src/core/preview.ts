import { Action, Goal, Task } from '../types';
import { uid } from './meta';

export const PREVIEW_PREFIX = 'mirror-preview-v1-';

const areas = [
  ['Health & energy', 'Strength foundation', 'Morning movement', 'Sleep routine', 'Run a 5K', 'Meal planning', 'Recovery'],
  ['Learning', 'Read consistently', 'Study algorithms', 'Practice a language', 'Build a portfolio', 'Learn design', 'Review notes'],
  ['Creative work', 'Sketch every week', 'Write short stories', 'Learn photography', 'Make a small game', 'Share work', 'Try new ideas'],
  ['Career', 'Update résumé', 'Deep work blocks', 'Practice interviews', 'Build connections', 'Present a project', 'Mentor someone'],
  ['Relationships', 'Call family', 'Meet old friends', 'Plan shared time', 'Listen intentionally', 'Celebrate milestones', 'Make new friends'],
  ['Home & life', 'Organize desk', 'Declutter a room', 'Plan the week', 'Track finances', 'Cook new meals', 'Fix small things'],
  ['Adventure', 'Explore nearby', 'Plan a weekend trip', 'Try a new route', 'Visit a museum', 'Learn outdoors', 'Capture memories'],
  ['Mindfulness', 'Journal daily', 'Practice breathing', 'Take screen breaks', 'Reflect each week', 'Read for calm', 'Rest deliberately'],
];

export function makePreview(existing: Goal[], now = Date.now()): { goals: Goal[]; tasks: Task[]; actions: Action[] } {
  const goals: Goal[] = [], tasks: Task[] = [], actions: Action[] = [];
  const slot = existing.reduce((max, goal) => Math.max(max, goal.slotIndex), -1) + 1;
  const day = 86400000;
  areas.forEach(([name, ...subgoals], areaIndex) => {
    const goalId = `${PREVIEW_PREFIX}${uid('area')}`;
    goals.push({ id: goalId, name: `PREVIEW · ${name}`, slotIndex: slot + areaIndex,
      color: (275 + areaIndex * 38) % 360, pattern: areaIndex % 6, createdAt: now - (65 + areaIndex * 6) * day });
    const subgoalIds = subgoals.map(() => `${PREVIEW_PREFIX}${uid('subgoal')}`);
    subgoals.forEach((text, subIndex) => {
      const started = now - (3 + (areaIndex * 5 + subIndex * 7) % 38) * day;
      const completed = (areaIndex + subIndex) % 5 === 0 || (areaIndex === 0 && subIndex === 1);
      tasks.push({ id: subgoalIds[subIndex], goalId, text, createdAt: started,
        connectedTo: subgoalIds[subIndex + 1] ? [subgoalIds[subIndex + 1]] : [],
        completedAt: completed ? now - (subIndex + 1) * day : undefined,
        steps: Array.from({ length: 5 }, (_, stepIndex) => {
          const days = [7, 14, 21, 30, 45, 60][(areaIndex + subIndex + stepIndex) % 6];
          const done = completed || (areaIndex + subIndex + stepIndex) % 4 === 0;
          return { id: `${PREVIEW_PREFIX}${uid('step')}`, text: [
            'Get started', 'Practice the basics', 'Build consistency', 'Reach a milestone', 'Reflect and improve',
          ][stepIndex], createdAt: started, daysStartedAt: started, estimatedDays: days,
          completedAt: done ? now - (stepIndex + 1) * day : undefined,
          efforts: Array.from({ length: 2 }, (_, effortIndex) => ({
            id: `${PREVIEW_PREFIX}${uid('effort')}`, text: effortIndex ? 'Follow through' : 'Make progress',
            createdAt: started, completedAt: done || (subIndex + stepIndex + effortIndex) % 3 === 0
              ? now - (effortIndex + 1) * day : undefined,
          })),
          };
        }),
      });
    });
    for (let i = 0; i < 10; i++) actions.push({ id: `${PREVIEW_PREFIX}${uid('action')}`, goalId,
      text: `Preview progress ${i + 1}`, minutes: [15, 30, 45, 60][i % 4], isMilestone: false,
      timestamp: now - (i * 5 + areaIndex) * day });
  });
  return { goals, tasks, actions };
}
