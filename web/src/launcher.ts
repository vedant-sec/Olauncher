import { Action, AppData, Goal, Layout, Task, Viewport } from './types';
import { buildSkillTree as buildLayout } from './layout/skillTree';
import { createRenderer, Renderer } from './canvas/renderer';
import { attachInteraction } from './canvas/interaction';
import { effortBranch, taskBranch } from './canvas/taskBranches';
import { db } from './storage/db';
import { uid } from './core/meta';
import { DAY, presetThenDate } from './core/time';
import './mirror.css';
import { startStatusBar, stopStatusBar } from './statusBar';

const PALETTE = [210, 350, 140, 45, 280, 180, 90, 320, 20, 240];
const GOAL_PLACEHOLDER = 'Name this area of life';
const ACTION_PLACEHOLDER = 'What did you do?';
const EFFORT_OPTIONS = [15, 30, 45, 60, 90, 120];

function computeDataStart(data: AppData, fallbackNow: number): number {
  const times = [...data.actions.map((a) => a.timestamp), ...data.goals.map((g) => g.createdAt)];
  return times.length ? Math.min(...times) - 1 : fallbackNow - 30 * DAY;
}

function nextSlotIndex(goals: Goal[]): number {
  return goals.reduce((max, g) => Math.max(max, g.slotIndex), -1) + 1;
}

