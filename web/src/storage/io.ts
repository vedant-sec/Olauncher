import { AppData, Goal, Action, MirrorStep, Task } from '../types';

function validSteps(value: unknown, depth = 0): MirrorStep[] | undefined {
  if (!Array.isArray(value)) return undefined;
  return value.filter((step): step is MirrorStep =>
    !!step && typeof step === 'object' && typeof step.id === 'string' && typeof step.text === 'string')
    .map(step => ({
      id: step.id, text: step.text.slice(0, 100),
      createdAt: typeof step.createdAt === 'number' && Number.isFinite(step.createdAt) ? step.createdAt : undefined,
      completedAt: typeof step.completedAt === 'number' && Number.isFinite(step.completedAt) ? step.completedAt : undefined,
      efforts: depth === 0 ? validSteps(step.efforts, 1) : undefined,
      estimatedDays: Number.isInteger(step.estimatedDays) && step.estimatedDays! >= 1 && step.estimatedDays! <= 3650
        ? step.estimatedDays : undefined,
      daysStartedAt: typeof step.daysStartedAt === 'number' && Number.isFinite(step.daysStartedAt) ? step.daysStartedAt : undefined,
    }));
}

function toBase64(utf8: string): string {
  const bytes = new TextEncoder().encode(utf8);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary);
}

interface AndroidBridge {
  saveFile?: (fileName: string, mimeType: string, base64Content: string) => void;
}

function getAndroidBridge(): AndroidBridge | undefined {
  return (window as unknown as { AndroidBridge?: AndroidBridge }).AndroidBridge;
}

export function exportDataToJSON(data: AppData): void {
  const jsonString = JSON.stringify(data, null, 2);
  const dateStr = new Date().toISOString().split('T')[0];
  const fileName = `progress-mirror-backup-${dateStr}.json`;

  const bridge = getAndroidBridge();
  if (bridge?.saveFile) {
    bridge.saveFile(fileName, 'application/json', toBase64(jsonString));
    return;
  }

  const blob = new Blob([jsonString], { type: 'application/json' });
  const url = URL.createObjectURL(blob);

  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export function validateAppData(json: any): { valid: boolean; data?: AppData; error?: string } {
  if (!json || typeof json !== 'object') {
    return { valid: false, error: 'Invalid JSON format' };
  }

  if (!Array.isArray(json.goals) || !Array.isArray(json.actions)) {
    return { valid: false, error: 'JSON must contain "goals" and "actions" arrays' };
  }

  const goals: Goal[] = [];
  for (const g of json.goals) {
    if (typeof g.id !== 'string' || typeof g.name !== 'string' || typeof g.color !== 'number') {
      return { valid: false, error: 'Invalid goal object in file' };
    }
    goals.push({
      id: g.id,
      name: g.name,
      color: g.color,
      createdAt: typeof g.createdAt === 'number' ? g.createdAt : Date.now(),
      slotIndex: typeof g.slotIndex === 'number' ? g.slotIndex : goals.length,
      mapX: typeof g.mapX === 'number' && Number.isFinite(g.mapX) ? g.mapX : undefined,
      mapY: typeof g.mapY === 'number' && Number.isFinite(g.mapY) ? g.mapY : undefined,
      connectedTo: Array.isArray(g.connectedTo) ? g.connectedTo.filter((id: unknown): id is string => typeof id === 'string' && id !== g.id) : undefined,
      pattern: typeof g.pattern === 'number' ? g.pattern : undefined,
      completedAt: typeof g.completedAt === 'number' ? g.completedAt : undefined,
      targetAt: typeof g.targetAt === 'number' && Number.isFinite(g.targetAt) ? g.targetAt : undefined,
      targetLabel: typeof g.targetLabel === 'string' ? g.targetLabel.slice(0, 40) : undefined,
    });
  }

  const actions: Action[] = [];
  for (const a of json.actions) {
    if (
      typeof a.id !== 'string' ||
      typeof a.goalId !== 'string' ||
      typeof a.text !== 'string' ||
      typeof a.minutes !== 'number' ||
      typeof a.timestamp !== 'number'
    ) {
      return { valid: false, error: 'Invalid action object in file' };
    }
    actions.push({
      id: a.id,
      goalId: a.goalId,
      text: a.text,
      minutes: a.minutes,
      isMilestone: Boolean(a.isMilestone),
      timestamp: a.timestamp,
      note: typeof a.note === 'string' ? a.note : undefined,
      isDemo: Boolean(a.isDemo),
    });
  }

  if (json.tasks !== undefined && !Array.isArray(json.tasks)) {
    return { valid: false, error: 'Invalid tasks array' };
  }
  const tasks: Task[] = [];
  for (const task of json.tasks ?? []) {
    if (typeof task.id !== 'string' || typeof task.goalId !== 'string' || typeof task.text !== 'string' ||
        typeof task.createdAt !== 'number') return { valid: false, error: 'Invalid task object in file' };
    tasks.push({ id: task.id, goalId: task.goalId, text: task.text, createdAt: task.createdAt,
      completedAt: typeof task.completedAt === 'number' ? task.completedAt : undefined,
      mapX: typeof task.mapX === 'number' && Number.isFinite(task.mapX) ? task.mapX : undefined,
      mapY: typeof task.mapY === 'number' && Number.isFinite(task.mapY) ? task.mapY : undefined,
      steps: validSteps(task.steps),
      targetAt: typeof task.targetAt === 'number' && Number.isFinite(task.targetAt) ? task.targetAt : undefined,
      targetLabel: typeof task.targetLabel === 'string' ? task.targetLabel.slice(0, 40) : undefined,
      connectedTo: Array.isArray(task.connectedTo) ? task.connectedTo.filter((id: unknown): id is string => typeof id === 'string') : undefined });
  }
  return { valid: true, data: { goals, actions, tasks } };
}

export function parseJSONFile(file: File): Promise<AppData> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = (e) => {
      try {
        const json = JSON.parse(e.target?.result as string);
        const result = validateAppData(json);
        if (result.valid && result.data) {
          resolve(result.data);
        } else {
          reject(new Error(result.error || 'Validation failed'));
        }
      } catch (err) {
        reject(new Error('Failed to parse JSON file'));
      }
    };
    reader.onerror = () => reject(new Error('Failed to read file'));
    reader.readAsText(file);
  });
}
