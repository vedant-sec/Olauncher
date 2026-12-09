import { Layout } from '../types';
import { effortBranch, taskBranch } from './taskBranches';
import { taskDays } from '../core/taskDays';

const TAU = Math.PI * 2;
function shape(ctx: CanvasRenderingContext2D, r: number, sides: number, offset = -Math.PI / 2): void {
  ctx.beginPath();
  for (let i = 0; i <= sides; i++) {
    const a = offset + i * TAU / sides;
    if (i) ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r);
    else ctx.moveTo(Math.cos(a) * r, Math.sin(a) * r);
  }
  ctx.closePath();
}

function star(ctx: CanvasRenderingContext2D, r: number, n: number, step: number): void {
  for (let start = 0; start < step; start++) {
    ctx.beginPath();
    for (let i = 0; i <= n / step; i++) {
      const a = -Math.PI / 2 + ((start + i * step) % n) * TAU / n;
      if (i) ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r);
      else ctx.moveTo(Math.cos(a) * r, Math.sin(a) * r);
    }
    ctx.stroke();
  }
}

export function drawSkillTree(ctx: CanvasRenderingContext2D, layout: Layout, showTasks = true, gamified = false): void {
  const tasksByGoal = new Map<string, NonNullable<Layout['tasks']>>();
  for (const entry of layout.tasks ?? []) {
    const list = tasksByGoal.get(entry.task.goalId) ?? [];
    list.push(entry);
    tasksByGoal.set(entry.task.goalId, list);
  }
  ctx.save();
  ctx.lineWidth = 1;
  // The main mirror keeps its constellation; subgoals connect only when chosen.
  const links = layout.subgoalLinks === undefined
    ? layout.goals.slice(1).map((g, i) => ({ a: layout.goals[i], b: g }))
    : layout.subgoalLinks.map(link => ({ a: layout.goalById.get(link.from), b: layout.goalById.get(link.to) }));
  for (const { a, b } of links) {
    if (!a || !b) continue;
    const linked = gamified && !!a.goal.completedAt && !!b.goal.completedAt;
    ctx.strokeStyle = linked ? `hsl(${a.goal.color}, 100%, 72%)` : layout.subgoalLinks ? '#8065a5' : gamified ? '#24334a' : '#3b3150';
    if (linked) { ctx.lineWidth = 2.8; ctx.shadowColor = `hsl(${a.goal.color}, 100%, 68%)`; ctx.shadowBlur = 16; }
    ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
    ctx.shadowBlur = 0; ctx.lineWidth = 1;
    for (let k = 1; k < 5; k++) {
      const x = a.x + (b.x - a.x) * k / 5;
      const y = a.y + (b.y - a.y) * k / 5;
      ctx.fillStyle = '#554563';
      ctx.beginPath(); ctx.arc(x, y, 2.5, 0, TAU); ctx.fill();
    }
  }

  for (const { goal, x, y, actionCount, taskCount = 0, completedTaskCount = 0 } of layout.goals) {
    const areaTasks = tasksByGoal.get(goal.id) ?? [];
    const legacy = goal.completedAt ? 1 : 0;
    const total = taskCount + legacy;
    const completed = completedTaskCount + legacy;
    const steps = layout.subgoalSteps?.get(goal.id) ?? [];
    const stepProgress = steps.length ? (steps.filter(s => s.completedAt).length + (goal.completedAt ? 1 : 0)) / (steps.length + 1) : 0;
    const progress = layout.subgoalSteps ? stepProgress : total ? completed / total : 0;
    const hue = goal.color;
    const pattern = (goal.pattern ?? goal.slotIndex) % 6;
    ctx.save(); ctx.translate(x, y);
    if (progress) {
      const halo = ctx.createRadialGradient(0, 0, 8, 0, 0, 92);
      halo.addColorStop(0, `hsla(${hue}, 100%, 70%, ${0.1 + 0.28 * progress})`);
      halo.addColorStop(1, `hsla(${hue}, 100%, 70%, 0)`);
      ctx.fillStyle = halo; ctx.fillRect(-92, -92, 184, 184);
    }
    function geometry(): void {
    ctx.beginPath(); ctx.arc(0, 0, 67, 0, TAU); ctx.stroke();
    for (const r of [61, 53, 20]) {
      ctx.beginPath(); ctx.arc(0, 0, r, 0, TAU); ctx.stroke();
    }
    if (pattern === 0) { // alchemical hexagram
      shape(ctx, 49, 3); ctx.stroke(); shape(ctx, 49, 3, Math.PI / 2); ctx.stroke();
    } else if (pattern === 1) { // compass rose
      star(ctx, 50, 8, 3);
      for (let i = 0; i < 4; i++) {
        ctx.rotate(Math.PI / 2);
        ctx.beginPath(); ctx.ellipse(0, -37, 9, 16, 0, 0, TAU); ctx.stroke();
      }
    } else if (pattern === 2) { // five-point sigil
      star(ctx, 48, 5, 2); shape(ctx, 45, 5); ctx.stroke();
    } else if (pattern === 3) { // twelve-spoke clock
      for (let i = 0; i < 12; i++) {
        const a = i * TAU / 12;
        ctx.beginPath(); ctx.moveTo(Math.cos(a) * 24, Math.sin(a) * 24);
        ctx.lineTo(Math.cos(a) * 48, Math.sin(a) * 48); ctx.stroke();
      }
    } else if (pattern === 4) { // heptagonal lattice
      shape(ctx, 48, 7); ctx.stroke(); star(ctx, 48, 7, 2);
    } else { // orbital petals
      for (let i = 0; i < 6; i++) {
        ctx.rotate(TAU / 6);
        ctx.beginPath(); ctx.ellipse(0, -35, 12, 20, 0, 0, TAU); ctx.stroke();
      }
    }
    }
    ctx.fillStyle = '#12101d';
    ctx.beginPath(); ctx.arc(0, 0, 67, 0, TAU); ctx.fill();
    ctx.strokeStyle = '#6c587b'; ctx.lineWidth = 1.2;
    geometry();
    if (progress > 0) {
      ctx.save();
      if (progress < 1) {
        ctx.beginPath(); ctx.moveTo(0, 0);
        ctx.arc(0, 0, 68, -Math.PI / 2, -Math.PI / 2 + TAU * progress);
        ctx.closePath(); ctx.clip();
      }
      ctx.strokeStyle = `hsl(${hue}, 96%, 76%)`;
      ctx.shadowColor = `hsl(${hue}, 100%, 68%)`;
      ctx.shadowBlur = 11;
      geometry();
      ctx.restore();
    }
    ctx.strokeStyle = `hsl(${hue}, 94%, 72%)`;
    ctx.lineWidth = 3;
    if (progress) {
      ctx.beginPath(); ctx.arc(0, 0, 72, -Math.PI / 2, -Math.PI / 2 + TAU * progress); ctx.stroke();
    }
    ctx.fillStyle = legacy ? `hsl(${hue}, 96%, 78%)` : '#746081';
    ctx.beginPath(); ctx.arc(0, 0, 5, 0, TAU); ctx.fill();
    const completedSubgoals = areaTasks.filter(entry => entry.task.completedAt).length;
    if (gamified && (goal.completedAt || completedSubgoals || (layout.subgoalSteps && steps.some(step => step.completedAt)))) {
      // Each completed milestone reveals a permanent outer halo and a new symbol.
      const unlocked = (goal.completedAt ? 1 : 0) + completedSubgoals + steps.filter(step => step.completedAt).length;
      ctx.strokeStyle = `hsl(${hue}, 100%, 72%)`;
      ctx.shadowColor = `hsl(${hue}, 100%, 65%)`; ctx.shadowBlur = 12;
      ctx.lineWidth = 1.3;
      for (let ring = 0; ring < Math.min(3, unlocked); ring++) {
        ctx.beginPath(); ctx.arc(0, 0, 78 + ring * 6, -Math.PI / 2, -Math.PI / 2 + TAU * Math.min(1, unlocked / (ring + 2)));
        ctx.stroke();
      }
      if (goal.completedAt) {
        ctx.lineWidth = 2; star(ctx, 16, 5, 2);
      }
      ctx.shadowBlur = 0;
    }
    for (const entry of showTasks ? areaTasks : []) {
      const dx = entry.x - x, dy = entry.y - y;
      const done = !!entry.task.completedAt;
      ctx.beginPath(); ctx.arc(dx, dy, 6, 0, TAU);
      ctx.fillStyle = done ? `hsl(${hue}, 98%, 85%)` : '#221a31';
      ctx.fill();
      ctx.strokeStyle = done ? `hsl(${hue}, 95%, 78%)` : '#ae8dc1';
      ctx.lineWidth = 1.5; ctx.stroke();
    }
    // Logged actions become small jewels along the outer rim.
    ctx.shadowBlur = 0;
    for (let i = 0; i < Math.min(actionCount, 18); i++) {
      const a = -Math.PI / 2 + i * TAU / Math.max(8, Math.min(actionCount, 18));
      ctx.beginPath(); ctx.arc(Math.cos(a) * 72, Math.sin(a) * 72, 2.8, 0, TAU);
      ctx.fillStyle = `hsl(${hue}, 90%, 75%)`; ctx.fill();
    }
    ctx.restore();
    if (steps.length) {
      ctx.save();
      steps.forEach((step, i) => {
        const point = taskBranch(x, y, i, steps.length);
        const overdue = step.estimatedDays && taskDays(step, goal.createdAt).overdue;
        ctx.strokeStyle = overdue ? '#bb465d' : step.completedAt ? `hsla(${hue}, 90%, 72%, 0.8)` : '#594769';
        ctx.lineWidth = 1.7;
        ctx.beginPath(); ctx.moveTo(x + point.dx * 72, y + point.dy * 72); ctx.lineTo(point.x, point.y); ctx.stroke();
        ctx.beginPath(); ctx.arc(point.x, point.y, 11, 0, TAU);
        ctx.fillStyle = overdue ? '#aa334d' : step.completedAt ? `hsl(${hue}, 95%, 70%)` : '#241a32';
        if (overdue) { ctx.shadowColor = '#ec496a'; ctx.shadowBlur = 14; }
        ctx.fill(); ctx.shadowBlur = 0;
        ctx.strokeStyle = overdue ? '#f07485' : `hsl(${hue}, 65%, 72%)`; ctx.stroke();
        (step.efforts ?? []).forEach((effort, j) => {
          const tip = effortBranch(point.x, point.y, point.dx, point.dy, j);
          ctx.strokeStyle = effort.completedAt ? `hsla(${hue}, 90%, 78%, 0.75)` : '#584465';
          ctx.lineWidth = 1; ctx.beginPath();
          ctx.moveTo(point.x + point.dx * 12, point.y + point.dy * 12);
          ctx.lineTo(tip.x, tip.y); ctx.stroke();
          ctx.beginPath(); ctx.arc(tip.x, tip.y, 6, 0, TAU);
          ctx.fillStyle = effort.completedAt ? `hsl(${hue}, 95%, 76%)` : '#251b35'; ctx.fill(); ctx.stroke();
        });
      });
      ctx.restore();
    }
  }
  ctx.restore();
}

