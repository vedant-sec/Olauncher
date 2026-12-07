// Shared by canvas drawing, hit-testing and the light-travel animation.
export function taskBranch(x: number, y: number, index: number, count: number): { x: number; y: number; dx: number; dy: number } {
  const angle = -Math.PI / 2 + index * Math.PI * 2 / Math.max(1, count);
  const dx = Math.cos(angle), dy = Math.sin(angle);
  return { x: x + dx * 126, y: y + dy * 126, dx, dy };
}

export function effortBranch(x: number, y: number, dx: number, dy: number, index: number): { x: number; y: number } {
  return { x: x + dx * (30 + index * 25), y: y + dy * (30 + index * 25) };
}
