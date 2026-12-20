/** 목록에서 키로 옮겨 갈 줄 번호 (해당 키가 아니면 null) */
export function nextRowIndex(key: string, current: number, count: number): number | null {
  if (count <= 0 || current < 0) return null;
  if (key === 'Home') return 0;
  if (key === 'End') return count - 1;
  if (key === 'ArrowDown') return Math.min(count - 1, current + 1);
  if (key === 'ArrowUp') return Math.max(0, current - 1);
  return null;
}

/** Ctrl+1~n 화면 바로 가기: 옮겨 갈 화면 번호(0부터). 글을 쓰는 칸에서는 쓰던 글을 잃지 않게 무시한다. */
export function screenShortcut(e: { key: string; ctrlKey: boolean; shiftKey: boolean; altKey: boolean; metaKey: boolean }, count: number, typing: boolean): number | null {
  if (typing || !e.ctrlKey || e.shiftKey || e.altKey || e.metaKey) return null;
  const n = Number(e.key);
  return Number.isInteger(n) && n >= 1 && n <= count ? n - 1 : null;
}

/** Ctrl+K: 진행 중인 회의의 지시 입력칸으로 바로 간다 */
export function isComposeShortcut(e: { key: string; ctrlKey: boolean; shiftKey: boolean; altKey: boolean; metaKey: boolean }): boolean {
  return e.ctrlKey && !e.shiftKey && !e.altKey && !e.metaKey && e.key.toLowerCase() === 'k';
}

/** 보드에서 화살표로 옮겨 갈 카드: ↑/↓는 같은 칸에서 한 장, ←/→는 옆 칸의 같은 줄(짧으면 마지막 장), 빈 칸은 건너뛴다. 끝에서는 그대로. */
export function gridMove(key: string, col: number, row: number, lens: number[]): { col: number; row: number } | null {
  if (key === 'ArrowUp') return { col, row: Math.max(0, row - 1) };
  if (key === 'ArrowDown') return { col, row: Math.min((lens[col] ?? 1) - 1, row + 1) };
  if (key !== 'ArrowLeft' && key !== 'ArrowRight') return null;
  const step = key === 'ArrowLeft' ? -1 : 1;
  for (let c = col + step; c >= 0 && c < lens.length; c += step) if ((lens[c] ?? 0) > 0) return { col: c, row: Math.min(row, lens[c]! - 1) };
  return { col, row };
}
