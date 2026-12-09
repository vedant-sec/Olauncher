import { AppData } from './types';
import { dayKey, monthlyCompletions, showingUp, unfinishedSteps } from './core/gamification';

const QUEST_KEY = 'constellation.quest';

export function createGamifiedUI(
  host: HTMLElement,
  getData: () => AppData,
  finishStep: (taskId: string, stepId: string) => Promise<void>,
  openArea: (goalId: string) => void,
): { update: () => void } {
  const panel = document.createElement('section');
  panel.className = 'game-panel'; panel.setAttribute('aria-label', 'Constellation progress');
  host.appendChild(panel);
  let month = new Date(); month.setDate(1);
  let historyOpen = false;

  function button(label: string, action: () => void, className = ''): HTMLButtonElement {
    const el = document.createElement('button'); el.type = 'button'; el.textContent = label;
    el.className = className; el.addEventListener('click', action);
    return el;
  }

  function drawMonth(data: AppData): HTMLElement {
    const section = document.createElement('section'); section.className = 'game-history';
    const heading = document.createElement('div'); heading.className = 'game-history-heading';
    const label = document.createElement('strong');
    label.textContent = month.toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
    heading.append(button('‹', () => { month.setMonth(month.getMonth() - 1); update(); }, 'game-month-nav'), label,
      button('›', () => { month.setMonth(month.getMonth() + 1); update(); }, 'game-month-nav'));
    section.appendChild(heading);
    const entries = monthlyCompletions(data, month.getTime());
    const caption = document.createElement('p');
    caption.textContent = entries.length ? `${entries.length} completed moments · preserved in your sky` : 'No lights this month yet';
    section.appendChild(caption);
    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('viewBox', '0 0 320 148'); svg.setAttribute('role', 'img');
    svg.setAttribute('aria-label', `Constellation with ${entries.length} completed moments`);
    // Stable positions make the record recognizable on every visit; limit visible dots for readability.
    const dots = entries.slice(0, 72).map((entry, index) => {
      const angle = index * 2.39996;
      const radius = 9 + 8.5 * Math.sqrt(index);
      return { entry, x: 160 + Math.cos(angle) * radius, y: 74 + Math.sin(angle) * radius * 0.54 };
    });
    for (let i = 1; i < dots.length; i++) {
      const line = document.createElementNS(ns, 'line');
      line.setAttribute('x1', String(dots[i - 1].x)); line.setAttribute('y1', String(dots[i - 1].y));
      line.setAttribute('x2', String(dots[i].x)); line.setAttribute('y2', String(dots[i].y));
      line.setAttribute('stroke', `hsla(${dots[i].entry.hue}, 95%, 68%, .42)`);
      svg.appendChild(line);
    }
    for (const dot of dots) {
      const circle = document.createElementNS(ns, 'circle');
      circle.setAttribute('cx', String(dot.x)); circle.setAttribute('cy', String(dot.y));
      circle.setAttribute('r', '3'); circle.setAttribute('fill', `hsl(${dot.entry.hue}, 100%, 73%)`);
      const title = document.createElementNS(ns, 'title'); title.textContent = dot.entry.text;
      circle.appendChild(title); svg.appendChild(circle);
    }
    section.appendChild(svg);
    return section;
  }

  function update(): void {
    if (!host.isConnected) return;
    const data = getData(); panel.replaceChildren();
    const streak = showingUp(data);
    const headline = document.createElement('div'); headline.className = 'game-progress';
    const title = document.createElement('strong'); title.textContent = '✦ YOUR CONSTELLATION';
    const activity = document.createElement('span');
    activity.textContent = `${streak.total} days of showing up · ${streak.current} in a row`;
    activity.title = `Longest streak: ${streak.best} days. Past progress never disappears.`;
    headline.append(title, activity); panel.appendChild(headline);

    const choices = unfinishedSteps(data);
    const quest = document.createElement('div'); quest.className = 'game-quest';
    const tag = document.createElement('small'); tag.textContent = 'TODAY’S OPTIONAL QUEST'; quest.appendChild(tag);
    if (choices.length) {
      const today = dayKey(Date.now());
      const saved = localStorage.getItem(QUEST_KEY);
      const state = saved?.startsWith(`${today}:`) ? Number(saved.slice(today.length + 1)) || 0 : 0;
      const seed = [...today].reduce((sum, char) => sum + char.charCodeAt(0), 0);
      const selected = choices[(seed + state) % choices.length];
      const text = document.createElement('strong'); text.textContent = selected.step.text;
      const parent = document.createElement('span'); parent.textContent = selected.task.text;
      quest.append(text, parent);
      const controls = document.createElement('div'); controls.className = 'game-quest-actions';
      controls.append(button('Show me', () => openArea(selected.task.goalId)));
      controls.append(button('Complete', () => { void finishStep(selected.task.id, selected.step.id); }));
      controls.append(button('Swap', () => {
        localStorage.setItem(QUEST_KEY, `${today}:${state + 1}`); update();
      }));
      quest.appendChild(controls);
    } else {
      const text = document.createElement('strong'); text.textContent = 'Your sky is clear for now'; quest.appendChild(text);
    }
    panel.appendChild(quest);
    panel.append(button(historyOpen ? 'Hide monthly sky ⌃' : 'Monthly sky ⌄', () => {
      historyOpen = !historyOpen; update();
    }, 'game-history-toggle'));
    if (historyOpen) panel.appendChild(drawMonth(data));
  }
  return { update };
}
