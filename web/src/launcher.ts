import { Action, AppData, Goal, Layout, Task, Viewport } from './types';
import { buildSkillTree as buildLayout } from './layout/skillTree';
import { createRenderer, Renderer } from './canvas/renderer';
import { attachInteraction } from './canvas/interaction';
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
  let lastTapAt = 0;

  function handleDoubleTapSleep(e: PointerEvent): void {
    if (e.pointerType !== 'touch') return;
    const now = performance.now();
    const bridge = (window as unknown as { SleepBridge?: { onSleep: () => void } }).SleepBridge;
    if (lastTapAt && now - lastTapAt < 350 && bridge) {
      bridge.onSleep();
      lastTapAt = 0;
    } else lastTapAt = now;
  }

  // --- shared data ---

  async function reloadData(): Promise<void> {
    data = await db.loadData();
    layout = buildLayout(data);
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
    if (openAreaId === goalId) refreshArea();
    else showArea(goalId);
  }

  function closeArea(updateHash = true): void {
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
    const original = layout.goalById.get(id);
    if (!original) return null;
    const goal = { ...original, x: 0, y: 0 };
    return {
      goals: [goal], actions: [], goalById: new Map([[id, goal]]),
      tasks: (layout.tasks ?? []).filter(t => t.task.goalId === id)
        .map(t => ({ ...t, x: t.x - original.x, y: t.y - original.y })),
      bounds: { minX: -90, minY: -90, maxX: 90, maxY: 135 },
    };
  }

  function aspectFit(): Viewport {
    const size = aspectRenderer?.getSize() ?? { width: innerWidth, height: innerHeight };
    const zoom = Math.min(2.45, Math.max(1.4, (size.width - 48) / 145));
    return { x: size.width / 2, y: Math.max(200, Math.min(size.height * 0.38, size.height - 280)), zoom };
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
    areaEl.setAttribute('aria-label', `${area.name} tasks`);
    const canvas = document.createElement('canvas');
    canvas.className = 'stage mirror-aspect-canvas';
    canvas.setAttribute('aria-label', `${area.name} task pattern`);
    const top = document.createElement('div');
    top.className = 'mirror-area-top';
    const title = document.createElement('strong'); title.textContent = area.name;
    const close = document.createElement('button'); close.type = 'button';
    close.textContent = '‹'; close.setAttribute('aria-label', 'Back to mirror'); close.addEventListener('click', () => closeArea());
    top.append(close, title);
    const panel = document.createElement('div'); panel.className = 'mirror-aspect-panel';
    const list = document.createElement('div'); list.className = 'mirror-task-list';
    const add = document.createElement('button'); add.className = 'mirror-area-add';
    add.textContent = '＋ Add task'; add.addEventListener('click', () => mountHome('task', id));
    panel.append(list, add);
    areaEl.append(canvas, top, panel);
    root.appendChild(areaEl);
    aspectLayout = buildAspectLayout(id);
    aspectRenderer = createRenderer(canvas, { maxDpr: 1.5, staticCache: true, skillTree: true, showLabels: false });
    aspectViewport = aspectFit();
    aspectRenderer.update({ layout: aspectLayout!, viewport: aspectViewport, thenDate: 0, nowCutoff: null,
      addedByGoal: new Map(), hoveredActionId: null });
    requestAnimationFrame(() => {
      if (!aspectRenderer || openAreaId !== id) return;
      aspectViewport = aspectFit();
      aspectRenderer.update({ viewport: aspectViewport });
    });
    detachAspectInteraction = attachInteraction({
      canvas, getViewport: () => aspectViewport,
      setViewport: next => { aspectViewport = next; aspectRenderer?.update({ viewport: next }); },
      onTap: (x, y) => {
        const rect = canvas.getBoundingClientRect();
        let nearest: NonNullable<Layout['tasks']>[number] | null = null;
        let distance = Infinity;
        for (const entry of aspectLayout?.tasks ?? []) {
          const d = Math.hypot(x - rect.left - (aspectViewport.x + entry.x * aspectViewport.zoom),
            y - rect.top - (aspectViewport.y + entry.y * aspectViewport.zoom));
          if (d < Math.max(18, aspectViewport.zoom * 9) && d < distance) { distance = d; nearest = entry; }
        }
        if (nearest && !nearest.task.completedAt) void completeTask(nearest.task.id);
      },
      onHover: () => {}, onLeave: () => {},
      onGestureStart: () => cancelAnimationFrame(cameraRaf),
      onResetView: () => { aspectViewport = aspectFit(); aspectRenderer?.update({ viewport: aspectViewport }); },
      onInteractionChange: active => aspectRenderer?.setInteracting(active),
    });
    renderAreaTasks();
  }

  function refreshArea(): void {
    if (!openAreaId || !aspectRenderer) return;
    aspectLayout = buildAspectLayout(openAreaId);
    if (aspectLayout) aspectRenderer.update({ layout: aspectLayout });
    renderAreaTasks();
  }

  function renderAreaTasks(): void {
    if (!areaEl || !openAreaId) return;
    const tasks = (data.tasks ?? []).filter(t => t.goalId === openAreaId)
      .sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id));
    const list = areaEl.querySelector('.mirror-task-list')!;
    list.replaceChildren();
    const legacy = data.goals.find(g => g.id === openAreaId)?.completedAt ? 1 : 0;
    const count = document.createElement('p'); count.className = 'mirror-area-count';
    count.textContent = `${tasks.filter(t => t.completedAt).length + legacy} / ${tasks.length + legacy} completed`;
    list.appendChild(count);
    if (!tasks.length) {
      const empty = document.createElement('p'); empty.className = 'mirror-area-empty';
      empty.textContent = 'Add smaller goals or tasks to light up this pattern.';
      list.appendChild(empty);
    }
    for (const task of tasks) {
      const btn = document.createElement('button'); btn.type = 'button';
      btn.className = 'mirror-task-item';
      btn.textContent = `${task.completedAt ? '✦' : '◇'}  ${task.text}`;
      btn.disabled = !!task.completedAt;
      btn.addEventListener('click', () => void completeTask(task.id));
      list.appendChild(btn);
    }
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
    mirrorEl.addEventListener('pointerup', e => {
      if (!(e.target as HTMLElement).closest('.mirror-editor')) handleDoubleTapSleep(e);
    });
    const actionDetail = mirrorEl.querySelector<HTMLElement>('.launcher-action-detail')!;
    let actionDetailTimer = 0;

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
      onGestureStart: () => { hideActionDetail(); cancelAnimationFrame(cameraRaf); },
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
        const name = goal.goal.name;
        if (!confirm(`Remove area "${name}" and all its tasks and actions?`)) return;
        void (async () => {
          await db.deleteGoal(goal.goal.id);
          await reloadData();
          refreshMirror();
          closeArea();
        })();
      },
    });
  }

  function unmountMirror(): void {
    stopStatusBar();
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
    if (hint) hint.textContent = data.goals.length ? 'Tap a life aspect to see its goals' : 'Tap + to add your first area';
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
      const node = aspectLayout?.tasks?.find(t => t.task.id === id);
      if (area && node && aspectRenderer && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
        aspectRenderer.addEffect({ kind: 'ring', start: performance.now(), duration: 700, x: node.x, y: node.y, hue: area.goal.color });
        const next = aspectLayout?.tasks?.find(t => !t.task.completedAt);
        if (next) {
          const start = performance.now();
          aspectRenderer.addEffect({ kind: 'travel', start, duration: 850, x0: node.x, y0: node.y, x1: next.x, y1: next.y, hue: area.goal.color });
          aspectRenderer.addEffect({ kind: 'ring', start: start + 850, duration: 500, x: next.x, y: next.y, hue: area.goal.color });
          cancelAnimationFrame(cameraRaf);
          const from = { ...aspectViewport };
          const to = { ...from, x: from.x - next.x * from.zoom * 0.25, y: from.y - next.y * from.zoom * 0.25 };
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

  if (location.hash !== '#/mirror') history.replaceState(null, '', '#/mirror');
  void showScreen('mirror');
}
