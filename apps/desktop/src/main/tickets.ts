// 업무 보드 저장: runs/tickets.json (저장소에 올라가지 않는 로컬 기록). 규칙은 shared/tickets.ts.
import { existsSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { buildView } from '../shared/meetingState.ts';
import { applyTicketAction, cancelForMeeting, ticketsFromApproval } from '../shared/tickets.ts';
import type { Company, Ticket, TicketAction } from '../shared/types.ts';
import { readMeetingEvents } from './meetings.ts';

const fileOf = (runsDir: string) => join(runsDir, 'tickets.json');

export async function loadTickets(runsDir: string): Promise<Ticket[]> {
  const f = fileOf(runsDir);
  if (!existsSync(f)) return [];
  try {
    const j = JSON.parse(await readFile(f, 'utf8')) as { tickets?: Ticket[] };
    return Array.isArray(j.tickets) ? j.tickets : [];
  } catch {
    return [];
  }
}

export async function save(runsDir: string, tickets: Ticket[]): Promise<void> {
  await writeFile(fileOf(runsDir), `${JSON.stringify({ tickets }, null, 2)}\n`, 'utf8');
}

/** 결정 승인 → 할 일 초안이 대기 업무가 된다 */
export async function createFromApproval(runsDir: string, meetingId: string, now = new Date()): Promise<void> {
  const v = buildView(await readMeetingEvents(runsDir, meetingId));
  const before = await loadTickets(runsDir);
  const after = ticketsFromApproval(before, meetingId, v.agenda?.topic ?? '', (v.verdict?.todo_draft ?? []).map(String), now.toISOString());
  if (after.length !== before.length) await save(runsDir, after);
}

/** 승인 취소 → 아직 대기인 업무만 취소 표시 */
export async function cancelFromApproval(runsDir: string, meetingId: string, now = new Date()): Promise<void> {
  const before = await loadTickets(runsDir);
  const after = cancelForMeeting(before, meetingId, now.toISOString());
  if (JSON.stringify(after) !== JSON.stringify(before)) await save(runsDir, after);
}

export async function actOnTicket(runsDir: string, company: Company, a: TicketAction, now = new Date()): Promise<Ticket[]> {
  const before = await loadTickets(runsDir);
  // AI가 작업 중이거나 병합 결재를 기다리는 업무는 손으로 상태를 바꾸지 않는다 (작업 폴더와 어긋나지 않게)
  const busy = 'id' in a ? before.find((t) => t.id === a.id)?.work?.state : undefined;
  if ((busy === 'running' || busy === 'reviewing') && a.type !== 'move') throw new Error('AI가 작업 중인 업무입니다. 먼저 작업을 중단하세요');
  if (busy === 'ready' && (a.type === 'complete' || a.type === 'assign')) throw new Error('AI 작업이 병합 결재를 기다립니다. 병합하거나 버린 뒤에 바꾸세요');
  const after = applyTicketAction(before, company.staff.map((s) => s.name), a, now.toISOString());
  await save(runsDir, after);
  return after;
}