export function startLauncher(root: HTMLElement): void {
  root.replaceChildren();
  document.documentElement.classList.add('launcher');

  const params = new URLSearchParams(location.search);
  const debug = params.get('debug') === '1';

  let data: AppData = { goals: [], actions: [] };
  let currentScreen: 'home' | 'mirror' | null = null;
  let homeEl: HTMLElement | null = null;
  let areaEl: HTMLElement | null = null;
  let openAreaId: string | null = null;
  let aspectRenderer: Renderer | null = null;
  let detachAspectInteraction: (() => void) | null = null;
  let aspectViewport: Viewport = { x: 0, y: 0, zoom: 2 };
  let aspectLayout: Layout | null = null;
  let mirrorEl: HTMLElement | null = null;
  let renderer: Renderer | null = null;
  let detachInteraction: (() => void) | null = null;
  let viewport: Viewport = { x: 0, y: 0, zoom: 1 };
  let layout: Layout = buildLayout(data);
  let placeholderTimer = 0;
  let enteredMirrorFromHome = false;
  let cameraRaf = 0;
  let draggingSubgoal: { id: string; startX: number; startY: number; offsetX: number; offsetY: number; moved: boolean } | null = null;
  let subgoalMenu: HTMLElement | null = null;
  let subgoalTasksPanel: HTMLElement | null = null;
  let connectingFrom: string | null = null;
  let overlay: HTMLElement | null = null;
  let draggingGoal: { id: string; startX: number; startY: number; offsetX: number; offsetY: number; moved: boolean } | null = null;
  let goalMenu: HTMLElement | null = null;

  // --- shared data ---

  async function reloadData(): Promise<void> {
    data = await db.loadData();
    layout = buildLayout(data);
  }

  function closeOverlay(): void { overlay?.remove(); overlay = null; }

  function showTargetEditor(record: Goal | Task, save: (targetAt?: number, targetLabel?: string) => Promise<void>): void {
    closeOverlay();
    const panel = document.createElement('div'); panel.className = 'mirror-overlay mirror-target-editor';
    panel.setAttribute('role', 'dialog'); panel.setAttribute('aria-label', `Target for ${'name' in record ? record.name : record.text}`);
    const title = document.createElement('strong'); title.textContent = `Target · ${'name' in record ? record.name : record.text}`;
    const info = document.createElement('p'); info.textContent = 'Optional. A direction, not a deadline warning.';
    const month = document.createElement('button'); month.textContent = 'This month';
    const semester = document.createElement('button'); semester.textContent = 'This semester';
    const date = document.createElement('input'); date.type = 'date'; date.setAttribute('aria-label', 'Custom target date');
    const custom = document.createElement('button'); custom.textContent = 'Choose date';
    const clear = document.createElement('button'); clear.textContent = 'No target';
    const cancel = document.createElement('button'); cancel.textContent = 'Cancel';
    const choose = (at?: number, label?: string) => void save(at, label).then(closeOverlay);
    month.addEventListener('click', () => {
      const now = new Date(); choose(new Date(now.getFullYear(), now.getMonth() + 1, 0, 23, 59, 59).getTime(), 'This month');
    });
    semester.addEventListener('click', () => {
      const now = new Date(); choose(new Date(now.getFullYear(), now.getMonth() < 6 ? 6 : 12, 0, 23, 59, 59).getTime(), 'This semester');
    });
    custom.addEventListener('click', () => {
      if (date.value) choose(new Date(`${date.value}T23:59:59`).getTime(), undefined);
    });
    clear.addEventListener('click', () => choose()); cancel.addEventListener('click', closeOverlay);
    panel.append(title, info, month, semester, date, custom, clear, cancel);
    root.appendChild(panel); overlay = panel;
  }

  function formatTarget(record: Goal | Task): string {
    return record.targetAt ? `${record.targetLabel ? `${record.targetLabel} · ` : ''}${new Date(record.targetAt).toLocaleDateString()}` : 'Whenever you’re ready';
  }

  function progressText(goalId: string, taskId?: string): { now: string; next: string; target: string; history: string[] } {
    const goal = data.goals.find(g => g.id === goalId);
    const subgoals = (data.tasks ?? []).filter(t => t.goalId === goalId);
    const task = subgoals.find(t => t.id === taskId);
    const steps = task ? task.steps ?? [] : subgoals.flatMap(t => t.steps ?? []);
    const efforts = steps.flatMap(s => s.efforts ?? []);
    const done = task ? steps.filter(s => s.completedAt).length : subgoals.filter(t => t.completedAt).length;
    const total = task ? steps.length : subgoals.length;
    const next = steps.find(s => !s.completedAt)?.text ?? efforts.find(e => !e.completedAt)?.text
      ?? (!task ? subgoals.find(t => !t.completedAt)?.text : undefined) ?? 'Keep going at your pace';
    const dated = [
      ...subgoals.filter(t => !task || task.id === t.id).map(t => ({ text: `Subgoal · ${t.text}`, at: t.completedAt ?? t.createdAt })),
      ...steps.map(s => ({ text: `Task · ${s.text}`, at: s.completedAt ?? s.createdAt })),
      ...efforts.map(e => ({ text: `Effort · ${e.text}`, at: e.completedAt ?? e.createdAt })),
      ...(!task ? data.actions.filter(a => a.goalId === goalId).map(a => ({ text: a.text, at: a.timestamp })) : []),
    ].filter(event => !!event.at).sort((a, b) => b.at! - a.at!);
    return { now: `${done} / ${total} ${task ? 'tasks' : 'subgoals'} complete`, next, target: formatTarget(task ?? goal!),
      history: dated.map(e => `${new Date(e.at!).toLocaleDateString()} · ${e.text}`) };
  }

  function showProgressView(goalId: string, taskId?: string): void {
    closeOverlay();
    const details = progressText(goalId, taskId);
    const panel = document.createElement('div'); panel.className = 'mirror-overlay mirror-progress-view';
    panel.setAttribute('role', 'dialog'); panel.setAttribute('aria-label', 'Progress and timeline');
    const title = document.createElement('strong'); title.textContent = taskId
      ? (data.tasks ?? []).find(t => t.id === taskId)?.text ?? 'Subgoal' : data.goals.find(g => g.id === goalId)?.name ?? 'Area';
    const strip = document.createElement('div'); strip.className = 'mirror-progress-strip';
    for (const [key, value] of [['Now', details.now], ['Next', details.next], ['Target', details.target]]) {
      const cell = document.createElement('div'); const label = document.createElement('small'); label.textContent = key;
      const text = document.createElement('span'); text.textContent = value; cell.append(label, text); strip.appendChild(cell);
    }
    const timeline = document.createElement('button'); timeline.textContent = 'Timeline';
    const history = document.createElement('div'); history.className = 'mirror-progress-history'; history.hidden = true;
    for (const entry of details.history) { const row = document.createElement('p'); row.textContent = entry; history.appendChild(row); }
    if (!details.history.length) { const empty = document.createElement('p'); empty.textContent = 'Your story starts here.'; history.appendChild(empty); }
    timeline.addEventListener('click', () => { history.hidden = !history.hidden; });
    const close = document.createElement('button'); close.textContent = 'Close'; close.addEventListener('click', closeOverlay);
    panel.append(title, strip, timeline, history, close); root.appendChild(panel); overlay = panel;
  }

  function fitView(canvasW: number, canvasH: number): Viewport {
    const b = layout.bounds;
    const bw = Math.max(1, b.maxX - b.minX);
    const bh = Math.max(1, b.maxY - b.minY);
    const padX = Math.min(56, canvasW * 0.07);
    const padTop = Math.min(120, canvasH * 0.12);
    const padBottom = Math.min(80, canvasH * 0.1);
    const availW = Math.max(120, canvasW - padX * 2);
    const availH = Math.max(120, canvasH - padTop - padBottom);
    const zoom = Math.max(0.8, Math.min(1.45, availW / bw));
    const cx = (b.minX + b.maxX) / 2;
    const cy = b.minY + Math.min(bh, availH / zoom) / 2;
    return {
      x: canvasW / 2 - cx * zoom,
      y: padTop + availH / 2 - cy * zoom,
      zoom,
    };
  }

  // --- routing ---

  function onHashChange(): void {
    const match = location.hash.match(/^#\/mirror\/area\/(.+)$/);
    if (match) {
      const id = decodeURIComponent(match[1]);
      if (currentScreen === 'mirror') showArea(id, false);
      else void showScreen('mirror').then(() => showArea(id, false));
    } else {
      closeArea(false);
      if (currentScreen !== 'mirror') void showScreen('mirror');
    }
  }

  // --- Add area / task editor ---

  function mountHome(initialMode: 'goal' | 'task' | 'action' = 'goal', initialGoalId: string | null = null): void {
    if (homeEl) return;
    if (initialMode === 'goal') closeArea();
    homeEl = document.createElement('div');
    homeEl.className = 'launcher-home mirror-editor';
    homeEl.innerHTML = `
      <div class="mirror-editor-backdrop"></div>
      <div class="launcher-home-stack">
        <div class="mirror-editor-title"><strong>Add to mirror</strong><button type="button" class="mirror-editor-close" aria-label="Close">×</button></div>
        <div class="launcher-home-input-wrap">
          <input
            class="launcher-home-input"
            type="text"
            inputmode="text"
            enterkeyhint="done"
            autocomplete="off"
            autocorrect="off"
            autocapitalize="sentences"
            spellcheck="false"
            maxlength="60"
            placeholder="${GOAL_PLACEHOLDER}"
            aria-label="Add a goal"
          />
        </div>

        <div class="launcher-home-mode" role="group" aria-label="Home mode">
          <button type="button" class="launcher-mode-btn active" data-mode="goal">Area</button>
          <button type="button" class="launcher-mode-btn" data-mode="task">Task</button>
          <button type="button" class="launcher-mode-btn" data-mode="action">Log effort</button>
        </div>
        <div class="mirror-pattern-picker" role="group" aria-label="Goal pattern"></div>
        <div class="launcher-goal-chips" role="group" aria-label="Choose an area" hidden></div>

        <div class="launcher-action-panel" hidden>
          <div class="launcher-effort-row">
            <div class="launcher-effort-chips" role="group" aria-label="Effort">
              ${EFFORT_OPTIONS.map((m) => `<button type="button" class="launcher-effort" data-minutes="${m}">${m}m</button>`).join('')}
            </div>
            <button type="button" class="launcher-milestone" aria-pressed="false">◆</button>
          </div>
        </div>
        <button type="button" class="mirror-save">Add goal</button>
      </div>
    `;
    root.appendChild(homeEl);

    const input = homeEl.querySelector<HTMLInputElement>('.launcher-home-input')!;
    const modeButtons = [...homeEl.querySelectorAll<HTMLButtonElement>('.launcher-mode-btn')];
    const actionPanel = homeEl.querySelector<HTMLElement>('.launcher-action-panel')!;
    const goalChips = homeEl.querySelector<HTMLElement>('.launcher-goal-chips')!;
    const effortChips = [...homeEl.querySelectorAll<HTMLButtonElement>('.launcher-effort')];
    const milestoneBtn = homeEl.querySelector<HTMLButtonElement>('.launcher-milestone')!;
    const patternPicker = homeEl.querySelector<HTMLElement>('.mirror-pattern-picker')!;
    const saveButton = homeEl.querySelector<HTMLButtonElement>('.mirror-save')!;
    homeEl.querySelector('.mirror-editor-close')!.addEventListener('click', unmountHome);
    homeEl.querySelector('.mirror-editor-backdrop')!.addEventListener('click', unmountHome);

    let mode: 'goal' | 'task' | 'action' = initialMode;
    let selectedGoalId: string | null = initialGoalId;
    let selectedMinutes = 30;
    let isMilestone = false;
    let selectedPattern = nextSlotIndex(data.goals) % 6;

    function syncMode(): void {
      const actionMode = mode === 'action';
      actionPanel.hidden = !actionMode;
      goalChips.hidden = mode === 'goal';
      patternPicker.hidden = mode !== 'goal';
      saveButton.textContent = mode === 'goal' ? 'Add area' : mode === 'task' ? 'Add task' : 'Log effort';
      input.placeholder = mode === 'goal' ? GOAL_PLACEHOLDER : mode === 'task' ? 'Name a task' : ACTION_PLACEHOLDER;
      input.setAttribute('aria-label', mode === 'goal' ? 'Add an area' : mode === 'task' ? 'Add a task' : 'Log an action');
      input.maxLength = actionMode ? 140 : 60;
      modeButtons.forEach((btn) => btn.classList.toggle('active', btn.dataset.mode === mode));
      if (mode !== 'goal') renderGoalChips();
    }

    for (let i = 0; i < 6; i++) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'mirror-pattern-option';
      btn.textContent = ['✡', '✧', '☆', '☼', '⬡', '❀'][i];
      btn.setAttribute('aria-label', `Pattern ${i + 1}`);
      btn.setAttribute('aria-pressed', String(i === selectedPattern));
      btn.addEventListener('click', () => {
        selectedPattern = i;
        patternPicker.querySelectorAll('button').forEach((el, index) => el.setAttribute('aria-pressed', String(index === i)));
      });
      patternPicker.appendChild(btn);
    }

    function syncEffort(): void {
      effortChips.forEach((btn) => {
        const minutes = Number(btn.dataset.minutes);
        btn.classList.toggle('active', !isMilestone && minutes === selectedMinutes);
        btn.disabled = isMilestone;
      });
      milestoneBtn.classList.toggle('active', isMilestone);
      milestoneBtn.setAttribute('aria-pressed', String(isMilestone));
    }

    function renderGoalChips(): void {
      goalChips.replaceChildren();
      const goals = data.goals;
      if (goals.length === 0) {
        const empty = document.createElement('div');
        empty.className = 'launcher-goal-empty';
        empty.textContent = 'Add an area first';
        goalChips.appendChild(empty);
        selectedGoalId = null;
        return;
      }
      if (!selectedGoalId || !goals.some((g) => g.id === selectedGoalId)) {
        selectedGoalId = goals[goals.length - 1].id;
      }
      for (const goal of goals) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'launcher-goal-chip';
        btn.dataset.goalId = goal.id;
        btn.style.setProperty('--hue', String(goal.color));
        btn.textContent = goal.name;
        btn.classList.toggle('active', goal.id === selectedGoalId);
        btn.addEventListener('click', () => {
          selectedGoalId = goal.id;
          goalChips.querySelectorAll<HTMLElement>('.launcher-goal-chip').forEach((el) => {
            el.classList.toggle('active', el.dataset.goalId === selectedGoalId);
          });
          input.focus();
        });
        goalChips.appendChild(btn);
      }
    }

    modeButtons.forEach((btn) => {
      btn.addEventListener('click', () => {
        mode = (btn.dataset.mode as 'goal' | 'task' | 'action') || 'goal';
        syncMode();
        input.value = '';
        input.focus();
      });
    });

    effortChips.forEach((btn) => {
      btn.addEventListener('click', () => {
        selectedMinutes = Number(btn.dataset.minutes);
        isMilestone = false;
        syncEffort();
      });
    });

    milestoneBtn.addEventListener('click', () => {
      isMilestone = !isMilestone;
      syncEffort();
    });

    function save(): void {
      if (mode === 'goal') void submitGoal(input, selectedPattern);
      else if (mode === 'task') void submitTask(input, selectedGoalId);
      else void submitAction(input, () => selectedGoalId, () => selectedMinutes, () => isMilestone);
    }
    saveButton.addEventListener('click', save);
    input.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter') return;
      e.preventDefault();
      save();
    });

    syncEffort();
    syncMode();
  }

  function unmountHome(): void {
    window.clearTimeout(placeholderTimer);
    placeholderTimer = 0;
    homeEl?.remove();
    homeEl = null;
  }

  async function submitGoal(input: HTMLInputElement, pattern: number): Promise<void> {
    const raw = input.value.trim().slice(0, 60);
    if (!raw) return;

    const current = await db.loadData();
    const duplicate = current.goals.some((g) => g.name.toLowerCase() === raw.toLowerCase());
    if (duplicate) {
      flashPlaceholder(input, 'Already added', GOAL_PLACEHOLDER);
      input.value = '';
      return;
    }

    const slotIndex = nextSlotIndex(current.goals);
    const goal: Goal = {
      id: uid('goal'),
      name: raw,
      color: PALETTE[slotIndex % PALETTE.length],
      createdAt: Date.now(),
      slotIndex,
      pattern,
    };

    await db.saveGoal(goal);
    data = { ...current, goals: [...current.goals, goal] };
    layout = buildLayout(data);
    input.value = '';
    flashPlaceholder(input, 'Added', GOAL_PLACEHOLDER);
    refreshMirror();
    closeArea();
    focusGoal(goal.id);
    unmountHome();
  }

  async function submitTask(input: HTMLInputElement, goalId: string | null): Promise<void> {
    const text = input.value.trim().slice(0, 60);
    if (!text || !goalId) return;
    const current = await db.loadData();
    if (!current.goals.some(g => g.id === goalId)) return;
    const task: Task = { id: uid('task'), goalId, text, createdAt: Date.now() };
    await db.saveTask(task);
    data = { ...current, tasks: [...(current.tasks ?? []), task] };
    layout = buildLayout(data);
    refreshMirror();
    unmountHome();
    if (openAreaId === goalId) {
      refreshArea();
      const node = aspectLayout?.goalById.get(task.id);
      if (node && aspectRenderer) {
        const size = aspectRenderer.getSize();
        aspectViewport = { ...aspectViewport,
          x: size.width / 2 - (aspectLayout?.goals.length === 1 ? node.x * aspectViewport.zoom : 0),
          y: size.height * 0.42 - node.y * aspectViewport.zoom };
        aspectRenderer.update({ viewport: aspectViewport });
      }
    } else showArea(goalId);
  }

  function closeArea(updateHash = true): void {
    closeOverlay();
    draggingSubgoal = null;
    connectingFrom = null;
    subgoalMenu?.remove();
    subgoalMenu = null;
    subgoalTasksPanel?.remove();
    subgoalTasksPanel = null;
    cancelAnimationFrame(cameraRaf);
    detachAspectInteraction?.();
    detachAspectInteraction = null;
    aspectRenderer?.destroy();
    aspectRenderer = null;
    aspectLayout = null;
    areaEl?.remove();
    areaEl = null;
    openAreaId = null;
    if (updateHash && location.hash.startsWith('#/mirror/area/')) history.replaceState(null, '', '#/mirror');
  }

  function buildAspectLayout(id: string): Layout | null {
    const area = data.goals.find(g => g.id === id);
    if (!area) return null;
    const goals: Goal[] = (data.tasks ?? []).filter(t => t.goalId === id)
      .sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id))
      .map((task, index) => ({
        id: task.id, name: task.text, createdAt: task.createdAt, completedAt: task.completedAt,
        slotIndex: index, color: (area.color + index * 27) % 360,
        pattern: ((area.pattern ?? area.slotIndex) + index) % 6,
        mapX: task.mapX, mapY: task.mapY,
        targetAt: task.targetAt, targetLabel: task.targetLabel,
      }));
    const result = buildLayout({ goals, actions: [], tasks: [] });
    const ids = new Set(goals.map(g => g.id));
    result.subgoalLinks = (data.tasks ?? []).filter(t => t.goalId === id).flatMap(t =>
      (t.connectedTo ?? []).filter(other => other !== t.id && ids.has(other)).map(other => ({ from: t.id, to: other })));
    result.subgoalSteps = new Map((data.tasks ?? []).filter(t => t.goalId === id).map(t => [t.id, t.steps ?? []]));
    return result;
  }

  function aspectFit(): Viewport {
    const size = aspectRenderer?.getSize() ?? { width: innerWidth, height: innerHeight };
    const bounds = aspectLayout?.bounds ?? { minX: -210, maxX: 210, minY: -90, maxY: 420 };
    const active = aspectLayout?.goals.find(g => !g.goal.completedAt && (aspectLayout?.subgoalSteps?.get(g.goal.id)?.length ?? 0) > 0);
    if (active) {
      const zoom = Math.min(0.8, (size.width - 24) / 460);
      return { x: size.width / 2 - active.x * zoom, y: size.height * 0.48 - active.y * zoom, zoom };
    }
    const zoom = Math.max(0.8, Math.min(1.1, (size.width - 28) / 350));
    const first = aspectLayout?.goals.length === 1 ? aspectLayout.goals[0] : null;
    return { x: size.width / 2 - (first?.x ?? 0) * zoom,
      y: Math.min(size.height * 0.39, 320) - bounds.minY * zoom, zoom };
  }

  function showArea(id: string, pushHistory = true): void {
    const area = data.goals.find(g => g.id === id);
    if (!area) return;
    if (openAreaId === id && areaEl) { refreshArea(); return; }
    closeArea(false);
    if (pushHistory) history.pushState(null, '', `#/mirror/area/${encodeURIComponent(id)}`);
    openAreaId = id;
    areaEl = document.createElement('section');
    areaEl.className = 'mirror-aspect-page';
    areaEl.setAttribute('aria-label', `${area.name} subgoal mirror`);
    const canvas = document.createElement('canvas');
    canvas.className = 'stage mirror-aspect-canvas';
    canvas.setAttribute('aria-label', `${area.name} subgoal map`);
    const top = document.createElement('div');
    top.className = 'mirror-area-top';
    const title = document.createElement('strong'); title.textContent = area.name;
    const close = document.createElement('button'); close.type = 'button';
    close.textContent = '‹'; close.setAttribute('aria-label', 'Back to mirror'); close.addEventListener('click', () => closeArea());
    const summary = document.createElement('span'); summary.className = 'mirror-aspect-count';
    const add = document.createElement('button'); add.className = 'mirror-area-add';
    add.textContent = '＋'; add.setAttribute('aria-label', 'Add a subgoal');
    add.addEventListener('click', () => mountHome('task', id));
    const heading = document.createElement('div'); heading.className = 'mirror-aspect-heading';
    heading.append(title, summary);
    top.append(close, heading, add);
    const hint = document.createElement('p'); hint.className = 'mirror-aspect-hint';
    const timeStrip = document.createElement('button'); timeStrip.type = 'button';
    timeStrip.className = 'mirror-time-strip'; timeStrip.setAttribute('aria-label', 'Open Now Next Target and Timeline');
    timeStrip.addEventListener('click', () => showProgressView(id));
    areaEl.append(canvas, top, timeStrip, hint);
    root.appendChild(areaEl);
    aspectLayout = buildAspectLayout(id);
    aspectRenderer = createRenderer(canvas, { maxDpr: 1.5, staticCache: true, skillTree: true, showTasks: false, showCounts: false });
    aspectViewport = aspectFit();
    aspectRenderer.update({ layout: aspectLayout!, viewport: aspectViewport, thenDate: 0, nowCutoff: null,
      addedByGoal: new Map(), hoveredActionId: null });
    requestAnimationFrame(() => {
      if (!aspectRenderer || openAreaId !== id) return;
      aspectViewport = aspectFit();
      aspectRenderer.update({ viewport: aspectViewport });
    });
    function hitTestSubgoal(x: number, y: number): Layout['goals'][number] | null {
      const rect = canvas.getBoundingClientRect();
      let nearest: Layout['goals'][number] | null = null;
      let distance = Infinity;
      for (const entry of aspectLayout?.goals ?? []) {
        const d = Math.hypot(x - rect.left - (aspectViewport.x + entry.x * aspectViewport.zoom),
          y - rect.top - (aspectViewport.y + entry.y * aspectViewport.zoom));
        if (d < Math.max(28, aspectViewport.zoom * 67 + 8) && d < distance) { distance = d; nearest = entry; }
      }
      return nearest;
    }
    function hideSubgoalMenu(): void {
      subgoalMenu?.remove();
      subgoalMenu = null;
    }
    async function saveSubgoal(task: Task): Promise<void> {
      await db.saveTask(task);
      await reloadData();
      refreshMirror();
      refreshArea();
    }
    function closeTasksPanel(): void {
      subgoalTasksPanel?.remove();
      subgoalTasksPanel = null;
    }
    function showTasksPanel(id: string): void {
      closeTasksPanel();
      const task = (data.tasks ?? []).find(t => t.id === id && t.goalId === openAreaId);
      if (!task || !areaEl) return;
      const node = aspectLayout?.goalById.get(id);
      if (node && aspectRenderer) {
        const size = aspectRenderer.getSize();
        const zoom = Math.min(aspectViewport.zoom, 0.8);
        aspectViewport = { x: size.width / 2 - node.x * zoom, y: size.height * 0.42 - node.y * zoom, zoom };
        aspectRenderer.update({ viewport: aspectViewport });
      }
      const panel = document.createElement('div');
      panel.className = 'mirror-steps-panel';
      panel.setAttribute('role', 'dialog');
      panel.setAttribute('aria-label', `${task.text} tasks`);
      const header = document.createElement('div'); header.className = 'mirror-steps-header';
      const title = document.createElement('strong'); title.textContent = task.text;
      const close = document.createElement('button'); close.type = 'button'; close.textContent = '×';
      close.setAttribute('aria-label', 'Close tasks'); close.addEventListener('click', closeTasksPanel);
      header.append(title, close);
      const count = document.createElement('p'); count.className = 'mirror-steps-count';
      const list = document.createElement('div'); list.className = 'mirror-steps-list';
      const form = document.createElement('form'); form.className = 'mirror-steps-form';
      const input = document.createElement('input'); input.type = 'text'; input.maxLength = 100;
      input.placeholder = 'Add a small step…'; input.setAttribute('aria-label', 'New task');
      const add = document.createElement('button'); add.type = 'submit'; add.textContent = '＋';
      add.setAttribute('aria-label', 'Add task'); form.append(input, add);
      panel.append(header, count, list, form);
      areaEl.appendChild(panel); subgoalTasksPanel = panel;
      function render(): void {
        const current = (data.tasks ?? []).find(t => t.id === id);
        if (!current) { closeTasksPanel(); return; }
        const steps = current.steps ?? [];
        count.textContent = `${steps.filter(s => s.completedAt).length} / ${steps.length} tasks complete`;
        list.replaceChildren();
        if (!steps.length) {
          const empty = document.createElement('p'); empty.textContent = 'Add tasks to grow branches around this subgoal.';
          empty.className = 'mirror-steps-empty'; list.appendChild(empty);
        }
        for (const step of steps) {
          const group = document.createElement('div'); group.className = 'mirror-step-group';
          const row = document.createElement('div'); row.className = 'mirror-step-row';
          const toggle = document.createElement('button'); toggle.type = 'button';
          toggle.className = 'mirror-step-toggle'; toggle.textContent = '';
          toggle.setAttribute('aria-label', `${step.completedAt ? 'Mark incomplete' : 'Complete'} ${step.text}`);
          const label = document.createElement('span'); label.textContent = step.text;
          if (step.completedAt) row.classList.add('done');
          toggle.addEventListener('click', () => void updateStep(id, step.id, !step.completedAt).then(render));
          const extend = document.createElement('button'); extend.type = 'button'; extend.textContent = '＋ effort';
          extend.className = 'mirror-step-extend'; extend.setAttribute('aria-label', `Add effort to ${step.text}`);
          extend.addEventListener('click', () => {
            if (group.querySelector('form')) return;
            const effortForm = document.createElement('form'); effortForm.className = 'mirror-steps-form mirror-effort-form';
            const effortInput = document.createElement('input'); effortInput.type = 'text'; effortInput.maxLength = 100;
            effortInput.placeholder = 'A small effort…'; effortInput.setAttribute('aria-label', `New effort for ${step.text}`);
            const save = document.createElement('button'); save.type = 'submit'; save.textContent = '＋';
            effortForm.append(effortInput, save); group.appendChild(effortForm); effortInput.focus();
            effortForm.addEventListener('submit', e => {
              e.preventDefault();
              const answer = effortInput.value.trim();
              if (!answer) return;
              save.disabled = true;
              void (async () => {
                const latest = (data.tasks ?? []).find(t => t.id === id);
                if (!latest) return;
                await saveSubgoal({ ...latest, steps: (latest.steps ?? []).map(s => s.id === step.id
                  ? { ...s, efforts: [...(s.efforts ?? []), { id: uid('effort'), text: answer, createdAt: Date.now() }] } : s) });
                render();
              })();
            });
          });
          const remove = document.createElement('button'); remove.type = 'button'; remove.textContent = '×';
          remove.setAttribute('aria-label', `Delete ${step.text}`);
          remove.addEventListener('click', () => void (async () => {
            const latest = (data.tasks ?? []).find(t => t.id === id);
            if (!latest) return;
            await saveSubgoal({ ...latest, steps: (latest.steps ?? []).filter(s => s.id !== step.id) });
            render();
          })());
          row.append(toggle, label, extend, remove); group.appendChild(row);
          for (const effort of step.efforts ?? []) {
            const child = document.createElement('div'); child.className = `mirror-effort-row${effort.completedAt ? ' done' : ''}`;
            const bubble = document.createElement('button'); bubble.type = 'button'; bubble.className = 'mirror-step-toggle';
            bubble.setAttribute('aria-label', `${effort.completedAt ? 'Mark incomplete' : 'Complete'} ${effort.text}`);
            bubble.addEventListener('click', () => void updateEffort(id, step.id, effort.id, !effort.completedAt).then(render));
            const name = document.createElement('span'); name.textContent = effort.text;
            const drop = document.createElement('button'); drop.type = 'button'; drop.textContent = '×';
            drop.setAttribute('aria-label', `Delete ${effort.text}`);
            drop.addEventListener('click', () => void (async () => {
              const latest = (data.tasks ?? []).find(t => t.id === id);
              if (!latest) return;
              await saveSubgoal({ ...latest, steps: (latest.steps ?? []).map(s => s.id === step.id
                ? { ...s, efforts: (s.efforts ?? []).filter(e => e.id !== effort.id) } : s) }); render();
            })());
            child.append(bubble, name, drop); group.appendChild(child);
          }
          list.appendChild(group);
        }
      }
      form.addEventListener('submit', e => {
        e.preventDefault();
        const text = input.value.trim();
        const current = (data.tasks ?? []).find(t => t.id === id);
        if (!text || !current) return;
        add.disabled = true;
        void (async () => {
          try {
            await saveSubgoal({ ...current, steps: [...(current.steps ?? []), { id: uid('step'), text, createdAt: Date.now() }] });
            input.value = ''; render();
          } finally { add.disabled = false; }
        })();
      });
      render(); input.focus();
    }
    async function updateStep(taskId: string, stepId: string, complete: boolean): Promise<void> {
      const task = (data.tasks ?? []).find(t => t.id === taskId && t.goalId === openAreaId);
      if (!task) return;
      await saveSubgoal({ ...task, steps: (task.steps ?? []).map(step => step.id === stepId
        ? { ...step, completedAt: complete ? Date.now() : undefined } : step) });
      if (complete) animateStep(taskId, stepId);
    }
    async function updateEffort(taskId: string, stepId: string, effortId: string, complete: boolean): Promise<void> {
      const task = (data.tasks ?? []).find(t => t.id === taskId && t.goalId === openAreaId);
      if (!task) return;
      await saveSubgoal({ ...task, steps: (task.steps ?? []).map(step => step.id === stepId
        ? { ...step, efforts: (step.efforts ?? []).map(e => e.id === effortId
          ? { ...e, completedAt: complete ? Date.now() : undefined } : e) } : step) });
      if (complete) animateStep(taskId, stepId, effortId);
    }
    function animateStep(taskId: string, stepId: string, effortId?: string): void {
      if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
      const node = aspectLayout?.goalById.get(taskId);
      const steps = aspectLayout?.subgoalSteps?.get(taskId) ?? [];
      const index = steps.findIndex(s => s.id === stepId);
      if (!node || index < 0 || !aspectRenderer) return;
      const point = taskBranch(node.x, node.y, index, steps.length);
      const now = performance.now(), hue = node.goal.color;
      if (effortId) {
        const position = (steps[index].efforts ?? []).findIndex(e => e.id === effortId);
        if (position < 0) return;
        const tip = effortBranch(point.x, point.y, point.dx, point.dy, position);
        aspectRenderer.addEffect({ kind: 'travel', start: now, duration: 420,
          x0: tip.x, y0: tip.y, x1: point.x, y1: point.y, hue });
      }
      aspectRenderer.addEffect({ kind: 'travel', start: now + (effortId ? 420 : 0), duration: 560,
        x0: point.x, y0: point.y, x1: node.x, y1: node.y, hue });
      aspectRenderer.addEffect({ kind: 'ring', start: now + (effortId ? 980 : 560), duration: 500,
        x: node.x, y: node.y, hue });
    }
    function hitTestStep(x: number, y: number): { taskId: string; stepId: string; effortId?: string; complete: boolean } | null {
      const rect = canvas.getBoundingClientRect();
      for (const node of aspectLayout?.goals ?? []) {
        const steps = aspectLayout?.subgoalSteps?.get(node.goal.id) ?? [];
        for (let i = 0; i < steps.length; i++) {
          const point = taskBranch(node.x, node.y, i, steps.length);
          for (let j = 0; j < (steps[i].efforts ?? []).length; j++) {
            const tip = effortBranch(point.x, point.y, point.dx, point.dy, j);
            const px = aspectViewport.x + tip.x * aspectViewport.zoom + rect.left;
            const py = aspectViewport.y + tip.y * aspectViewport.zoom + rect.top;
            if (Math.hypot(x - px, y - py) < Math.max(16, 12 * aspectViewport.zoom)) {
              const effort = steps[i].efforts![j];
              return { taskId: node.goal.id, stepId: steps[i].id, effortId: effort.id, complete: !effort.completedAt };
            }
          }
          const bx = aspectViewport.x + point.x * aspectViewport.zoom + rect.left;
          const by = aspectViewport.y + point.y * aspectViewport.zoom + rect.top;
          if (Math.hypot(x - bx, y - by) < Math.max(19, 14 * aspectViewport.zoom))
            return { taskId: node.goal.id, stepId: steps[i].id, complete: !steps[i].completedAt };
        }
      }
      return null;
    }
    function showSubgoalMenu(id: string): void {
      hideSubgoalMenu();
      const task = (data.tasks ?? []).find(t => t.id === id && t.goalId === openAreaId);
      if (!task || !areaEl) return;
      const menu = document.createElement('div');
      menu.className = 'mirror-goal-menu';
      menu.setAttribute('role', 'dialog');
      menu.setAttribute('aria-label', `${task.text} options`);
      const heading = document.createElement('strong'); heading.textContent = task.text;
      const steps = document.createElement('button'); steps.type = 'button';
      steps.textContent = `Tasks (${(task.steps ?? []).filter(s => s.completedAt).length}/${task.steps?.length ?? 0})`;
      steps.addEventListener('click', () => { hideSubgoalMenu(); showTasksPanel(id); });
      const progress = document.createElement('button'); progress.type = 'button'; progress.textContent = 'Now → Next → Target';
      progress.addEventListener('click', () => { hideSubgoalMenu(); showProgressView(task.goalId, id); });
      const target = document.createElement('button'); target.type = 'button'; target.textContent = 'Set target';
      target.addEventListener('click', () => {
        hideSubgoalMenu(); showTargetEditor(task, async (targetAt, targetLabel) => {
          const current = (data.tasks ?? []).find(t => t.id === id);
          if (current) await saveSubgoal({ ...current, targetAt, targetLabel });
        });
      });
      const connect = document.createElement('button'); connect.type = 'button'; connect.textContent = 'Connect to…';
      connect.addEventListener('click', () => {
        hideSubgoalMenu(); connectingFrom = id; updateAspectSummary();
      });
      const connections = (aspectLayout?.subgoalLinks ?? []).filter(link => link.from === id || link.to === id);
      const disconnectButtons = connections.map(link => {
        const other = link.from === id ? link.to : link.from;
        const button = document.createElement('button'); button.type = 'button';
        button.textContent = `Unlink · ${(data.tasks ?? []).find(t => t.id === other)?.text ?? 'Subgoal'}`;
        button.addEventListener('click', () => {
          hideSubgoalMenu();
          void (async () => {
            for (const source of (data.tasks ?? []).filter(t => t.id === id || t.id === other)) {
              if (source.connectedTo?.includes(source.id === id ? other : id))
                await db.saveTask({ ...source, connectedTo: source.connectedTo.filter(dest => dest !== (source.id === id ? other : id)) });
            }
            await reloadData(); refreshArea();
          })();
        });
        return button;
      });
      const reset = document.createElement('button'); reset.type = 'button'; reset.textContent = 'Reset position';
      reset.addEventListener('click', () => {
        hideSubgoalMenu();
        void (async () => {
          try { await db.saveTask({ ...task, mapX: undefined, mapY: undefined }); }
          catch {
            const hint = areaEl?.querySelector('.mirror-aspect-hint');
            if (hint) hint.textContent = 'Could not reset position. Try again.';
            return;
          }
          await reloadData(); refreshMirror(); refreshArea();
        })();
      });
      const remove = document.createElement('button'); remove.type = 'button'; remove.textContent = 'Delete subgoal';
      remove.addEventListener('click', () => {
        hideSubgoalMenu();
        if (!confirm(`Delete "${task.text}" and its tasks?`)) return;
        void (async () => {
          await db.deleteTask(id);
          closeTasksPanel(); connectingFrom = null;
          await reloadData(); refreshMirror(); refreshArea();
        })();
      });
      const cancel = document.createElement('button'); cancel.type = 'button'; cancel.textContent = 'Cancel';
      cancel.addEventListener('click', hideSubgoalMenu);
      menu.append(heading, steps, progress, target, connect, ...disconnectButtons, reset, remove, cancel);
      areaEl.appendChild(menu);
      subgoalMenu = menu;
    }
    detachAspectInteraction = attachInteraction({
      canvas, getViewport: () => aspectViewport,
      setViewport: next => { aspectViewport = next; aspectRenderer?.update({ viewport: next }); },
      onTap: (x, y) => {
        hideSubgoalMenu();
        if (connectingFrom) {
          const source = (data.tasks ?? []).find(t => t.id === connectingFrom && t.goalId === openAreaId);
          const target = hitTestSubgoal(x, y);
          if (!target || !source) return;
          connectingFrom = null;
          if (target.goal.id !== source.id && !(aspectLayout?.subgoalLinks ?? []).some(link =>
            (link.from === source.id && link.to === target.goal.id) || (link.to === source.id && link.from === target.goal.id))) {
            void saveSubgoal({ ...source, connectedTo: [...(source.connectedTo ?? []), target.goal.id] });
          }
          updateAspectSummary();
          return;
        }
        const step = hitTestStep(x, y);
        if (step) {
          if (step.effortId) void updateEffort(step.taskId, step.stepId, step.effortId, step.complete);
          else void updateStep(step.taskId, step.stepId, step.complete);
          return;
        }
        const nearest = hitTestSubgoal(x, y);
        if (nearest && !nearest.goal.completedAt) void completeTask(nearest.goal.id);
      },
      onHover: () => {}, onLeave: () => {},
      onGestureStart: () => { cancelAnimationFrame(cameraRaf); hideSubgoalMenu(); },
      onResetView: () => { aspectViewport = aspectFit(); aspectRenderer?.update({ viewport: aspectViewport }); },
      onInteractionChange: active => aspectRenderer?.setInteracting(active),
      onLongPress: (x, y) => {
        const node = hitTestSubgoal(x, y);
        if (!node) return;
        const rect = canvas.getBoundingClientRect();
        draggingSubgoal = {
          id: node.goal.id, startX: x, startY: y,
          offsetX: node.x - (x - rect.left - aspectViewport.x) / aspectViewport.zoom,
          offsetY: node.y - (y - rect.top - aspectViewport.y) / aspectViewport.zoom,
          moved: false,
        };
      },
      onLongPressMove: (x, y) => {
        const drag = draggingSubgoal;
        if (!drag || !openAreaId) return;
        if (!drag.moved && Math.hypot(x - drag.startX, y - drag.startY) < 8) return;
        drag.moved = true;
        const rect = canvas.getBoundingClientRect();
        const mapX = Math.max(-4000, Math.min(4000, (x - rect.left - aspectViewport.x) / aspectViewport.zoom + drag.offsetX));
        const mapY = Math.max(-4000, Math.min(4000, (y - rect.top - aspectViewport.y) / aspectViewport.zoom + drag.offsetY));
        data = { ...data, tasks: (data.tasks ?? []).map(t => t.id === drag.id && t.goalId === openAreaId
          ? { ...t, mapX, mapY } : t) };
        aspectLayout = buildAspectLayout(openAreaId);
        if (aspectLayout) aspectRenderer?.update({ layout: aspectLayout });
      },
      onLongPressEnd: () => {
        const drag = draggingSubgoal;
        draggingSubgoal = null;
        if (!drag) return;
        if (!drag.moved) { showSubgoalMenu(drag.id); return; }
        const task = (data.tasks ?? []).find(t => t.id === drag.id);
        if (!task) return;
        void (async () => {
          try { await db.saveTask(task); }
          catch {
            const hint = areaEl?.querySelector('.mirror-aspect-hint');
            if (hint) hint.textContent = 'Could not save position. Try again.';
          }
          await reloadData();
          refreshMirror();
          refreshArea();
        })();
      },
    });
    updateAspectSummary();
  }

  function refreshArea(): void {
    if (!openAreaId || !aspectRenderer) return;
    aspectLayout = buildAspectLayout(openAreaId);
    if (aspectLayout) aspectRenderer.update({ layout: aspectLayout });
    updateAspectSummary();
  }

  function updateAspectSummary(): void {
    if (!areaEl || !openAreaId) return;
    const tasks = (data.tasks ?? []).filter(t => t.goalId === openAreaId)
    areaEl.querySelector('.mirror-aspect-count')!.textContent = `${tasks.filter(t => t.completedAt).length} / ${tasks.length} subgoals`;
    const info = progressText(openAreaId);
    const strip = areaEl.querySelector('.mirror-time-strip')!;
    strip.replaceChildren();
    for (const [label, value] of [['Now', info.now], ['Next', info.next], ['Target', info.target]]) {
      const cell = document.createElement('span');
      const heading = document.createElement('small'); heading.textContent = label;
      const detail = document.createElement('span'); detail.textContent = value;
      cell.append(heading, detail); strip.appendChild(cell);
    }
    areaEl.querySelector('.mirror-aspect-hint')!.textContent = connectingFrom
      ? 'Tap another subgoal to connect · Tap back to cancel'
      : tasks.length
      ? 'Tap to complete · Hold for tasks, links & drag' : 'Tap + to add your first subgoal';
  }

  async function submitAction(
    input: HTMLInputElement,
    getGoalId: () => string | null,
    getMinutes: () => number,
    getMilestone: () => boolean,
  ): Promise<void> {
    const raw = input.value.trim().slice(0, 140);
    if (!raw) return;

    const current = await db.loadData();
    const goalId = getGoalId();
    if (!goalId || !current.goals.some((g) => g.id === goalId)) {
      flashPlaceholder(input, 'Pick a goal', ACTION_PLACEHOLDER);
      return;
    }

    const action: Action = {
      id: uid('action'),
      goalId,
      text: raw,
      minutes: getMilestone() ? 0 : getMinutes(),
      isMilestone: getMilestone(),
      timestamp: Date.now(),
    };

    await db.saveAction(action);
    data = { ...current, actions: [...current.actions, action] };
    layout = buildLayout(data);
    input.value = '';
    flashPlaceholder(input, 'Logged', ACTION_PLACEHOLDER);
    refreshMirror();
    unmountHome();
  }

  function flashPlaceholder(input: HTMLInputElement, text: string, restore: string): void {
    window.clearTimeout(placeholderTimer);
    input.placeholder = text;
    placeholderTimer = window.setTimeout(() => {
      input.placeholder = restore;
      placeholderTimer = 0;
    }, 1200);
  }

  // --- Mirror ---

  function mountMirror(): void {
    startStatusBar();
    mirrorEl = document.createElement('div');
    mirrorEl.className = 'launcher-mirror';
    mirrorEl.innerHTML = `
      <canvas class="stage launcher-mirror-canvas" aria-label="Progress map"></canvas>
      <header class="mirror-heading"><div><span>PROGRESS MIRROR</span><strong class="mirror-count"></strong></div><button class="mirror-add" aria-label="Add area or task">＋</button></header>
      <p class="mirror-hint" aria-live="polite"></p>
      <div class="launcher-action-detail" hidden></div>
    `;
    root.appendChild(mirrorEl);
    mirrorEl.querySelector('.mirror-add')!.addEventListener('click', () => mountHome());
    updateMirrorSummary();

    const canvas = mirrorEl.querySelector<HTMLCanvasElement>('.launcher-mirror-canvas')!;
    const actionDetail = mirrorEl.querySelector<HTMLElement>('.launcher-action-detail')!;
    let actionDetailTimer = 0;

    function hideGoalMenu(): void {
      goalMenu?.remove();
      goalMenu = null;
    }

    function showGoalMenu(id: string): void {
      hideGoalMenu();
      const goal = data.goals.find(g => g.id === id);
      if (!goal) return;
      const menu = document.createElement('div');
      menu.className = 'mirror-goal-menu';
      menu.setAttribute('role', 'dialog');
      menu.setAttribute('aria-label', `${goal.name} options`);
      const heading = document.createElement('strong'); heading.textContent = goal.name;
      const progress = document.createElement('button'); progress.type = 'button'; progress.textContent = 'Now → Next → Target';
      progress.addEventListener('click', () => { hideGoalMenu(); showProgressView(id); });
      const target = document.createElement('button'); target.type = 'button'; target.textContent = 'Set target';
      target.addEventListener('click', () => {
        hideGoalMenu(); showTargetEditor(goal, async (targetAt, targetLabel) => {
          const current = data.goals.find(g => g.id === id);
          if (!current) return;
          await db.saveGoal({ ...current, targetAt, targetLabel });
          await reloadData(); refreshMirror(); refreshArea();
        });
      });
      const reset = document.createElement('button'); reset.type = 'button'; reset.textContent = 'Reset position';
      reset.addEventListener('click', () => {
        hideGoalMenu();
        void (async () => {
          await db.saveGoal({ ...goal, mapX: undefined, mapY: undefined });
          await reloadData();
          refreshMirror();
        })();
      });
      const remove = document.createElement('button'); remove.type = 'button'; remove.textContent = 'Delete area';
      remove.addEventListener('click', () => {
        hideGoalMenu();
        if (!confirm(`Remove area "${goal.name}" and all its tasks and actions?`)) return;
        void (async () => {
          await db.deleteGoal(goal.id);
          await reloadData();
          refreshMirror();
        })();
      });
      const cancel = document.createElement('button'); cancel.type = 'button'; cancel.textContent = 'Cancel';
      cancel.addEventListener('click', hideGoalMenu);
      menu.append(heading, progress, target, reset, remove, cancel);
      mirrorEl?.appendChild(menu);
      goalMenu = menu;
    }

    function hideActionDetail(): void {
      actionDetail.hidden = true;
      window.clearTimeout(actionDetailTimer);
      actionDetailTimer = 0;
    }

    function showActionDetail(entry: Layout['actions'][number], clientX: number, clientY: number): void {
      const goal = layout.goalById.get(entry.action.goalId)?.goal;
      actionDetail.innerHTML = `
        <div class="lad-goal">${goal?.name ?? 'Goal'}</div>
        <div class="lad-text">${entry.action.text || 'Action'}</div>
        <div class="lad-meta">
          ${entry.action.isMilestone ? 'Milestone' : 'Effort'} · ${entry.action.minutes} min · ${new Date(entry.action.timestamp).toLocaleDateString()}</div>
        </div>
      `;
      actionDetail.hidden = false;
      actionDetail.style.left = `${Math.min(Math.max(clientX, 130), window.innerWidth - 130)}px`;
      actionDetail.style.top = `${Math.max(clientY - 160, 10)}px`;
      window.clearTimeout(actionDetailTimer);
      actionDetailTimer = window.setTimeout(() => {
        actionDetail.hidden = true;
        actionDetailTimer = 0;
      }, 4000);
    }


    const now = Date.now();
    const dataStart = computeDataStart(data, now);
    const thenDate = Math.max(dataStart, presetThenDate('1m', dataStart, now));

    renderer = createRenderer(canvas, {
      debug,
      maxDpr: 1.5,
      staticCache: true,
      skillTree: true,
      showTasks: false,
    });

    viewport = { x: 0, y: 0, zoom: 1 };
    renderer.update({
      layout,
      thenDate,
      nowCutoff: null,
      addedByGoal: new Map(),
      hoveredActionId: null,
      viewport,
    });

    // Initial fit after layout/size is known.
    requestAnimationFrame(() => {
      if (!renderer) return;
      const size = renderer.getSize();
      viewport = fitView(size.width, size.height);
      renderer.update({ viewport });
      renderer.invalidate();
    });

    function hitTestGoal(clientX: number, clientY: number) {
      const rect = canvas.getBoundingClientRect();
      const sx = clientX - rect.left;
      const sy = clientY - rect.top;
      let best: Layout['goals'][number] | null = null;
      let bestDist = Infinity;
      for (const goal of layout.goals) {
        const gx = viewport.x + goal.x * viewport.zoom;
        const gy = viewport.y + goal.y * viewport.zoom;
        const r = Math.max(18, goal.radius * viewport.zoom + 10);
        const dist = Math.hypot(sx - gx, sy - gy);
        if (dist <= r && dist < bestDist) {
          best = goal;
          bestDist = dist;
        }
      }
      return best;
    }

    function hitTestAction(clientX: number, clientY: number): Layout['actions'][number] | null {
      const rect = canvas.getBoundingClientRect();
      const sx = clientX - rect.left;
      const sy = clientY - rect.top;
      let best: Layout['actions'][number] | null = null;
      let bestDist = Infinity;
      for (const entry of layout.actions) {
        const px = viewport.x + entry.x * viewport.zoom;
        const py = viewport.y + entry.y * viewport.zoom;
        const r = Math.max(11, (entry.action.isMilestone ? 4.6 : Math.max(2, 1.2 + Math.sqrt(Math.max(0, entry.action.minutes)) * 0.28)) * viewport.zoom + 8);
        const dist = Math.hypot(sx - px, sy - py);
        if (dist < r && dist < bestDist) {
          best = entry;
          bestDist = dist;
        }
      }
      return best;
    }

    detachInteraction = attachInteraction({
      canvas,
      getViewport: () => viewport,
      setViewport: (next) => {
        viewport = next;
        renderer?.update({ viewport });
      },
      onHover: () => {},
      onTap: (clientX, clientY) => {
        hideGoalMenu();
        const goal = hitTestGoal(clientX, clientY);
        if (goal) {
          showArea(goal.goal.id);
          return;
        }
        const entry = hitTestAction(clientX, clientY);
        if (entry) showActionDetail(entry, clientX, clientY);
        else hideActionDetail();
      },
      onLeave: () => {},
      onGestureStart: () => { hideActionDetail(); hideGoalMenu(); cancelAnimationFrame(cameraRaf); },
      onResetView: () => {
        if (!renderer) return;
        const size = renderer.getSize();
        viewport = fitView(size.width, size.height);
        renderer.update({ viewport });
      },
      onInteractionChange: (active) => renderer?.setInteracting(active),
      onLongPress: (clientX, clientY) => {
        const goal = hitTestGoal(clientX, clientY);
        if (!goal) return;
        const rect = canvas.getBoundingClientRect();
        draggingGoal = {
          id: goal.goal.id, startX: clientX, startY: clientY,
          offsetX: goal.x - (clientX - rect.left - viewport.x) / viewport.zoom,
          offsetY: goal.y - (clientY - rect.top - viewport.y) / viewport.zoom,
          moved: false,
        };
        const hint = mirrorEl?.querySelector('.mirror-hint');
        if (hint) hint.textContent = 'Drag to arrange · Release to save';
      },
      onLongPressMove: (clientX, clientY) => {
        const drag = draggingGoal;
        if (!drag) return;
        if (!drag.moved && Math.hypot(clientX - drag.startX, clientY - drag.startY) < 8) return;
        drag.moved = true;
        const rect = canvas.getBoundingClientRect();
        const x = Math.max(-4000, Math.min(4000, (clientX - rect.left - viewport.x) / viewport.zoom + drag.offsetX));
        const y = Math.max(-4000, Math.min(4000, (clientY - rect.top - viewport.y) / viewport.zoom + drag.offsetY));
        data = { ...data, goals: data.goals.map(g => g.id === drag.id ? { ...g, mapX: x, mapY: y } : g) };
        layout = buildLayout(data);
        renderer?.update({ layout });
      },
      onLongPressEnd: () => {
        const drag = draggingGoal;
        draggingGoal = null;
        updateMirrorSummary();
        if (!drag) return;
        if (!drag.moved) { showGoalMenu(drag.id); return; }
        const goal = data.goals.find(g => g.id === drag.id);
        if (!goal) return;
        void (async () => {
          try {
            await db.saveGoal(goal);
          } catch {
            const hint = mirrorEl?.querySelector('.mirror-hint');
            if (hint) hint.textContent = 'Could not save position. Try again.';
          }
          await reloadData();
          refreshMirror();
        })();
      },
    });
  }

  function unmountMirror(): void {
    stopStatusBar();
    draggingGoal = null;
    goalMenu?.remove();
    goalMenu = null;
    unmountHome();
    closeArea();
    cancelAnimationFrame(cameraRaf);
    detachInteraction?.();
    detachInteraction = null;
    renderer?.destroy();
    renderer = null;
    mirrorEl?.remove();
    mirrorEl = null;
  }

  // --- screen switching ---

  async function showScreen(screen: 'home' | 'mirror'): Promise<void> {
    if (currentScreen === screen) {
      if (screen === 'mirror') {
        await reloadData();
        refreshMirror();
      }
      return;
    }

    const from = currentScreen;
    if (screen === 'mirror') enteredMirrorFromHome = from === 'home' || (from === null && enteredMirrorFromHome);
    if (screen === 'home') enteredMirrorFromHome = false;

    if (from === 'mirror') unmountMirror();
    if (from === 'home') unmountHome();

    await reloadData();
    currentScreen = screen;
    if (screen === 'home') mountHome();
    else mountMirror();
  }

  function refreshMirror(): void {
    updateMirrorSummary();
    if (!renderer) return;
    const now = Date.now();
    const dataStart = computeDataStart(data, now);
    const thenDate = Math.max(dataStart, presetThenDate('1m', dataStart, now));
    renderer.update({
      layout,
      thenDate,
      nowCutoff: null,
      addedByGoal: new Map(),
      hoveredActionId: null,
    });
  }

  // --- boot ---
  function updateMirrorSummary(): void {
    const count = mirrorEl?.querySelector('.mirror-count');
    const legacy = data.goals.filter(g => g.completedAt).length;
    const tasks = data.tasks ?? [];
    if (count) count.textContent = `${tasks.filter(t => t.completedAt).length + legacy} / ${tasks.length + legacy} tasks · ${data.goals.length} areas`;
    const hint = mirrorEl?.querySelector('.mirror-hint');
    if (hint) {
      const next = (data.tasks ?? []).flatMap(t => (t.steps ?? []).map(s => ({ area: t.text, step: s })))
        .find(item => !item.step.completedAt);
      hint.textContent = next ? `A gentle next step · ${next.step.text}` : data.goals.length
        ? 'Tap an area to explore · Hold to set a target' : 'Tap + to add your first area';
    }
  }

  function focusGoal(id: string, animate = false): void {
    const node = layout.goalById.get(id);
    if (!node || !renderer) return;
    cancelAnimationFrame(cameraRaf);
    const { width, height } = renderer.getSize();
    const from = { ...viewport };
    const to = { x: width / 2 - node.x * viewport.zoom, y: height / 2 - node.y * viewport.zoom, zoom: viewport.zoom };
    if (!animate || matchMedia('(prefers-reduced-motion: reduce)').matches) {
      viewport = to; renderer.update({ viewport }); return;
    }
    const start = performance.now();
    const frame = (now: number) => {
      const t = Math.min(1, (now - start) / 850);
      const ease = t * t * (3 - 2 * t);
      viewport = { x: from.x + (to.x - from.x) * ease, y: from.y + (to.y - from.y) * ease, zoom: from.zoom };
      renderer?.update({ viewport });
      if (t < 1) cameraRaf = requestAnimationFrame(frame);
    };
    cameraRaf = requestAnimationFrame(frame);
  }

  const completing = new Set<string>();
  async function completeTask(id: string): Promise<void> {
    const task = data.tasks?.find(t => t.id === id);
    if (!task || task.completedAt || completing.has(id)) return;
    completing.add(id);
    try {
      await db.saveTask({ ...task, completedAt: Date.now() });
      await reloadData();
      refreshMirror();
      if (openAreaId === task.goalId) refreshArea();
      const area = layout.goalById.get(task.goalId);
      const node = aspectLayout?.goalById.get(id);
      if (area && node && aspectRenderer && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
        aspectRenderer.addEffect({ kind: 'ring', start: performance.now(), duration: 700, x: node.x, y: node.y, hue: area.goal.color });
        const next = aspectLayout?.goals.find(g => !g.goal.completedAt);
        if (next) {
          const start = performance.now();
          aspectRenderer.addEffect({ kind: 'travel', start, duration: 850, x0: node.x, y0: node.y, x1: next.x, y1: next.y, hue: area.goal.color });
          aspectRenderer.addEffect({ kind: 'ring', start: start + 850, duration: 500, x: next.x, y: next.y, hue: area.goal.color });
          cancelAnimationFrame(cameraRaf);
          const from = { ...aspectViewport };
          const size = aspectRenderer.getSize();
          const to = { ...from, x: size.width / 2 - next.x * from.zoom,
            y: size.height * 0.45 - next.y * from.zoom };
          const frame = (now: number) => {
            const t = Math.min(1, (now - start) / 850);
            const ease = t * t * (3 - 2 * t);
            aspectViewport = { ...from, x: from.x + (to.x - from.x) * ease, y: from.y + (to.y - from.y) * ease };
            aspectRenderer?.update({ viewport: aspectViewport });
            if (t < 1) cameraRaf = requestAnimationFrame(frame);
          };
          cameraRaf = requestAnimationFrame(frame);
        }
      }
    } catch {
      const hint = mirrorEl?.querySelector('.mirror-hint');
      if (hint) hint.textContent = 'Could not save task. Tap to retry.';
    } finally {
      completing.delete(id);
    }
  }

  window.addEventListener('hashchange', onHashChange);

  const initialArea = location.hash.match(/^#\/mirror\/area\/(.+)$/);
  if (!initialArea && location.hash !== '#/mirror') history.replaceState(null, '', '#/mirror');
  void showScreen('mirror').then(() => {
    if (initialArea) {
      const id = decodeURIComponent(initialArea[1]);
      if (data.goals.some(g => g.id === id)) showArea(id, false);
      else history.replaceState(null, '', '#/mirror');
    }
  });
}