// Text is drawn onto the screen canvas at the current zoom, never scaled from cached pixels.
export function drawSkillTreeLabels(ctx: CanvasRenderingContext2D, layout: Layout, zoom: number, showCounts = true): void {
  ctx.save();
  const nameSize = Math.max(11, 13 * zoom) / zoom;
  const detailSize = Math.max(9, 11 * zoom) / zoom;
  for (const { goal, x, y, taskCount = 0, completedTaskCount = 0 } of layout.goals) {
    const legacy = goal.completedAt ? 1 : 0;
    const steps = layout.subgoalSteps?.get(goal.id) ?? [];
    const progress = layout.subgoalSteps ? steps.some(step => step.completedAt) || !!goal.completedAt
      : completedTaskCount + legacy > 0;
    ctx.textAlign = 'center'; ctx.font = `${nameSize}px system-ui`;
    ctx.fillStyle = progress ? '#f5eaff' : '#b5a9c2';
    const maxWidth = Math.max(148, 92 / zoom);
    const words = goal.name.split(/\s+/);
    const lines: string[] = []; let line = '';
    for (const word of words) {
      if (line && ctx.measureText(`${line} ${word}`).width > maxWidth) { lines.push(line); line = ''; }
      line += (line ? ' ' : '') + word;
    }
    lines.push(line);
    lines.slice(0, 2).forEach((text, i) => ctx.fillText(text, x, y + 86 + i * Math.max(17, 14 / zoom), maxWidth));
    if (showCounts && zoom >= 0.45) {
      ctx.font = `${detailSize}px system-ui`;
      ctx.fillStyle = '#ae98c0';
      ctx.fillText(`${completedTaskCount + legacy} / ${taskCount + legacy} tasks`, x,
        y + 86 + 2 * Math.max(17, 14 / zoom) + 8 / zoom, maxWidth);
    }
    // At overview scale, tightly packed task branches remain visible without unreadable text collisions.
    if (zoom < 0.45) continue;
    ctx.font = `${detailSize}px system-ui`;
    steps.forEach((step, i) => {
      const point = taskBranch(x, y, i, steps.length);
      const overdue = step.estimatedDays && taskDays(step, goal.createdAt).overdue;
      ctx.textAlign = point.dx > 0.3 ? 'left' : point.dx < -0.3 ? 'right' : 'center';
      ctx.fillStyle = overdue ? '#f3a6b2' : step.completedAt ? '#f3e2ff' : '#c2adce';
      const label = step.text.length > 15 ? `${step.text.slice(0, 14)}…` : step.text;
      ctx.fillText(label, point.x + point.dx * 17, point.y + point.dy * 18 + 4, Math.max(118, 110 / zoom));
    });
  }
  ctx.restore();
}
