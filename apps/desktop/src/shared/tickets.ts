// 업무 규칙 (메인 프로세스와 화면 미리보기가 같이 쓴다. 파일은 다루지 않는다)
// 대표가 바꾸는 상태: 대기 → (직접 처리) 완료, 중단·취소. AI 구현(진행·검토·병합)은 main/work.ts가 바꾼다.
import type { Ticket, TicketAction } from './types.ts';

const nextId = (tickets: Ticket[]) => `T-${String(tickets.reduce((n, t) => Math.max(n, Number(t.id.slice(2)) || 0), 0) + 1).padStart(3, '0')}`;
/** 대기 칸 맨 뒤 순서 */
const lastOrder = (tickets: Ticket[]) => tickets.filter((t) => t.status === 'todo').reduce((n, t) => Math.max(n, t.order), 0);
const clone = (tickets: Ticket[]) => tickets.map((t) => ({ ...t, log: [...t.log] }));

/** 결정 승인 → 할 일 초안마다 대기 업무 하나 (그 회의 업무가 이미 있으면 그대로) */
export function ticketsFromApproval(tickets: Ticket[], meetingId: string, topic: string, todos: string[], at: string): Ticket[] {
  if (tickets.some((t) => t.meetingId === meetingId && t.status !== 'cancelled')) return tickets;
  const out = clone(tickets);
  let order = lastOrder(out);
  for (const raw of todos) {
    const title = String(raw).trim().slice(0, 300);
    if (title) out.push({ id: nextId(out), title, status: 'todo', order: ++order, meetingId, topic, createdAt: at, by: 'approval', log: [] });
  }
  return out;
}

/** 승인 취소 → 그 회의에서 나온 업무 중 아직 대기인 것만 취소 표시 (지우지 않는다) */
export function cancelForMeeting(tickets: Ticket[], meetingId: string, at: string): Ticket[] {
  return clone(tickets).map((t) => (t.meetingId === meetingId && t.status === 'todo' ? { ...t, status: 'cancelled', log: [...t.log, { at, text: '결재 취소로 업무 취소' }] } : t));
}

/** 대표의 개입. 담당·리뷰어는 회사 직원이어야 하고 같은 사람이면 안 된다 (교차 검토). */
export function applyTicketAction(tickets: Ticket[], staffNames: string[], a: TicketAction, at: string): Ticket[] {
  const out = clone(tickets);
  const find = (id: string) => {
    const t = out.find((x) => x.id === id);
    if (!t) throw new Error('업무를 찾을 수 없습니다');
    return t;
  };
  switch (a.type) {
    case 'add': {
      const title = String(a.title ?? '').trim();
      if (!title || title.length > 300) throw new Error('업무 제목은 1~300자로 쓰세요');
      out.push({ id: nextId(out), title, status: 'todo', order: lastOrder(out) + 1, createdAt: at, by: 'owner', log: [{ at, text: '대표가 추가' }] });
      return out;
    }
    case 'move': {
      const t = find(a.id);
      if (t.status !== 'todo') throw new Error('순서는 대기 중인 업무만 바꿀 수 있습니다');
      const todo = out.filter((x) => x.status === 'todo').sort((x, y) => x.order - y.order);
      const i = todo.indexOf(t);
      const j = a.dir === 'up' ? i - 1 : i + 1;
      if (j >= 0 && j < todo.length) [todo[i]!.order, todo[j]!.order] = [todo[j]!.order, todo[i]!.order];
      return out;
    }
    case 'assign': {
      const t = find(a.id);
      const assignee = a.assignee || undefined;
      const reviewer = a.reviewer || undefined;
      for (const name of [assignee, reviewer]) if (name && !staffNames.includes(name)) throw new Error(`회사에 없는 직원입니다: ${name}`);
      if (assignee && assignee === reviewer) throw new Error('담당과 리뷰어는 다른 직원이어야 합니다 (교차 검토)');
      if (assignee !== t.assignee || reviewer !== t.reviewer) t.log.push({ at, text: `담당 ${assignee ?? '미정'} · 리뷰 ${reviewer ?? '미정'}` });
      t.assignee = assignee;
      t.reviewer = reviewer;
      return out;
    }
    case 'stop': {
      const t = find(a.id);
      if (t.status === 'done' || t.status === 'cancelled') throw new Error('끝난 업무는 중단할 수 없습니다');
      t.stopped = true;
      t.log.push({ at, text: '대표가 중단' });
      return out;
    }
    case 'resume': {
      const t = find(a.id);
      t.stopped = false;
      t.log.push({ at, text: '대표가 재개' });
      return out;
    }
    case 'complete': {
      const t = find(a.id);
      if (t.status === 'done' || t.status === 'cancelled') throw new Error('이미 끝난 업무입니다');
      t.status = 'done';
      t.stopped = false;
      t.doneAt = at;
      t.log.push({ at, text: `대표가 직접 처리해 완료${a.note?.trim() ? ` — ${a.note.trim()}` : ''}` });
      return out;
    }
    case 'reopen': {
      const t = find(a.id);
      if (t.status !== 'done') throw new Error('완료된 업무만 다시 열 수 있습니다');
      t.status = 'todo';
      t.order = lastOrder(out) + 1;
      t.doneAt = undefined;
      t.log.push({ at, text: '대표가 다시 열기' });
      return out;
    }
    default:
      throw new Error('알 수 없는 업무 행동입니다');
  }
}

/** 결재 취소 전에 보여 줄 영향 (cancelForMeeting과 같은 기준): 시작 전(대기) 업무는 함께 취소, 진행·검토·완료한 업무는 남는다 */
export function undoImpact(tickets: Ticket[], meetingId: string): { cancel: number; keep: number } {
  const mine = tickets.filter((t) => t.meetingId === meetingId && t.status !== 'cancelled');
  const cancel = mine.filter((t) => t.status === 'todo').length;
  return { cancel, keep: mine.length - cancel };
}
