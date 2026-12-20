// 결재 상태 계산과 입력 검증 (메인 프로세스와 미리보기가 같이 쓴다. 노드 모듈을 쓰지 않는다)
import type { ApprovalEntry, ApprovalRequest, ApprovalState } from './types.ts';

/** 처리 후 이 시간 안에는 "결재 취소"로 되돌릴 수 있다 */
export const UNDO_MS = 10 * 60_000;

/** 이력의 마지막 항목이 지금 상태. 보류는 다시 알림 시각이 지나면 다시 대기. */
export function approvalState(history: ApprovalEntry[], now = new Date()): ApprovalState {
  const last = history.at(-1);
  if (!last || last.decision === 'undone') return { status: 'pending' };
  if (last.decision === 'held') {
    const due = !last.remindAt || new Date(last.remindAt) <= now;
    return { status: due ? 'pending' : 'held', last, remindDue: due };
  }
  return { status: last.decision, last };
}

export function validateRequest(r: ApprovalRequest, now = new Date()): void {
  if (!['approved', 'changes', 'rejected', 'held'].includes(r.decision)) throw new Error('알 수 없는 결재입니다');
  const comment = (r.comment ?? '').trim();
  if (comment.length > 2000) throw new Error('의견은 2000자 이내로 써 주세요');
  if (r.decision === 'changes' && !comment) throw new Error('수정 요청에는 무엇을 고칠지 적어 주세요');
  if (r.decision === 'rejected' && !comment) throw new Error('반려 사유를 적어 주세요');
  if (r.decision === 'held') {
    const t = new Date(r.remindAt ?? '');
    if (Number.isNaN(t.getTime())) throw new Error('다시 알림 시각을 고르세요');
    if (t <= now) throw new Error('다시 알림 시각은 지금보다 뒤여야 합니다');
  }
}

/** 보류 시각이 지나 다시 대기로 돌아온 결재 (아직 알리지 않은 것만). 같은 보류는 한 번만 알린다. */
export function dueReminders(list: { id: string; topic: string; status: string; approval?: ApprovalEntry }[], notified: Set<string>): { id: string; topic: string; key: string }[] {
  return list
    .filter((m) => m.status === 'pending' && m.approval?.decision === 'held' && m.approval.remindAt)
    .map((m) => ({ id: m.id, topic: m.topic, key: `${m.id}@${m.approval!.remindAt}` }))
    .filter((r) => !notified.has(r.key));
}

/**
 * 보류 다시 알림 빠른 선택 (이 PC 시간 기준): 1시간 뒤 · 오늘 오전 9시(아직 1시간 넘게 남았을 때) ·
 * 오늘 오후 6시(아직 1시간 넘게 남았을 때) · 내일 오전 9시 · 다음 주 월요일 오전 9시
 */
export function remindPresets(now = new Date()): { label: string; at: Date }[] {
  const at = (dayOffset: number, hour: number) => {
    const d = new Date(now);
    d.setDate(now.getDate() + dayOffset);
    d.setHours(hour, 0, 0, 0);
    return d;
  };
  const ahead = (d: Date) => d.getTime() - now.getTime() > 3600_000;
  const out = [{ label: '1시간 뒤', at: new Date(now.getTime() + 3600_000) }];
  if (ahead(at(0, 9))) out.push({ label: '오늘 오전 9시', at: at(0, 9) });
  if (ahead(at(0, 18))) out.push({ label: '오늘 오후 6시', at: at(0, 18) });
  out.push({ label: '내일 오전 9시', at: at(1, 9) });
  const toMonday = (8 - now.getDay()) % 7 || 7;
  if (toMonday > 1) out.push({ label: '다음 주 월요일 오전 9시', at: at(toMonday, 9) });
  return out;
}

/** datetime-local 칸 값 (이 PC 시간): "2026-12-20T07:56" */
export function toLocalInput(d: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

/** 수정 요청·반려 의견에 자주 쓰는 문구 (눌러서 넣고, 그대로 고쳐 쓸 수 있다) */
export const COMMENT_PHRASES: Record<'changes' | 'rejected', string[]> = {
  changes: ['근거를 보강해 주세요 (숫자는 출처나 추정 표시)', '범위를 첫 단계만으로 줄여 주세요', '비용·시간 추정을 다시 해 주세요', '가장 강한 반대 의견에 대한 답을 넣어 주세요', '할 일을 순서와 담당이 보이게 구체적으로 적어 주세요'],
  rejected: ['지금 우선순위가 아닙니다', '위험·비용이 얻는 것보다 큽니다', '근거가 부족합니다', '이미 정한 결정과 겹칩니다', '이 건은 대표가 직접 정하겠습니다'],
};

/** 의견 칸 문구 단추: 없으면 넣고(빈 칸이면 그 문구, 있으면 새 줄로), 그 줄이 이미 있으면 뺀다 */
export function togglePhrase(comment: string, phrase: string): string {
  const lines = comment.split('\n');
  if (lines.some((l) => l.trim() === phrase)) return lines.filter((l) => l.trim() !== phrase).join('\n').trim();
  if (comment.includes(phrase)) return comment;
  const base = comment.trimEnd();
  return base ? `${base}\n${phrase}` : phrase;
}
